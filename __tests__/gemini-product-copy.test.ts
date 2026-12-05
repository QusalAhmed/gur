import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildProductCopyPrompt,
  generatedProductCopySchema,
  isAllowedProductImageUrl,
  mergeGeneratedProductCopy,
  sanitizeGeneratedSlug,
  type GeneratedProductCopy,
  type ProductFormTextFields,
} from "@/lib/gemini/product-copy";

const { mockAssertStaffRole, mockInteractionsCreate, mockClientOptions } =
  vi.hoisted(() => ({
    mockAssertStaffRole: vi.fn(),
    mockInteractionsCreate: vi.fn(),
    mockClientOptions: [] as Array<Record<string, unknown>>,
  }));

vi.mock("@/lib/admin-guard", () => ({
  assertStaffRole: mockAssertStaffRole,
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    constructor(options: Record<string, unknown>) {
      mockClientOptions.push(options);
    }
    interactions = {
      create: mockInteractionsCreate,
    };
  },
}));

import { generateProductCopyAction } from "@/actions/ai-product";

const SAMPLE_GENERATED: GeneratedProductCopy = {
  name: "Pure Patali Date Palm Jaggery",
  nameBn: "খাঁটি পাটালি খেজুরের গুড়",
  slug: "pure-patali-date-palm-jaggery",
  summary: "Traditional winter-harvested Patali gur from Jessore with rich caramel aroma.",
  summaryBn: "যশোরের ঐতিহ্যবাহী শীতকালীন খাঁটি খেজুরের পাটালি গুড়।",
  description:
    "Slow-boiled from fresh morning date palm sap in small earthen batches.\n\n- 100% pure sap\n- No added sugar or chemicals",
  descriptionBn:
    "তাজা খেজুরের রস থেকে মাটির চুলায় ধীরে ধীরে জ্বাল দিয়ে তৈরি খাঁটি পাটালি গুড়।",
  grade: "First-Boil Artisanal",
  origin: "Jessore, Bangladesh",
  ingredients: "100% Pure Date Palm Sap",
  storageInstructions: "Store in an airtight container in a cool, dry place.",
  shelfLifeDays: 180,
  seoTitle: "Pure Patali Date Palm Jaggery | Artisanal Khejur Gur",
  seoDescription:
    "Buy 100% pure winter-harvested Patali date palm jaggery from Jessore. Naturally rich aroma, zero added sugar, delivered nationwide.",
  imageAltText: "Traditional golden brown Patali date palm jaggery blocks",
  imageAltTextBn: "ঐতিহ্যবাহী খাঁটি খেজুরের পাটালি গুড়ের ছবি",
};

