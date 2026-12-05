import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildZipLookupPrompt,
  extractFourDigitBdZip,
  normalizeZipLookupResult,
} from "@/lib/gemini/zip-lookup";

const { mockAssertStaffRole, mockInteractionsCreate } = vi.hoisted(() => ({
  mockAssertStaffRole: vi.fn(),
  mockInteractionsCreate: vi.fn(),
}));

vi.mock("@/lib/admin-guard", () => ({
  assertStaffRole: mockAssertStaffRole,
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = {
      create: mockInteractionsCreate,
    };
  },
}));

import { lookupZipCodeAction } from "@/actions/ai-address";

describe("Gemini zip lookup helpers", () => {
  it("extracts valid 4-digit Bangladesh postal codes", () => {
    expect(extractFourDigitBdZip("1205")).toBe("1205");
    expect(extractFourDigitBdZip("Dhaka-1216")).toBe("1216");
    expect(extractFourDigitBdZip("123")).toBe("");
    expect(extractFourDigitBdZip("12345")).toBe("");
    expect(extractFourDigitBdZip("")).toBe("");
  });

  it("normalizes, deduplicates, and caps zip alternatives to 3", () => {
    const normalized = normalizeZipLookupResult({
      postalCode: "1216",
      areaName: "Mirpur",
      division: "Dhaka",
      district: "Dhaka",
      confidence: "medium",
      alternatives: [
        { postalCode: "1216", areaName: "Mirpur Duplicate" },
        { postalCode: "1210", areaName: "Pallabi" },
        { postalCode: "1207", areaName: "Mohammadpur" },
        { postalCode: "1215", areaName: "Tejgaon" },
        { postalCode: "1212", areaName: "Gulshan" },
      ],
    });

    expect(normalized.postalCode).toBe("1216");
    expect(normalized.alternatives).toEqual([
      { postalCode: "1210", areaName: "Pallabi" },
      { postalCode: "1207", areaName: "Mohammadpur" },
      { postalCode: "1215", areaName: "Tejgaon" },
    ]);
  });

  it("promotes first valid alternative when primary postalCode is empty", () => {
    const normalized = normalizeZipLookupResult({
      postalCode: "",
      areaName: "",
      division: "Jashore",
      district: "Jashore",
      confidence: "low",
      alternatives: [{ postalCode: "7420", areaName: "Jhikargacha" }],
    });

    expect(normalized.postalCode).toBe("7420");
    expect(normalized.areaName).toBe("Jhikargacha");
    expect(normalized.alternatives).toEqual([]);
  });

  it("builds prompt containing only address and geo context", () => {
    const prompt = buildZipLookupPrompt({
      addressLine: "House 12, Road 4, Dhanmondi",
      district: "Dhaka",
      division: "Dhaka",
    });

    expect(prompt).toContain("House 12, Road 4, Dhanmondi");
    expect(prompt).toContain("District (if known): Dhaka");
    expect(prompt).toContain("Division (if known): Dhaka");
  });
});

describe("lookupZipCodeAction", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGoogleKey = process.env.GOOGLE_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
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

  it("enforces order staff role authorization", async () => {
    mockAssertStaffRole.mockRejectedValueOnce(
      new Error("FORBIDDEN: You do not have permission for this action")
    );

    const res = await lookupZipCodeAction({
      addressLine: "Dhanmondi 27, Dhaka",
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain("FORBIDDEN");
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it("returns MISSING_API_KEY when GEMINI_API_KEY is absent", async () => {
    delete process.env.GEMINI_API_KEY;

    const res = await lookupZipCodeAction({
      addressLine: "Dhanmondi 27, Dhaka",
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("MISSING_API_KEY");
  });

  it("returns VALIDATION_ERROR when address, district, and division are too short", async () => {
    const res = await lookupZipCodeAction({
      addressLine: "ab",
      district: "",
      division: "",
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("VALIDATION_ERROR");
  });

  it("uses gemini-3.5-flash-lite primary and returns structured zip + alternatives", async () => {
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        postalCode: "1205",
        areaName: "Dhanmondi",
        division: "Dhaka",
        district: "Dhaka",
        confidence: "high",
        alternatives: [{ postalCode: "1209", areaName: "Zigatola" }],
      }),
    });

    const res = await lookupZipCodeAction({
      addressLine: "Road 27, Dhanmondi, Dhaka",
    });

    expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);
    const callArg = mockInteractionsCreate.mock.calls[0]?.[0];
    expect(callArg.model).toBe("gemini-3.5-flash-lite");
    expect(callArg.store).toBe(false);
    expect(res).toEqual({
      success: true,
      model: "gemini-3.5-flash-lite",
      data: {
        postalCode: "1205",
        areaName: "Dhanmondi",
        division: "Dhaka",
        district: "Dhaka",
        confidence: "high",
        alternatives: [{ postalCode: "1209", areaName: "Zigatola" }],
      },
    });
  });

  it("falls back to gemini-4-hydrogen on transient 429/503 errors", async () => {
    const busyErr = Object.assign(new Error("503 busy"), { statusCode: 503 });
    mockInteractionsCreate
      .mockRejectedValueOnce(busyErr)
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          postalCode: "7420",
          areaName: "Jhikargacha",
          division: "Khulna",
          district: "Jashore",
          confidence: "high",
          alternatives: [],
        }),
      });

    const res = await lookupZipCodeAction({
      addressLine: "ঝিকরগাছা বাজার, যশোর",
    });

    expect(mockInteractionsCreate).toHaveBeenCalledTimes(2);
    expect(mockInteractionsCreate.mock.calls[0]?.[0].model).toBe(
      "gemini-3.5-flash-lite"
    );
    expect(mockInteractionsCreate.mock.calls[1]?.[0].model).toBe(
      "gemini-4-hydrogen"
    );
    expect(res.success).toBe(true);
    expect(res.model).toBe("gemini-4-hydrogen");
    expect(res.data?.postalCode).toBe("7420");
  });

  it("returns NOT_FOUND when Gemini cannot determine a 4-digit postal code", async () => {
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        postalCode: "",
        areaName: "",
        division: "",
        district: "",
        confidence: "low",
        alternatives: [],
      }),
    });

    const res = await lookupZipCodeAction({
      addressLine: "Near big tree",
    });

    expect(res.success).toBe(false);
    expect(res.code).toBe("NOT_FOUND");
  });
});
