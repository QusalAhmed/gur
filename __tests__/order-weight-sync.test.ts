import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CatalogProduct, Order, OrderItem } from "@/types/order";

// ---- Mock state shared across DB/service tests ----
const dbMockState = vi.hoisted(() => ({
  productVariants: [] as any[],
  comboItems: [] as any[],
  ordersById: {} as Record<string, any>,
  customersByPhone: {} as Record<string, any>,
  shippingMethods: [] as any[],
  lastOrderUpdate: null as { id: string; payload: Record<string, any> } | null,
  lastOrderInsert: null as Record<string, any> | null,
  lastOrderItemsInsert: null as any[] | null,
  deletedOrderItemsForOrderId: null as string | null,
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

vi.mock("@/lib/reconcile-order-payments", () => ({}));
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
      let pendingDelete = false;
      let limitCount: number | null = null;

      const getSourceRows = (): any[] => {
        if (table === "product_variants") return dbMockState.productVariants;
        if (table === "combo_items") return dbMockState.comboItems;
        if (table === "orders") return Object.values(dbMockState.ordersById);
        if (table === "customers") return Object.values(dbMockState.customersByPhone);
        if (table === "shipping_methods") return dbMockState.shippingMethods;
        return [];
      };

      const execute = () => {
        const matchedRows = getSourceRows().filter((r) =>
          filters.every((fn) => fn(r))
        );

        if (table === "orders" && pendingUpdate) {
          const target = matchedRows[0];
          const targetId = target?.id ?? "ord-uuid-1";
          dbMockState.lastOrderUpdate = {
            id: targetId,
            payload: { ...pendingUpdate },
          };
          const updated = {
            ...(target || {}),
            ...pendingUpdate,
            reprint_required: Boolean(
              target?.printed_at &&
                target?.printed_courier_snapshot?.total_weight_kg !== undefined &&
                pendingUpdate.total_weight_kg !== undefined &&
                Math.abs(
                  Number(target.printed_courier_snapshot.total_weight_kg) -
                    Number(pendingUpdate.total_weight_kg)
                ) > 0.0005
            ),
          };
          dbMockState.ordersById[targetId] = updated;
          return { data: [updated], error: null };
        }

        if (table === "orders" && pendingInsert) {
          const inserted = {
            id: "ord-uuid-created",
            order_number: "MOL-2612-90001",
            public_token: "pub-token-1",
            ...pendingInsert,
          };
          dbMockState.lastOrderInsert = inserted;
          dbMockState.ordersById[inserted.id] = inserted;
          return { data: [inserted], error: null };
        }

        if (table === "customers" && pendingInsert) {
          const inserted = {
            id: "cust-uuid-1",
            ...(Array.isArray(pendingInsert) ? pendingInsert[0] : pendingInsert),
          };
          return { data: [inserted], error: null };
        }

        if (table === "order_items" && pendingDelete) {
          const deletedEq = filters.length > 0 ? "ord-uuid-1" : null;
          dbMockState.deletedOrderItemsForOrderId = deletedEq;
          return { data: [], error: null };
        }

        if (table === "order_items" && pendingInsert) {
          const rows = Array.isArray(pendingInsert)
            ? pendingInsert
            : [pendingInsert];
          dbMockState.lastOrderItemsInsert = rows;
          return { data: rows, error: null };
        }

        const sliced =
          limitCount !== null ? matchedRows.slice(0, limitCount) : matchedRows;
        return { data: sliced, error: null };
      };

      const chain: any = {
        select: () => chain,
        update: (payload: Record<string, any>) => {
          pendingUpdate = payload;
          return chain;
        },
        insert: (payload: any) => {
          pendingInsert = payload;
          return chain;
        },
        delete: () => {
          pendingDelete = true;
          return chain;
        },
        eq: (col: string, val: any) => {
          filters.push((r) => r?.[col] === val);
          return chain;
        },
        in: (col: string, vals: any[]) => {
          filters.push((r) => Array.isArray(vals) && vals.includes(r?.[col]));
          return chain;
        },
        or: () => chain,
        order: () => chain,
        limit: (n: number) => {
          limitCount = n;
          return chain;
        },
        single: () => {
          const res = execute();
          return Promise.resolve({
            data: res.data?.[0] ?? null,
            error: res.data?.[0]
              ? null
              : { code: "PGRST116", message: "No rows" },
          });
        },
        maybeSingle: () => {
          const res = execute();
          return Promise.resolve({
            data: res.data?.[0] ?? null,
            error: null,
          });
        },
        then: (resolve: (val: any) => any) =>
          Promise.resolve(execute()).then(resolve),
      };
      return chain;
    },
  })),
}));

