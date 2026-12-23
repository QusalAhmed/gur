import * as z from "zod";
import { parseBdPhone } from "@/lib/phone";
import { extractFourDigitBdZip } from "@/lib/gemini/zip-lookup";
import {
  BANGLADESH_COURIERS,
  sanitizeCourierName,
} from "@/lib/validations/order";
import type { CatalogProduct } from "@/types/order";

export const MAX_ORDER_EXTRACT_IMAGES = 4;
export const MAX_ORDER_EXTRACT_TEXT_LENGTH = 8000;
export const MAX_ORDER_EXTRACT_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB decoded cap per image
export const MAX_ORDER_EXTRACT_TOTAL_BYTES = 5 * 1024 * 1024; // 5 MB total decoded cap

export const ALLOWED_ORDER_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export type AllowedOrderImageMimeType =
  (typeof ALLOWED_ORDER_IMAGE_MIME_TYPES)[number];

export const ORDER_EXTRACT_CHANNELS = [
  "",
  "web",
  "phone",
  "whatsapp",
  "admin",
  "facebook",
  "walk_in",
] as const;

export const ORDER_EXTRACT_METHODS = [
  "",
  "cod",
  "bkash",
  "nagad",
  "rocket",
  "card",
  "bank_transfer",
  "credit_terms",
  "cash",
] as const;

export const ORDER_EXTRACT_ITEM_CONFIDENCE = [
  "high",
  "medium",
  "low",
  "unmatched",
] as const;

export const orderExtractImageInputSchema = z.object({
  data: z
    .string()
    .trim()
    .min(16, "Image data is empty")
    .max(3_000_000, "Single image exceeds maximum allowed payload size"),
  mimeType: z.enum(ALLOWED_ORDER_IMAGE_MIME_TYPES),
});

export const orderExtractInputSchema = z
  .object({
    images: z
      .array(orderExtractImageInputSchema)
      .max(
        MAX_ORDER_EXTRACT_IMAGES,
        `You can attach up to ${MAX_ORDER_EXTRACT_IMAGES} pictures at once.`
      )
      .optional()
      .default([]),
    messyText: z
      .string()
      .trim()
      .max(
        MAX_ORDER_EXTRACT_TEXT_LENGTH,
        `Order text must not exceed ${MAX_ORDER_EXTRACT_TEXT_LENGTH.toLocaleString()} characters.`
      )
      .optional()
      .default(""),
    hint: z.string().trim().max(1000).optional().default(""),
  })
  .superRefine((data, ctx) => {
    const hasImages = data.images.length > 0;
    const combinedTextLen = data.messyText.length + data.hint.length;
    if (!hasImages && combinedTextLen < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Paste messy order text or attach at least one picture to extract order details.",
        path: ["messyText"],
      });
    }
  });

export type OrderExtractInput = z.input<typeof orderExtractInputSchema>;

export const extractedOrderItemRawSchema = z.object({
  rawText: z.string().trim().max(240).default(""),
  matchedSku: z.string().trim().max(120).default(""),
  matchedVariantId: z.string().trim().max(120).default(""),
  quantity: z.coerce.number().int().min(1).max(10000).default(1),
  quotedUnitPrice: z.number().min(0).max(1_000_000).nullable().default(null),
  confidence: z.enum(ORDER_EXTRACT_ITEM_CONFIDENCE).default("medium"),
  reason: z.string().trim().max(240).default(""),
});

export const extractedOrderOutputRawSchema = z.object({
  customerName: z.string().trim().max(140).default(""),
  phone: z.string().trim().max(40).default(""),
  alternativePhone: z.string().trim().max(40).default(""),
  email: z.string().trim().max(160).default(""),
  differentShippingRecipient: z.boolean().default(false),
  shippingRecipientName: z.string().trim().max(140).default(""),
  shippingPhone: z.string().trim().max(40).default(""),
  division: z.string().trim().max(80).default(""),
  district: z.string().trim().max(80).default(""),
  postalCode: z.string().trim().max(16).default(""),
  addressLine: z.string().trim().max(400).default(""),
  channel: z.enum(ORDER_EXTRACT_CHANNELS).default(""),
  refCode: z.string().trim().max(40).default(""),
  method: z.enum(ORDER_EXTRACT_METHODS).default(""),
  advancePaid: z.number().min(0).max(10_000_000).nullable().default(null),
  discountTotal: z.number().min(0).max(10_000_000).nullable().default(null),
  shippingTotal: z.number().min(0).max(1_000_000).nullable().default(null),
  courierName: z.string().trim().max(100).default(""),
  customerNote: z.string().trim().max(500).default(""),
  deliveryNote: z.string().trim().max(500).default(""),
  packagingNote: z.string().trim().max(500).default(""),
  staffNote: z.string().trim().max(800).default(""),
  items: z.array(extractedOrderItemRawSchema).max(50).default([]),
  warnings: z.array(z.string().trim().max(240)).max(15).default([]),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
});

