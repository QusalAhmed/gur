import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORDER_UUID = "11111111-1111-4111-8111-111111111111";
const REVIEW_TOKEN = "22222222-2222-4222-8222-222222222222";
const PUBLIC_TOKEN = "33333333-3333-4333-8333-333333333333";

const {
  mockShortenTrackingUrl,
  mockEnqueueAndDispatch,
  mockTriggerCapiPurchase,
  mockReconcilePayments,
  mockState,
} = vi.hoisted(() => ({
  mockShortenTrackingUrl: vi.fn(),
  mockEnqueueAndDispatch: vi.fn(),
  mockTriggerCapiPurchase: vi.fn(),
  mockReconcilePayments: vi.fn(),
  mockState: {
    siteSettingsRows: [] as Array<{ key: string; value: unknown }>,
    orderRow: null as any,
    existingReviewRow: null as any,
    approvedReviewRows: [] as any[],
    reviewInsertError: null as any,
    insertedReviews: [] as any[],
    smsLogsInserted: [] as any[],
    orderEventsInserted: [] as any[],
    rpcCalls: [] as any[],
  },
}));

vi.mock("@/lib/url-shortener", () => ({
  shortenTrackingUrl: mockShortenTrackingUrl,
}));

vi.mock("@/lib/outbox", () => ({
  enqueueAndDispatch: mockEnqueueAndDispatch,
}));

vi.mock("@/lib/capi-service", () => ({
  triggerCapiPurchaseInternal: mockTriggerCapiPurchase,
}));

vi.mock("@/lib/order-payment-sync", () => ({
  reconcileOrderPaymentsInLedger: mockReconcilePayments,
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    rpc: vi.fn(async (fnName: string, args: any) => {
      mockState.rpcCalls.push({ fnName, args });
      if (fnName === "merge_order_attribution" && mockState.orderRow) {
        const current = { ...(mockState.orderRow.attribution || {}) };
        const merged = {
          ...current,
          ...(args.p_top_level || {}),
          ...(args.p_sms_sent
            ? { sms_sent: { ...(current.sms_sent || {}), ...args.p_sms_sent } }
            : {}),
        };
        mockState.orderRow.attribution = merged;
        return { data: merged, error: null };
      }
      return { data: null, error: null };
    }),
    from: (table: string) => {
      if (table === "site_settings") {
        return {
          select: vi.fn().mockReturnValue({
            in: vi.fn(async () => ({
              data: mockState.siteSettingsRows,
              error: null,
            })),
          }),
        };
      }

      if (table === "orders") {
        const filters: Array<{ col: string; val: unknown }> = [];
        const builder: any = {
          select: vi.fn(() => builder),
          eq: vi.fn((col: string, val: unknown) => {
            filters.push({ col, val });
            return builder;
          }),
          or: vi.fn(() => builder),
          maybeSingle: vi.fn(async () => {
            if (!mockState.orderRow) return { data: null, error: null };
            const matches = filters.every(
              (f) => mockState.orderRow[f.col] === f.val
            );
            return { data: matches ? mockState.orderRow : null, error: null };
          }),
          update: vi.fn((patch: any) => ({
            eq: vi.fn(() => ({
              select: vi.fn(async () => {
                if (mockState.orderRow) {
                  mockState.orderRow = { ...mockState.orderRow, ...patch };
                }
                return { data: mockState.orderRow ? [mockState.orderRow] : [], error: null };
              }),
            })),
          })),
        };
        return builder;
      }

      if (table === "product_reviews") {
        const filters: Array<{ col: string; val: unknown }> = [];
        const builder: any = {
          select: vi.fn(() => builder),
          eq: vi.fn((col: string, val: unknown) => {
            filters.push({ col, val });
            return builder;
          }),
          order: vi.fn(() => builder),
          limit: vi.fn(async () => {
            const approved = mockState.approvedReviewRows.filter((r) =>
              filters.every((f) => r[f.col] === f.val)
            );
            return {
              data: approved,
              count: approved.length,
              error: null,
            };
          }),
          maybeSingle: vi.fn(async () => ({
            data: mockState.existingReviewRow,
            error: null,
          })),
          insert: vi.fn((row: any) => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => {
                if (mockState.reviewInsertError) {
                  return { data: null, error: mockState.reviewInsertError };
                }
                const saved = {
                  id: "rev-uuid-1",
                  ...row,
                  created_at: "2026-12-16T03:00:00.000Z",
                };
                mockState.insertedReviews.push(saved);
                mockState.existingReviewRow = saved;
                return { data: saved, error: null };
              }),
            })),
          })),
        };
        return builder;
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

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        or: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    },
  }),
}));