import {
  normalizeBengaliDigits,
  parseWeightFromText,
  parseWeightGramsFromText,
  resolveOrderItemUnitWeightGrams,
  calculateOrderTotalWeightGrams,
  calculateOrderTotalWeightKg,
  resolveOrderWeightKg,
  formatWeightKgDisplay,
} from "@/lib/order-weight";
import { orderFormSchema } from "@/lib/validations/order";
import {
  syncOrderItemsToCartEntries,
  setCatalogProductQuantity,
} from "@/lib/product-picker";
import {
  buildOrderCourierSnapshot,
  getOrderReprintDiff,
} from "@/lib/order-reprint";
import { formatDbOrderRecord } from "@/lib/supabase/api";
import { persistOrderUpdateInternal } from "@/lib/order-service";
import { createAdminOrderAction } from "@/actions/orders";

const VAR_1KG = "11111111-1111-4111-8111-111111111111";
const VAR_500G = "22222222-2222-4222-8222-222222222222";
const VAR_COMBO = "33333333-3333-4333-8333-333333333333";
const PROD_1 = "aaaa1111-1111-4111-8111-111111111111";
const PROD_2 = "bbbb2222-2222-4222-8222-222222222222";
const PROD_COMBO = "cccc3333-3333-4333-8333-333333333333";

const SAMPLE_CATALOG: CatalogProduct[] = [
  {
    variant_id: VAR_1KG,
    product_id: PROD_1,
    sku: "GUR-1KG",
    product_name: "Patali Gur",
    product_name_bn: "পাটালি গুড়",
    variant_name: "1 kg Pack",
    variant_name_bn: "১ কেজি",
    category: "Gur",
    unit_price: 600,
    stock: "50 in stock",
    stock_status: "in_stock",
    available_qty: 50,
    weight_grams: 1000,
    is_combo: false,
    image: "/images/patali.jpg",
  },
  {
    variant_id: VAR_500G,
    product_id: PROD_2,
    sku: "GUR-500G",
    product_name: "Liquid Gur",
    product_name_bn: "ঝোলা গুড়",
    variant_name: "500g Bottle",
    variant_name_bn: "৫০০ গ্রাম",
    category: "Gur",
    unit_price: 350,
    stock: "20 in stock",
    stock_status: "in_stock",
    available_qty: 20,
    weight_grams: 500,
    is_combo: false,
    image: "/images/liquid.jpg",
  },
];

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "MOL-2612-00109",
    db_id: "ord-uuid-1",
    order_number: "MOL-2612-00109",
    customer: "Rahim Uddin",
    phone: "01711111111",
    email: "",
    address: {
      division: "Dhaka",
      district: "Dhaka",
      address_line: "Mirpur-10",
    },
    status: "confirmed",
    payment: "unpaid",
    fulfillment: "unfulfilled",
    method: "cod",
    channel: "web",
    subtotal: 600,
    discount_total: 0,
    shipping_total: 80,
    grand_total: 680,
    advance_paid: 0,
    amount_paid: 0,
    currency: "BDT",
    date: "2026-12-15T10:00:00.000Z",
    total_weight_kg: 1,
    items: [
      {
        id: "item-1",
        sku: "GUR-1KG",
        product_name: "Patali Gur",
        variant_name: "1 kg Pack",
        quantity: 1,
        unit_price: 600,
        line_total: 600,
        variant_id: VAR_1KG,
        product_id: PROD_1,
        weight_grams: 1000,
      },
    ],
    notes: [],
    events: [],
    ...overrides,
  };
}

