import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/steadfast-webhook/route";

type MockOrder = Record<string, any>;

const {
  mockState,
  mockEnqueueAndDispatch,
  mockCreateNotification,
  mockReconcilePayments,
  mockAdminClient,
} = vi.hoisted(() => {
  const mockState: {
    orders: MockOrder[];
    orderUpdates: Array<{ id: string; payload: Record<string, any> }>;
    orderEvents: Array<Record<string, any>>;
    webhookLogs: Array<Record<string, any>>;
    nextOrderUpdateError: { message: string } | null;
  } = {
    orders: [],
    orderUpdates: [],
    orderEvents: [],
    webhookLogs: [],
    nextOrderUpdateError: null,
  };

  const mockEnqueueAndDispatch = vi.fn().mockResolvedValue({ success: true });
  const mockCreateNotification = vi.fn().mockResolvedValue({ success: true });
  const mockReconcilePayments = vi.fn().mockResolvedValue({ success: true });

  const mockAdminClient = {
    from: (table: string) => {
      if (table === "orders") {
        return {
          select: () => {
            const chain: any = {
              or: () => chain,
              eq: () => chain,
              limit: async (n: number) => ({
                data: mockState.orders.slice(0, n),
                error: null,
              }),
            };
            return chain;
          },
          update: (payload: Record<string, any>) => ({
            eq: async (_col: string, id: string) => {
              if (mockState.nextOrderUpdateError) {
                const err = mockState.nextOrderUpdateError;
                mockState.nextOrderUpdateError = null;
                return { error: err };
              }
              mockState.orderUpdates.push({ id, payload });
              const idx = mockState.orders.findIndex((o) => o.id === id);
              if (idx >= 0) {
                mockState.orders[idx] = { ...mockState.orders[idx], ...payload };
              }
              return { error: null };
            },
          }),
        };
      }

      if (table === "order_events") {
        return {
          insert: async (row: Record<string, any>) => {
            mockState.orderEvents.push(row);
            return { error: null };
          },
        };
      }

      if (table === "courier_webhook_logs") {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
          insert: async (row: Record<string, any>) => {
            mockState.webhookLogs.push(row);
            return { error: null };
          },
        };
      }

      throw new Error(`Unexpected table queried in test: ${table}`);
    },
  };

  return {
    mockState,
    mockEnqueueAndDispatch,
    mockCreateNotification,
    mockReconcilePayments,
    mockAdminClient,
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => mockAdminClient,
}));

vi.mock("@/lib/outbox", () => ({
  enqueueAndDispatch: mockEnqueueAndDispatch,
}));

vi.mock("@/lib/notifications-service", () => ({
  createNotificationInternal: mockCreateNotification,
}));

vi.mock("@/lib/order-payment-sync", () => ({
  reconcileOrderPaymentsInLedger: mockReconcilePayments,
}));

