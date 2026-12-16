import { enqueueAndDispatch } from "@/lib/outbox";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isValidUuid } from "@/lib/security";

export interface DispatchOrderStatusOutboxParams {
  orderId: string;
  orderNumber: string;
  newStatus:
    | "pending"
    | "confirmed"
    | "processing"
    | "shipped"
    | "delivered"
    | "partially_delivered"
    | "cancelled"
    | "returned";
  previousStatus?: string;
  customerPhone: string;
  customerName?: string;
  grandTotal?: number;
  courierName?: string;
  trackingCode?: string;
  trackingUrl?: string;
  triggerMetaCapi?: boolean;
  idempotencyStatusKey?: string;
}

/**
 * Enqueues an `order.status_updated` event in the transactional outbox so
 * Inngest dispatches customer SMS notifications and Meta CAPI side effects.
 */
export async function dispatchOrderStatusOutbox(
  params: DispatchOrderStatusOutboxParams
): Promise<void> {
  const aggregateId = params.orderId || params.orderNumber;
  const statusForKey = params.idempotencyStatusKey || params.newStatus;
  const normalizedStatus =
    params.newStatus === "partially_delivered" ? "delivered" : params.newStatus;

  await enqueueAndDispatch({
    eventName: "order.status_updated",
    aggregateType: "order",
    aggregateId,
    idempotencyKey: `order.status:${aggregateId}:${statusForKey}`,
    payload: {
      orderId: aggregateId,
      orderNumber: params.orderNumber,
      newStatus: normalizedStatus,
      previousStatus: params.previousStatus,
      customerPhone: params.customerPhone,
      customerName: params.customerName,
      grandTotal: params.grandTotal,
      courierName: params.courierName,
      trackingCode: params.trackingCode,
      trackingUrl: params.trackingUrl,
      triggerMetaCapi: params.triggerMetaCapi ?? true,
    },
  });
}

/**
 * Queries an order by UUID and enqueues a `delivered` outbox event if it is
 * currently in `delivered` status (e.g. after shipment completion triggers).
 */
export async function dispatchDeliveredOutboxForOrderId(
  orderUuid: string,
  previousStatus?: string
): Promise<void> {
  if (!isValidUuid(orderUuid)) return;
  if (previousStatus === "delivered") return;

  try {
    const client = getSupabaseAdmin();
    const { data: orderRow } = await client
      .from("orders")
      .select(
        "id, order_number, status, customer_name, customer_phone, shipping_phone, shipping_address, grand_total, shipping_method_name, courier_tracking_code, courier_tracking_url"
      )
      .eq("id", orderUuid)
      .maybeSingle();

    if (!orderRow || orderRow.status !== "delivered") return;

    const customerPhone =
      orderRow.customer_phone ||
      orderRow.shipping_phone ||
      (orderRow.shipping_address as any)?.phone ||
      "";

    await dispatchOrderStatusOutbox({
      orderId: orderRow.id,
      orderNumber: orderRow.order_number,
      newStatus: "delivered",
      previousStatus: previousStatus || "shipped",
      customerPhone,
      customerName:
        orderRow.customer_name ||
        (orderRow.shipping_address as any)?.recipient_name,
      grandTotal: Number(orderRow.grand_total) || 0,
      courierName: orderRow.shipping_method_name || undefined,
      trackingCode: orderRow.courier_tracking_code || undefined,
      trackingUrl: orderRow.courier_tracking_url || undefined,
      triggerMetaCapi: true,
      idempotencyStatusKey: "delivered",
    });
  } catch (err) {
    console.warn("[OrderStatusOutbox] Failed to dispatch delivered outbox:", err);
  }
}
