import type { Order } from "@/types/order";
import {
  normalizeBengaliDigits,
  parseWeightFromText,
  formatWeightKgDisplay,
} from "@/lib/order-weight";

export { normalizeBengaliDigits, parseWeightFromText };

export interface ConsolidatedChecklistVariation {
  key: string;
  variant_name: string;
  variant_name_bn: string;
  display_name: string;
  sku: string;
  quantity: number;
  unit_weight_kg: number;
}

export interface ConsolidatedChecklistProduct {
  key: string;
  product_name: string;
  product_name_bn: string;
  display_name: string;
  total_quantity: number;
  total_weight_kg: number;
  order_count: number;
  order_ids: string[];
  variations: ConsolidatedChecklistVariation[];
}

/**
 * Extracts unit weight in kilograms from variant/product text or SKU, falling back to 1 kg.
 */
export function extractUnitWeightKg(
  variantName = "",
  productName = "",
  sku = "",
  variantNameBn = "",
  productNameBn = ""
): number {
  const candidates = [variantName, variantNameBn, productName, productNameBn, sku];
  for (const text of candidates) {
    const parsed = parseWeightFromText(text);
    if (parsed !== null) return parsed;
  }
  return 1;
}

export function formatWeightKg(kg: number): string {
  return formatWeightKgDisplay(kg);
}

/**
 * Consolidates items across selected orders (exploding combos into physical components)
 * and groups them by product, summing total weight across all variations of each product
 * and preferring Bangla names when available.
 */