import {
  DEFAULT_TEMPLATES,
  dispatchOrderStatusSms,
  getSmsConfig,
} from "@/lib/sms/smsbangladesh";
import {
  getOrderReviewInviteAction,
  submitOrderReviewAction,
} from "@/actions/order-reviews";
import { persistOrderUpdateInternal } from "@/lib/order-service";
import { fetchPublicApprovedReviews } from "@/lib/storefront-reviews";
import type { Order } from "@/types/order";

describe("Order Delivery Review Links & Guest Review Flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnqueueAndDispatch.mockResolvedValue({ success: true });
    mockTriggerCapiPurchase.mockResolvedValue({ success: true });
    mockReconcilePayments.mockResolvedValue({ success: true });
    mockShortenTrackingUrl.mockImplementation(async (url: string) =>
      url.includes("/review/") ? "https://spoo.me/rev123" : "https://spoo.me/trk123"
    );

    mockState.siteSettingsRows = [
      { key: "notifications.sms_enabled", value: true },
      { key: "notifications.sms_delivered_enabled", value: true },
      { key: "notifications.smsbangladesh_user", value: "demo_user" },
      { key: "notifications.smsbangladesh_password", value: "demo_pass" },
      {
        key: "notifications.sms_template_delivered",
        value:
          "প্রিয় {customer_name}, আপনার অর্ডার #{order_number} সফলভাবে ডেলিভারি সম্পন্ন হয়েছে। {store_name}-এর সাথে থাকার জন্য ধন্যবাদ!",
      },
    ];
    mockState.orderRow = {
      id: ORDER_UUID,
      order_number: "MOL-2612-00999",
      public_token: PUBLIC_TOKEN,
      review_token: REVIEW_TOKEN,
      status: "delivered",
      customer_name: "Abdur Rahim",
      customer_phone: "+8801711223344",
      shipping_phone: "+8801711223344",
      grand_total: 1450,
      shipping_method_name: "Steadfast Courier",
      courier_tracking_code: "SF999",
      courier_consignment_id: "CID999",
      delivered_at: "2026-12-16T02:00:00.000Z",
      attribution: {},
      order_items: [
        {
          product_name: "খেজুরের পাটালি গুড়",
          variant_name: "১ কেজি",
          quantity: 2,
        },
      ],
    };
    mockState.existingReviewRow = null;
    mockState.approvedReviewRows = [];
    mockState.reviewInsertError = null;
    mockState.insertedReviews = [];
    mockState.smsLogsInserted = [];
    mockState.orderEventsInserted = [];
    mockState.rpcCalls = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("auto-upgrades legacy delivered SMS template in getSmsConfig()", async () => {
    const config = await getSmsConfig();
    expect(config.templates.delivered).toBe(DEFAULT_TEMPLATES.delivered);
    expect(config.templates.delivered).toContain("{review_url}");
  });

  it("includes shortened /review/[review_token] link in delivered SMS and caches short_review_url", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ success: 1, response_code: 100, message: "OK" }),
      })
    );

    const res = await dispatchOrderStatusSms({
      orderId: ORDER_UUID,
      orderNumber: "MOL-2612-00999",
      status: "delivered",
      customerPhone: "01711223344",
      customerName: "Abdur Rahim",
      grandTotal: 1450,
    });

    expect(res.success).toBe(true);
    expect(mockShortenTrackingUrl).toHaveBeenCalledWith(
      expect.stringContaining(`/review/${REVIEW_TOKEN}`)
    );
    expect(mockState.smsLogsInserted[0]?.message_text).toContain("https://spoo.me/rev123");
    expect(mockState.orderRow.attribution.short_review_url).toBe("https://spoo.me/rev123");
    expect(mockState.orderRow.attribution.sms_sent.delivered).toBeTruthy();
  });

  it("does not expose review_token link in confirmed SMS", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => JSON.stringify({ success: 1, response_code: 100, message: "OK" }),
      })
    );

    const res = await dispatchOrderStatusSms({
      orderId: ORDER_UUID,
      orderNumber: "MOL-2612-00999",
      status: "confirmed",
      customerPhone: "01711223344",
      customerName: "Abdur Rahim",
      grandTotal: 1450,
    });

    expect(res.success).toBe(true);
    expect(mockShortenTrackingUrl).not.toHaveBeenCalledWith(
      expect.stringContaining("/review/")
    );
    expect(mockState.smsLogsInserted[0]?.message_text).not.toContain("/review/");
    expect(mockState.smsLogsInserted[0]?.message_text).not.toContain(REVIEW_TOKEN);
  });

  it("rejects non-UUID tokens and sequential order numbers in getOrderReviewInviteAction", async () => {
    const empty = await getOrderReviewInviteAction("");
    expect(empty).toMatchObject({ success: false, notFound: true });

    const byOrderNumber = await getOrderReviewInviteAction("MOL-2612-00999");
    expect(byOrderNumber).toMatchObject({ success: false, notFound: true });

    const byPublicToken = await getOrderReviewInviteAction(PUBLIC_TOKEN);
    expect(byPublicToken).toMatchObject({ success: false, notFound: true });
  });

  it("loads safe order context for valid review_token without leaking phone or address", async () => {
    const res = await getOrderReviewInviteAction(REVIEW_TOKEN);
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.orderNumber).toBe("MOL-2612-00999");
      expect(res.data.eligible).toBe(true);
      expect(res.data.defaultReviewerName).toBe("Abdur Rahim");
      expect(res.data.alreadySubmitted).toBe(false);
      expect((res.data as any).customerPhone).toBeUndefined();
      expect((res.data as any).publicToken).toBeUndefined();
    }
  });

  it("blocks submission for undelivered orders and invalid ratings", async () => {
    mockState.orderRow.status = "shipped";
    const undeliveredRes = await submitOrderReviewAction({
      reviewToken: REVIEW_TOKEN,
      reviewerName: "Abdur Rahim",
      rating: 5,
      comment: "Waiting for delivery",
    });
    expect(undeliveredRes.success).toBe(false);

    mockState.orderRow.status = "delivered";
    const badRatingRes = await submitOrderReviewAction({
      reviewToken: REVIEW_TOKEN,
      reviewerName: "Abdur Rahim",
      rating: 6,
    });
    expect(badRatingRes.success).toBe(false);
  });

  it("submits one-time order-level pending review and blocks duplicate submission", async () => {
    const first = await submitOrderReviewAction({
      reviewToken: REVIEW_TOKEN,
      reviewerName: "আব্দুর রহিম",
      rating: 5,
      comment: "খুবই খাঁটি ও সুস্বাদু পাটালি গুড়!",
    });

    expect(first.success).toBe(true);
    if (first.success) {
      expect(first.review.status).toBe("pending");
      expect(first.review.rating).toBe(5);
      expect(first.review.reviewerName).toBe("আব্দুর রহিম");
    }

    expect(mockState.insertedReviews[0]).toMatchObject({
      order_id: ORDER_UUID,
      product_id: null,
      user_id: null,
      status: "pending",
      is_verified_purchase: true,
      rating: 5,
    });
    expect(mockState.orderEventsInserted[0]).toMatchObject({
      order_id: ORDER_UUID,
      event_type: "review_submitted",
    });

    const duplicate = await submitOrderReviewAction({
      reviewToken: REVIEW_TOKEN,
      reviewerName: "আব্দুর রহিম",
      rating: 4,
    });
    expect(duplicate).toMatchObject({
      success: false,
      alreadySubmitted: true,
    });
  });

  it("enqueues delivered outbox event when persistOrderUpdateInternal transitions an order to delivered", async () => {
    mockState.orderRow.status = "shipped";
    const editedOrder: Order = {
      id: "MOL-2612-00999",
      customer: "Abdur Rahim",
      phone: "01711223344",
      email: "",
      address: {
        division: "Dhaka",
        district: "Dhaka",
        address_line: "Mirpur",
      },
      status: "delivered",
      payment: "paid",
      fulfillment: "fulfilled",
      method: "cod",
      channel: "web",
      subtotal: 1450,
      discount_total: 0,
      shipping_total: 0,
      grand_total: 1450,
      amount_paid: 1450,
      currency: "BDT",
      date: "2026-12-16T01:00:00.000Z",
      items: [],
      notes: [],
      events: [],
    };

    await persistOrderUpdateInternal(editedOrder, false, "Admin Staff");

    expect(mockEnqueueAndDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: "order.status_updated",
        aggregateId: ORDER_UUID,
        payload: expect.objectContaining({
          newStatus: "delivered",
          previousStatus: "shipped",
          orderNumber: "MOL-2612-00999",
        }),
      })
    );
  });

  it("fetches approved public reviews cleanly without leaking private columns", async () => {
    mockState.approvedReviewRows = [
      {
        id: "rev-1",
        reviewer_name: "আব্দুর রহিম",
        rating: 5,
        body: "দারুণ স্বাদ ও ঘ্রাণ!",
        is_verified_purchase: true,
        status: "approved",
        created_at: "2026-12-16T03:00:00.000Z",
      },
      {
        id: "rev-2",
        reviewer_name: "Karim",
        rating: 4,
        body: null,
        is_verified_purchase: true,
        status: "approved",
        created_at: "2026-12-15T03:00:00.000Z",
      },
    ];

    const result = await fetchPublicApprovedReviews({ limit: 12 });
    expect(result.totalCount).toBe(2);
    expect(result.averageRating).toBe(4.5);
    expect(result.reviews[0]).toEqual({
      id: "rev-1",
      reviewerName: "আব্দুর রহিম",
      rating: 5,
      body: "দারুণ স্বাদ ও ঘ্রাণ!",
      isVerifiedPurchase: true,
      createdAt: "2026-12-16T03:00:00.000Z",
    });
  });
});
