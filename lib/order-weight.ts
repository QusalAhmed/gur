import type { CatalogProduct, Order, OrderItem } from "@/types/order";

const BN_TO_EN_DIGITS: Record<string, string> = {
  "০": "0",
  "১": "1",
  "২": "2",
  "৩": "3",
  "৪": "4",
  "৫": "5",
  "৬": "6",
  "৭": "7",
  "৮": "8",
  "৯": "9",
};

export interface WeightResolvableItem {
  variant_id?: string | null;
  sku?: string | null;
  product_name?: string | null;
  product_name_bn?: string | null;
  variant_name?: string | null;
  variant_name_bn?: string | null;
  quantity?: number | null;
  weight_grams?: number | null;
  weight_kg?: number | null;
  is_combo?: boolean | null;
  combo_components?: OrderItem["combo_components"] | null;
}

/**
 * Converts Bengali digits (`০`-`৯`) to ASCII digits (`0`-`9`).
 */
export function normalizeBengaliDigits(text = ""): string {
  return String(text || "").replace(/[০-৯]/g, (d) => BN_TO_EN_DIGITS[d] ?? d);
}

/**
 * Parses a unit weight in kilograms from a product/variant label in English or Bengali.
 * Returns `null` when no weight/volume pattern is found.
 */
export function parseWeightFromText(rawText = ""): number | null {
  if (!rawText || typeof rawText !== "string") return null;
  const text = normalizeBengaliDigits(rawText.toLowerCase());

  // 1. Matches like 0.5 kg, 1kg, 2.5 kg, 1 কেজি, 2 কিলো
  const kgMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:kg|k\.g|kgs|কেজি|কিলো)/i);
  if (kgMatch) {
    const val = parseFloat(kgMatch[1]);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  // 2. Matches like 500g, 250 gm, 200 g, 500 গ্রাম, 200গ্রা
  const gMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:gm|gms|gram|grams|g|গ্রাম|গ্রা)(?![a-z])/i);
  if (gMatch) {
    const val = parseFloat(gMatch[1]) / 1000;
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  // 3. Matches like 1L, 1.5 ltr, 1 liter, 1 লিটার
  const lMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:liter|liters|ltr|l|লিটার)/i);
  if (lMatch) {
    const val = parseFloat(lMatch[1]);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  // 4. Matches like 500ml, 250 ml, 250 মিলি
  const mlMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:ml|মিলি)/i);
  if (mlMatch) {
    const val = parseFloat(mlMatch[1]) / 1000;
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  return null;
}

/**
 * Parses a unit weight in integer grams from a product/variant label.
 */
export function parseWeightGramsFromText(rawText = ""): number | null {
  const kg = parseWeightFromText(rawText);
  if (kg === null || !Number.isFinite(kg) || kg <= 0) return null;
  const grams = Math.round(kg * 1000);
  return grams > 0 ? grams : null;
}

function parseWeightGramsFromFields(
  fields: Array<string | null | undefined>
): number {
  for (const field of fields) {
    if (!field) continue;
    const grams = parseWeightGramsFromText(field);
    if (grams && grams > 0) return grams;
  }
  return 0;
}

function findMatchingCatalogProduct(
  item: WeightResolvableItem,
  catalogProducts?: CatalogProduct[]
): CatalogProduct | undefined {
  if (!catalogProducts || catalogProducts.length === 0) return undefined;
  if (item.variant_id) {
    const byId = catalogProducts.find((p) => p.variant_id === item.variant_id);
    if (byId) return byId;
  }
  if (item.sku) {
    const skuLower = item.sku.trim().toLowerCase();
    const bySku = catalogProducts.find((p) => p.sku.trim().toLowerCase() === skuLower);
    if (bySku) return bySku;
  }
  return undefined;
}

/**
 * Resolves a single order item's unit weight in integer grams using:
 * 1. Explicit `weight_grams` (when > 0)
 * 2. Combo component sum (when `combo_components` has weights or parseable names)
 * 3. Explicit `weight_kg` (when > 0)
 * 4. Matching catalog product's `weight_grams`
 * 5. English/Bengali text parsing across variant/product names and SKU
 * 6. `0` if weight cannot be determined
 */