export type ExtractedOrderOutputRaw = z.infer<
  typeof extractedOrderOutputRawSchema
>;

export interface NormalizedExtractedOrderItem {
  id: string;
  rawText: string;
  matchedSku: string;
  matchedVariantId: string;
  quantity: number;
  unitPrice: number;
  catalogUnitPrice: number | null;
  hasCustomPrice: boolean;
  confidence: (typeof ORDER_EXTRACT_ITEM_CONFIDENCE)[number];
  reason: string;
}

export interface NormalizedExtractedOrder {
  customerName: string;
  phone: string;
  alternativePhone: string;
  email: string;
  differentShippingRecipient: boolean;
  shippingRecipientName: string;
  shippingPhone: string;
  division: string;
  district: string;
  postalCode: string;
  addressLine: string;
  channel: (typeof ORDER_EXTRACT_CHANNELS)[number];
  refCode: string;
  method: (typeof ORDER_EXTRACT_METHODS)[number];
  advancePaid: number | null;
  discountTotal: number | null;
  shippingTotal: number | null;
  courierName: string;
  customerNote: string;
  deliveryNote: string;
  packagingNote: string;
  staffNote: string;
  items: NormalizedExtractedOrderItem[];
  warnings: string[];
  confidence: "high" | "medium" | "low";
}