function makeWebhookRequest(payload: unknown, token = "sf_test_token_123") {
  return new NextRequest("https://www.khatikhejurgur.shop/api/steadfast-webhook", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
}

function makeOrder(overrides: Partial<MockOrder> = {}): MockOrder {
  return {
    id: "11111111-2222-3333-4444-555555555555",
    order_number: "MOL-2610-01001",
    status: "processing",
    payment_status: "unpaid",
    fulfillment_status: "unfulfilled",
    grand_total: 1500,
    advance_paid: 0,
    amount_paid: 0,
    delivered_at: null,
    courier_consignment_id: "123456",
    courier_invoice: "MOL-2610-01001",
    courier_tracking_code: "SF123456BD",
    courier_tracking_url: "https://steadfast.com.bd/t/SF123456BD",
    shipping_address: {
      recipient_name: "Abdur Rahim",
      phone: "01712345678",
    },
    customer_name: "Abdur Rahim",
    customer_phone: "01712345678",
    customer_alternative_phone: null,
    shipping_phone: "01712345678",
    ...overrides,
  };
}

describe("Steadfast Webhook Route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STEADFAST_WEBHOOK_TOKEN = "sf_test_token_123";
    mockState.orders = [makeOrder()];
    mockState.orderUpdates = [];
    mockState.orderEvents = [];
    mockState.webhookLogs = [];
    mockState.nextOrderUpdateError = null;
  });

  it("changes order status to shipped when Steadfast sends delivery_status = pending for pre-shipped orders", async () => {
    const res = await POST(
      makeWebhookRequest({
        notification_type: "delivery_status",
        consignment_id: 123456,
        invoice: "MOL-2610-01001",
        tracking_code: "SF123456BD",
        cod_amount: 1500,
        status: "pending",
        delivery_charge: 110,
        tracking_message: "Your parcel is pending and awaiting courier dispatch.",
        updated_at: "2026-12-08T02:00:00.000Z",
      })
    );

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      status: "processed",
      order_number: "MOL-2610-01001",
      message: "Order marked as shipped.",
    });

    expect(mockState.orderUpdates).toHaveLength(1);
    expect(mockState.orderUpdates[0]).toEqual({
      id: "11111111-2222-3333-4444-555555555555",
      payload: expect.objectContaining({
        status: "shipped",
        shipped_at: "2026-12-08T02:00:00.000Z",
        is_paused: false,
        courier_delivery_charge: 110,
      }),
    });

    expect(mockState.orderEvents).toContainEqual({
      order_id: "11111111-2222-3333-4444-555555555555",
      event_type: "courier_status_shipped",
      from_value: "processing",
      to_value: "shipped",
      message: "Your parcel is pending and awaiting courier dispatch.",
      actor_id: null,
    });

    expect(mockEnqueueAndDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: "order.status_updated",
        aggregateId: "11111111-2222-3333-4444-555555555555",
        idempotencyKey: "order.status:11111111-2222-3333-4444-555555555555:shipped:webhook",
        payload: expect.objectContaining({
          newStatus: "shipped",
          previousStatus: "processing",
          orderNumber: "MOL-2610-01001",
        }),
      })
    );
  });

  it("handles mixed-case Pending status and confirmed/pending order statuses", async () => {
    mockState.orders = [makeOrder({ status: "confirmed" })];

    const res = await POST(
      makeWebhookRequest({
        notification_type: "delivery_status",
        consignment_id: 123456,
        invoice: "MOL-2610-01001",
        status: " Pending ",
        delivery_charge: 0,
        updated_at: "not-a-valid-date",
      })
    );

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.message).toBe("Order marked as shipped.");
    expect(mockState.orderUpdates).toHaveLength(1);
    expect(mockState.orderUpdates[0].payload.status).toBe("shipped");
    expect(mockState.orderUpdates[0].payload.courier_delivery_charge).toBeUndefined();
    expect(Number.isNaN(Date.parse(mockState.orderUpdates[0].payload.shipped_at))).toBe(false);
  });

  it("does not overwrite order status when order is already shipped, delivered, cancelled, or returned", async () => {
    for (const existingStatus of ["shipped", "delivered", "cancelled", "returned"]) {
      vi.clearAllMocks();
      mockState.orders = [makeOrder({ status: existingStatus })];
      mockState.orderUpdates = [];
      mockState.orderEvents = [];

      const res = await POST(
        makeWebhookRequest({
          notification_type: "delivery_status",
          consignment_id: 123456,
          invoice: "MOL-2610-01001",
          status: "pending",
          tracking_message: "Parcel re-queued as pending",
        })
      );

      const body = await res.json();
      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.message).toBe(
        `Order courier update acknowledged (status: pending; order remains ${existingStatus}).`
      );
      expect(mockState.orderUpdates).toHaveLength(0);
      expect(mockEnqueueAndDispatch).not.toHaveBeenCalled();
      expect(mockState.orderEvents).toContainEqual({
        order_id: "11111111-2222-3333-4444-555555555555",
        event_type: "courier_tracking_step",
        from_value: existingStatus,
        to_value: existingStatus,
        message: "Parcel re-queued as pending",
        actor_id: null,
      });
    }
  });

  it("returns 500 and logs error when updating order to shipped fails in DB", async () => {
    mockState.nextOrderUpdateError = { message: "DB connection error" };

    const res = await POST(
      makeWebhookRequest({
        notification_type: "delivery_status",
        consignment_id: 123456,
        invoice: "MOL-2610-01001",
        status: "pending",
      })
    );

    expect(res.status).toBe(500);
    expect(mockState.webhookLogs).toContainEqual(
      expect.objectContaining({
        status: "error",
        error_message: "DB connection error",
      })
    );
    expect(mockEnqueueAndDispatch).not.toHaveBeenCalled();
  });

  it("still marks order as delivered via shared outbox helper on delivered status", async () => {
    mockState.orders = [makeOrder({ status: "shipped" })];

    const res = await POST(
      makeWebhookRequest({
        notification_type: "delivery_status",
        consignment_id: 123456,
        invoice: "MOL-2610-01001",
        status: "delivered",
        cod_amount: 1500,
        delivery_charge: 110,
        tracking_message: "Delivered successfully",
      })
    );

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.message).toBe("Order marked as delivered with COD collection synced.");
    expect(mockState.orderUpdates[0].payload.status).toBe("delivered");
    expect(mockEnqueueAndDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: "order.status:11111111-2222-3333-4444-555555555555:delivered:webhook",
        payload: expect.objectContaining({
          newStatus: "delivered",
        }),
      })
    );
  });
});
