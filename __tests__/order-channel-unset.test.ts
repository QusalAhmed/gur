import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Order } from "@/types/order";

const dbMockState = vi.hoisted(() => ({
  ordersById: {} as Record<string, any>,
  lastOrderInsert: null as Record<string, any> | null,
  lastOrderUpdate: null as Record<string, any> | null,
}));

vi.mock("@/lib/admin-guard", () => ({
  assertStaffRole: vi.fn(async () => ({
    user: {
      id: "admin-uuid-1",
      name: "Test Admin",
      role: "admin",
    },
  })),
  getActorUuid: vi.fn(() => "admin-uuid-1"),
}));

vi.mock("@/lib/order-payment-sync", () => ({
  reconcileOrderPaymentsInLedger: vi.fn(async () => {}),
}));

vi.mock("@/lib/capi-service", () => ({
  triggerCapiPurchaseInternal: vi.fn(async () => {}),
}));

vi.mock("@/lib/outbox", () => ({
  enqueueAndDispatch: vi.fn(async () => {}),
}));

vi.mock("@/lib/seo-settings", () => ({
  getCachedSeoSettings: vi.fn(async () => ({})),
}));

vi.mock("@/lib/steadfast-service", () => ({
  bookSteadfastParcelInternal: vi.fn(async () => ({ success: true })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: vi.fn(() => ({
    rpc: vi.fn(async () => ({ data: null, error: null })),
    from: (table: string) => {
      const filters: Array<(row: any) => boolean> = [];
      let pendingUpdate: Record<string, any> | null = null;
      let pendingInsert: any = null;

      const getSourceRows = (): any[] => {
        if (table === "orders") return Object.values(dbMockState.ordersById);
        return [];
      };

      const execute = () => {
        const matchedRows = getSourceRows().filter((r) =>
          filters.every((fn) => fn(r))
        );

        if (table === "orders" && pendingInsert) {
          const inserted = {
            id: "ord-uuid-created",
            order_number: "MOL-2612-90002",
            public_token: "pub-token-2",
            ...pendingInsert,
          };
          dbMockState.lastOrderInsert = inserted;
          dbMockState.ordersById[inserted.id] = inserted;
          return { data: [inserted], error: null };
        }

        if (table === "orders" && pendingUpdate) {
          const target = matchedRows[0] || { id: "ord-uuid-1" };
          dbMockState.lastOrderUpdate = { ...pendingUpdate };
          const updated = { ...target, ...pendingUpdate };
          dbMockState.ordersById[target.id] = updated;
          return { data: [updated], error: null };
        }

        if (table === "customers" && pendingInsert) {
          const row = Array.isArray(pendingInsert) ? pendingInsert[0] : pendingInsert;
          return { data: [{ id: "cust-uuid-1", ...row }], error: null };
        }

        return { data: matchedRows, error: null };
      };

      const chain: any = {
        select: () => chain,
        insert: (payload: any) => {
          pendingInsert = payload;
          return chain;
        },
        update: (payload: Record<string, any>) => {
          pendingUpdate = payload;
          return chain;
        },
        delete: () => chain,
        eq: (col: string, val: any) => {
          filters.push((row) => row?.[col] === val);
          return chain;
        },
        in: () => chain,
        or: () => chain,
        order: () => chain,
        limit: () => chain,
        single: async () => {
          const res = execute();
          return { data: res.data?.[0] ?? null, error: res.error };
        },
        maybeSingle: async () => {
          const res = execute();
          return { data: res.data?.[0] ?? null, error: res.error };
        },
        then: (resolve: any, reject: any) =>
          Promise.resolve(execute()).then(resolve, reject),
      };

      return chain;
    },
  })),
}));

import { createAdminOrderAction } from "@/actions/orders";
import { persistOrderUpdateInternal } from "@/lib/order-service";
import { formatDbOrderRecord } from "@/lib/supabase/api";
import { orderFormSchema } from "@/lib/validations/order";

function makeBaseOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "",
    customer: "",
    phone: "01712345678",
    email: "",
    address: {
      division: "",
      district: "",
      address_line: "",
      postal_code: "",
    },
    status: "pending",
    payment: "unpaid",
    fulfillment: "unfulfilled",
    method: "cod",
    channel: "",
    subtotal: 0,
    discount_total: 0,
    shipping_total: 0,
    grand_total: 0,
    advance_paid: 0,
    amount_paid: 0,
    currency: "BDT",
    date: "2026-12-16T18:00:00Z",
    items: [],
    notes: [],
    events: [],
    ...overrides,
  };
}