export const ORDER_EXTRACT_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    customerName: {
      type: "string",
      description:
        "Ordering customer's full name (cleaned, no emojis or salutations like 'Bhai'/'Sir'). Empty string if unknown.",
    },
    phone: {
      type: "string",
      description:
        "Primary Bangladeshi mobile phone number (11 digits like 017XXXXXXXX or +88017XXXXXXXX). Empty string if unknown.",
    },
    alternativePhone: {
      type: "string",
      description:
        "Secondary / alternative Bangladeshi mobile number for the customer if a second number is given. Empty string if none.",
    },
    email: {
      type: "string",
      description: "Customer email address if visible, else empty string.",
    },
    differentShippingRecipient: {
      type: "boolean",
      description:
        "True only if the order is explicitly being shipped/gifted to a different recipient person/phone than the ordering customer.",
    },
    shippingRecipientName: {
      type: "string",
      description:
        "Recipient's name when differentShippingRecipient is true; otherwise empty string.",
    },
    shippingPhone: {
      type: "string",
      description:
        "Recipient's phone number when differentShippingRecipient is true; otherwise empty string.",
    },
    division: {
      type: "string",
      description:
        "Canonical Bangladesh division in English (Dhaka, Chattogram, Rajshahi, Khulna, Barishal, Sylhet, Rangpur, Mymensingh). Infer from district/area when obvious; empty string if unknown.",
    },
    district: {
      type: "string",
      description:
        "Canonical Bangladesh district in English (e.g. Dhaka, Chattogram, Cumilla, Jashore, Bogura, Cox's Bazar). Infer from city/area when obvious; empty string if unknown.",
    },
    postalCode: {
      type: "string",
      description:
        "4-digit Bangladesh postal code if written in the image or reliably identifiable from the area/thana; empty string if uncertain.",
    },
    addressLine: {
      type: "string",
      description:
        "Street, house/flat, road, block/sector, village, thana/upazila, or landmark delivery address (translated/transliterated cleanly or kept clear if Bengali). Empty string if unknown.",
    },
    channel: {
      type: "string",
      enum: [...ORDER_EXTRACT_CHANNELS],
      description:
        "Sales channel inferred from screenshot UI or text ('whatsapp' for WhatsApp chat, 'facebook' for Messenger/FB page, 'phone' for call note, 'walk_in' for depot/walk-in, etc.). Empty string if unclear.",
    },
    refCode: {
      type: "string",
      description:
        "Web/WhatsApp inquiry reference token if visible (e.g. 'W-7391' from '#W-7391'). Empty string if absent.",
    },
    method: {
      type: "string",
      enum: [...ORDER_EXTRACT_METHODS],
      description:
        "Payment method ('cod', 'bkash', 'nagad', 'rocket', 'bank_transfer', 'cash', 'card', 'credit_terms') if explicitly indicated. Empty string if unclear.",
    },
    advancePaid: {
      type: ["number", "null"],
      description:
        "Advance or prepaid BDT amount already sent (e.g., from a bKash/Nagad screenshot or '500 advance'). Null if none or not mentioned.",
    },
    discountTotal: {
      type: ["number", "null"],
      description:
        "Explicit discount amount in BDT if mentioned. Null if not mentioned.",
    },
    shippingTotal: {
      type: ["number", "null"],
      description:
        "Delivery charge in BDT ONLY if explicitly stated in the image or staff hint. Null if not stated (do NOT guess).",
    },
    courierName: {
      type: "string",
      description:
        "Specific courier partner if mentioned (e.g. 'Steadfast Courier', 'Pathao Courier', 'RedX Logistics', 'Sundarban Courier'). Empty string if not mentioned or only generic 'home delivery'.",
    },
    customerNote: {
      type: "string",
      description:
        "Special product preference or message from the customer. Empty string if none.",
    },
    deliveryNote: {
      type: "string",
      description:
        "Courier/rider delivery timing or call instruction (e.g. 'Call before delivery', 'Deliver after 5 PM'). Empty string if none.",
    },
    packagingNote: {
      type: "string",
      description:
        "Packaging instruction (e.g. 'Extra bubble wrap', 'Gift pack', 'Separate jars'). Empty string if none.",
    },
    staffNote: {
      type: "string",
      description:
        "Internal context useful for staff (e.g. bKash TrxID/sender digits from payment slip, or extra order context). Empty string if none.",
    },
    items: {
      type: "array",
      description:
        "List of ordered product lines matched against the provided catalog.",
      items: {
        type: "object",
        properties: {
          rawText: {
            type: "string",
            description:
              "Exact short phrase from the image/hint describing this line item (e.g. '২ কেজি পাটালি গুড়').",
          },
          matchedSku: {
            type: "string",
            description:
              "Exact SKU from the catalog if matched, or empty string if no catalog item matches.",
          },
          matchedVariantId: {
            type: "string",
            description:
              "Exact variant_id from the catalog if matched, or empty string if no catalog item matches.",
          },
          quantity: {
            type: "integer",
            description:
              "Order quantity (integer >= 1). Note: if catalog variant is already '2kg' and customer asked for '2kg', quantity is 1.",
          },
          quotedUnitPrice: {
            type: ["number", "null"],
            description:
              "Explicit per-unit BDT price ONLY if the image specifies a custom/negotiated unit price different from catalog price; otherwise null.",
          },
          confidence: {
            type: "string",
            enum: [...ORDER_EXTRACT_ITEM_CONFIDENCE],
            description:
              "'high' for exact match, 'medium' when variant/pack type (e.g. Jar vs Foil) is inferred, 'low' when uncertain, 'unmatched' when not in catalog.",
          },
          reason: {
            type: "string",
            description:
              "Short note explaining the match or ambiguity (e.g. 'Assumed 1kg Jar; verify Jar vs Foil').",
          },
        },
        required: [
          "rawText",
          "matchedSku",
          "matchedVariantId",
          "quantity",
          "quotedUnitPrice",
          "confidence",
          "reason",
        ],
      },
    },
    warnings: {
      type: "array",
      description:
        "Concise warnings about missing, illegible, contradictory, or ambiguous details across the pictures.",
      items: { type: "string" },
    },
    confidence: {
      type: "string",
      enum: ["high", "medium", "low"],
      description: "Overall extraction confidence.",
    },
  },
  required: [
    "customerName",
    "phone",
    "alternativePhone",
    "email",
    "differentShippingRecipient",
    "shippingRecipientName",
    "shippingPhone",
    "division",
    "district",
    "postalCode",
    "addressLine",
    "channel",
    "refCode",
    "method",
    "advancePaid",
    "discountTotal",
    "shippingTotal",
    "courierName",
    "customerNote",
    "deliveryNote",
    "packagingNote",
    "staffNote",
    "items",
    "warnings",
    "confidence",
  ],
};