export function resolveOrderItemUnitWeightGrams(
  item: WeightResolvableItem | null | undefined,
  catalogProducts?: CatalogProduct[]
): number {
  if (!item) return 0;

  if (typeof item.weight_grams === "number" && Number.isFinite(item.weight_grams) && item.weight_grams > 0) {
    return Math.round(item.weight_grams);
  }
  if (item.weight_grams !== null && item.weight_grams !== undefined) {
    const parsedNum = Number(item.weight_grams);
    if (Number.isFinite(parsedNum) && parsedNum > 0) {
      return Math.round(parsedNum);
    }
  }

  if (Array.isArray(item.combo_components) && item.combo_components.length > 0) {
    let comboGrams = 0;
    for (const comp of item.combo_components) {
      if (!comp) continue;
      const compQty = Math.max(1, Number(comp.quantity) || 1);
      const directCompGrams = Number(comp.weight_grams);
      const unitCompGrams =
        Number.isFinite(directCompGrams) && directCompGrams > 0
          ? Math.round(directCompGrams)
          : parseWeightGramsFromFields([
              comp.variant_name,
              comp.variant_name_bn,
              comp.product_name,
              comp.product_name_bn,
              comp.sku,
            ]);
      comboGrams += unitCompGrams * compQty;
    }
    if (comboGrams > 0) {
      return Math.round(comboGrams);
    }
  }

  if (item.weight_kg !== null && item.weight_kg !== undefined) {
    const parsedKg = Number(item.weight_kg);
    if (Number.isFinite(parsedKg) && parsedKg > 0) {
      return Math.round(parsedKg * 1000);
    }
  }

  const matched = findMatchingCatalogProduct(item, catalogProducts);
  if (
    matched &&
    typeof matched.weight_grams === "number" &&
    Number.isFinite(matched.weight_grams) &&
    matched.weight_grams > 0
  ) {
    return Math.round(matched.weight_grams);
  }

  return parseWeightGramsFromFields([
    item.variant_name,
    item.variant_name_bn,
    item.product_name,
    item.product_name_bn,
    item.sku,
  ]);
}

/**
 * Calculates total parcel weight in integer grams across all order line items.
 */
export function calculateOrderTotalWeightGrams(
  items?: WeightResolvableItem[] | null,
  catalogProducts?: CatalogProduct[]
): number {
  if (!items || !Array.isArray(items) || items.length === 0) {
    return 0;
  }

  let totalGrams = 0;
  for (const item of items) {
    if (!item) continue;
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitGrams = resolveOrderItemUnitWeightGrams(item, catalogProducts);
    if (unitGrams > 0) {
      totalGrams += unitGrams * qty;
    }
  }
  return Math.max(0, Math.round(totalGrams));
}

/**
 * Calculates total parcel weight in kilograms rounded to 3 decimal places (matching numeric(12,3)).
 */
export function calculateOrderTotalWeightKg(
  items?: WeightResolvableItem[] | null,
  catalogProducts?: CatalogProduct[]
): number {
  const totalGrams = calculateOrderTotalWeightGrams(items, catalogProducts);
  if (totalGrams <= 0) return 0;
  return Math.round((totalGrams / 1000) * 1000) / 1000;
}

/**
 * Resolves an Order's total parcel weight in kg, preferring stored `order.total_weight_kg`
 * when positive, otherwise computing from its items.
 */
export function resolveOrderWeightKg(order: Pick<Order, "total_weight_kg" | "items">): number {
  if (typeof order.total_weight_kg === "number" && Number.isFinite(order.total_weight_kg) && order.total_weight_kg > 0) {
    return Math.round(order.total_weight_kg * 1000) / 1000;
  }
  return calculateOrderTotalWeightKg(order.items);
}

/**
 * Formats a kilogram value cleanly without trailing zeros (e.g. `1 kg`, `1.5 kg`, `0.25 kg`).
 */
export function formatWeightKgDisplay(kg: number): string {
  if (!Number.isFinite(kg) || kg <= 0) return "0 kg";
  if (kg < 0.01) {
    const grams = Math.round(kg * 1000);
    return `${grams} g`;
  }
  const formatted = Number.isInteger(kg)
    ? kg.toString()
    : kg.toFixed(3).replace(/\.?0+$/, "");
  return `${formatted || "0"} kg`;
}
