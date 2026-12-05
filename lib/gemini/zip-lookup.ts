import * as z from "zod";

export const zipLookupInputSchema = z.object({
  addressLine: z.string().trim().max(300).optional().default(""),
  district: z.string().trim().max(100).optional().default(""),
  division: z.string().trim().max(100).optional().default(""),
});

export type ZipLookupInput = z.input<typeof zipLookupInputSchema>;

export const zipLookupAlternativeSchema = z.object({
  postalCode: z.string().trim().regex(/^\d{4}$/),
  areaName: z.string().trim().min(1).max(120),
});

export type ZipLookupAlternative = z.infer<typeof zipLookupAlternativeSchema>;

export const zipLookupOutputSchema = z.object({
  postalCode: z.string().trim().max(16).default(""),
  areaName: z.string().trim().max(120).default(""),
  division: z.string().trim().max(80).default(""),
  district: z.string().trim().max(80).default(""),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
  alternatives: z
    .array(
      z.object({
        postalCode: z.string().trim().max(16),
        areaName: z.string().trim().max(120),
      })
    )
    .max(5)
    .default([]),
});

export interface ZipLookupResult {
  postalCode: string;
  areaName: string;
  division: string;
  district: string;
  confidence: "high" | "medium" | "low";
  alternatives: ZipLookupAlternative[];
}

export const ZIP_LOOKUP_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    postalCode: {
      type: "string",
      description:
        "Best-matching 4-digit Bangladesh postal code (e.g. '1205'). Empty string if unknown.",
    },
    areaName: {
      type: "string",
      description:
        "Matched Bangladesh post office, thana, upazila, or neighborhood name (e.g. 'Dhanmondi', 'Jhikargacha').",
    },
    division: {
      type: "string",
      description:
        "Canonical Bangladesh division name in English (Dhaka, Chattogram, Rajshahi, Khulna, Barishal, Sylhet, Rangpur, Mymensingh). Empty string if unknown.",
    },
    district: {
      type: "string",
      description:
        "Canonical Bangladesh district name in English (e.g. 'Dhaka', 'Jashore', 'Cumilla', 'Bogura'). Empty string if unknown.",
    },
    confidence: {
      type: "string",
      enum: ["high", "medium", "low"],
      description: "Confidence level of the postal code match.",
    },
    alternatives: {
      type: "array",
      description:
        "Up to 3 alternative 4-digit Bangladesh postal codes when the address area spans multiple post offices.",
      items: {
        type: "object",
        properties: {
          postalCode: {
            type: "string",
            description: "4-digit Bangladesh postal code.",
          },
          areaName: {
            type: "string",
            description: "Corresponding post office or sub-area name.",
          },
        },
        required: ["postalCode", "areaName"],
      },
    },
  },
  required: [
    "postalCode",
    "areaName",
    "division",
    "district",
    "confidence",
    "alternatives",
  ],
};

export const GEMINI_ZIP_SYSTEM_INSTRUCTION = `You are an expert Bangladesh Post Office (বাংলাদেশ ডাক বিভাগ) postal code lookup assistant for e-commerce order fulfillment.

Rules:
- Given a delivery address (in English, Banglish, or Bengali) and optional district/division, determine the most accurate 4-digit Bangladesh postal code (1000-9999).
- Use canonical modern English spellings for divisions and districts (Dhaka, Chattogram, Rajshahi, Khulna, Barishal, Sylhet, Rangpur, Mymensingh, Cumilla, Jashore, Bogura, Cox's Bazar, Chapai Nawabganj).
- Never guess a random 4-digit code if the address has no identifiable location; return an empty string "" for postalCode and confidence "low".
- If an area or city spans multiple post offices (for example Mirpur 1216 vs Pallabi 1210, Dhanmondi 1205 vs Zigatola 1209, Gulshan 1212 vs Banani 1213), return the closest match in postalCode and include up to 3 common alternatives in alternatives.`;

export function extractFourDigitBdZip(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  const match = raw.trim().match(/\b(\d{4})\b/);
  return match ? match[1] : "";
}

export function normalizeZipLookupResult(
  raw: z.infer<typeof zipLookupOutputSchema>
): ZipLookupResult {
  const primaryZip = extractFourDigitBdZip(raw.postalCode);
  const seenZips = new Set<string>(primaryZip ? [primaryZip] : []);
  const alternatives: ZipLookupAlternative[] = [];

  for (const item of raw.alternatives) {
    const zip = extractFourDigitBdZip(item.postalCode);
    const areaName = item.areaName.trim();
    if (!zip || !areaName || seenZips.has(zip)) continue;
    seenZips.add(zip);
    alternatives.push({ postalCode: zip, areaName });
    if (alternatives.length >= 3) break;
  }

  // Promote first valid alternative if primaryZip was empty
  let resolvedPrimary = primaryZip;
  let resolvedArea = raw.areaName.trim();
  if (!resolvedPrimary && alternatives.length > 0) {
    const first = alternatives.shift()!;
    resolvedPrimary = first.postalCode;
    if (!resolvedArea) resolvedArea = first.areaName;
  }

  return {
    postalCode: resolvedPrimary,
    areaName: resolvedArea,
    division: raw.division.trim(),
    district: raw.district.trim(),
    confidence: raw.confidence,
    alternatives,
  };
}

export function buildZipLookupPrompt(
  input: z.infer<typeof zipLookupInputSchema>
): string {
  return [
    "Find the 4-digit Bangladesh postal/zip code for this delivery address:",
    `Delivery Address Line: ${input.addressLine || "(empty)"}`,
    `District (if known): ${input.district || "(unspecified)"}`,
    `Division (if known): ${input.division || "(unspecified)"}`,
    "Return strictly valid JSON matching the requested schema.",
  ].join("\n");
}
