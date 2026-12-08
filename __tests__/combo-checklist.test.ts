import { describe, it, expect } from "vitest";
import type { Order } from "@/types/order";
import { consolidateOrderChecklist, formatWeightKg } from "@/lib/order-checklist";

describe("Combo & Product Packing Checklist Consolidation", () => {
  it("explodes combo items into physical components grouped by product with combo source tracking", () => {
    const orders = [
      {
        id: "ord-1",
        customer: "Rahim",
        phone: "+8801711111111",
        status: "pending",
        payment: "unpaid",
        grand_total: 650,
        items: [
          {
            id: "it-1",
            sku: "GUR-JHOLA-1KG",
            product_name: "Jhola Gur",
            variant_name: "1kg Jar",
            quantity: 1,
            unit_price: 650,
            line_total: 650,
            is_combo: false,
          },
        ],
        notes: [],
      },
      {
        id: "ord-2",
        customer: "Karim",
        phone: "+8801822222222",
        status: "pending",
        payment: "unpaid",
        grand_total: 1900,
        items: [
          {
            id: "it-2",
            sku: "GUR-WINTER-COMBO",
            product_name: "Winter Special Combo",
            variant_name: "1 Combo Pack",
            quantity: 2,
            unit_price: 950,
            line_total: 1900,
            is_combo: true,
            combo_components: [
              {
                component_variant_id: "var-jhola-1kg",
                sku: "GUR-JHOLA-1KG",
                product_name: "Jhola Gur",
                variant_name: "1kg Jar",
                quantity: 1,
                unit_price: 650,
                weight_grams: 1000,
              },
              {
                component_variant_id: "var-patali-500g",
                sku: "GUR-PATALI-500G",
                product_name: "Patali Gur",
                variant_name: "500g Block",
                quantity: 1,
                unit_price: 450,
                weight_grams: 500,
              },
            ],
          },
        ],
        notes: [],
      },
    ];

    const consolidated = consolidateOrderChecklist(orders as unknown as Order[]);

    // Jhola Gur: 1 from ord-1 + 2 from ord-2 (combo x2) = 3 total
    const jhola = consolidated.find((c) => c.product_name === "Jhola Gur");
    expect(jhola).toBeDefined();
    expect(jhola?.total_quantity).toBe(3);
    expect(jhola?.total_weight_kg).toBe(3);
    expect(jhola?.variations).toHaveLength(1);
    expect(jhola?.variations[0].quantity).toBe(3);

    // Patali Gur: 0 loose + 2 from ord-2 (combo x2) = 2 total
    const patali = consolidated.find((c) => c.product_name === "Patali Gur");
    expect(patali).toBeDefined();
    expect(patali?.total_quantity).toBe(2);
    expect(patali?.total_weight_kg).toBe(1.0);
  });

  it("groups multiple variations of the same product into one total weight and prefers Bangla names", () => {
    const orders = [
      {
        id: "ord-bn-1",
        items: [
          {
            id: "i1",
            product_id: "prod-patali",
            variant_id: "var-1kg",
            sku: "PATALI-1KG",
            product_name: "Patali Gur",
            product_name_bn: "পাটালি গুড়",
            variant_name: "1kg",
            variant_name_bn: "১ কেজি",
            quantity: 3,
            weight_grams: 1000,
          },
          {
            id: "i2",
            product_id: "prod-patali",
            variant_id: "var-500g",
            sku: "PATALI-500G",
            product_name: "Patali Gur",
            product_name_bn: "পাটালি গুড়",
            variant_name: "500g",
            variant_name_bn: "৫০০ গ্রাম",
            quantity: 2,
            weight_grams: 500,
          },
        ],
      },
      {
        id: "ord-bn-2",
        items: [
          {
            id: "i3",
            product_id: "prod-honey",
            variant_id: "var-honey-500",
            sku: "HONEY-500G",
            product_name: "Sundarban Honey",
            product_name_bn: null,
            variant_name: "500g Jar",
            variant_name_bn: null,
            quantity: 2,
            weight_grams: 500,
          },
        ],
      },
    ];

    const consolidated = consolidateOrderChecklist(orders as unknown as Order[]);
    expect(consolidated).toHaveLength(2);

    const patali = consolidated.find((p) => p.product_name === "Patali Gur");
    expect(patali).toBeDefined();
    expect(patali?.display_name).toBe("পাটালি গুড়");
    expect(patali?.total_quantity).toBe(5);
    expect(patali?.total_weight_kg).toBe(4);
    expect(formatWeightKg(patali!.total_weight_kg)).toBe("4 kg");
    expect(patali?.variations.map((v) => ({ name: v.display_name, qty: v.quantity }))).toEqual([
      { name: "১ কেজি", qty: 3 },
      { name: "৫০০ গ্রাম", qty: 2 },
    ]);

    const honey = consolidated.find((p) => p.product_name === "Sundarban Honey");
    expect(honey?.display_name).toBe("Sundarban Honey");
    expect(honey?.total_weight_kg).toBe(1);
    expect(honey?.variations[0].display_name).toBe("500g Jar");
  });

  it("handles live DB format where weight_grams is 0 and parses weight from variant name", () => {
    const orders = [
      {
        id: "ord-live-1",
        customer: "Live Customer",
        phone: "+8801999999999",
        status: "pending",
        payment: "unpaid",
        grand_total: 1100,
        items: [
          {
            id: "it-live",
            sku: "MOL-COMBO-TRIO",
            product_name: "Combo (Patali 1kg + Danadar 1kg + Liquid 1kg)",
            variant_name: "Combo (Patali 1kg + Danadar 1kg + Liquid 1kg)",
            quantity: 1,
            unit_price: 1100,
            line_total: 1100,
            is_combo: true,
            combo_components: [
              {
                component_variant_id: "var-1",
                product_name: "Liquid Gur",
                variant_name: "Standard Pack (1kg)",
                sku: "MOL-7443",
                quantity: 1,
                weight_grams: 0,
              },
              {
                component_variant_id: "var-2",
                product_name: "Grainy Liquid Gur",
                variant_name: "Standard Pack (1kg)",
                sku: "MOL-4885",
                quantity: 1,
                weight_grams: 0,
              },
              {
                component_variant_id: "var-3",
                product_name: "Patali Gur",
                variant_name: "Standard Pack (1kg)",
                sku: "MOL-3497",
                quantity: 1,
                weight_grams: 0,
              },
            ],
          },
        ],
        notes: [],
      },
    ];

    const consolidated = consolidateOrderChecklist(orders as unknown as Order[]);

    // Must be exploded into 3 distinct products
    expect(consolidated).toHaveLength(3);

    const liquid = consolidated.find((c) => c.product_name === "Liquid Gur");
    expect(liquid?.total_quantity).toBe(1);
    expect(liquid?.total_weight_kg).toBe(1);

    const grainy = consolidated.find((c) => c.product_name === "Grainy Liquid Gur");
    expect(grainy?.total_quantity).toBe(1);
    expect(grainy?.total_weight_kg).toBe(1);

    const patali = consolidated.find((c) => c.product_name === "Patali Gur");
    expect(patali?.total_quantity).toBe(1);
    expect(patali?.total_weight_kg).toBe(1);

    const totalWeight = consolidated.reduce((acc, it) => acc + it.total_weight_kg, 0);
    expect(totalWeight).toBe(3);
  });

  it("reconciles key between component without variant_id and loose item with variant_id regardless of processing order", () => {
    const orderWithVariantId = {
      id: "ord-loose",
      order_number: "ORD-001",
      customer_name: "Customer A",
      items: [
        {
          product_name: "Liquid Gur",
          variant_name: "1kg Jar",
          sku: "MOL-100",
          variant_id: "v-liquid",
          quantity: 2,
        },
      ],
    };

    const orderWithoutVariantId = {
      id: "ord-combo",
      order_number: "ORD-002",
      customer_name: "Customer B",
      items: [
        {
          product_name: "Special Combo",
          quantity: 1,
          is_combo: true,
          combo_components: [
            {
              product_name: "Liquid Gur",
              variant_name: "1kg Jar",
              sku: "MOL-100",
              quantity: 3,
            },
          ],
        },
      ],
    };

    const forwardConsolidated = consolidateOrderChecklist([
      orderWithVariantId,
      orderWithoutVariantId,
    ] as unknown as Order[]);
    expect(forwardConsolidated).toHaveLength(1);
    expect(forwardConsolidated[0].total_quantity).toBe(5);
    expect(forwardConsolidated[0].variations).toHaveLength(1);
    expect(forwardConsolidated[0].variations[0].quantity).toBe(5);
    expect(forwardConsolidated[0].order_ids).toHaveLength(2);

    const reverseConsolidated = consolidateOrderChecklist([
      orderWithoutVariantId,
      orderWithVariantId,
    ] as unknown as Order[]);
    expect(reverseConsolidated).toHaveLength(1);
    expect(reverseConsolidated[0].total_quantity).toBe(5);
    expect(reverseConsolidated[0].variations).toHaveLength(1);
    expect(reverseConsolidated[0].variations[0].quantity).toBe(5);
    expect(reverseConsolidated[0].order_ids).toHaveLength(2);
  });
});