describe("Order Weight Sync & Recalculation", () => {
  beforeEach(() => {
    dbMockState.lastOrderUpdate = null;
    dbMockState.lastOrderInsert = null;
    dbMockState.lastOrderItemsInsert = null;
    dbMockState.deletedOrderItemsForOrderId = null;

    dbMockState.productVariants = [
      {
        id: VAR_1KG,
        product_id: PROD_1,
        sku: "GUR-1KG",
        name: "1 kg Pack",
        name_bn: "১ কেজি",
        weight_grams: 1000,
        is_combo: false,
        products: { id: PROD_1, name: "Patali Gur", name_bn: "পাটালি গুড়" },
      },
      {
        id: VAR_500G,
        product_id: PROD_2,
        sku: "GUR-500G",
        name: "500g Bottle",
        name_bn: "৫০০ গ্রাম",
        weight_grams: 500,
        is_combo: false,
        products: { id: PROD_2, name: "Liquid Gur", name_bn: "ঝোলা গুড়" },
      },
      {
        id: VAR_COMBO,
        product_id: PROD_COMBO,
        sku: "COMBO-2500",
        name: "Winter Combo",
        name_bn: "শীতের কম্বো",
        weight_grams: 2500,
        is_combo: true,
        products: { id: PROD_COMBO, name: "Winter Combo", name_bn: "শীতের কম্বো" },
      },
    ];

    dbMockState.comboItems = [
      {
        combo_variant_id: VAR_COMBO,
        component_variant_id: VAR_1KG,
        quantity: 2,
      },
      {
        combo_variant_id: VAR_COMBO,
        component_variant_id: VAR_500G,
        quantity: 1,
      },
    ];

    dbMockState.ordersById = {
      "ord-uuid-1": {
        id: "ord-uuid-1",
        order_number: "MOL-2612-00109",
        status: "confirmed",
        payment_status: "unpaid",
        fulfillment_status: "unfulfilled",
        payment_method: "cod",
        channel: "web",
        customer_name: "Rahim Uddin",
        customer_phone: "+8801711111111",
        shipping_address: {
          division: "Dhaka",
          district: "Dhaka",
          address_line: "Mirpur-10",
        },
        subtotal: 600,
        discount_total: 0,
        shipping_total: 80,
        grand_total: 680,
        advance_paid: 0,
        amount_paid: 0,
        total_weight_kg: 1,
        printed_at: null,
        printed_courier_snapshot: null,
        reprint_required: false,
        attribution: {},
      },
    };

    dbMockState.customersByPhone = {
      "+8801711111111": {
        id: "cust-uuid-1",
        phone: "+8801711111111",
        full_name: "Rahim Uddin",
      },
    };
    dbMockState.shippingMethods = [];
  });

  describe("lib/order-weight helpers", () => {
    it("parses English and Bengali weights accurately and returns null when absent", () => {
      expect(normalizeBengaliDigits("৫০০ গ্রাম ২.৫ কেজি")).toBe("500 গ্রাম 2.5 কেজি");
      expect(parseWeightFromText("1 kg Pack")).toBe(1);
      expect(parseWeightGramsFromText("৫০০ গ্রাম")).toBe(500);
      expect(parseWeightGramsFromText("২.৫ কেজি")).toBe(2500);
      expect(parseWeightGramsFromText("1.5L Bottle")).toBe(1500);
      expect(parseWeightGramsFromText("250ml Jar")).toBe(250);
      expect(parseWeightGramsFromText("Mystery Custom Item")).toBeNull();
    });

    it("resolves unit weight in priority order and returns 0 when completely unknown", () => {
      expect(
        resolveOrderItemUnitWeightGrams({ weight_grams: 750, variant_name: "1 kg" })
      ).toBe(750);

      // Combo sums component weights when item weight_grams is 0
      expect(
        resolveOrderItemUnitWeightGrams({
          weight_grams: 0,
          is_combo: true,
          combo_components: [
            { component_variant_id: VAR_1KG, quantity: 2, weight_grams: 1000 },
            { component_variant_id: VAR_500G, quantity: 1, variant_name: "৫০০ গ্রাম", weight_grams: 0 },
          ],
        })
      ).toBe(2500);

      // Catalog lookup rescues zero-weight items
      expect(
        resolveOrderItemUnitWeightGrams(
          { variant_id: VAR_500G, weight_grams: 0 },
          SAMPLE_CATALOG
        )
      ).toBe(500);

      // Text fallback when variant/catalog missing
      expect(
        resolveOrderItemUnitWeightGrams({
          weight_grams: 0,
          variant_name: "২ কেজি জারের প্যাক",
        })
      ).toBe(2000);

      // Zero when unknown (no 1 kg synthetic default)
      expect(
        resolveOrderItemUnitWeightGrams({
          weight_grams: 0,
          product_name: "Gift Card",
          variant_name: "Digital",
        })
      ).toBe(0);
    });

    it("calculates total parcel weight across items and formats cleanly", () => {
      const items: OrderItem[] = [
        {
          id: "item-1",
          sku: "GUR-1KG",
          product_name: "Patali",
          variant_name: "1kg",
          quantity: 1,
          unit_price: 600,
          line_total: 600,
          weight_grams: 1000,
        },
        {
          id: "item-2",
          sku: "GUR-500G",
          product_name: "Liquid",
          variant_name: "500g",
          quantity: 3,
          unit_price: 350,
          line_total: 1050,
          weight_grams: 500,
        },
      ];

      expect(calculateOrderTotalWeightGrams(items)).toBe(2500);
      expect(calculateOrderTotalWeightKg(items)).toBe(2.5);
      expect(calculateOrderTotalWeightKg([])).toBe(0);
      expect(resolveOrderWeightKg({ total_weight_kg: 0, items })).toBe(2.5);
      expect(formatWeightKgDisplay(2.5)).toBe("2.5 kg");
      expect(formatWeightKgDisplay(0)).toBe("0 kg");
    });
  });

  describe("orderFormSchema preserves item weight and combo metadata", () => {
    it("retains weight_grams, weight_kg, product_id, and combo_components on parsed items", () => {
      const parsed = orderFormSchema.safeParse({
        customer: "Rahim Uddin",
        phone: "01711111111",
        division: "Dhaka",
        district: "Dhaka",
        postal_code: "1216",
        address_line: "Mirpur-10",
        channel: "web",
        method: "cod",
        status: "confirmed",
        payment: "unpaid",
        fulfillment: "unfulfilled",
        shipping_total: 80,
        discount_total: 0,
        items: [
          {
            id: "item-1",
            product_id: PROD_COMBO,
            variant_id: VAR_COMBO,
            sku: "COMBO-2500",
            product_name: "Winter Combo",
            product_name_bn: "শীতের কম্বো",
            variant_name: "2.5kg Combo",
            variant_name_bn: "২.৫ কেজি কম্বো",
            quantity: 2,
            unit_price: 1500,
            line_total: 3000,
            is_combo: true,
            weight_grams: 2500,
            weight_kg: 2.5,
            combo_components: [
              {
                component_variant_id: VAR_1KG,
                product_name: "Patali Gur",
                variant_name: "1kg",
                quantity: 2,
                weight_grams: 1000,
              },
            ],
          },
        ],
      });

      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      const item = parsed.data.items[0];
      expect(item.product_id).toBe(PROD_COMBO);
      expect(item.variant_id).toBe(VAR_COMBO);
      expect(item.weight_grams).toBe(2500);
      expect(item.weight_kg).toBe(2.5);
      expect(item.is_combo).toBe(true);
      expect(item.combo_components).toHaveLength(1);
    });
  });

  describe("product-picker catalog fallback", () => {
    it("falls back to catalog weight_grams when existing order item has weight_grams = 0", () => {
      const entries = syncOrderItemsToCartEntries(
        [
          {
            id: "item-rescue-1",
            sku: "GUR-500G",
            product_name: "Liquid Gur",
            variant_name: "Standard",
            variant_id: VAR_500G,
            quantity: 3,
            unit_price: 350,
            line_total: 1050,
            weight_grams: 0,
          },
        ],
        SAMPLE_CATALOG
      );

      expect(entries).toHaveLength(1);
      expect(entries[0].weight_grams).toBe(500);
      expect(entries[0].weight_kg).toBe(0.5);
    });

    it("refreshes item weights when updating catalog quantities in the picker", () => {
      const updated = setCatalogProductQuantity([], SAMPLE_CATALOG[1], 4);
      expect(updated[0].weight_grams).toBe(500);
      expect(updated[0].weight_kg).toBe(0.5);
    });
  });

  describe("formatDbOrderRecord weight normalization", () => {
    it("computes total_weight_kg accurately from 3-decimal items and returns 0 when items are empty", () => {
      const formattedWithSubKg = formatDbOrderRecord({
        id: "uuid-1",
        order_number: "MOL-1",
        status: "confirmed",
        payment_status: "unpaid",
        fulfillment_status: "unfulfilled",
        payment_method: "cod",
        channel: "web",
        customer_name: "Karim",
        customer_phone: "01711111111",
        shipping_address: {},
        subtotal: 500,
        discount_total: 0,
        shipping_total: 80,
        grand_total: 580,
        total_weight_kg: 0,
        created_at: "2026-12-15T10:00:00Z",
        order_items: [
          {
            sku: "GUR-500G",
            product_name: "Liquid Gur",
            variant_name: "250g",
            quantity: 3,
            unit_price: 200,
            weight_grams: 0,
          },
        ],
      });

      expect(formattedWithSubKg.items[0].weight_grams).toBe(250);
      expect(formattedWithSubKg.total_weight_kg).toBe(0.75);

      const formattedEmpty = formatDbOrderRecord({
        id: "uuid-2",
        order_number: "MOL-2",
        status: "pending",
        payment_status: "unpaid",
        fulfillment_status: "unfulfilled",
        payment_method: "cod",
        channel: "web",
        customer_name: "Karim",
        customer_phone: "01711111111",
        shipping_address: {},
        subtotal: 0,
        discount_total: 0,
        shipping_total: 0,
        grand_total: 0,
        total_weight_kg: 0,
        created_at: "2026-12-15T10:00:00Z",
        order_items: [],
      });

      expect(formattedEmpty.total_weight_kg).toBe(0);
    });
  });

  describe("reprint snapshot & Parcel Weight diff detection", () => {
    it("includes total_weight_kg in snapshot and flags Parcel Weight change", () => {
      const baseOrder = makeOrder({
        total_weight_kg: 1,
        printed_at: "2026-12-15T10:05:00.000Z",
      });
      const prevSnapshot = buildOrderCourierSnapshot(baseOrder);
      expect(prevSnapshot.total_weight_kg).toBe(1);

      const editedOrder = makeOrder({
        total_weight_kg: 1.5,
        printed_at: "2026-12-15T10:05:00.000Z",
        printed_courier_snapshot: prevSnapshot,
        items: [
          {
            id: "item-printed-1",
            sku: "GUR-500G",
            product_name: "Liquid Gur",
            variant_name: "500g Bottle",
            quantity: 3,
            unit_price: 350,
            line_total: 1050,
            variant_id: VAR_500G,
            product_id: PROD_2,
            weight_grams: 500,
          },
        ],
      });

      const diffs = getOrderReprintDiff(editedOrder);
      expect(diffs).toEqual([
        { field: "Parcel Weight", old: "1 kg", new: "1.5 kg" },
      ]);
    });

    it("does NOT flag legacy printed snapshots that lack total_weight_kg", () => {
      const legacyOrder = makeOrder({
        total_weight_kg: 2.5,
        printed_at: "2026-12-15T10:05:00.000Z",
        printed_courier_snapshot: {
          recipient_name: "Rahim Uddin",
          phone: "01711111111",
          alternative_phone: "",
          address_line: "Mirpur-10",
          district: "Dhaka",
          division: "Dhaka",
          cod_amount: 680,
        },
      });

      expect(getOrderReprintDiff(legacyOrder)).toEqual([]);
    });
  });

  describe("Server persistence: persistOrderUpdateInternal & createAdminOrderAction", () => {
    it("recalculates orders.total_weight_kg and order_items.weight_grams when editing order items", async () => {
      const editedOrder = makeOrder({
        total_weight_kg: 1, // intentionally stale caller value
        subtotal: 1050,
        grand_total: 1130,
        items: [
          {
            id: "item-edit-1",
            sku: "GUR-500G",
            product_name: "Liquid Gur",
            variant_name: "500g Bottle",
            quantity: 3,
            unit_price: 350,
            line_total: 1050,
            variant_id: VAR_500G,
            product_id: PROD_2,
            weight_grams: 0, // intentionally missing/stale
          },
        ],
      });

      const result = await persistOrderUpdateInternal(editedOrder, true, "Admin");

      expect(dbMockState.lastOrderUpdate?.payload.total_weight_kg).toBe(1.5);
      expect(dbMockState.lastOrderItemsInsert).toHaveLength(1);
      expect(dbMockState.lastOrderItemsInsert?.[0].weight_grams).toBe(500);
      expect(result.total_weight_kg).toBe(1.5);
      expect(result.items[0].weight_grams).toBe(500);
      expect(result.items[0].weight_kg).toBe(0.5);
    });

    it("resets orders.total_weight_kg to 0 when saving an admin edit with empty items", async () => {
      const clearedOrder = makeOrder({
        status: "pending",
        total_weight_kg: 4,
        items: [],
      });

      const result = await persistOrderUpdateInternal(clearedOrder, true, "Admin");

      expect(dbMockState.lastOrderUpdate?.payload.total_weight_kg).toBe(0);
      expect(result.total_weight_kg).toBe(0);
    });

    it("skips overwriting orders.total_weight_kg when syncItems is false", async () => {
      const noteOnlyOrder = makeOrder({
        total_weight_kg: 3,
        customer_note: "Call before arrival",
      });
      dbMockState.ordersById["ord-uuid-1"].total_weight_kg = 3;

      const result = await persistOrderUpdateInternal(noteOnlyOrder, false, "Admin");

      expect(dbMockState.lastOrderUpdate?.payload.total_weight_kg).toBeUndefined();
      expect(result.total_weight_kg).toBe(3);
    });

    it("persists orders.total_weight_kg and combo/item weights when creating an admin order", async () => {
      const created = await createAdminOrderAction(
        makeOrder({
          id: "NEW-DRAFT",
          db_id: undefined,
          order_number: undefined,
          total_weight_kg: undefined,
          subtotal: 1850,
          grand_total: 1930,
          items: [
            {
              id: "item-create-1",
              sku: "COMBO-2500",
              product_name: "Winter Combo",
              variant_name: "Winter Combo",
              quantity: 1,
              unit_price: 1500,
              line_total: 1500,
              variant_id: VAR_COMBO,
              product_id: PROD_COMBO,
              weight_grams: 0,
            },
            {
              id: "item-create-2",
              sku: "GUR-500G",
              product_name: "Liquid Gur",
              variant_name: "500g Bottle",
              quantity: 2,
              unit_price: 350,
              line_total: 700,
              variant_id: VAR_500G,
              product_id: PROD_2,
              weight_grams: 0,
            },
          ],
        })
      );

      expect(dbMockState.lastOrderInsert?.total_weight_kg).toBe(3.5);
      expect(dbMockState.lastOrderItemsInsert).toHaveLength(2);
      expect(dbMockState.lastOrderItemsInsert?.[0]).toMatchObject({
        sku: "COMBO-2500",
        weight_grams: 2500,
        is_combo: true,
      });
      expect(dbMockState.lastOrderItemsInsert?.[1]).toMatchObject({
        sku: "GUR-500G",
        weight_grams: 500,
        is_combo: false,
      });
      expect(created.total_weight_kg).toBe(3.5);
      expect(created.order_number).toBe("MOL-2612-90001");
    });
  });
});
