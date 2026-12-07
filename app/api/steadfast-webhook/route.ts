import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { enqueueAndDispatch } from "@/lib/outbox";
import { createNotificationInternal } from "@/lib/notifications-service";
import { timingSafeTokenEqual } from "@/lib/server-security";
import { safePublicErrorMessage, sanitizePostgrestFilterTerm } from "@/lib/security";
import { reconcileOrderPaymentsInLedger } from "@/lib/order-payment-sync";
import { deriveOrderPaymentStatus, getOrderAdvancePaid } from "@/lib/order-payment-utils";

interface WebhookResult {
  success: boolean;
  status: string;
  message?: string;
  order_number?: string;
  order_id?: string;
  reason?: string;
}

interface MatchedWebhookOrder {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  fulfillment_status: string;
  grand_total: number;
  advance_paid: number;
  amount_paid: number;
  delivered_at?: string | null;
  courier_consignment_id?: string;
  courier_invoice?: string;
  courier_tracking_code?: string;
  courier_tracking_url?: string;
  shipping_address?: any;
  customer_name?: string;
  customer_phone?: string;
  customer_alternative_phone?: string;
  shipping_phone?: string;
}

const PRE_SHIPPED_ORDER_STATUSES = new Set([
  "pending",
  "confirmed",
  "processing",
]);

