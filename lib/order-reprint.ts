import { Order } from "@/types/order";
import { getOrderEffectivePaid, isOrderDeliveredStatus } from "@/lib/order-payment-utils";
import { resolveOrderWeightKg, formatWeightKgDisplay } from "@/lib/order-weight";

export interface OrderCourierSnapshot {
  recipient_name: string;
  phone: string;
  alternative_phone: string;
  address_line: string;
  district: string;
  division: string;
  cod_amount: number;
  total_weight_kg?: number;
}

export interface OrderReprintDiffItem {
  field: string;
  old: string;
  new: string;
}

/**
 * Builds a standardized courier-relevant fields snapshot from an Order object.
 * Strictly monitors:
 * 1. Recipient Name
 * 2. Contact Phone (customer phone / shipping address phone)
 * 3. Alternative Phone
 * 4. Delivery Address (address line, district, division)
 * 5. COD Amount
 */
export function buildOrderCourierSnapshot(order: Order): OrderCourierSnapshot {
  const recipientName = (order.address?.recipient_name || order.customer || "").trim();
  const phone = (order.address?.phone || order.shipping_phone || order.phone || "").trim();
  const altPhone = (order.alternative_phone || "").trim();
  const addressLine = (order.address?.address_line || "").trim();
  const district = (order.address?.district || "").trim();
  const division = (order.address?.division || "").trim();

  const isPaid = order.payment === "paid";
  const grandTotal = Number(order.grand_total) || 0;
  const effectivePaid = getOrderEffectivePaid(order);
  const codAmount = isPaid ? 0 : Math.max(0, Math.round(grandTotal - effectivePaid));

  const totalWeightKg = resolveOrderWeightKg(order);

  return {
    recipient_name: recipientName,
    phone,
    alternative_phone: altPhone,
    address_line: addressLine,
    district,
    division,
    cod_amount: codAmount,
    total_weight_kg: totalWeightKg,
  };
}

/**
 * Returns true if the order has reached a finalized/post-delivery state where
 * shipping label reprinting is no longer applicable.
 */
export function isOrderReprintExempt(
  order: Pick<Order, "status" | "delivered_at"> | { status?: string | null; delivered_at?: string | null }
): boolean {
  const status = (order.status || "").toLowerCase().trim();
  return (
    status === "cancelled" ||
    status === "returned" ||
    isOrderDeliveredStatus(order.status, order.delivered_at)
  );
}

/**
 * Calculates field-by-field differences between the current order courier state
 * and the snapshot recorded when the order was last printed.
 * Returns an empty array if the order was never printed or is finalized/delivered.
 */
export function getOrderReprintDiff(order: Order): OrderReprintDiffItem[] {
  if (!order.printed_at || !order.printed_courier_snapshot || isOrderReprintExempt(order)) {
    return [];
  }

  const current = buildOrderCourierSnapshot(order);
  const printed = order.printed_courier_snapshot as Partial<OrderCourierSnapshot>;
  const diffs: OrderReprintDiffItem[] = [];

  const prevName = (printed.recipient_name || "").trim();
  if (current.recipient_name !== prevName) {
    diffs.push({
      field: "Recipient Name",
      old: prevName || "(Empty)",
      new: current.recipient_name || "(Empty)",
    });
  }

  const prevPhone = (printed.phone || "").trim();
  if (current.phone !== prevPhone) {
    diffs.push({
      field: "Contact Phone",
      old: prevPhone || "(Empty)",
      new: current.phone || "(Empty)",
    });
  }

  const prevAltPhone = (printed.alternative_phone || "").trim();
  if (current.alternative_phone !== prevAltPhone) {
    diffs.push({
      field: "Alternative Phone",
      old: prevAltPhone || "(None)",
      new: current.alternative_phone || "(None)",
    });
  }

  const prevAddressLine = (printed.address_line || "").trim();
  const prevDistrict = (printed.district || "").trim();
  const prevDivision = (printed.division || "").trim();

  const addressChanged =
    current.address_line !== prevAddressLine ||
    current.district !== prevDistrict ||
    current.division !== prevDivision;

  if (addressChanged) {
    const oldFull = [prevAddressLine, prevDistrict, prevDivision].filter(Boolean).join(", ");
    const newFull = [current.address_line, current.district, current.division].filter(Boolean).join(", ");
    diffs.push({
      field: "Delivery Address",
      old: oldFull || "(Empty)",
      new: newFull || "(Empty)",
    });
  }

  const prevCod = Number(printed.cod_amount) || 0;
  if (current.cod_amount !== prevCod) {
    diffs.push({
      field: "COD Amount",
      old: `৳${prevCod.toLocaleString()}`,
      new: `৳${current.cod_amount.toLocaleString()}`,
    });
  }

  // Only compare parcel weight when the printed snapshot recorded total_weight_kg
  if (printed.total_weight_kg !== undefined && printed.total_weight_kg !== null) {
    const prevWeight = Math.round(Number(printed.total_weight_kg) * 1000) / 1000;
    const currWeight = current.total_weight_kg ?? 0;
    if (Math.abs(currWeight - prevWeight) > 0.0005) {
      diffs.push({
        field: "Parcel Weight",
        old: formatWeightKgDisplay(prevWeight),
        new: formatWeightKgDisplay(currWeight),
      });
    }
  }

  return diffs;
}

/**
 * Returns true strictly if the order was previously printed, is not finalized/delivered,
 * and has courier-related field modifications that have not been reprinted.
 */
export function isOrderReprintRequired(order: Order): boolean {
  return getOrderReprintDiff(order).length > 0;
}

/**
 * Returns true if an active (non-finalized, non-delivered) order requires
 * label reprint based on either the persisted `reprint_required` flag or
 * a live courier snapshot diff.
 */
export function hasOrderPendingReprint(
  order: {
    status?: string | null;
    delivered_at?: string | null;
    reprint_required?: boolean | null;
    printed_at?: string | null;
    printed_courier_snapshot?: Order["printed_courier_snapshot"];
  }
): boolean {
  if (isOrderReprintExempt(order)) {
    return false;
  }
  if (order.reprint_required) {
    return true;
  }
  if (order.printed_at && order.printed_courier_snapshot) {
    return isOrderReprintRequired(order as Order);
  }
  return false;
}

/**
 * Formats diff items into a readable summary string.
 */
export function formatOrderReprintDiffSummary(diffs: OrderReprintDiffItem[]): string {
  if (diffs.length === 0) return "";
  return diffs.map((d) => `${d.field}: ${d.old} → ${d.new}`).join("; ");
}