describe("Gemini product copy helpers", () => {
  it("sanitizes generated slugs into lowercase ASCII hyphenated strings", () => {
    expect(sanitizeGeneratedSlug("Pure Patali Gur! (1kg)")).toBe(
      "pure-patali-gur-1kg"
    );
    expect(sanitizeGeneratedSlug("   ---  ", "Jhola Khejur Gur")).toBe(
      "jhola-khejur-gur"
    );
    expect(sanitizeGeneratedSlug("খাঁটি গুড়", "Pure Jaggery")).toBe(
      "pure-jaggery"
    );
  });

  it("enforces HTTPS allowlist for multimodal product image URLs (SSRF guard)", () => {
    const env = {
      NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT: "https://ik.imagekit.io/gramayon",
      NEXT_PUBLIC_SUPABASE_URL: "https://abcd1234.supabase.co",
      NEXT_PUBLIC_SITE_URL: "https://gramayon.com",
    };

    expect(
      isAllowedProductImageUrl("https://ik.imagekit.io/gramayon/gur.webp", env)
    ).toBe(true);
    expect(
      isAllowedProductImageUrl(
        "https://abcd1234.supabase.co/storage/v1/object/public/products/a.jpg",
        env
      )
    ).toBe(true);
    expect(
      isAllowedProductImageUrl("https://gramayon.com/images/patali.png", env)
    ).toBe(true);

    // Blocked origins
    expect(
      isAllowedProductImageUrl("http://ik.imagekit.io/gramayon/gur.webp", env)
    ).toBe(false);
    expect(
      isAllowedProductImageUrl("https://169.254.169.254/latest/meta-data", env)
    ).toBe(false);
    expect(
      isAllowedProductImageUrl("https://localhost:3000/secret.png", env)
    ).toBe(false);
    expect(
      isAllowedProductImageUrl("https://user:pass@ik.imagekit.io/a.jpg", env)
    ).toBe(false);
    expect(
      isAllowedProductImageUrl("https://evil.example.com/payload.jpg", env)
    ).toBe(false);
  });

  it("builds distinct prompts per mode and image attachment status", () => {
    const fullPrompt = buildProductCopyPrompt(
      {
        mode: "full",
        name: "Jhola Gur",
        nameBn: "",
        categoryName: "Molasses",
        summary: "",
        summaryBn: "",
        description: "",
        descriptionBn: "",
        grade: "",
        origin: "",
        ingredients: "",
        storageInstructions: "",
        shelfLifeDays: "",
        merchantNotes: "Winter harvest",
        storeName: "Gramayon",
        imageUrl: "",
      },
      true
    );
    expect(fullPrompt).toContain("Full Product Listing Generation");
    expect(fullPrompt).toContain("Primary Product Image Attached: Yes");
    expect(fullPrompt).toContain("Winter harvest");

    const translatePrompt = buildProductCopyPrompt(
      {
        mode: "translate",
        name: "Jhola Gur",
        nameBn: "",
        categoryName: "",
        summary: "",
        summaryBn: "",
        description: "",
        descriptionBn: "",
        grade: "",
        origin: "",
        ingredients: "",
        storageInstructions: "",
        shelfLifeDays: "",
        merchantNotes: "",
        storeName: "Gramayon",
        imageUrl: "",
      },
      false
    );
    expect(translatePrompt).toContain("Translate & Localize");
    expect(translatePrompt).toContain("Primary Product Image Attached: No");
  });

  it("merges generated fields respecting onlyFillEmpty and isSlugManual", () => {
    const existing: ProductFormTextFields = {
      name: "Existing Patali",
      nameBn: "",
      slug: "custom-slug",
      summary: "Existing summary",
      summaryBn: "",
      description: "",
      descriptionBn: "",
      grade: "",
      origin: "Faridpur",
      ingredients: "",
      storageInstructions: "",
      shelfLifeDays: "",
      seoTitle: "",
      seoDescription: "",
      primaryImageAltText: "",
      primaryImageAltTextBn: "",
    };

    const fillEmptyOnly = mergeGeneratedProductCopy(existing, SAMPLE_GENERATED, {
      onlyFillEmpty: true,
      isSlugManual: true,
    });

    expect(fillEmptyOnly.name).toBe("Existing Patali");
    expect(fillEmptyOnly.summary).toBe("Existing summary");
    expect(fillEmptyOnly.origin).toBe("Faridpur");
    expect(fillEmptyOnly.slug).toBe("custom-slug");
    expect(fillEmptyOnly.nameBn).toBe(SAMPLE_GENERATED.nameBn);
    expect(fillEmptyOnly.description).toBe(SAMPLE_GENERATED.description);
    expect(fillEmptyOnly.shelfLifeDays).toBe(180);
    expect(fillEmptyOnly.primaryImageAltText).toBe(SAMPLE_GENERATED.imageAltText);

    const overwriteAutoSlug = mergeGeneratedProductCopy(existing, SAMPLE_GENERATED, {
      onlyFillEmpty: false,
      isSlugManual: false,
    });
    expect(overwriteAutoSlug.name).toBe(SAMPLE_GENERATED.name);
    expect(overwriteAutoSlug.slug).toBe(SAMPLE_GENERATED.slug);
    expect(overwriteAutoSlug.origin).toBe(SAMPLE_GENERATED.origin);
  });

  it("validates generated product copy with zod schema", () => {
    expect(generatedProductCopySchema.parse(SAMPLE_GENERATED)).toEqual(
      SAMPLE_GENERATED
    );
  });
});