export async function POST(req: NextRequest): Promise<NextResponse> {
  const idempotencyKey =
    req.headers.get("idempotency-key") ||
    req.headers.get("x-idempotency-key") ||
    null;

  // 1. Fail-closed Bearer token verification against STEADFAST_WEBHOOK_TOKEN
  const expectedToken = (process.env.STEADFAST_WEBHOOK_TOKEN || "").trim();
  if (!expectedToken) {
    console.error("[Steadfast Webhook] STEADFAST_WEBHOOK_TOKEN is not configured.");
    return NextResponse.json(
      { success: false, error: "Webhook authentication is not configured." },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get("authorization") || "";
  const tokenMatch = authHeader.replace(/^Bearer\s+/i, "").trim();

  if (!timingSafeTokenEqual(tokenMatch, expectedToken)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized: Invalid or missing Bearer token." },
      { status: 401 }
    );
  }

  // 2. Parse request JSON payload
  let payload: any = null;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json(
      { success: false, error: "Invalid webhook payload." },
      { status: 400 }
    );
  }

  const adminClient = getSupabaseAdmin();

  const notificationType: string = String(payload?.notification_type || "unknown").trim();
  const rawConsignmentId =
    payload?.consignment_id != null ? String(payload.consignment_id).trim() : null;
  const rawInvoice = payload?.invoice != null ? String(payload.invoice).trim() : null;
  const rawTrackingCode =
    payload?.tracking_code != null ? String(payload.tracking_code).trim() : null;

  const safeConsignmentId = rawConsignmentId ? sanitizePostgrestFilterTerm(rawConsignmentId) : "";
  const safeInvoice = rawInvoice ? sanitizePostgrestFilterTerm(rawInvoice) : "";

  // 3. Idempotency Check: prevent duplicate processing if same event was already processed
  if (idempotencyKey) {
    try {
      const { data: existingLog } = await adminClient
        .from("courier_webhook_logs")
        .select("id, status, response_data")
        .eq("idempotency_key", idempotencyKey)
        .in("status", ["processed", "already_processed"])
        .maybeSingle();

      if (existingLog) {
        return NextResponse.json(
          {
            success: true,
            status: "already_processed",
            message: "Duplicate event detected via Idempotency-Key. Skipped redundant processing.",
            idempotency_key: idempotencyKey,
          },
          { status: 200 }
        );
      }
    } catch (idemErr) {
      console.warn("[Steadfast Webhook] Idempotency check query failed:", idemErr);
    }
  }

  // 4. Resolve Order from Database
  let matchedOrder: MatchedWebhookOrder | null = null;

  if (safeConsignmentId || safeInvoice) {
    try {
      let query = adminClient
        .from("orders")
        .select(
          "id, order_number, status, payment_status, fulfillment_status, grand_total, advance_paid, amount_paid, delivered_at, courier_consignment_id, courier_invoice, courier_tracking_code, courier_tracking_url, shipping_address, customer_name, customer_phone, customer_alternative_phone, shipping_phone"
        );

      if (safeConsignmentId && safeInvoice) {
        query = query.or(
          `courier_consignment_id.eq.${safeConsignmentId},courier_invoice.eq.${safeInvoice},order_number.eq.${safeInvoice}`
        );
      } else if (safeConsignmentId) {
        query = query.eq("courier_consignment_id", safeConsignmentId);
      } else if (safeInvoice) {
        query = query.or(`courier_invoice.eq.${safeInvoice},order_number.eq.${safeInvoice}`);
      }

      const { data: ordersList } = await query.limit(1);
      if (ordersList && ordersList.length > 0) {
        matchedOrder = ordersList[0];
      }
    } catch (lookupErr) {
      console.error("[Steadfast Webhook] Order lookup failed:", lookupErr);
    }
  }

  // 5. Handle Unknown / Missing Orders
  // Per specification: Return 200 OK so Steadfast does not fail delivery health scores
  if (!matchedOrder && (rawConsignmentId || rawInvoice)) {
    const notFoundResult: WebhookResult = {
      success: false,
      status: "order_not_found",
      reason: "No matching order found for supplied identifiers.",
    };

    await logWebhookExecution({
      idempotencyKey,
      notificationType,
      consignmentId: rawConsignmentId,
      invoice: rawInvoice,
      orderId: null,
      orderNumber: null,
      payload,
      status: "order_not_found",
      responseData: notFoundResult,
      errorMessage: `No matching order found for consignment: '${rawConsignmentId}', invoice: '${rawInvoice}'.`,
    });

    return NextResponse.json(notFoundResult, { status: 200 });
  }

  // 6. Process Webhook Event by Notification Type
  const result: WebhookResult = {
    success: true,
    status: "processed",
    order_number: matchedOrder?.order_number,
    order_id: matchedOrder?.id,
  };

  try {
    const nowIso = new Date().toISOString();

    switch (notificationType) {
      // -----------------------------------------------------------------------
      // EVENT: delivery_status
      // -----------------------------------------------------------------------
      case "delivery_status": {
        if (!matchedOrder) break;

        const sfStatus = String(payload.status || "").toLowerCase().trim();
        const codAmount = payload.cod_amount != null ? Number(payload.cod_amount) : null;
        const deliveryCharge = payload.delivery_charge != null ? Number(payload.delivery_charge) : null;
        const trackingMessage = payload.tracking_message || "";
        let eventTimestamp = nowIso;
        if (payload.updated_at) {
          const parsedUpdatedAt = new Date(payload.updated_at);
          if (!Number.isNaN(parsedUpdatedAt.getTime())) {
            eventTimestamp = parsedUpdatedAt.toISOString();
          }
        }

        if (sfStatus === "delivered") {
          const advancePaid = getOrderAdvancePaid(matchedOrder);
          const grandTotal = Math.max(0, Number(matchedOrder.grand_total) || 0);
          const hasCodAmount = codAmount !== null && !isNaN(codAmount);
          const collectedCod = hasCodAmount
            ? Math.max(0, codAmount)
            : Math.max(0, grandTotal - advancePaid);
          const totalPaid = hasCodAmount
            ? advancePaid + collectedCod
            : Math.max(advancePaid, grandTotal);
          const derivedPaymentStatus = deriveOrderPaymentStatus(
            grandTotal,
            totalPaid,
            matchedOrder.payment_status
          );

          // Rule: full sync to delivered + derived payment_status + fulfilled + update amount_paid & delivery charge
          const updatePayload: Record<string, any> = {
            status: "delivered",
            payment_status: derivedPaymentStatus,
            fulfillment_status: "fulfilled",
            amount_paid: totalPaid,
            delivered_at: eventTimestamp,
            updated_at: nowIso,
          };

          if (deliveryCharge !== null && !isNaN(deliveryCharge)) {
            updatePayload.courier_delivery_charge = deliveryCharge;
          }

          await adminClient
            .from("orders")
            .update(updatePayload)
            .eq("id", matchedOrder.id);

          await reconcileOrderPaymentsInLedger({
            client: adminClient,
            orderUuid: matchedOrder.id,
            status: "delivered",
            deliveredAt: eventTimestamp,
            paymentMethod: "cod",
            provider: "steadfast",
            targetAdvancePaid: advancePaid,
            targetAmountPaid: totalPaid,
            transactionRef: rawConsignmentId
              ? `SF-DELIV-${rawConsignmentId}`
              : `SF-DELIV-${matchedOrder.order_number}`,
            paidAtIso: eventTimestamp,
          });

          // Add timeline event
          await adminClient.from("order_events").insert({
            order_id: matchedOrder.id,
            event_type: "courier_status_delivered",
            from_value: matchedOrder.status,
            to_value: "delivered",
            message: trackingMessage || "Parcel delivered successfully by Steadfast Courier",
            actor_id: null,
          });

          result.message = "Order marked as delivered with COD collection synced.";

          // Trigger automated customer SMS notification and Meta CAPI via Outbox
          dispatchWebhookOrderStatusOutbox({
            matchedOrder,
            newStatus: "delivered",
            idempotencySuffix: "delivered:webhook",
            rawTrackingCode,
            rawConsignmentId,
            logLabel: "delivered",
          });
        } else if (sfStatus === "partial_delivered") {
          const advancePaid = getOrderAdvancePaid(matchedOrder);
          const grandTotal = Math.max(0, Number(matchedOrder.grand_total) || 0);
          const hasCodAmount = codAmount !== null && !isNaN(codAmount);
          const collectedCod = hasCodAmount ? Math.max(0, codAmount) : 0;
          const totalPaid = advancePaid + collectedCod;
          const derivedPaymentStatus = deriveOrderPaymentStatus(
            grandTotal,
            totalPaid,
            matchedOrder.payment_status
          );

          // Rule: mark as delivered, derive payment_status + update amount_paid & delivery charge
          const updatePayload: Record<string, any> = {
            status: "delivered",
            payment_status: derivedPaymentStatus,
            amount_paid: totalPaid,
            delivered_at: eventTimestamp,
            updated_at: nowIso,
          };

          if (deliveryCharge !== null && !isNaN(deliveryCharge)) {
            updatePayload.courier_delivery_charge = deliveryCharge;
          }

          await adminClient
            .from("orders")
            .update(updatePayload)
            .eq("id", matchedOrder.id);

          await reconcileOrderPaymentsInLedger({
            client: adminClient,
            orderUuid: matchedOrder.id,
            status: "delivered",
            deliveredAt: eventTimestamp,
            paymentMethod: "cod",
            provider: "steadfast",
            targetAdvancePaid: advancePaid,
            targetAmountPaid: totalPaid,
            transactionRef: rawConsignmentId
              ? `SF-PARTIAL-${rawConsignmentId}`
              : `SF-PARTIAL-${matchedOrder.order_number}`,
            paidAtIso: eventTimestamp,
          });

          await adminClient.from("order_events").insert({
            order_id: matchedOrder.id,
            event_type: "courier_status_partial_delivered",
            from_value: matchedOrder.status,
            to_value: "delivered",
            message: trackingMessage || "Parcel partially delivered by Steadfast Courier",
            actor_id: null,
          });

          // Trigger order status change notification for partial delivery per user specification
          await createNotificationInternal({
            type: "order_status_changed",
            title: `Order ${matchedOrder.order_number} Partially Delivered`,
            message: `Steadfast marked order as partially delivered${
              hasCodAmount ? ` (COD collected: ৳${collectedCod})` : ""
            }.${trackingMessage ? ` Note: ${trackingMessage}` : ""}`,
            data: {
              order_id: matchedOrder.id,
              order_number: matchedOrder.order_number,
              consignment_id: rawConsignmentId,
              status: "partially_delivered",
              previous_status: matchedOrder.status,
              payment_status: derivedPaymentStatus,
              advance_paid: advancePaid,
              amount_paid: totalPaid,
              source: "courier_webhook",
              link: `/admin/orders?search=${encodeURIComponent(matchedOrder.order_number)}`,
            },
          });

          result.message = "Order marked as delivered (partially paid).";

          // Trigger automated customer SMS notification and Meta CAPI via Outbox (partial delivery)
          dispatchWebhookOrderStatusOutbox({
            matchedOrder,
            newStatus: "delivered",
            idempotencySuffix: "partial_delivered:webhook",
            rawTrackingCode,
            rawConsignmentId,
            logLabel: "partial delivered",
          });
        } else if (sfStatus === "cancelled") {
          // Database Trigger Rule:
          // If order is currently 'shipped', transitioning to 'cancelled' is blocked by DB trigger;
          // it must transition to 'returned'. If in 'processing', transition to 'cancelled'.
          const isShipped = matchedOrder.status === "shipped";
          const newStatus = isShipped ? "returned" : "cancelled";

          const updatePayload: Record<string, any> = {
            status: newStatus,
            updated_at: nowIso,
          };

          if (newStatus === "cancelled") {
            updatePayload.cancelled_at = eventTimestamp;
            updatePayload.cancel_reason =
              "Cancelled by Steadfast Courier" +
              (trackingMessage ? `: ${trackingMessage}` : "");
          }

          await adminClient
            .from("orders")
            .update(updatePayload)
            .eq("id", matchedOrder.id);

          await adminClient.from("order_events").insert({
            order_id: matchedOrder.id,
            event_type: isShipped ? "courier_parcel_returned" : "courier_parcel_cancelled",
            from_value: matchedOrder.status,
            to_value: newStatus,
            message: trackingMessage || `Parcel ${newStatus} by Steadfast Courier`,
            actor_id: null,
          });

          // Trigger order status change notification for courier cancellation / return
          await createNotificationInternal({
            type: "order_status_changed",
            title: `Order ${matchedOrder.order_number} ${isShipped ? "Returned" : "Cancelled"} by Courier`,
            message: `Order ${matchedOrder.order_number} was marked as ${newStatus} by Steadfast Courier.${
              trackingMessage ? ` Note: ${trackingMessage}` : ""
            }`,
            data: {
              order_id: matchedOrder.id,
              order_number: matchedOrder.order_number,
              consignment_id: rawConsignmentId,
              status: newStatus,
              previous_status: matchedOrder.status,
              source: "courier_webhook",
              link: `/admin/orders?search=${encodeURIComponent(matchedOrder.order_number)}`,
            },
          });

          result.message = `Order status transitioned to '${newStatus}'.`;
        } else if (sfStatus === "pending" && PRE_SHIPPED_ORDER_STATUSES.has(matchedOrder.status)) {
          const updatePayload: Record<string, any> = {
            status: "shipped",
            shipped_at: eventTimestamp,
            is_paused: false,
            updated_at: nowIso,
          };

          if (deliveryCharge !== null && !isNaN(deliveryCharge) && deliveryCharge > 0) {
            updatePayload.courier_delivery_charge = deliveryCharge;
          }

          const updateRes = await adminClient
            .from("orders")
            .update(updatePayload)
            .eq("id", matchedOrder.id);

          if (updateRes?.error) {
            throw new Error(updateRes.error.message || "Failed to update order status to shipped.");
          }

          await adminClient.from("order_events").insert({
            order_id: matchedOrder.id,
            event_type: "courier_status_shipped",
            from_value: matchedOrder.status,
            to_value: "shipped",
            message: trackingMessage || "Parcel marked as pending by Steadfast Courier",
            actor_id: null,
          });

          dispatchWebhookOrderStatusOutbox({
            matchedOrder,
            newStatus: "shipped",
            idempotencySuffix: "shipped:webhook",
            rawTrackingCode,
            rawConsignmentId,
            logLabel: "shipped",
          });

          result.message = "Order marked as shipped.";
        } else {
          // Status like 'in_transit', 'hold', or 'pending' on an already shipped/finalized order
          if (trackingMessage) {
            await adminClient.from("order_events").insert({
              order_id: matchedOrder.id,
              event_type: "courier_tracking_step",
              from_value: matchedOrder.status,
              to_value: matchedOrder.status,
              message: trackingMessage,
              actor_id: null,
            });
          }
          result.message =
            sfStatus === "pending"
              ? `Order courier update acknowledged (status: pending; order remains ${matchedOrder.status}).`
              : `Order courier update acknowledged (status: ${sfStatus}).`;
        }
        break;
      }

      // -----------------------------------------------------------------------
      // EVENT: tracking_update
      // -----------------------------------------------------------------------
      case "tracking_update": {
        if (!matchedOrder) break;

        const trackingMessage = String(payload.tracking_message || "").trim();
        if (trackingMessage) {
          await adminClient.from("order_events").insert({
            order_id: matchedOrder.id,
            event_type: "courier_tracking_step",
            from_value: null,
            to_value: null,
            message: trackingMessage,
            actor_id: null,
          });
        }
        result.message = "Tracking checkpoint recorded on order.";
        break;
      }

      // -----------------------------------------------------------------------
      // EVENT: consignment_update
      // -----------------------------------------------------------------------
      case "consignment_update": {
        if (!matchedOrder) break;

        const changedList = Array.isArray(payload.changed) ? payload.changed : [];
        const changedDesc = changedList.length > 0 ? changedList.join(", ") : "Parcel details";

        await adminClient.from("order_events").insert({
          order_id: matchedOrder.id,
          event_type: "courier_consignment_modified",
          from_value: null,
          to_value: null,
          message: `Steadfast consignment modified (${changedDesc})`,
          actor_id: null,
        });

        result.message = "Consignment modification recorded on order.";
        break;
      }

      // -----------------------------------------------------------------------
      // EVENT: return_request / cancel_request
      // -----------------------------------------------------------------------
      case "return_request":
      case "cancel_request": {
        if (!matchedOrder) break;

        const reason = String(payload.reason || payload.note || "No reason specified").trim();

        await adminClient.from("order_events").insert({
          order_id: matchedOrder.id,
          event_type: "courier_return_request",
          from_value: null,
          to_value: null,
          message: `Steadfast return request received: ${reason}`,
          actor_id: null,
        });

        // Trigger high-priority admin alert notification per user specification
        await createNotificationInternal({
          type: "system_alert",
          title: `Steadfast Return Request: Order ${matchedOrder.order_number}`,
          message: `A return request was raised by Steadfast for Order ${matchedOrder.order_number}. Reason: ${reason}`,
          data: {
            order_id: matchedOrder.id,
            order_number: matchedOrder.order_number,
            consignment_id: rawConsignmentId,
            link: `/admin/orders?search=${encodeURIComponent(matchedOrder.order_number)}`,
          },
        });

        result.message = "Return/cancel request recorded with admin notification.";
        break;
      }

      // -----------------------------------------------------------------------
      // OTHER EVENTS: return_list_accepted, payment_request, pickup_request, user_update
      // -----------------------------------------------------------------------
      default: {
        result.message = "Webhook notification acknowledged.";
        break;
      }
    }
  } catch (err: any) {
    console.error(`[Steadfast Webhook] Processing error for event ${notificationType}:`, err);
    result.success = false;
    result.status = "error";
    result.message = safePublicErrorMessage("Internal processing error occurred.");

    await logWebhookExecution({
      idempotencyKey,
      notificationType,
      consignmentId: rawConsignmentId,
      invoice: rawInvoice,
      orderId: matchedOrder?.id || null,
      orderNumber: matchedOrder?.order_number || null,
      payload,
      status: "error",
      responseData: result,
      errorMessage: err?.message,
    });

    // If server fails unexpectedly, return 500 so Steadfast retry schedule takes effect
    return NextResponse.json(
      { success: false, error: safePublicErrorMessage("Internal webhook processing error.") },
      { status: 500 }
    );
  }

  // 7. Record Successful Execution in Audit Log
  await logWebhookExecution({
    idempotencyKey,
    notificationType,
    consignmentId: rawConsignmentId,
    invoice: rawInvoice,
    orderId: matchedOrder?.id || null,
    orderNumber: matchedOrder?.order_number || null,
    payload,
    status: "processed",
    responseData: result,
  });

  return NextResponse.json(result, { status: 200 });
}

