import * as z from "zod";

export const GEMINI_PRODUCT_COPY_MODES = ["full", "translate", "seo"] as const;
export type GeminiProductCopyMode = (typeof GEMINI_PRODUCT_COPY_MODES)[number];

export const geminiProductCopyInputSchema = z.object({
  mode: z.enum(GEMINI_PRODUCT_COPY_MODES).default("full"),
  name: z.string().trim().max(200).optional().default(""),
  nameBn: z.string().trim().max(200).optional().default(""),
  categoryName: z.string().trim().max(120).optional().default(""),
  summary: z.string().trim().max(400).optional().default(""),
  summaryBn: z.string().trim().max(400).optional().default(""),
  description: z.string().trim().max(4000).optional().default(""),
  descriptionBn: z.string().trim().max(4000).optional().default(""),
  grade: z.string().trim().max(200).optional().default(""),
  origin: z.string().trim().max(200).optional().default(""),
  ingredients: z.string().trim().max(300).optional().default(""),
  storageInstructions: z.string().trim().max(400).optional().default(""),
  shelfLifeDays: z.union([z.number().int().positive().max(3650), z.literal("")]).optional().default(""),
  merchantNotes: z.string().trim().max(1000).optional().default(""),
  storeName: z.string().trim().max(120).optional().default("Gramayon"),
  imageUrl: z.string().trim().max(1000).optional().default(""),
});

export type GeminiProductCopyInput = z.input<typeof geminiProductCopyInputSchema>;

export const generatedProductCopySchema = z.object({
  name: z.string().trim().min(1).max(160),
  nameBn: z.string().trim().min(1).max(200),
  slug: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(240),
  summaryBn: z.string().trim().min(1).max(300),
  description: z.string().trim().min(1).max(3500),
  descriptionBn: z.string().trim().min(1).max(4000),
  grade: z.string().trim().max(160),
  origin: z.string().trim().max(160),
  ingredients: z.string().trim().max(240),
  storageInstructions: z.string().trim().max(300),
  shelfLifeDays: z.number().int().min(1).max(1825).nullable(),
  seoTitle: z.string().trim().min(1).max(90),
  seoDescription: z.string().trim().min(1).max(220),
  imageAltText: z.string().trim().max(180),
  imageAltTextBn: z.string().trim().max(220),
});

export type GeneratedProductCopy = z.infer<typeof generatedProductCopySchema>;

export const GENERATED_PRODUCT_COPY_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    name: {
      type: "string",
      description: "Clean, appealing English product title (3-10 words).",
    },
    nameBn: {
      type: "string",
      description: "Natural Bangladeshi Bengali product title (বাংলা নাম).",
    },
    slug: {
      type: "string",
      description: "URL-safe lowercase ASCII hyphenated slug derived from the English product title.",
    },
    summary: {
      type: "string",
      description: "Concise 1-sentence English storefront summary (max 150 characters).",
    },
    summaryBn: {
      type: "string",
      description: "Concise 1-sentence natural Bengali storefront summary (বাংলা সংক্ষিপ্ত বিবরণ).",
    },
    description: {
      type: "string",
      description:
        "Well-structured English Markdown product description covering aroma, taste, traditional preparation, and culinary uses.",
    },
    descriptionBn: {
      type: "string",
      description:
        "Well-structured Bangladeshi Bengali product description (বিস্তারিত বিবরণ) with bullet points for taste, purity, and uses.",
    },
    grade: {
      type: "string",
      description: "Product grade or harvest quality classification (e.g., First-Boil Artisanal). Empty string if unknown.",
    },
    origin: {
      type: "string",
      description: "Geographic origin or production region in Bangladesh if known or visible, else empty string.",
    },
    ingredients: {
      type: "string",
      description: "Clean ingredients list (e.g., 100% Pure Date Palm Sap).",
    },
    storageInstructions: {
      type: "string",
      description: "Practical storage and freshness instructions for Bangladesh climate.",
    },
    shelfLifeDays: {
      type: ["integer", "null"],
      description: "Estimated shelf life in days as an integer, or null if not determinable.",
    },
    seoTitle: {
      type: "string",
      description: "Search-optimized English SEO meta title under 60 characters (without duplicating store name).",
    },
    seoDescription: {
      type: "string",
      description: "Compelling English SEO meta description between 110 and 155 characters.",
    },
    imageAltText: {
      type: "string",
      description: "Descriptive, accessible English alt text for the primary product photo.",
    },
    imageAltTextBn: {
      type: "string",
      description: "Descriptive, accessible Bengali alt text for the primary product photo.",
    },
  },
  required: [
    "name",
    "nameBn",
    "slug",
    "summary",
    "summaryBn",
    "description",
    "descriptionBn",
    "grade",
    "origin",
    "ingredients",
    "storageInstructions",
    "shelfLifeDays",
    "seoTitle",
    "seoDescription",
    "imageAltText",
    "imageAltTextBn",
  ],
};

