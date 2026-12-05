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
  buildZipLookupPrompt,
  GEMINI_ZIP_SYSTEM_INSTRUCTION,
  normalizeZipLookupResult,
  ZIP_LOOKUP_JSON_SCHEMA,
  zipLookupInputSchema,
  zipLookupOutputSchema,
  type ZipLookupInput,
  type ZipLookupResult,
} from "@/lib/gemini/zip-lookup";

export interface LookupZipCodeResult {
  success: boolean;
  data?: ZipLookupResult;
  model?: string;
  code?:
    | "MISSING_API_KEY"
    | "VALIDATION_ERROR"
    | "NOT_FOUND"
    | "RATE_LIMITED"
    | "SERVICE_UNAVAILABLE"
    | "LOOKUP_FAILED";
  error?: string;
}

/**
 * Server Action: Looks up a 4-digit Bangladesh postal code (plus canonical division/district
 * and ambiguous alternatives) from a delivery address line using `gemini-3.5-flash-lite`
 * with automatic fallback to `gemini-4-hydrogen` on transient 429/5xx errors.
 * Only sends address/geo fields — never customer PII such as name or phone.
 */
export async function lookupZipCodeAction(
  rawInput: ZipLookupInput
): Promise<LookupZipCodeResult> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);

    if (!getGeminiApiKey()) {
      return {
        success: false,
        code: "MISSING_API_KEY",
        error:
          "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env to use AI Zip lookup.",
      };
    }

    const parsedInput = zipLookupInputSchema.safeParse(rawInput);
    if (!parsedInput.success) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error:
          parsedInput.error.issues[0]?.message ||
          "Invalid address input provided for Zip lookup.",
      };
    }

    const inputData = parsedInput.data;
    const combinedLength =
      inputData.addressLine.length +
      inputData.district.length +
      inputData.division.length;

    if (combinedLength < 3) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error:
          "Enter a delivery address, area, or district first so AI can find the Zip code.",
      };
    }

    const prompt = buildZipLookupPrompt(inputData);
    const client = createGeminiClient();

    let usedModel = FALLBACK_GEMINI_MODEL; // gemini-3.5-flash-lite primary for fast free-tier lookup
    let interaction;
    try {
      interaction = await client.interactions.create({
        model: FALLBACK_GEMINI_MODEL,
        system_instruction: GEMINI_ZIP_SYSTEM_INSTRUCTION,
        input: prompt,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: ZIP_LOOKUP_JSON_SCHEMA,
        },
        store: false,
      });
    } catch (primaryErr: unknown) {
      const status = getGeminiErrorStatusCode(primaryErr);
      if (!status || !RETRYABLE_GEMINI_STATUS_CODES.has(status)) {
        throw primaryErr;
      }
      usedModel = DEFAULT_GEMINI_MODEL;
      interaction = await client.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        system_instruction: GEMINI_ZIP_SYSTEM_INSTRUCTION,
        input: prompt,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: ZIP_LOOKUP_JSON_SCHEMA,
        },
        store: false,
      });
    }

    const outputText = interaction.output_text?.trim();
    if (!outputText) {
      return {
        success: false,
        code: "LOOKUP_FAILED",
        error: "Gemini returned an empty response. Please try again.",
      };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(outputText);
    } catch {
      return {
        success: false,
        code: "LOOKUP_FAILED",
        error: "Gemini returned invalid JSON for Zip lookup. Please try again.",
      };
    }

    const validated = zipLookupOutputSchema.safeParse(rawJson);
    if (!validated.success) {
      return {
        success: false,
        code: "LOOKUP_FAILED",
        error: "Could not parse Zip lookup response from Gemini.",
      };
    }

    const normalized = normalizeZipLookupResult(validated.data);
    if (!normalized.postalCode) {
      return {
        success: false,
        code: "NOT_FOUND",
        error:
          "Could not identify a 4-digit Bangladesh postal code from this address. Add a neighborhood, thana, or district and try again.",
      };
    }

    return {
      success: true,
      data: normalized,
      model: usedModel,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to look up Zip code.";
    if (message.startsWith("LOGIN_REQUIRED:") || message.startsWith("FORBIDDEN:")) {
      return {
        success: false,
        code: "LOOKUP_FAILED",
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
    console.error("lookupZipCodeAction error:", err);
    const apiErrorMsg = getGeminiApiErrorMessage(err);
    return {
      success: false,
      code: "LOOKUP_FAILED",
      error: apiErrorMsg
        ? `Gemini API error: ${apiErrorMsg}`
        : "Failed to look up Zip code with Gemini. Please try again.",
    };
  }
}
