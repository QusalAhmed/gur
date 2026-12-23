"use server";

import { assertStaffRole } from "@/lib/admin-guard";
import { getCatalogProductsAction } from "@/actions/orders";
import {
  createGeminiClient,
  DEFAULT_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  getGeminiApiErrorMessage,
  getGeminiApiKey,
  getGeminiErrorStatusCode,
  RETRYABLE_GEMINI_STATUS_CODES,
} from "@/lib/gemini/client";
import {
  buildOrderExtractPrompt,
  extractedOrderOutputRawSchema,
  GEMINI_ORDER_EXTRACT_SYSTEM_INSTRUCTION,
  hasValidOrderImageMagicBytes,
  MAX_ORDER_EXTRACT_TOTAL_BYTES,
  normalizeExtractedOrder,
  ORDER_EXTRACT_JSON_SCHEMA,
  orderExtractInputSchema,
  type NormalizedExtractedOrder,
  type OrderExtractInput,
} from "@/lib/gemini/order-extract";

export interface ExtractOrderFromPicturesResult {
  success: boolean;
  data?: NormalizedExtractedOrder;
  model?: string;
  totalTokens?: number;
  code?:
    | "MISSING_API_KEY"
    | "VALIDATION_ERROR"
    | "RATE_LIMITED"
    | "SERVICE_UNAVAILABLE"
    | "EXTRACTION_FAILED";
  error?: string;
}

/**
 * Server Action: Extracts structured customer, destination, catalog item,
 * payment, and note details from messy/unstructured order text and/or 1-4
 * order pictures using Gemini Interactions API (`gemini-4-hydrogen` primary
 * with `gemini-3.5-flash-lite` fallback on transient 429/5xx errors).
 * Inputs are processed in-memory with `store: false` and never persisted.
 */
export async function extractOrderFromPicturesAction(
  rawInput: OrderExtractInput
): Promise<ExtractOrderFromPicturesResult> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);

    if (!getGeminiApiKey()) {
      return {
        success: false,
        code: "MISSING_API_KEY",
        error:
          "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env and restart the server to use AI picture order extraction.",
      };
    }

    const parsedInput = orderExtractInputSchema.safeParse(rawInput);
    if (!parsedInput.success) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error:
          parsedInput.error.issues[0]?.message ||
          "Invalid picture payload provided for order extraction.",
      };
    }

    const { images, messyText, hint } = parsedInput.data;
    let totalDecodedBytes = 0;

    const cleanImages = images.map((img) => ({
      mimeType: img.mimeType,
      data: img.data.replace(/\s+/g, ""),
    }));

    for (let i = 0; i < cleanImages.length; i++) {
      const img = cleanImages[i];
      if (!hasValidOrderImageMagicBytes(img.data, img.mimeType)) {
        return {
          success: false,
          code: "VALIDATION_ERROR",
          error: `Picture #${i + 1} is invalid, corrupted, or exceeds the 2 MB per-image limit. Use JPEG, PNG, WebP, or GIF.`,
        };
      }
      totalDecodedBytes += Buffer.from(img.data, "base64").length;
    }

    if (totalDecodedBytes > MAX_ORDER_EXTRACT_TOTAL_BYTES) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error:
          "Combined picture size exceeds 5 MB. Please upload fewer or smaller screenshots.",
      };
    }

    const catalogProducts = await getCatalogProductsAction();
    const promptText = buildOrderExtractPrompt({
      catalogProducts,
      imageCount: cleanImages.length,
      messyText,
      hint,
    });

    const hasImages = cleanImages.length > 0;
    const interactionInput = hasImages
      ? [
          { type: "text" as const, text: promptText },
          ...cleanImages.map((img) => ({
            type: "image" as const,
            data: img.data,
            mime_type: img.mimeType,
          })),
        ]
      : promptText;

    // Multimodal image content blocks in Interactions API require v1beta; text-only uses default v1
    const client = createGeminiClient(hasImages ? "v1beta" : undefined);

    let usedModel = DEFAULT_GEMINI_MODEL;
    let interaction;
    try {
      interaction = await client.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        system_instruction: GEMINI_ORDER_EXTRACT_SYSTEM_INSTRUCTION,
        input: interactionInput,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: ORDER_EXTRACT_JSON_SCHEMA,
        },
        store: false,
      });
    } catch (primaryErr: unknown) {
      const status = getGeminiErrorStatusCode(primaryErr);
      if (!status || !RETRYABLE_GEMINI_STATUS_CODES.has(status)) {
        throw primaryErr;
      }
      usedModel = FALLBACK_GEMINI_MODEL;
      interaction = await client.interactions.create({
        model: FALLBACK_GEMINI_MODEL,
        system_instruction: GEMINI_ORDER_EXTRACT_SYSTEM_INSTRUCTION,
        input: interactionInput,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: ORDER_EXTRACT_JSON_SCHEMA,
        },
        store: false,
      });
    }

    const outputText = interaction.output_text?.trim();
    if (!outputText) {
      return {
        success: false,
        code: "EXTRACTION_FAILED",
        error: "Gemini returned an empty response. Please try again.",
      };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(outputText);
    } catch {
      return {
        success: false,
        code: "EXTRACTION_FAILED",
        error: "Gemini returned malformed JSON output. Please try again.",
      };
    }

    const validatedOutput = extractedOrderOutputRawSchema.safeParse(rawJson);
    if (!validatedOutput.success) {
      return {
        success: false,
        code: "EXTRACTION_FAILED",
        error:
          "Gemini response did not match the expected order extraction schema.",
      };
    }

    const normalized = normalizeExtractedOrder(
      validatedOutput.data,
      catalogProducts
    );

    return {
      success: true,
      data: normalized,
      model: usedModel,
      totalTokens: interaction.usage?.total_tokens ?? undefined,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to extract order details.";
    if (
      message.startsWith("LOGIN_REQUIRED:") ||
      message.startsWith("FORBIDDEN:")
    ) {
      return {
        success: false,
        code: "EXTRACTION_FAILED",
        error: message,
      };
    }
    const statusCode = getGeminiErrorStatusCode(err);
    if (statusCode === 429) {
      return {
        success: false,
        code: "RATE_LIMITED",
        error:
          "Gemini API rate limit reached (429). Please wait a few seconds and try again.",
      };
    }
    if (statusCode === 503) {
      return {
        success: false,
        code: "SERVICE_UNAVAILABLE",
        error:
          "Gemini is temporarily busy (503). Please try again in a few seconds.",
      };
    }
    console.error("extractOrderFromPicturesAction error:", err);
    const apiErrorMsg = getGeminiApiErrorMessage(err);
    return {
      success: false,
      code: "EXTRACTION_FAILED",
      error: apiErrorMsg
        ? `Gemini API error: ${apiErrorMsg}`
        : "Failed to extract order details from pictures with Gemini. Please try again.",
    };
  }
}