export const GEMINI_PRODUCT_SYSTEM_INSTRUCTION = `You are a bilingual (Bangladeshi Bengali and English) e-commerce merchandising and SEO copywriter for an artisanal Bangladeshi heritage food store specializing in pure date palm jaggery (খেজুরের গুড়), sugarcane jaggery, honey, and traditional pantry goods.

Guidelines:
- Write warm, trustworthy, conversion-focused copy tailored to Bangladeshi shoppers.
- Use natural, idiomatic Bangladeshi Bengali (বাংলা) — never stiff machine translation.
- Never fabricate unverified lab certifications, awards, or medical cure claims. Only cite origin, harvest details, or ingredients grounded in the merchant's input or visibly shown in the attached product image.
- Keep SEO meta titles concise (ideally <= 60 characters) and SEO meta descriptions compelling (110–155 characters).
- Always generate a lowercase ASCII hyphenated URL slug.`;

function cleanAsciiSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);
}

export function sanitizeGeneratedSlug(rawSlug: string, fallbackName?: string): string {
  return cleanAsciiSlug(rawSlug) || cleanAsciiSlug(fallbackName || "");
}

/**
 * Validates that an image URL belongs to an explicit allowlist of HTTPS CDN/origin hosts
 * to prevent SSRF when fetching image bytes server-side for multimodal Gemini analysis.
 */
export function isAllowedProductImageUrl(
  rawUrl: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname.endsWith(".local") ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
  ) {
    return false;
  }

  const allowedHosts = new Set<string>(["ik.imagekit.io", "images.unsplash.com"]);
  const envUrls = [
    env.NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT,
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SITE_URL,
  ];
  for (const candidate of envUrls) {
    if (!candidate) continue;
    try {
      const host = new URL(candidate).hostname.toLowerCase();
      if (host && host !== "localhost" && host !== "127.0.0.1") {
        allowedHosts.add(host);
      }
    } catch {
      // Ignore malformed env URL
    }
  }

  return allowedHosts.has(hostname);
}