export const GEMINI_ORDER_EXTRACT_SYSTEM_INSTRUCTION = `You are an expert Bangladeshi e-commerce order intake assistant for Gramayon (গ্রামায়ন), an artisanal food brand selling date palm jaggery (খেজুরের গুড় / পাটালি / ঝোলা / নলেন / দানাদার), sugarcane jaggery, honey (মধু), mustard oil (সরিষার তেল), ghee, and pantry combos.

Your job is to inspect messy/unstructured order text (copied WhatsApp/Facebook Messenger threads with timestamps or sender names, forwarded SMS/bKash alerts, voice-note transcripts, comma/newline blobs, Banglish shorthand) and/or order pictures (chat screenshots, payment slips, handwritten notes, address labels), and extract structured order details accurately.

Critical Rules:
1. Languages & Digits: Read English, Bengali (বাংলা), and Banglish seamlessly. Convert Bengali numerals (০১২৩৪৫৬৭৮৯) in phones, quantities, prices, and postal codes into standard ASCII digits (0123456789).
2. Messy Text Parsing: Ignore chat timestamps, emojis, greetings ("Assalamu alaikum", "ভাই"), and filler chatter. Merge multi-message details cleanly (e.g. items in message 1, address in message 2, bKash TrxID in message 3).
3. Phone Numbers: Extract valid 11-digit Bangladeshi mobile numbers (01XXXXXXXXX). Distinguish buyer phone vs gift recipient phone (if ordering for someone else, set differentShippingRecipient = true).
4. Address & Geo: Extract the full street/area address into addressLine, and populate canonical English division and district names (e.g., Chattogram, Cumilla, Jashore, Bogura, Cox's Bazar, Chapai Nawabganj). Only populate postalCode if written or reliably known for the specific thana/area; otherwise "".
5. Catalog Product Matching:
   - Match ordered items ONLY against the provided Catalog list using exact matchedSku and matchedVariantId.
   - Pay close attention to weight/size variants! Example: if customer says "2kg Patali" and there is a "2kg" variant, quantity = 1 of that 2kg variant. If only a "1kg" variant exists, quantity = 2 of the 1kg variant.
   - Pay attention to packaging type (Jar vs Foil vs Bottle vs Box). If customer didn't specify Jar vs Foil, pick the closest match, set confidence = "medium", and note the ambiguity in reason & warnings.
   - If an item cannot be matched to any catalog SKU, leave matchedSku = "", matchedVariantId = "", and confidence = "unmatched".
6. Financials:
   - Only set shippingTotal if explicitly stated in the text/picture; otherwise null.
   - If a bKash/Nagad payment screenshot, SMS alert, or advance payment message is included, set method accordingly, set advancePaid to the paid BDT amount, and record any visible TrxID / sender last-4 digits in staffNote.
   - Only set quotedUnitPrice if a custom per-unit price is explicitly agreed that differs from catalog price; otherwise null.
7. Never fabricate missing fields. Use empty string "" or null when data is absent, and add a short warning if critical info (like phone or address) is missing or hard to read.`;

/**
 * Verifies decoded image bytes match the declared raster image MIME type
 * (JPEG, PNG, GIF, or WebP) to prevent disguised or malformed uploads.
 */
export function hasValidOrderImageMagicBytes(
  base64Data: string,
  mimeType: AllowedOrderImageMimeType
): boolean {
  const cleaned = base64Data.replace(/\s+/g, "");
  if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return false;
  }

  let bytes: Uint8Array;
  try {
    const buf = Buffer.from(cleaned, "base64");
    if (buf.length < 12 || buf.length > MAX_ORDER_EXTRACT_IMAGE_BYTES) {
      return false;
    }
    bytes = new Uint8Array(buf);
  } catch {
    return false;
  }

  if (mimeType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/gif") {
    const sig = String.fromCharCode(
      bytes[0],
      bytes[1],
      bytes[2],
      bytes[3],
      bytes[4],
      bytes[5]
    );
    return sig === "GIF87a" || sig === "GIF89a";
  }
  if (mimeType === "image/webp") {
    const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    return riff === "RIFF" && webp === "WEBP";
  }
  return false;
}

/**
 * Converts Bengali digits (০-৯) in a string to ASCII digits (0-9).
 */
