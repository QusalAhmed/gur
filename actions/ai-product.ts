"use server";

import { assertStaffRole } from "@/lib/admin-guard";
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
  buildProductCopyPrompt,
  GEMINI_PRODUCT_SYSTEM_INSTRUCTION,
  GENERATED_PRODUCT_COPY_JSON_SCHEMA,
  geminiProductCopyInputSchema,
  generatedProductCopySchema,
  isAllowedProductImageUrl,
  sanitizeGeneratedSlug,
  type GeneratedProductCopy,
  type GeminiProductCopyInput,
} from "@/lib/gemini/product-copy";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB cap for inline multimodal image input
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export interface GenerateProductCopyResult {
  success: boolean;
  data?: GeneratedProductCopy;
  model?: string;
  usedImage?: boolean;
  totalTokens?: number;
  code?:
    | "MISSING_API_KEY"
    | "VALIDATION_ERROR"
    | "RATE_LIMITED"
    | "SERVICE_UNAVAILABLE"
    | "GENERATION_FAILED";
  error?: string;
}

async function fetchSafeInlineImage(
  imageUrl: string
): Promise<{ data: string; mimeType: string } | null> {
  if (!isAllowedProductImageUrl(imageUrl)) return null;

  try {
    const response = await fetch(imageUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;

    const rawContentType = response.headers.get("content-type") || "";
    const mimeType = rawContentType.split(";")[0]?.trim().toLowerCase() || "";
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) return null;

    const contentLength = Number(response.headers.get("content-length") || "0");
    if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
      return null;
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
      return null;
    }

    return {
      data: Buffer.from(buffer).toString("base64"),
      mimeType,
    };
  } catch {
    return null;
  }
}

/**
 * Server Action: Generates bilingual (EN + BN) product copy, specifications, SEO tags,
 * and image alt texts using the Gemini Interactions API (`gemini-4-hydrogen`, falling
 * back to `gemini-3.5-flash-lite` on transient 429/5xx errors) with structured JSON
 * output and optional multimodal primary image analysis (via `v1beta` when an image
 * is attached).
 */
export async function generateProductCopyAction(
  rawInput: GeminiProductCopyInput
): Promise<GenerateProductCopyResult> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "editor"]);

    if (!getGeminiApiKey()) {
      return {
        success: false,
        code: "MISSING_API_KEY",
        error:
          "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env and restart the server to use Gemini AI Studio.",
      };
    }

    const parsedInput = geminiProductCopyInputSchema.safeParse(rawInput);
    if (!parsedInput.success) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error:
          parsedInput.error.issues[0]?.message ||
          "Invalid product context provided for Gemini generation.",
      };
    }

    const inputData = parsedInput.data;
    const hasMeaningfulInput = Boolean(
      inputData.name ||
        inputData.nameBn ||
        inputData.merchantNotes ||
        inputData.description ||
        inputData.descriptionBn ||
        inputData.imageUrl
    );

    if (!hasMeaningfulInput) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error:
          "Enter a product title, merchant notes, or upload a primary product image before generating.",
      };
    }

    const inlineImage = inputData.imageUrl
      ? await fetchSafeInlineImage(inputData.imageUrl)
      : null;

    const promptText = buildProductCopyPrompt(inputData, Boolean(inlineImage));
    const interactionInput = inlineImage
      ? [
          { type: "text" as const, text: promptText },
          {
            type: "image" as const,
            data: inlineImage.data,
            mime_type: inlineImage.mimeType,
          },
        ]
      : promptText;

    // Multimodal image content blocks in Interactions API require v1beta
    const client = createGeminiClient(inlineImage ? "v1beta" : undefined);

    let usedModel = DEFAULT_GEMINI_MODEL;
    let interaction;
    try {
      interaction = await client.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        system_instruction: GEMINI_PRODUCT_SYSTEM_INSTRUCTION,
        input: interactionInput,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: GENERATED_PRODUCT_COPY_JSON_SCHEMA,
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
        system_instruction: GEMINI_PRODUCT_SYSTEM_INSTRUCTION,
        input: interactionInput,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: GENERATED_PRODUCT_COPY_JSON_SCHEMA,
        },
        store: false,
      });
    }

    const outputText = interaction.output_text?.trim();
    if (!outputText) {
      return {
        success: false,
        code: "GENERATION_FAILED",
        error: "Gemini returned an empty response. Please try again.",
      };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(outputText);
    } catch {
      return {
        success: false,
        code: "GENERATION_FAILED",
        error: "Gemini returned malformed JSON output. Please try again.",
      };
    }

    const validatedOutput = generatedProductCopySchema.safeParse(rawJson);
    if (!validatedOutput.success) {
      return {
        success: false,
        code: "GENERATION_FAILED",
        error: "Gemini response did not match the expected product copy schema.",
      };
    }

    const normalized: GeneratedProductCopy = {
      ...validatedOutput.data,
      slug:
        sanitizeGeneratedSlug(
          validatedOutput.data.slug,
          validatedOutput.data.name
        ) || sanitizeGeneratedSlug(inputData.name),
    };

    return {
      success: true,
      data: normalized,
      model: usedModel,
      usedImage: Boolean(inlineImage),
      totalTokens: interaction.usage?.total_tokens ?? undefined,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to generate product copy.";
    if (message.startsWith("LOGIN_REQUIRED:") || message.startsWith("FORBIDDEN:")) {
      return {
        success: false,
        code: "GENERATION_FAILED",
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
          "Gemini is temporarily experiencing high demand (503). Please try again in a few seconds.",
      };
    }
    console.error("generateProductCopyAction error:", err);
    const apiErrorMsg = getGeminiApiErrorMessage(err);
    return {
      success: false,
      code: "GENERATION_FAILED",
      error: apiErrorMsg
        ? `Gemini API error: ${apiErrorMsg}`
        : "Failed to generate product copy with Gemini. Please try again.",
    };
  }
}