export function buildProductCopyPrompt(
  input: z.infer<typeof geminiProductCopyInputSchema>,
  hasAttachedImage: boolean
): string {
  const modeDirective =
    input.mode === "translate"
      ? "TASK MODE: Translate & Localize. Preserve the merchant's existing English or Bengali facts faithfully across both languages, filling any missing language counterpart and refining tone without inventing new claims."
      : input.mode === "seo"
        ? "TASK MODE: SEO & Alt-Text Boost. Focus on maximizing search discoverability, crisp storefront summaries, <=60-char SEO title, 110–155-char SEO meta description, and descriptive EN/BN image alt text while keeping existing product details consistent."
        : "TASK MODE: Full Product Listing Generation. Produce complete, cohesive bilingual (English + Bengali) titles, summaries, detailed descriptions, technical specifications, SEO tags, and image alt text.";

  const contextLines = [
    `Store Name: ${input.storeName || "Gramayon"}`,
    `Category: ${input.categoryName || "(unspecified)"}`,
    `Existing English Title: ${input.name || "(empty)"}`,
    `Existing Bengali Title: ${input.nameBn || "(empty)"}`,
    `Existing English Summary: ${input.summary || "(empty)"}`,
    `Existing Bengali Summary: ${input.summaryBn || "(empty)"}`,
    `Existing English Description: ${input.description || "(empty)"}`,
    `Existing Bengali Description: ${input.descriptionBn || "(empty)"}`,
    `Existing Grade: ${input.grade || "(empty)"}`,
    `Existing Origin: ${input.origin || "(empty)"}`,
    `Existing Ingredients: ${input.ingredients || "(empty)"}`,
    `Existing Storage Instructions: ${input.storageInstructions || "(empty)"}`,
    `Existing Shelf Life (Days): ${input.shelfLifeDays === "" ? "(empty)" : String(input.shelfLifeDays)}`,
    `Merchant Notes / Prompt: ${input.merchantNotes || "(none)"}`,
    `Primary Product Image Attached: ${hasAttachedImage ? "Yes — inspect packaging, color, texture, and form factor visually." : "No"}`,
  ];

  return `${modeDirective}\n\nProduct Context:\n${contextLines.join("\n")}\n\nReturn strictly valid JSON matching the requested schema.`;
}

export interface ProductFormTextFields {
  name: string;
  nameBn: string;
  slug: string;
  summary: string;
  summaryBn: string;
  description: string;
  descriptionBn: string;
  grade: string;
  origin: string;
  ingredients: string;
  storageInstructions: string;
  shelfLifeDays: number | "";
  seoTitle: string;
  seoDescription: string;
  primaryImageAltText: string;
  primaryImageAltTextBn: string;
}

export function mergeGeneratedProductCopy(
  current: ProductFormTextFields,
  generated: GeneratedProductCopy,
  options: { onlyFillEmpty: boolean; isSlugManual: boolean }
): ProductFormTextFields {
  const pickString = (existing: string, incoming: string) => {
    if (!incoming.trim()) return existing;
    if (options.onlyFillEmpty && existing.trim()) return existing;
    return incoming;
  };

  const nextShelfLife =
    options.onlyFillEmpty && current.shelfLifeDays !== ""
      ? current.shelfLifeDays
      : generated.shelfLifeDays ?? current.shelfLifeDays;

  const nextSlug =
    options.isSlugManual && current.slug.trim()
      ? current.slug
      : options.onlyFillEmpty && current.slug.trim()
        ? current.slug
        : sanitizeGeneratedSlug(generated.slug, generated.name) || current.slug;

  return {
    name: pickString(current.name, generated.name),
    nameBn: pickString(current.nameBn, generated.nameBn),
    slug: nextSlug,
    summary: pickString(current.summary, generated.summary),
    summaryBn: pickString(current.summaryBn, generated.summaryBn),
    description: pickString(current.description, generated.description),
    descriptionBn: pickString(current.descriptionBn, generated.descriptionBn),
    grade: pickString(current.grade, generated.grade),
    origin: pickString(current.origin, generated.origin),
    ingredients: pickString(current.ingredients, generated.ingredients),
    storageInstructions: pickString(
      current.storageInstructions,
      generated.storageInstructions
    ),
    shelfLifeDays: nextShelfLife,
    seoTitle: pickString(current.seoTitle, generated.seoTitle),
    seoDescription: pickString(current.seoDescription, generated.seoDescription),
    primaryImageAltText: pickString(
      current.primaryImageAltText,
      generated.imageAltText
    ),
    primaryImageAltTextBn: pickString(
      current.primaryImageAltTextBn,
      generated.imageAltTextBn
    ),
  };
}