/**
 * Enqueues order status SMS / CAPI / Web Push side effects via Outbox.
 */
function dispatchWebhookOrderStatusOutbox(params: {
  matchedOrder: MatchedWebhookOrder;
  newStatus: "shipped" | "delivered";
  idempotencySuffix: string;
  rawTrackingCode: string | null;
  rawConsignmentId: string | null;
  logLabel: string;
}) {
  const {
    matchedOrder,
    newStatus,
    idempotencySuffix,
    rawTrackingCode,
    rawConsignmentId,
    logLabel,
  } = params;

  const customerPhone =
    matchedOrder.customer_phone ||
    matchedOrder.shipping_phone ||
    matchedOrder.shipping_address?.phone ||
    matchedOrder.customer_alternative_phone ||
    "";

  enqueueAndDispatch({
    eventName: "order.status_updated",
    aggregateType: "order",
    aggregateId: matchedOrder.id,
    idempotencyKey: `order.status:${matchedOrder.id}:${idempotencySuffix}`,
    payload: {
      orderId: matchedOrder.id,
      orderNumber: matchedOrder.order_number,
      newStatus,
      previousStatus: matchedOrder.status,
      customerPhone,
      customerName: matchedOrder.customer_name || matchedOrder.shipping_address?.recipient_name,
      grandTotal: matchedOrder.grand_total,
      courierName: "Steadfast Courier",
      trackingCode:
        rawTrackingCode ||
        matchedOrder.courier_tracking_code ||
        rawConsignmentId ||
        matchedOrder.courier_consignment_id,
      trackingUrl:
        matchedOrder.courier_tracking_url ||
        (rawTrackingCode ? `https://steadfast.com.bd/t/${rawTrackingCode}` : undefined),
      triggerMetaCapi: true,
    },
  }).catch((outboxErr) => {
    console.warn(`[Steadfast Webhook] Background Outbox enqueue error (${logLabel}):`, outboxErr);
  });
}

/**
 * Audit helper: writes each received webhook event to public.courier_webhook_logs
 */
async function logWebhookExecution(params: {
  idempotencyKey: string | null;
  notificationType: string;
  consignmentId: string | null;
  invoice: string | null;
  orderId: string | null;
  orderNumber: string | null;
  payload: any;
  status: string;
  responseData: any;
  errorMessage?: string;
}) {
  try {
    const adminClient = getSupabaseAdmin();
    await adminClient.from("courier_webhook_logs").insert({
      idempotency_key: params.idempotencyKey,
      notification_type: params.notificationType,
      consignment_id: params.consignmentId,
      invoice: params.invoice,
      order_id: params.orderId,
      order_number: params.orderNumber,
      payload: params.payload || {},
      status: params.status,
      response_data: params.responseData || {},
      error_message: params.errorMessage || null,
    });
  } catch (logErr) {
    console.warn("[Steadfast Webhook] Failed to write audit log:", logErr);
  }
}

