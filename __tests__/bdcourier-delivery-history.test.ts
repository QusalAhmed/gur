import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  parseBdCourierCheckResponse,
  mapDbRowToBdCourierRecord,
} from "@/lib/bdcourier";
import {
  assessSteadfastDeliveryRisk,
  getEffectiveDeliveryOverview,
  type SteadfastDeliveryRecord,
} from "@/lib/steadfast";
import { isSecretSettingKey } from "@/lib/storefront-public-data";
import { getSteadfastDeliveryRecordInternal } from "@/lib/steadfast-service";

const mockState = vi.hoisted(() => ({
  dbRow: null as Record<string, any> | null,
  upserts: [] as Array<Record<string, any>>,
  siteSettings: [
    { key: "courier.bdcourier_enabled", value: true },
  ] as Array<{ key: string; value: any }>,
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      if (table === "site_settings") {
        return {
          select: () => ({
            in: async () => ({ data: mockState.siteSettings, error: null }),
          }),
        };
      }
      if (table === "customer_delivery_reports") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mockState.dbRow, error: null }),
            }),
            in: async () => ({
              data: mockState.dbRow ? [mockState.dbRow] : [],
              error: null,
            }),
          }),
          upsert: async (payload: Record<string, any>) => {
            mockState.upserts.push(payload);
            return { error: null };
          },
        };
      }
      return {};
    },
  }),
}));