describe("Admin order channel is not set automatically", () => {
  beforeEach(() => {
    dbMockState.ordersById = {
      "ord-uuid-1": {
        id: "ord-uuid-1",
        order_number: "MOL-2612-00100",
        status: "pending",
        payment_status: "unpaid",
        fulfillment_status: "unfulfilled",
        payment_method: "cod",
        channel: null,
        customer_phone: "+8801712345678",
        shipping_address: {},
      },
    };
    dbMockState.lastOrderInsert = null;
    dbMockState.lastOrderUpdate = null;
  });

  it("stores channel as null (not 'phone') when creating an admin order without a selected channel", async () => {
    const created = await createAdminOrderAction(makeBaseOrder({ channel: "" }));

    expect(dbMockState.lastOrderInsert?.channel).toBeNull();
    expect(created.channel).toBe("");
  });

  it("persists explicit channel when staff selects one during admin order creation", async () => {
    const created = await createAdminOrderAction(
      makeBaseOrder({ channel: "whatsapp" })
    );

    expect(dbMockState.lastOrderInsert?.channel).toBe("whatsapp");
    expect(created.channel).toBe("whatsapp");
  });

  it("preserves null channel (not 'web') when updating a pending order without a channel", async () => {
    const updated = await persistOrderUpdateInternal(
      makeBaseOrder({
        id: "MOL-2612-00100",
        order_number: "MOL-2612-00100",
        channel: "",
      }),
      false,
      "Test Admin"
    );

    expect(dbMockState.lastOrderUpdate?.channel).toBeNull();
    expect(updated.channel).toBe("");
  });

  it("maps null DB channel to empty string in formatDbOrderRecord instead of 'web'", () => {
    const formatted = formatDbOrderRecord({
      id: "ord-uuid-1",
      order_number: "MOL-2612-00100",
      status: "pending",
      payment_status: "unpaid",
      fulfillment_status: "unfulfilled",
      payment_method: "cod",
      channel: null,
      subtotal: 0,
      discount_total: 0,
      shipping_total: 0,
      grand_total: 0,
      amount_paid: 0,
      currency: "BDT",
      created_at: "2026-12-16T18:00:00Z",
      updated_at: "2026-12-16T18:00:00Z",
      shipping_address: {},
      order_items: [],
      order_events: [],
      order_notes: [],
    });

    expect(formatted.channel).toBe("");
  });

  it("allows empty channel for pending orders in orderFormSchema but requires it on confirmation", () => {
    const pendingRes = orderFormSchema.safeParse({
      phone: "01712345678",
      status: "pending",
      channel: "",
      method: "cod",
      payment: "unpaid",
      fulfillment: "unfulfilled",
      shipping_total: "",
      discount_total: 0,
      items: [],
    });
    expect(pendingRes.success).toBe(true);

    const confirmedRes = orderFormSchema.safeParse({
      customer: "Test Customer",
      phone: "01712345678",
      division: "Dhaka",
      district: "Dhaka",
      postal_code: "1205",
      address_line: "House 1, Road 2",
      status: "confirmed",
      channel: "",
      method: "cod",
      payment: "unpaid",
      fulfillment: "unfulfilled",
      shipping_total: 60,
      discount_total: 0,
      items: [
        {
          id: "i1",
          sku: "SKU-1",
          product_name: "Gur",
          variant_name: "1kg",
          quantity: 1,
          unit_price: 500,
          line_total: 500,
        },
      ],
    });
    expect(confirmedRes.success).toBe(false);
    if (!confirmedRes.success) {
      expect(confirmedRes.error.issues.some((i) => i.path.includes("channel"))).toBe(true);
    }
  });
});
