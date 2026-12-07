import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import path from "path";

const ORDER_UUID = "11111111-1111-4111-8111-111111111111";

const {
  mockInngestSend,
  mockSendCapiEvents,
  mockState,
} = vi.hoisted(() => ({
  mockInngestSend: vi.fn(),
  mockSendCapiEvents: vi.fn(),
  mockState: {
    selectedOrdersColumns: [] as string[],
    simulateOrderReadError: false,
    simulateMissingRpc: false,
    orderRow: null as any,
    rpcCalls: [] as any[],
    directUpdateCalls: [] as any[],
    smsLogsInserted: [] as any[],
    orderEventsInserted: [] as any[],
  },
}));

vi.mock("@/lib/inngest/client", () => ({
  inngest: {
    send: mockInngestSend,
  },
}));

vi.mock("@/lib/facebook-capi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/facebook-capi")>();
  return {
    ...actual,
    sendCapiEvents: mockSendCapiEvents,
  };
});

vi.mock("@/lib/url-shortener", () => ({
  shortenTrackingUrl: vi.fn(async (url: string) => url),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    rpc: vi.fn(async (fnName: string, args: any) => {
      mockState.rpcCalls.push({ fnName, args });
      if (mockState.simulateMissingRpc) {
        return {
          data: null,
          error: {
            code: "PGRST202",
            message: "Could not find the function public.merge_order_attribution",
          },
        };
      }
      if (fnName === "merge_order_attribution" && mockState.orderRow) {
        const current = { ...(mockState.orderRow.attribution || {}) };
        const top = { ...(args.p_top_level || {}) };
        delete top.meta_tracking;
        delete top.sms_sent;
        const merged: Record<string, any> = { ...current, ...top };
        if (args.p_meta_tracking) {
          merged.meta_tracking = {
            ...(current.meta_tracking || {}),
            ...args.p_meta_tracking,
          };
        }
        if (args.p_sms_sent) {
          merged.sms_sent = {
            ...(current.sms_sent || {}),
            ...args.p_sms_sent,
          };
        }
        mockState.orderRow.attribution = merged;
        return { data: merged, error: null };
      }
      return { data: null, error: null };
    }),
    from: (table: string) => {
      if (table === "site_settings") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({
              data: [
                { key: "notifications.sms_enabled", value: true },
                { key: "notifications.sms_placed_enabled", value: true },
                { key: "notifications.sms_confirmed_enabled", value: true },
                { key: "notifications.smsbangladesh_user", value: "demo_user" },
                { key: "notifications.smsbangladesh_password", value: "demo_pass" },
              ],
              error: null,
            }),
          }),
        };
      }

      if (table === "products") {
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({
              data: [{ id: "prod-1", name: "Patali Gur", name_bn: "পাটালি গুড়", slug: "patali-gur", status: "active" }],
              error: null,
            }),
          }),
        };
      }

      if (table === "product_variants") {
        return {
          select: vi.fn().mockResolvedValue({
            data: [{ id: "var-1", product_id: "prod-1", name: "1 kg", sku: "PG-1KG", is_default: true }],
            error: null,
          }),
        };
      }

      if (table === "sms_logs") {
        return {
          insert: vi.fn(async (row: any) => {
            mockState.smsLogsInserted.push(row);
            return { error: null };
          }),
        };
      }

      if (table === "order_events") {
        return {
          insert: vi.fn(async (row: any) => {
            mockState.orderEventsInserted.push(row);
            return { error: null };
          }),
        };
      }

      if (table === "orders") {
        return {
          select: vi.fn((cols: string) => {
            mockState.selectedOrdersColumns.push(cols);
            const buildResult = async () => {
              if (mockState.simulateOrderReadError || cols.includes("courier_name")) {
                return {
                  data: null,
                  error: { code: "42703", message: "column orders.courier_name does not exist" },
                };
              }
              return { data: mockState.orderRow, error: null };
            };
            const chain: any = {
              eq: vi.fn().mockReturnThis(),
              or: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn(buildResult),
            };
            return chain;
          }),
          update: vi.fn((patch: any) => {
            mockState.directUpdateCalls.push(patch);
            return {
              eq: vi.fn(async () => {
                if (mockState.orderRow && patch.attribution) {
                  mockState.orderRow.attribution = patch.attribution;
                }
                return { error: null };
              }),
            };
          }),
        };
      }

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    },
  }),
}));

import { dispatchOrderStatusSms } from "@/lib/sms/smsbangladesh";
import { triggerCapiPurchaseInternal } from "@/lib/capi-service";
import { mergeOrderAttribution } from "@/lib/order-attribution";