export function consolidateOrderChecklist(orders: Order[]): ConsolidatedChecklistProduct[] {
  const productMap = new Map<
    string,
    ConsolidatedChecklistProduct & {
      variationMap: Map<string, ConsolidatedChecklistVariation>;
    }
  >();

  const prodIdToKey = new Map<string, string>();
  const prodNameToKey = new Map<string, string>();

  const varIdToKey = new Map<string, string>();
  const varAttrsToKey = new Map<string, string>();

  const resolveProductKey = (
    productId: string,
    productName: string,
    productNameBn: string
  ): string => {
    const normEn = productName.trim().toLowerCase();
    const normBn = productNameBn.trim().toLowerCase();

    let key =
      (productId && prodIdToKey.get(productId)) ||
      (normEn && prodNameToKey.get(normEn)) ||
      (normBn && prodNameToKey.get(normBn));

    if (!key) {
      key = productId
        ? `prod_${productId}`.toLowerCase()
        : `prod_name_${normEn || normBn || "unknown"}`;
    }

    if (productId) prodIdToKey.set(productId, key);
    if (normEn) prodNameToKey.set(normEn, key);
    if (normBn) prodNameToKey.set(normBn, key);
    return key;
  };

  const resolveVariationKey = (
    productKey: string,
    varId: string,
    variantName: string,
    variantNameBn: string,
    sku: string
  ): string => {
    const scopedVarId = varId ? `${productKey}__var_${varId}`.toLowerCase() : "";
    const attrsKey = `${productKey}__${variantName.trim()}___${variantNameBn.trim()}___${sku.trim()}`.toLowerCase();

    let key = (scopedVarId && varIdToKey.get(scopedVarId)) || varAttrsToKey.get(attrsKey);
    if (!key) {
      key = scopedVarId || attrsKey;
    }

    if (scopedVarId) varIdToKey.set(scopedVarId, key);
    varAttrsToKey.set(attrsKey, key);
    return key;
  };

  const addEntry = (params: {
    orderId: string;
    productId: string;
    productName: string;
    productNameBn: string;
    variantId: string;
    variantName: string;
    variantNameBn: string;
    sku: string;
    quantity: number;
    unitWeightKg: number;
  }) => {
    const productDisplayName =
      params.productNameBn.trim() || params.productName.trim() || "Unknown Product";
    const variantDisplayName = params.variantNameBn.trim() || params.variantName.trim();

    const productKey = resolveProductKey(
      params.productId,
      params.productName,
      params.productNameBn
    );
    const variationKey = resolveVariationKey(
      productKey,
      params.variantId,
      params.variantName,
      params.variantNameBn,
      params.sku
    );

    const lineWeight = params.unitWeightKg * params.quantity;

    let prodGroup = productMap.get(productKey);
    if (!prodGroup) {
      prodGroup = {
        key: productKey,
        product_name: params.productName.trim() || productDisplayName,
        product_name_bn: params.productNameBn.trim(),
        display_name: productDisplayName,
        total_quantity: 0,
        total_weight_kg: 0,
        order_count: 0,
        order_ids: [],
        variations: [],
        variationMap: new Map(),
      };
      productMap.set(productKey, prodGroup);
    } else if (!prodGroup.product_name_bn && params.productNameBn.trim()) {
      prodGroup.product_name_bn = params.productNameBn.trim();
      prodGroup.display_name = params.productNameBn.trim();
    }

    prodGroup.total_quantity += params.quantity;
    prodGroup.total_weight_kg += lineWeight;

    if (!prodGroup.order_ids.includes(params.orderId)) {
      prodGroup.order_ids.push(params.orderId);
      prodGroup.order_count += 1;
    }

    let varGroup = prodGroup.variationMap.get(variationKey);
    if (!varGroup) {
      varGroup = {
        key: variationKey,
        variant_name: params.variantName.trim(),
        variant_name_bn: params.variantNameBn.trim(),
        display_name: variantDisplayName,
        sku: params.sku.trim(),
        quantity: params.quantity,
        unit_weight_kg: params.unitWeightKg,
      };
      prodGroup.variationMap.set(variationKey, varGroup);
    } else {
      varGroup.quantity += params.quantity;
      if (!varGroup.variant_name_bn && params.variantNameBn.trim()) {
        varGroup.variant_name_bn = params.variantNameBn.trim();
        varGroup.display_name = params.variantNameBn.trim();
      }
    }
  };

  for (const order of orders) {
    if (!order.items || !Array.isArray(order.items)) continue;

    for (const item of order.items) {
      const isComboItem =
        Boolean(item.is_combo) ||
        (Array.isArray(item.combo_components) && item.combo_components.length > 0);

      if (isComboItem && Array.isArray(item.combo_components) && item.combo_components.length > 0) {
        const comboQty = Number(item.quantity) || 1;

        for (const comp of item.combo_components) {
          const compProdName = (comp.product_name || "Unknown Product").trim();
          const compProdNameBn = (comp.product_name_bn || "").trim();
          const compVarName = (comp.variant_name || "").trim();
          const compVarNameBn = (comp.variant_name_bn || "").trim();
          const compSku = (comp.sku || "").trim();
          const compProdId = comp.product_id ? String(comp.product_id).trim() : "";
          const compVarId = comp.component_variant_id
            ? String(comp.component_variant_id).trim()
            : "";

          const singleCompQty = Number(comp.quantity) || 1;
          const totalCompQty = singleCompQty * comboQty;
          const unitWeightKg =
            comp.weight_grams && comp.weight_grams > 0
              ? comp.weight_grams / 1000
              : extractUnitWeightKg(compVarName, compProdName, compSku, compVarNameBn, compProdNameBn);

          addEntry({
            orderId: order.id,
            productId: compProdId,
            productName: compProdName,
            productNameBn: compProdNameBn,
            variantId: compVarId,
            variantName: compVarName,
            variantNameBn: compVarNameBn,
            sku: compSku,
            quantity: totalCompQty,
            unitWeightKg,
          });
        }
      } else {
        const prodName = (item.product_name || "Unknown Product").trim();
        const prodNameBn = (item.product_name_bn || "").trim();
        const variantName = (item.variant_name || "").trim();
        const variantNameBn = (item.variant_name_bn || "").trim();
        const sku = (item.sku || "").trim();
        const itemProdId = item.product_id ? String(item.product_id).trim() : "";
        const itemVarId = item.variant_id ? String(item.variant_id).trim() : "";
        const qty = Number(item.quantity) || 1;

        const unitWeightKg =
          item.weight_grams && item.weight_grams > 0
            ? item.weight_grams / 1000
            : item.weight_kg && item.weight_kg > 0
              ? item.weight_kg
              : extractUnitWeightKg(variantName, prodName, sku, variantNameBn, prodNameBn);

        addEntry({
          orderId: order.id,
          productId: itemProdId,
          productName: prodName,
          productNameBn: prodNameBn,
          variantId: itemVarId,
          variantName,
          variantNameBn,
          sku,
          quantity: qty,
          unitWeightKg,
        });
      }
    }
  }

  return Array.from(productMap.values())
    .map(({ variationMap, ...prod }) => ({
      ...prod,
      variations: Array.from(variationMap.values()).sort((a, b) => {
        if (b.unit_weight_kg !== a.unit_weight_kg) {
          return b.unit_weight_kg - a.unit_weight_kg;
        }
        return a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" });
      }),
    }))
    .sort((a, b) =>
      a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" })
    );
}
