import { GoogleGenAI } from "@google/genai";

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
export const FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const RETRYABLE_GEMINI_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

export type GeminiApiVersion = "v1" | "v1beta";

/**
 * Resolves the server-side Gemini API key from environment variables.
 * Never expose this value to client components.
 */
export function getGeminiApiKey(): string | null {
  const key =
    process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  return key ? key : null;
}

export function isGeminiConfigured(): boolean {
  return getGeminiApiKey() !== null;
}

/**
 * Creates a GoogleGenAI SDK client using the server-side API key.
 * Defaults to v1 (stable Interactions API); pass "v1beta" for multimodal
 * image input blocks and beta surfaces.
 */
export function createGeminiClient(apiVersion?: GeminiApiVersion): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to your environment variables."
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
  });
}

export function getGeminiErrorStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const record = err as Record<string, unknown>;
  if (typeof record.statusCode === "number") return record.statusCode;
  if (typeof record.status === "number") return record.status;
  if (record.cause && typeof record.cause === "object") {
    return getGeminiErrorStatusCode(record.cause);
  }
  return undefined;
}

export function getGeminiApiErrorMessage(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const record = err as Record<string, unknown>;
  if (
    record.error &&
    typeof record.error === "object" &&
    typeof (record.error as Record<string, unknown>).message === "string"
  ) {
    return (record.error as Record<string, unknown>).message as string;
  }
  if (record.cause && typeof record.cause === "object") {
    const nested = getGeminiApiErrorMessage(record.cause);
    if (nested) return nested;
  }
  return undefined;
}