describe("generateProductCopyAction", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGoogleKey = process.env.GOOGLE_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    mockClientOptions.length = 0;
    mockAssertStaffRole.mockResolvedValue({
      user: { id: "admin-root", email: "owner@gramayon.com", name: "Owner" },
      role: "owner",
    });
    process.env.GEMINI_API_KEY = "test-gemini-key";
    delete process.env.GOOGLE_API_KEY;
  });

  afterEach(() => {
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    if (originalGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = originalGoogleKey;
  });

  it("enforces staff authorization via assertStaffRole", async () => {
    mockAssertStaffRole.mockRejectedValueOnce(
      new Error("FORBIDDEN: You do not have permission for this action")
    );

    const res = await generateProductCopyAction({
      mode: "full",
      name: "Patali Gur",
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain("FORBIDDEN");
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it("returns MISSING_API_KEY when GEMINI_API_KEY is not configured", async () => {
    delete process.env.GEMINI_API_KEY;

    const res = await generateProductCopyAction({
      mode: "full",
      name: "Patali Gur",
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("MISSING_API_KEY");
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it("returns VALIDATION_ERROR when no product details or image are provided", async () => {
    const res = await generateProductCopyAction({
      mode: "full",
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("VALIDATION_ERROR");
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it("calls Gemini Interactions API with gemini-4-hydrogen and structured JSON schema", async () => {
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify(SAMPLE_GENERATED),
      usage: { total_tokens: 412 },
    });

    const res = await generateProductCopyAction({
      mode: "full",
      name: "Pure Patali Date Palm Jaggery",
      merchantNotes: "Winter harvest from Jessore",
    });

    expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);
    const callArg = mockInteractionsCreate.mock.calls[0]?.[0];
    expect(callArg.model).toBe("gemini-4-hydrogen");
    expect(callArg.store).toBe(false);
    expect(callArg.response_format).toMatchObject({
      type: "text",
      mime_type: "application/json",
    });

    expect(res).toEqual({
      success: true,
      data: SAMPLE_GENERATED,
      model: "gemini-4-hydrogen",
      usedImage: false,
      totalTokens: 412,
    });
  });

  it("handles malformed JSON from Gemini gracefully", async () => {
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: "not-valid-json",
    });

    const res = await generateProductCopyAction({
      mode: "seo",
      name: "Patali Gur",
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("GENERATION_FAILED");
  });

  it("uses v1beta API version when a primary product image is attached", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(Uint8Array.from([1, 2, 3, 4]), {
        status: 200,
        headers: { "content-type": "image/jpeg", "content-length": "4" },
      })
    );
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify(SAMPLE_GENERATED),
      usage: { total_tokens: 520 },
    });

    const res = await generateProductCopyAction({
      mode: "seo",
      name: "Patali Gur",
      imageUrl: "https://ik.imagekit.io/gramayon/patali.jpg",
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(mockClientOptions[0]?.apiVersion).toBe("v1beta");
    const callArg = mockInteractionsCreate.mock.calls[0]?.[0];
    expect(Array.isArray(callArg.input)).toBe(true);
    expect(callArg.input[1]).toMatchObject({
      type: "image",
      mime_type: "image/jpeg",
    });
    expect(res.success).toBe(true);
    expect(res.usedImage).toBe(true);
    fetchSpy.mockRestore();
  });

  it("falls back to gemini-3.5-flash-lite on 429 rate limit and reports RATE_LIMITED if fallback also hits 429", async () => {
    const rateLimitErr = Object.assign(new Error("Too many requests"), {
      statusCode: 429,
    });
    mockInteractionsCreate
      .mockRejectedValueOnce(rateLimitErr)
      .mockResolvedValueOnce({
        output_text: JSON.stringify(SAMPLE_GENERATED),
        usage: { total_tokens: 300 },
      });

    const recovered = await generateProductCopyAction({
      mode: "full",
      name: "Patali Gur",
    });

    expect(mockInteractionsCreate).toHaveBeenCalledTimes(2);
    expect(mockInteractionsCreate.mock.calls[0]?.[0].model).toBe(
      "gemini-4-hydrogen"
    );
    expect(mockInteractionsCreate.mock.calls[1]?.[0].model).toBe(
      "gemini-3.5-flash-lite"
    );
    expect(recovered.success).toBe(true);
    expect(recovered.model).toBe("gemini-3.5-flash-lite");

    mockInteractionsCreate
      .mockRejectedValueOnce(rateLimitErr)
      .mockRejectedValueOnce(rateLimitErr);

    const exhausted = await generateProductCopyAction({
      mode: "full",
      name: "Patali Gur",
    });

    expect(exhausted.success).toBe(false);
    expect(exhausted.code).toBe("RATE_LIMITED");
  });

  it("falls back to gemini-3.5-flash-lite on 503 high demand and reports SERVICE_UNAVAILABLE if fallback also returns 503", async () => {
    const busyErr = Object.assign(new Error("503 high demand"), {
      statusCode: 503,
    });
    mockInteractionsCreate
      .mockRejectedValueOnce(busyErr)
      .mockResolvedValueOnce({
        output_text: JSON.stringify(SAMPLE_GENERATED),
        usage: { total_tokens: 280 },
      });

    const recovered = await generateProductCopyAction({
      mode: "seo",
      name: "Patali Gur",
    });

    expect(recovered.success).toBe(true);
    expect(recovered.model).toBe("gemini-3.5-flash-lite");

    mockInteractionsCreate
      .mockRejectedValueOnce(busyErr)
      .mockRejectedValueOnce(busyErr);

    const unavailable = await generateProductCopyAction({
      mode: "seo",
      name: "Patali Gur",
    });

    expect(unavailable.success).toBe(false);
    expect(unavailable.code).toBe("SERVICE_UNAVAILABLE");
  });
});
