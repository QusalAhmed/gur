import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { CatalogProduct } from "@/types/order";
import {
  buildOrderExtractPrompt,
  hasValidOrderImageMagicBytes,
  normalizeBengaliDigits,
  normalizeExtractedOrder,
} from "@/lib/gemini/order-extract";

const {
  mockAssertStaffRole,
  mockGetCatalogProductsAction,
  mockInteractionsCreate,
  mockClientCtor,
} = vi.hoisted(() => ({
  mockAssertStaffRole: vi.fn(),
  mockGetCatalogProductsAction: vi.fn(),
  mockInteractionsCreate: vi.fn(),
  mockClientCtor: vi.fn(),
}));

vi.mock("@/lib/admin-guard", () => ({
  assertStaffRole: mockAssertStaffRole,
}));

vi.mock("@/actions/orders", () => ({
  getCatalogProductsAction: mockGetCatalogProductsAction,
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    constructor(opts: unknown) {
      mockClientCtor(opts);
    }
    interactions = {
      create: mockInteractionsCreate,
    };
  },
}));

import { extractOrderFromPicturesAction } from "@/actions/ai-order";

const SAMPLE_CATALOG: CatalogProduct[] = [
  {
    variant_id: "var-patali-1kg",
    product_id: "prod-patali",
    sku: "PATALI-1KG-JAR",
    product_name: "Khejurer Patali Gur",
    product_name_bn: "খেজুরের পাটালি গুড়",
    variant_name: "1kg Jar",
    variant_name_bn: "১ কেজি জার",
    category: "Date Palm Jaggery",
    unit_price: 550,
    stock: "In stock",
    pack_type: "jar",
    weight_grams: 1000,
    image: "/images/patali.jpg",
  },
  {
    variant_id: "var-jhola-1kg",
    product_id: "prod-jhola",
    sku: "JHOLA-1KG-BOTTLE",
    product_name: "Jhola Gur",
    product_name_bn: "ঝোলা গুড়",
    variant_name: "1kg Bottle",
    variant_name_bn: "১ কেজি বোতল",
    category: "Liquid Jaggery",
    unit_price: 520,
    stock: "In stock",
    pack_type: "bottle",
    weight_grams: 1000,
    image: "/images/jhola.jpg",
  },
];

// Valid minimal 1x1 PNG & JPEG headers (>= 12 bytes)
const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52,
]).toString("base64");

const VALID_JPEG_BASE64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48,
]).toString("base64");

describe("Gemini order extract helpers", () => {
  it("converts Bengali digits to ASCII digits", () => {
    expect(normalizeBengaliDigits("০১৭১১-২২৩৩৪৪")).toBe("01711-223344");
    expect(normalizeBengaliDigits("Zip ১২১৫")).toBe("Zip 1215");
  });

  it("validates image magic bytes and rejects mismatched MIME types", () => {
    expect(hasValidOrderImageMagicBytes(VALID_PNG_BASE64, "image/png")).toBe(true);
    expect(hasValidOrderImageMagicBytes(VALID_JPEG_BASE64, "image/jpeg")).toBe(true);
    expect(hasValidOrderImageMagicBytes(VALID_PNG_BASE64, "image/jpeg")).toBe(false);

    const fakeScriptBase64 = Buffer.from("<script>alert(1)</script>").toString("base64");
    expect(hasValidOrderImageMagicBytes(fakeScriptBase64, "image/png")).toBe(false);
  });

  it("builds prompt including catalog EN/BN names, messy text, and optional staff hint", () => {
    const prompt = buildOrderExtractPrompt({
      catalogProducts: SAMPLE_CATALOG,
      imageCount: 2,
      messyText: "Rahim 01711000011 Mirpur 10 Dhaka 2kg patali",
      hint: "Customer wants delivery after 5 PM",
    });

    expect(prompt).toContain("2 attached picture(s)");
    expect(prompt).toContain("Messy / Unstructured Order Text:");
    expect(prompt).toContain("Rahim 01711000011 Mirpur 10 Dhaka 2kg patali");
    expect(prompt).toContain("Customer wants delivery after 5 PM");
    expect(prompt).toContain('sku="PATALI-1KG-JAR"');
    expect(prompt).toContain('name_bn="খেজুরের পাটালি গুড়"');
  });

  it("builds text-only prompt cleanly when no pictures are attached", () => {
    const prompt = buildOrderExtractPrompt({
      catalogProducts: SAMPLE_CATALOG,
      imageCount: 0,
      messyText: "1 jhola gur Cumilla 01812345678",
    });

    expect(prompt).toContain("messy/unstructured order text below");
    expect(prompt).not.toContain("attached picture(s)");
    expect(prompt).toContain("1 jhola gur Cumilla 01812345678");
  });

  it("normalizes phones, courier names, ref codes, and reconciles catalog items", () => {
    const normalized = normalizeExtractedOrder(
      {
        customerName: "Rahim Uddin",
        phone: "+880১৭১১-০০০০১১",
        alternativePhone: "01711000011",
        email: "",
        differentShippingRecipient: false,
        shippingRecipientName: "",
        shippingPhone: "",
        division: "Dhaka",
        district: "Dhaka",
        postalCode: "১২১৫",
        addressLine: "House 14, Road 6, Dhanmondi",
        channel: "whatsapp",
        refCode: "#w-7391",
        method: "bkash",
        advancePaid: 500,
        discountTotal: null,
        shippingTotal: 80,
        courierName: "home delivery",
        customerNote: "Fresh batch please",
        deliveryNote: "Call before arrival",
        packagingNote: "",
        staffNote: "TrxID: 9AB123",
        items: [
          {
            rawText: "২ জার পাটালি",
            matchedSku: "PATALI-1KG-JAR",
            matchedVariantId: "var-patali-1kg",
            quantity: 2,
            quotedUnitPrice: null,
            confidence: "high",
            reason: "Matched 1kg Jar",
          },
          {
            rawText: "1 jar wildflower honey",
            matchedSku: "NON-EXISTENT-SKU",
            matchedVariantId: "",
            quantity: 1,
            quotedUnitPrice: 800,
            confidence: "medium",
            reason: "Guessed SKU",
          },
        ],
        warnings: [],
        confidence: "high",
      },
      SAMPLE_CATALOG
    );

    expect(normalized.phone).toBe("01711000011");
    expect(normalized.alternativePhone).toBe("");
    expect(normalized.postalCode).toBe("1215");
    expect(normalized.refCode).toBe("W-7391");
    expect(normalized.courierName).toBe("");
    expect(normalized.items).toHaveLength(2);
    expect(normalized.items[0]).toMatchObject({
      matchedSku: "PATALI-1KG-JAR",
      matchedVariantId: "var-patali-1kg",
      quantity: 2,
      unitPrice: 550,
      catalogUnitPrice: 550,
      hasCustomPrice: false,
      confidence: "high",
    });
    expect(normalized.items[1]).toMatchObject({
      rawText: "1 jar wildflower honey",
      matchedSku: "",
      matchedVariantId: "",
      confidence: "unmatched",
    });
  });
});

