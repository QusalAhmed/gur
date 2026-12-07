import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isValidUuid } from "@/lib/security";

export interface MergeOrderAttributionParams {
  orderId: string;
  topLevel?: Record<string, unknown>;
  metaTracking?: Record<string, unknown>;
  smsSent?: Record<string, unknown>;
  client?: SupabaseClient;
}

function stripUndefinedKeys(
  input?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (val !== undefined) {
      out[key] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function asPlainObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/**
 * Atomically deep-merges `topLevel`, `meta_tracking`, and `sms_sent` keys into
 * `orders.attribution` via PostgreSQL `public.merge_order_attribution`, preventing
 * concurrent writers from wiping sibling keys. Never performs a blind overwrite
 * if a read fallback fails.
 */
export async function mergeOrderAttribution(
  params: MergeOrderAttributionParams
): Promise<{
  success: boolean;
  attribution?: Record<string, unknown> | null;
  error?: string;
}> {
  const orderId = typeof params.orderId === "string" ? params.orderId.trim() : "";
  if (!isValidUuid(orderId)) {
    return { success: false, error: "Invalid orderId UUID" };
  }

  const sanitizedTop = stripUndefinedKeys(params.topLevel);
  if (sanitizedTop) {
    delete sanitizedTop.meta_tracking;
    delete sanitizedTop.sms_sent;
  }
  const sanitizedMeta = stripUndefinedKeys(params.metaTracking);
  const sanitizedSms = stripUndefinedKeys(params.smsSent);

  if (
    (!sanitizedTop || Object.keys(sanitizedTop).length === 0) &&
    !sanitizedMeta &&
    !sanitizedSms
  ) {
    return { success: true, attribution: null };
  }

  const client = params.client || getSupabaseAdmin();

  if (typeof (client as any).rpc === "function") {
    const { data, error } = await (client as any).rpc("merge_order_attribution", {
      p_order_id: orderId,
      p_top_level: sanitizedTop || {},
      p_meta_tracking: sanitizedMeta || null,
      p_sms_sent: sanitizedSms || null,
    });

    if (!error) {
      return {
        success: true,
        attribution: data ? asPlainObject(data) : null,
      };
    }

    const msg = String(error.message || "");
    const isMissingRpc =
      error.code === "PGRST202" ||
      error.code === "42883" ||
      msg.includes("merge_order_attribution");

    if (!isMissingRpc) {
      return {
        success: false,
        error: msg || "Failed to merge order attribution",
      };
    }
  }

  // Fallback only when RPC is unavailable (e.g. unit-test mocks without rpc())
  const { data: existingRow, error: readErr } = await client
    .from("orders")
    .select("attribution")
    .eq("id", orderId)
    .maybeSingle();

  if (readErr || !existingRow) {
    return {
      success: false,
      error: readErr?.message || "Order not found while merging attribution",
    };
  }

  const existingAttr = asPlainObject(existingRow.attribution);
  const existingMeta = asPlainObject(existingAttr.meta_tracking);
  const existingSms = asPlainObject(existingAttr.sms_sent);

  const mergedAttribution: Record<string, unknown> = {
    ...existingAttr,
    ...(sanitizedTop || {}),
  };

  if (sanitizedMeta) {
    mergedAttribution.meta_tracking = {
      ...existingMeta,
      ...sanitizedMeta,
    };
  }

  if (sanitizedSms) {
    mergedAttribution.sms_sent = {
      ...existingSms,
      ...sanitizedSms,
    };
  }

  const { error: updateErr } = await client
    .from("orders")
    .update({ attribution: mergedAttribution })
    .eq("id", orderId);

  if (updateErr) {
    return {
      success: false,
      error: updateErr.message || "Failed to update merged attribution",
    };
  }

  return {
    success: true,
    attribution: mergedAttribution,
  };
}

export interface MetaCapiOrderTracking {
  orderId: string;
  orderNumber?: string;
  eventId?: string;
}

/**
 * Records the delivery outcome of a Meta CAPI Purchase event onto
 * `orders.attribution.meta_tracking` without overwriting sibling keys.
 */
export async function recordOrderPurchaseCapiOutcome(params: {
  orderId: string;
  eventId: string;
  success: boolean;
  error?: string | null;
  dispatchedAt?: string;
  client?: SupabaseClient;
}): Promise<void> {
  if (!isValidUuid(params.orderId)) return;

  const nowIso = params.dispatchedAt || new Date().toISOString();
  const metaPatch: Record<string, unknown> = {
    event_id: params.eventId,
    purchase_event_id: params.eventId,
    purchase_dispatched_at: nowIso,
  };

  if (params.success) {
    metaPatch.purchase_event_sent_at = nowIso;
    metaPatch.purchase_event_error = null;
  } else {
    metaPatch.purchase_event_error = params.error || "CAPI dispatch failed";
  }

  const res = await mergeOrderAttribution({
    orderId: params.orderId,
    metaTracking: metaPatch,
    client: params.client,
  });

  if (!res.success) {
    console.warn(
      `[Facebook CAPI] Failed to record purchase outcome for order ${params.orderId}:`,
      res.error
    );
  }
}