export function normalizeBengaliDigits(input: string): string {
  const map: Record<string, string> = {
    "০": "0",
    "১": "1",
    "২": "2",
    "৩": "3",
    "৪": "4",
    "৫": "5",
    "৬": "6",
    "৭": "7",
    "৮": "8",
    "৯": "9",
  };
  return input.replace(/[০-৯]/g, (d) => map[d] ?? d);
}

function cleanExtractedPhone(raw: string): string {
  const ascii = normalizeBengaliDigits(raw || "").trim();
  if (!ascii) return "";
  const parsed = parseBdPhone(ascii);
  return parsed.isValid ? parsed.local : "";
}

function extractCleanRefCode(raw: string): string {
  const trimmed = normalizeBengaliDigits(raw || "").trim();
  if (!trimmed) return "";
  const match = trimmed.match(/#?(W-[A-Za-z0-9]{3,16})/i);
  return match ? match[1].toUpperCase() : "";
}

function normalizeExtractedCourier(raw: string): string {
  const sanitized = sanitizeCourierName(raw);
  if (!sanitized) return "";
  const lower = sanitized.toLowerCase();
  const preset = BANGLADESH_COURIERS.find(
    (c) =>
      c.toLowerCase() === lower ||
      c.toLowerCase().replace(/\s+(courier|logistics)$/i, "") ===
        lower.replace(/\s+(courier|logistics)$/i, "")
  );
  return preset || sanitized;
}

export function buildOrderExtractPrompt(params: {
  catalogProducts: CatalogProduct[];
  imageCount: number;
  messyText?: string;
  hint?: string;
}): string {
  const catalogLines = params.catalogProducts.map((p) => {
    const parts = [
      `sku="${p.sku}"`,
      `variant_id="${p.variant_id || ""}"`,
      `name="${p.product_name}"`,
      p.product_name_bn ? `name_bn="${p.product_name_bn}"` : null,
      `variant="${p.variant_name}"`,
      p.variant_name_bn ? `variant_bn="${p.variant_name_bn}"` : null,
      p.pack_type ? `pack="${p.pack_type}"` : null,
      p.weight_grams ? `weight_g=${p.weight_grams}` : null,
      `price=${p.unit_price}`,
      p.is_combo ? `combo=true` : null,
    ].filter(Boolean);
    return `- ${parts.join(" | ")}`;
  });

  const cleanMessyText = params.messyText?.trim() || "";
  const cleanHint = params.hint?.trim() || "";

  const lead =
    params.imageCount > 0 && cleanMessyText
      ? `Extract and merge the order details from the messy order text below and the ${params.imageCount} attached picture(s).`
      : params.imageCount > 0
        ? `Extract the order details from the ${params.imageCount} attached picture(s).`
        : "Extract the order details from the messy/unstructured order text below.";

  const sections = [
    lead,
    cleanMessyText
      ? `Messy / Unstructured Order Text:\n${cleanMessyText}`
      : null,
    cleanHint ? `Additional staff hint/context:\n${cleanHint}` : null,
    catalogLines.length > 0
      ? `Product Catalog (${catalogLines.length} active variants):\n${catalogLines.join("\n")}`
      : "Product Catalog: (empty — mark all items as unmatched)",
    "Return strictly valid JSON matching the required schema.",
  ].filter(Boolean);

  return sections.join("\n\n");
}

/**
 * Normalizes Gemini's raw JSON extraction against phone validation, courier presets,
 * postal code formatting, and the authoritative server product catalog.
 */
export function normalizeExtractedOrder(
  raw: ExtractedOrderOutputRaw,
  catalogProducts: CatalogProduct[]
): NormalizedExtractedOrder {
  const byVariantId = new Map<string, CatalogProduct>();
  const bySkuLower = new Map<string, CatalogProduct>();

  for (const prod of catalogProducts) {
    if (prod.variant_id) byVariantId.set(prod.variant_id.trim(), prod);
    if (prod.sku) bySkuLower.set(prod.sku.trim().toLowerCase(), prod);
  }

  const primaryPhone = cleanExtractedPhone(raw.phone);
  let altPhone = cleanExtractedPhone(raw.alternativePhone);
  if (altPhone && primaryPhone && altPhone === primaryPhone) {
    altPhone = "";
  }

  const shipPhone = cleanExtractedPhone(raw.shippingPhone);
  const shipRecipient = (raw.shippingRecipientName || "").trim();
  const isDiffRecipient = Boolean(
    raw.differentShippingRecipient &&
      (shipRecipient || (shipPhone && shipPhone !== primaryPhone))
  );

  const postalCode = extractFourDigitBdZip(
    normalizeBengaliDigits(raw.postalCode || "")
  );

  const normalizedItems: NormalizedExtractedOrderItem[] = raw.items
    .filter((item) => item.rawText || item.matchedSku || item.matchedVariantId)
    .map((item, idx) => {
      const matched =
        (item.matchedVariantId
          ? byVariantId.get(item.matchedVariantId.trim())
          : undefined) ||
        (item.matchedSku
          ? bySkuLower.get(item.matchedSku.trim().toLowerCase())
          : undefined);

      const quantity = Math.max(1, Math.round(Number(item.quantity) || 1));

      if (!matched) {
        return {
          id: `ai-item-${idx}`,
          rawText: item.rawText.trim() || item.matchedSku || "Unmatched item",
          matchedSku: "",
          matchedVariantId: "",
          quantity,
          unitPrice:
            item.quotedUnitPrice !== null && item.quotedUnitPrice >= 0
              ? Math.round(item.quotedUnitPrice)
              : 0,
          catalogUnitPrice: null,
          hasCustomPrice: false,
          confidence: "unmatched" as const,
          reason:
            item.reason.trim() ||
            "No exact catalog SKU matched; select a product manually or remove.",
        };
      }

      const catalogPrice = Math.max(0, Number(matched.unit_price) || 0);
      const hasCustomPrice =
        item.quotedUnitPrice !== null &&
        Number.isFinite(item.quotedUnitPrice) &&
        Math.round(item.quotedUnitPrice) !== Math.round(catalogPrice);

      const resolvedUnitPrice = hasCustomPrice
        ? Math.max(0, Math.round(item.quotedUnitPrice as number))
        : catalogPrice;

      return {
        id: `ai-item-${idx}`,
        rawText:
          item.rawText.trim() ||
          `${matched.product_name} (${matched.variant_name})`,
        matchedSku: matched.sku,
        matchedVariantId: matched.variant_id || "",
        quantity,
        unitPrice: resolvedUnitPrice,
        catalogUnitPrice: catalogPrice,
        hasCustomPrice,
        confidence:
          item.confidence === "unmatched" ? "medium" : item.confidence,
        reason: item.reason.trim(),
      };
    });

  const warnings = Array.from(
    new Set(
      raw.warnings
        .map((w) => w.trim())
        .filter(Boolean)
    )
  );

  if (raw.phone.trim() && !primaryPhone) {
    warnings.push(
      `Extracted phone "${raw.phone.trim()}" did not match a valid 11-digit BD number — please verify.`
    );
  }

  return {
    customerName: raw.customerName.trim(),
    phone: primaryPhone,
    alternativePhone: altPhone,
    email: raw.email.trim(),
    differentShippingRecipient: isDiffRecipient,
    shippingRecipientName: isDiffRecipient ? shipRecipient : "",
    shippingPhone: isDiffRecipient ? shipPhone : "",
    division: raw.division.trim(),
    district: raw.district.trim(),
    postalCode,
    addressLine: raw.addressLine.trim(),
    channel: raw.channel,
    refCode: extractCleanRefCode(raw.refCode),
    method: raw.method,
    advancePaid:
      raw.advancePaid !== null && Number.isFinite(raw.advancePaid)
        ? Math.max(0, Math.round(raw.advancePaid))
        : null,
    discountTotal:
      raw.discountTotal !== null && Number.isFinite(raw.discountTotal)
        ? Math.max(0, Math.round(raw.discountTotal))
        : null,
    shippingTotal:
      raw.shippingTotal !== null && Number.isFinite(raw.shippingTotal)
        ? Math.max(0, Math.round(raw.shippingTotal))
        : null,
    courierName: normalizeExtractedCourier(raw.courierName),
    customerNote: raw.customerNote.trim(),
    deliveryNote: raw.deliveryNote.trim(),
    packagingNote: raw.packagingNote.trim(),
    staffNote: raw.staffNote.trim(),
    items: normalizedItems,
    warnings,
    confidence: raw.confidence,
  };
}