describe("extractOrderFromPicturesAction", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGoogleKey = process.env.GOOGLE_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertStaffRole.mockResolvedValue({
      user: { id: "admin-root", email: "owner@gramayon.com", name: "Owner" },
      role: "owner",
    });
    mockGetCatalogProductsAction.mockResolvedValue(SAMPLE_CATALOG);
    process.env.GEMINI_API_KEY = "test-gemini-key";
    delete process.env.GOOGLE_API_KEY;
  });

  afterEach(() => {
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    if (originalGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = originalGoogleKey;
  });

  it("enforces staff role authorization", async () => {
    mockAssertStaffRole.mockRejectedValueOnce(
      new Error("FORBIDDEN: You do not have permission for this action")
    );

    const res = await extractOrderFromPicturesAction({
      images: [{ data: VALID_PNG_BASE64, mimeType: "image/png" }],
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain("FORBIDDEN");
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it("returns MISSING_API_KEY when GEMINI_API_KEY is absent", async () => {
    delete process.env.GEMINI_API_KEY;

    const res = await extractOrderFromPicturesAction({
      images: [{ data: VALID_PNG_BASE64, mimeType: "image/png" }],
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("MISSING_API_KEY");
  });

  it("rejects images whose magic bytes do not match declared MIME type", async () => {
    const res = await extractOrderFromPicturesAction({
      images: [{ data: VALID_PNG_BASE64, mimeType: "image/jpeg" }],
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("VALIDATION_ERROR");
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it("calls gemini-4-hydrogen via v1beta with store:false and returns normalized order", async () => {
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        customerName: "Karim Mia",
        phone: "01812345678",
        alternativePhone: "",
        email: "",
        differentShippingRecipient: false,
        shippingRecipientName: "",
        shippingPhone: "",
        division: "Chattogram",
        district: "Cumilla",
        postalCode: "3500",
        addressLine: "Kandirpar, Cumilla",
        channel: "facebook",
        refCode: "",
        method: "cod",
        advancePaid: null,
        discountTotal: null,
        shippingTotal: 130,
        courierName: "Steadfast",
        customerNote: "",
        deliveryNote: "",
        packagingNote: "",
        staffNote: "",
        items: [
          {
            rawText: "1 bottle jhola gur",
            matchedSku: "JHOLA-1KG-BOTTLE",
            matchedVariantId: "var-jhola-1kg",
            quantity: 1,
            quotedUnitPrice: null,
            confidence: "high",
            reason: "Exact match",
          },
        ],
        warnings: [],
        confidence: "high",
      }),
      usage: { total_tokens: 412 },
    });

    const res = await extractOrderFromPicturesAction({
      images: [
        { data: VALID_PNG_BASE64, mimeType: "image/png" },
        { data: VALID_JPEG_BASE64, mimeType: "image/jpeg" },
      ],
      hint: "Messenger order",
    });

    expect(mockClientCtor).toHaveBeenCalledWith({
      apiKey: "test-gemini-key",
      apiVersion: "v1beta",
    });
    expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);
    const callArg = mockInteractionsCreate.mock.calls[0]?.[0];
    expect(callArg.model).toBe("gemini-4-hydrogen");
    expect(callArg.store).toBe(false);
    expect(callArg.input).toHaveLength(3);

    expect(res.success).toBe(true);
    expect(res.model).toBe("gemini-4-hydrogen");
    expect(res.totalTokens).toBe(412);
    expect(res.data?.customerName).toBe("Karim Mia");
    expect(res.data?.courierName).toBe("Steadfast Courier");
    expect(res.data?.items[0]?.unitPrice).toBe(520);
  });

  it("falls back to gemini-3.5-flash-lite on 503 error", async () => {
    const busyErr = Object.assign(new Error("503 busy"), { statusCode: 503 });
    mockInteractionsCreate.mockRejectedValueOnce(busyErr).mockResolvedValueOnce({
      output_text: JSON.stringify({
        customerName: "Salma Begum",
        phone: "01911223344",
        alternativePhone: "",
        email: "",
        differentShippingRecipient: false,
        shippingRecipientName: "",
        shippingPhone: "",
        division: "Dhaka",
        district: "Dhaka",
        postalCode: "",
        addressLine: "Mirpur 10",
        channel: "whatsapp",
        refCode: "",
        method: "cod",
        advancePaid: null,
        discountTotal: null,
        shippingTotal: null,
        courierName: "",
        customerNote: "",
        deliveryNote: "",
        packagingNote: "",
        staffNote: "",
        items: [],
        warnings: [],
        confidence: "medium",
      }),
    });

    const res = await extractOrderFromPicturesAction({
      images: [{ data: VALID_PNG_BASE64, mimeType: "image/png" }],
    });

    expect(mockInteractionsCreate).toHaveBeenCalledTimes(2);
    expect(mockInteractionsCreate.mock.calls[0]?.[0].model).toBe(
      "gemini-4-hydrogen"
    );
    expect(mockInteractionsCreate.mock.calls[1]?.[0].model).toBe(
      "gemini-3.5-flash-lite"
    );
    expect(res.success).toBe(true);
    expect(res.model).toBe("gemini-3.5-flash-lite");
  });

  it("rejects empty submissions with neither messy text nor pictures", async () => {
    const res = await extractOrderFromPicturesAction({
      images: [],
      messyText: "  ",
      hint: "",
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("VALIDATION_ERROR");
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it("extracts order from messy text alone using default v1 Interactions client and gemini-4-hydrogen", async () => {
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        customerName: "Tariq Hasan",
        phone: "01711998877",
        alternativePhone: "",
        email: "",
        differentShippingRecipient: false,
        shippingRecipientName: "",
        shippingPhone: "",
        division: "Dhaka",
        district: "Dhaka",
        postalCode: "1216",
        addressLine: "Section 10, Mirpur, Dhaka",
        channel: "whatsapp",
        refCode: "",
        method: "bkash",
        advancePaid: 500,
        discountTotal: null,
        shippingTotal: 80,
        courierName: "",
        customerNote: "",
        deliveryNote: "Deliver after 4 PM",
        packagingNote: "",
        staffNote: "TrxID 9AB123",
        items: [
          {
            rawText: "2kg patali jar",
            matchedSku: "PATALI-1KG-JAR",
            matchedVariantId: "var-patali-1kg",
            quantity: 2,
            quotedUnitPrice: null,
            confidence: "high",
            reason: "Matched 1kg jar x2",
          },
        ],
        warnings: [],
        confidence: "high",
      }),
      usage: { total_tokens: 280 },
    });

    const res = await extractOrderFromPicturesAction({
      messyText:
        "Tariq Hasan 01711998877, Mirpur 10 Dhaka-1216, 2kg patali jar, 500 bkash advance TrxID 9AB123, deliver after 4pm",
    });

    expect(mockClientCtor).toHaveBeenCalledWith({
      apiKey: "test-gemini-key",
    });
    expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);
    const callArg = mockInteractionsCreate.mock.calls[0]?.[0];
    expect(callArg.model).toBe("gemini-4-hydrogen");
    expect(callArg.store).toBe(false);
    expect(typeof callArg.input).toBe("string");
    expect(callArg.input).toContain("Tariq Hasan 01711998877");

    expect(res.success).toBe(true);
    expect(res.data?.customerName).toBe("Tariq Hasan");
    expect(res.data?.advancePaid).toBe(500);
    expect(res.data?.items[0]?.quantity).toBe(2);
  });
});