describe("BD Courier parser & risk integration", () => {
  beforeEach(() => {
    mockState.dbRow = null;
    mockState.upserts = [];
    mockState.siteSettings = [{ key: "courier.bdcourier_enabled", value: true }];
    process.env.STEADFAST_API_KEY = "sf-key";
    process.env.STEADFAST_SECRET_KEY = "sf-secret";
    process.env.BD_COURIER_API_KEY = "bd-key";
    process.env.BD_COURIER_BASE_URL = "https://api.bdcourier.com";
  });

  it("parses modern BD Courier /courier-check payload and sorts active couriers first", () => {
    const parsed = parseBdCourierCheckResponse(
      {
        status: "success",
        data: {
          parceldex: {
            name: "ParcelDex",
            total_parcel: 0,
            success_parcel: 0,
            cancelled_parcel: 0,
            success_ratio: 0,
          },
          pathao: {
            name: "Pathao",
            logo: "https://api.bdcourier.com/c-logo/pathao-logo.png",
            total_parcel: 150,
            success_parcel: 120,
            cancelled_parcel: 30,
            success_ratio: 80,
          },
          steadfast: {
            name: "SteadFast",
            total_parcel: 200,
            success_parcel: 175,
            cancelled_parcel: 25,
            success_ratio: 87.5,
          },
          carrybee: {
            name: "CarryBee",
            total_parcel: 40,
            success_parcel: 35,
            cancelled_parcel: 5,
            success_ratio: 87.5,
          },
          summary: {
            total_parcel: 390,
            success_parcel: 330,
            cancelled_parcel: 60,
            success_ratio: 84.62,
          },
        },
        reports: [
          {
            id: "r1",
            name: "Merchant A",
            details: "Refused parcel",
            created_at: "2025-01-01T00:00:00Z",
            courierName: "Pathao",
          },
        ],
      },
      "2026-12-18T06:00:00.000Z"
    );

    expect(parsed.summary).toEqual({
      total_parcel: 390,
      success_parcel: 330,
      cancelled_parcel: 60,
      success_ratio: 84.62,
    });
    expect(parsed.couriers.map((c) => c.key)).toEqual([
      "steadfast",
      "pathao",
      "carrybee",
      "parceldex",
    ]);
    expect(parsed.reports).toHaveLength(1);
    expect(parsed.reports[0].courierName).toBe("Pathao");
  });

  it("supports legacy courierData payloads and DB reconstruction", () => {
    const legacy = parseBdCourierCheckResponse({
      status: "success",
      courierData: {
        redx: {
          name: "Redx",
          total_parcel: 10,
          success_parcel: 9,
          cancelled_parcel: 1,
          success_ratio: 90,
        },
        summary: {
          total_parcel: 10,
          success_parcel: 9,
          cancelled_parcel: 1,
          success_ratio: 90,
        },
      },
      reports: [],
    });

    expect(legacy.summary?.total_parcel).toBe(10);
    expect(legacy.couriers[0].name).toBe("Redx");

    const fromDb = mapDbRowToBdCourierRecord({
      bdcourier_couriers: legacy.couriers,
      bdcourier_summary: legacy.summary,
      bdcourier_reports: [],
      bdcourier_updated_at: "2026-12-18T06:00:00.000Z",
    });

    expect(fromDb?.summary?.success_ratio).toBe(90);
    expect(fromDb?.source).toBe("db");
    expect(mapDbRowToBdCourierRecord({ phone: "01711111111" })).toBeNull();
  });

  it("combines BD Courier summary and Steadfast reports for risk assessment", () => {
    const record: SteadfastDeliveryRecord = {
      status: 200,
      phone: "01712345678",
      delivery_ratio: 92,
      cancellation_ratio: 8,
      volume_band: "high",
      volume_range: "50-100",
      delivered_count: null,
      cancelled_count: null,
      total_reports: 0,
      fraud_categories: {},
      bdcourier: {
        couriers: [],
        summary: {
          total_parcel: 50,
          success_parcel: 20,
          cancelled_parcel: 30,
          success_ratio: 40,
        },
        reports: [{ id: "1", details: "Fake order" }],
      },
    };

    const overview = getEffectiveDeliveryOverview(record);
    expect(overview.deliveryRatio).toBe(40);
    expect(overview.totalReports).toBe(1);
    expect(overview.steadfastRatio).toBe(92);

    const risk = assessSteadfastDeliveryRisk(record);
    expect(risk.level).toBe("risk");
    expect(risk.badgeLabel).toBe("40% Delivered");
  });

  it("marks courier.bdcourier_api_key as a secret setting key", () => {
    expect(isSecretSettingKey("courier.bdcourier_api_key")).toBe(true);
  });

  it("fetches Steadfast and BD Courier together and handles partial failures", async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/fraud_check/score/")) {
        return new Response(
          JSON.stringify({
            status: 200,
            delivery_ratio: 95,
            cancellation_ratio: 5,
            volume_band: "medium",
            volume_range: "20-50",
            total_reports: 0,
            fraud_categories: {},
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes("/courier-check")) {
        return new Response(
          JSON.stringify({
            status: "success",
            data: {
              pathao: {
                name: "Pathao",
                total_parcel: 12,
                success_parcel: 11,
                cancelled_parcel: 1,
                success_ratio: 91.67,
              },
              steadfast: {
                name: "SteadFast",
                total_parcel: 20,
                success_parcel: 19,
                cancelled_parcel: 1,
                success_ratio: 95,
              },
              summary: {
                total_parcel: 32,
                success_parcel: 30,
                cancelled_parcel: 2,
                success_ratio: 93.75,
              },
            },
            reports: [],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    });

    vi.stubGlobal("fetch", fetchMock);

    const res = await getSteadfastDeliveryRecordInternal("01712345679", true);
    expect(res.success).toBe(true);
    expect(res.data?.delivery_ratio).toBe(95);
    expect(res.data?.bdcourier?.summary?.total_parcel).toBe(32);
    expect(res.data?.bdcourier?.couriers).toHaveLength(2);
    expect(mockState.upserts).toHaveLength(1);
    expect(mockState.upserts[0].bdcourier_total_parcel).toBe(32);

    // Now test Steadfast rate-limited (429) + BD Courier "Phone number not found"
    const partialFetchMock = vi.fn(async (url: string | URL) => {
      const urlStr = String(url);
      if (urlStr.includes("/fraud_check/score/")) {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (urlStr.includes("/courier-check")) {
        return new Response(
          JSON.stringify({
            status: "error",
            message: "Phone number not found",
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    });

    vi.stubGlobal("fetch", partialFetchMock);

    const partialRes = await getSteadfastDeliveryRecordInternal("01812345679", true);
    expect(partialRes.success).toBe(true);
    expect(partialRes.data?.steadfast_error).toContain("rate limit");
    expect(partialRes.data?.bdcourier?.summary?.total_parcel).toBe(0);

    vi.unstubAllGlobals();
  });
});