describe("SMS attribution preservation & unified meta.capi.event Purchase flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.selectedOrdersColumns = [];
    mockState.simulateOrderReadError = false;
    mockState.simulateMissingRpc = false;
    mockState.rpcCalls = [];
    mockState.directUpdateCalls = [];
    mockState.smsLogsInserted = [];
    mockState.orderEventsInserted = [];
    mockState.orderRow = {
      id: ORDER_UUID,
      order_number: "MOL-2612-00070",
      public_token: "tok_secret_1234567890abcdef",
      status: "confirmed",
      channel: "web",
      grand_total: 1250,
      currency: "BDT",
      customer_name: "Rahim Uddin",
      customer_phone: "+8801711223344",
      shipping_phone: "+8801711223344",
      shipping_method_name: "Steadfast Courier",
      courier_tracking_code: "TRK123",
      courier_consignment_id: "CID123",
      shipping_address: {
        district: "Dhaka",
        division: "Dhaka",
      },
      order_items: [
        {
          id: "item-1",
          product_id: "prod-1",
          variant_id: "var-1",
          sku: "PG-1KG",
          product_name: "Patali Gur",
          variant_name: "1 kg",
          quantity: 1,
          unit_price: 1250,
        },
      ],
      attribution: {
        source: "direct_storefront_web",
        meta_tracking: {
          fbp: "fb.1.1796627463491.7028161067",
          fbc: "fb.1.1796627463491.IwZXh0bgNhZW0",
          client_ip_address: "103.72.212.48",
          client_user_agent: "Mozilla/5.0 Test",
          event_source_url: "https://www.khatikhejurgur.shop/",
          event_id: "MOL-2612-00070",
        },
      },
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("SMS dispatch selects shipping_method_name (not courier_name) and preserves Meta fbp/fbc/IP/UA before CAPI Purchase runs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ success: 1, response_code: 100, message: "OK" }),
      })
    );
    mockInngestSend.mockResolvedValueOnce({ ids: ["inngest-purchase-1"] });

    const smsRes = await dispatchOrderStatusSms({
      orderId: ORDER_UUID,
      orderNumber: "MOL-2612-00070",
      status: "confirmed",
      customerPhone: "+8801711223344",
      customerName: "Rahim Uddin",
      grandTotal: 1250,
    });

    expect(smsRes.success).toBe(true);
    expect(mockState.selectedOrdersColumns[0]).toContain("shipping_method_name");
    expect(mockState.selectedOrdersColumns[0]).not.toContain("courier_name");
    expect(mockState.smsLogsInserted[0]?.message_text).toContain("token=tok_secret_1234567890abcdef");

    // Verify meta_tracking was preserved completely alongside sms_sent
    expect(mockState.orderRow.attribution.source).toBe("direct_storefront_web");
    expect(mockState.orderRow.attribution.sms_sent.confirmed).toBeTruthy();
    expect(mockState.orderRow.attribution.meta_tracking.fbc).toBe("fb.1.1796627463491.IwZXh0bgNhZW0");
    expect(mockState.orderRow.attribution.meta_tracking.fbp).toBe("fb.1.1796627463491.7028161067");

    // Step 2: Purchase CAPI routes through dedicated meta.capi.event with full attribution & website action_source
    const capiRes = await triggerCapiPurchaseInternal("MOL-2612-00070");
    expect(capiRes.success).toBe(true);
    expect(capiRes.queued).toBe(true);
    expect(mockSendCapiEvents).not.toHaveBeenCalled();

    expect(mockInngestSend).toHaveBeenCalledTimes(1);
    const queued = mockInngestSend.mock.calls[0][0];
    expect(queued.name).toBe("meta.capi.event");
    expect(queued.id).toBe("capi-purchase-MOL-2612-00070");
    expect(queued.data.orderTracking).toEqual({
      orderId: ORDER_UUID,
      orderNumber: "MOL-2612-00070",
      eventId: "MOL-2612-00070",
    });
    expect(queued.data.event).toMatchObject({
      eventName: "Purchase",
      eventId: "MOL-2612-00070",
      actionSource: "website",
      eventSourceUrl: "https://www.khatikhejurgur.shop/",
      userData: expect.objectContaining({
        fbp: "fb.1.1796627463491.7028161067",
        fbc: "fb.1.1796627463491.IwZXh0bgNhZW0",
        client_ip_address: "103.72.212.48",
        client_user_agent: "Mozilla/5.0 Test",
      }),
    });

    // Should mark queued without prematurely claiming purchase_event_sent_at
    expect(mockState.orderRow.attribution.meta_tracking.purchase_queued_at).toBeTruthy();
    expect(mockState.orderRow.attribution.meta_tracking.purchase_event_sent_at).toBeUndefined();
  });

  it("falls back to direct sendCapiEvents and records purchase_event_sent_at if Inngest is unavailable", async () => {
    mockInngestSend.mockRejectedValueOnce(new Error("Inngest unreachable"));
    mockSendCapiEvents.mockResolvedValueOnce({ success: true, data: { events_received: 1 } });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const capiRes = await triggerCapiPurchaseInternal("MOL-2612-00070");
    warnSpy.mockRestore();

    expect(capiRes.success).toBe(true);
    expect(capiRes.queued).toBe(false);
    expect(mockSendCapiEvents).toHaveBeenCalledTimes(1);
    expect(mockState.orderRow.attribution.meta_tracking.purchase_event_sent_at).toBeTruthy();
    expect(mockState.orderRow.attribution.meta_tracking.purchase_event_error).toBeNull();
    expect(mockState.orderRow.attribution.meta_tracking.fbc).toBe("fb.1.1796627463491.IwZXh0bgNhZW0");
  });

  it("mergeOrderAttribution refuses to overwrite orders.attribution when fallback read fails", async () => {
    mockState.simulateMissingRpc = true;
    mockState.simulateOrderReadError = true;

    const res = await mergeOrderAttribution({
      orderId: ORDER_UUID,
      smsSent: { placed: "2026-12-08T00:00:00Z" },
    });

    expect(res.success).toBe(false);
    expect(mockState.directUpdateCalls).toHaveLength(0);
    expect(mockState.orderRow.attribution.meta_tracking.fbc).toBe("fb.1.1796627463491.IwZXh0bgNhZW0");
  });

  it("uses meta.capi.event as the single dedicated CAPI Inngest function (no meta.capi.purchase route)", () => {
    const inngestRoute = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/inngest/route.ts"),
      "utf-8"
    );
    expect(inngestRoute).toContain("metaCapiBatchDispatcherFunction");
    expect(inngestRoute).not.toContain("metaCapiPurchaseFunction");
  });
});
