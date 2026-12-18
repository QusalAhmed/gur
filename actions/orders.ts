"use server";

import { getSupabaseAdmin } from "@/lib/supabase/admin";
import {
  assertStaffRole,
  getActorUuid,
  type StaffSession,
} from "@/lib/admin-guard";
import {
  clampInt,
  isValidUuid,
  sanitizePostgrestFilterTerm,
} from "@/lib/security";
import { timingSafeTokenEqual } from "@/lib/server-security";
import { normalizeBdPhone, parseBdPhone } from "@/lib/phone";
import {
  cleanCustomerEmail,
  cleanCustomerName,
  getBdPhoneQueryVariants,
} from "@/lib/customer-autofill";
import { formatDateTime } from "@/lib/utils";
import {
  formatDbOrderRecord,
  fallbackDivisions,
  fallbackDistricts,
  type BulkCourierUpdateResult,
  type BulkDeleteResult,
} from "@/lib/supabase/api";
import { sanitizeCourierName } from "@/lib/validations/order";
import { resolveCdnImageUrl } from "@/lib/imagekit/url";
import { getCachedSeoSettings } from "@/lib/seo-settings";
import {
  validateOrderStatusTransition,
  parseDatabaseError,
  DatabaseOperationError,
} from "@/lib/supabase/error-handler";
import { bookSteadfastParcelInternal } from "@/lib/steadfast-service";
import {
  parseDbNoteToDomainInternal,
  persistOrderUpdateInternal,
  resolveOrderItemsWithWeightsInternal,
} from "@/lib/order-service";
import {
  deriveOrderPaymentStatus,
  getOrderAdvancePaid,
  isOrderDeliveredStatus,
} from "@/lib/order-payment-utils";
import { reconcileOrderPaymentsInLedger } from "@/lib/order-payment-sync";
import { triggerCapiPurchaseInternal } from "@/lib/capi-service";
import {
  buildSteadfastPayloadSnapshot,
  type SteadfastConsignmentResult,
} from "@/lib/steadfast";
import { dispatchOrderStatusOutbox } from "@/lib/order-status-outbox";
import { toZonedTime } from "date-fns-tz";
import { subDays, startOfDay, endOfDay, format } from "date-fns";
import { DHAKA_TIMEZONE } from "@/lib/admin-format";
import {
  formatSendingDateDisplay,
  getOrderDispatchHoldState,
  normalizeSendingDate,
  sortOrdersForPrint,
} from "@/lib/order-dispatch";
import type { DbGeoDivision, DbGeoDistrict } from "@/lib/supabase/types";
import {
  resolveEffectiveOrderStatus,
  type CatalogProduct,
  type Order,
  type OrderEvent,
  type OrderNote,
  type OrderNoteType,
} from "@/types/order";

export interface GetOrdersParams {
  page?: number;
  pageSize?: number;
  status?: string;
  channel?: string;
  payment?: string;
  search?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  startDate?: string;
  endDate?: string;
  from?: string;
  to?: string;
  reprint_required?: boolean;
}

export interface StatusCounts {
  all: number;
  reprint_required: number;
  paused: number;
  incomplete_order: number;
  pending: number;
  confirmed: number;
  processing: number;
  shipped: number;
  delivered: number;
  partially_delivered: number;
  cancelled: number;
  returned: number;
}

export interface GetOrdersResult {
  orders: Order[];
  totalCount: number;
  pageCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  statusCounts: StatusCounts;
  totalRevenue: number;
}

export interface AdminBadgeCounts {
  pendingOrders: number;
  incompleteOrders: number;
  pendingReviews: number;
  newQuotes: number;
  newMessages: number;
  dueCallbacks: number;
}

const VALID_SORT_COLUMNS: Record<string, string> = {
  id: "order_number",
  order_number: "order_number",
  date: "placed_at",
  placed_at: "placed_at",
  customer: "customer_name",
  customer_name: "customer_name",
  grand_total: "grand_total",
  status: "status",
  payment: "payment_status",
  payment_status: "payment_status",
  fulfillment: "fulfillment_status",
  fulfillment_status: "fulfillment_status",
  method: "payment_method",
  payment_method: "payment_method",
  channel: "channel",
  sending_date: "sending_date",
  is_urgent: "is_urgent",
  is_paused: "is_paused",
};

const ORDER_STAFF_ROLES = ["owner", "admin", "manager", "support"] as const;
const ALL_STAFF_ROLES = ["owner", "admin", "manager", "editor", "support"] as const;

/**
 * Dynamically enriches order items with their combo components recipe if snapshot is missing
 */
async function enrichOrderItemsWithCombos(client: any, rawOrders: any[]) {
  if (!rawOrders || rawOrders.length === 0) return;

  const candidateVarIds = new Set<string>();
  for (const o of rawOrders) {
    if (!o || !Array.isArray(o.order_items)) continue;
    for (const it of o.order_items) {
      const hasSnapshot =
        Array.isArray(it.combo_components) && it.combo_components.length > 0;
      const knownNonCombo = it.product_variants && it.product_variants.is_combo === false;
      if (it.variant_id && !hasSnapshot && !knownNonCombo) {
        candidateVarIds.add(it.variant_id);
      }
    }
  }

  if (candidateVarIds.size === 0) return;

  try {
    const { data: comboVariants } = await client
      .from("product_variants")
      .select("id, is_combo")
      .in("id", Array.from(candidateVarIds))
      .eq("is_combo", true);

    if (comboVariants && comboVariants.length > 0) {
      const comboRecipeMap = new Map<string, any[]>();
      const recipeResults = await Promise.all(
        comboVariants.map(async (cv: any) => {
          const { data: recipe } = await client.rpc("get_combo_details", {
            p_combo_variant_id: cv.id,
          });
          return { id: cv.id, recipe };
        })
      );
      for (const { id, recipe } of recipeResults) {
        if (recipe && Array.isArray(recipe) && recipe.length > 0) {
          comboRecipeMap.set(id, recipe);
        }
      }

      for (const o of rawOrders) {
        if (!o || !Array.isArray(o.order_items)) continue;
        for (const it of o.order_items) {
          const hasExistingSnapshot =
            Array.isArray(it.combo_components) && it.combo_components.length > 0;
          if (
            !hasExistingSnapshot &&
            it.variant_id &&
            comboRecipeMap.has(it.variant_id)
          ) {
            it.is_combo = true;
            it.combo_components = comboRecipeMap.get(it.variant_id);
          }
        }
      }
    }
  } catch (err) {
    console.warn("Could not dynamically enrich order items with combo recipes:", err);
  }
}

async function enrichOrderItemsWithImages(client: any, orderData: any) {
  if (
    !orderData ||
    !Array.isArray(orderData.order_items) ||
    orderData.order_items.length === 0
  ) {
    return;
  }

  try {
    // 1. Backfill missing product_id via variant_id when available
    const missingProdVariantIds = Array.from(
      new Set(
        orderData.order_items
          .filter((it: any) => !it.product_id && it.variant_id)
          .map((it: any) => String(it.variant_id))
      )
    );

    if (missingProdVariantIds.length > 0) {
      const { data: varRows } = await client
        .from("product_variants")
        .select("id, product_id")
        .in("id", missingProdVariantIds);

      if (varRows && varRows.length > 0) {
        const varToProd = new Map<string, string>();
        for (const v of varRows) {
          if (v.id && v.product_id) {
            varToProd.set(String(v.id), String(v.product_id));
          }
        }
        for (const it of orderData.order_items) {
          if (!it.product_id && it.variant_id) {
            const matchedProd = varToProd.get(String(it.variant_id));
            if (matchedProd) {
              it.product_id = matchedProd;
            }
          }
        }
      }
    }

    // 2. Backfill missing product_id via product_name matching for legacy/manual orders
    const itemsWithoutProdId = orderData.order_items.filter(
      (it: any) => !it.product_id && it.product_name
    );

    if (itemsWithoutProdId.length > 0) {
      const { data: catalogProds } = await client
        .from("products")
        .select("id, name, name_bn");

      if (catalogProds && catalogProds.length > 0) {
        for (const it of itemsWithoutProdId) {
          const cleanName = String(it.product_name || "").trim().toLowerCase();
          if (!cleanName) continue;
          const match = catalogProds.find((p: any) => {
            const pName = String(p.name || "").trim().toLowerCase();
            const pNameBn = String(p.name_bn || "").trim().toLowerCase();
            return (
              pName === cleanName ||
              pNameBn === cleanName ||
              (pName && cleanName.includes(pName)) ||
              (pNameBn && cleanName.includes(pNameBn))
            );
          });
          if (match?.id) {
            it.product_id = match.id;
          }
        }
      }
    }

    const prodIds = Array.from(
      new Set(
        orderData.order_items
          .map((it: any) => it.product_id)
          .filter((id: any) => Boolean(id))
      )
    );

    if (prodIds.length === 0) return;

    const { data: imgRows } = await client
      .from("product_images")
      .select("product_id, storage_path, is_primary, sort_order")
      .in("product_id", prodIds)
      .order("is_primary", { ascending: false })
      .order("sort_order", { ascending: true });

    if (imgRows && imgRows.length > 0) {
      const imgMap = new Map<string, string>();
      for (const row of imgRows) {
        if (!imgMap.has(row.product_id)) {
          const pubUrl = resolveCdnImageUrl(row.storage_path);
          if (pubUrl) {
            imgMap.set(row.product_id, pubUrl);
          }
        }
      }
      for (const it of orderData.order_items) {
        if (it.product_id && imgMap.has(it.product_id)) {
          it.image = imgMap.get(it.product_id);
        }
      }
    }
  } catch (err) {
    console.warn(
      "Could not enrich order items with product images from server:",
      err
    );
  }
}

function buildOrderNotesOrFilter(orderUuid: string | null, orderNumber: string): string {
  const cleanNum = sanitizePostgrestFilterTerm(orderNumber);
  if (orderUuid && isValidUuid(orderUuid) && cleanNum) {
    return `order_id.eq.${orderUuid},order_number.eq.${cleanNum}`;
  }
  if (orderUuid && isValidUuid(orderUuid)) {
    return `order_id.eq.${orderUuid}`;
  }
  return `order_number.eq.${cleanNum || orderNumber}`;
}

async function resolveOrderIdentity(
  client: any,
  idOrNumber: string,
  knownUuid?: string | null
): Promise<{ orderUuid: string | null; orderNumber: string }> {
  const clean = idOrNumber.trim();
  const isUuid = isValidUuid(clean);

  if (knownUuid && isValidUuid(knownUuid) && !isUuid) {
    return { orderUuid: knownUuid, orderNumber: clean };
  }

  let q = client.from("orders").select("id, order_number");
  if (isUuid) {
    q = q.eq("id", clean);
  } else {
    q = q.eq("order_number", clean);
  }

  const { data } = await q.maybeSingle();
  return {
    orderUuid: data?.id && isValidUuid(data.id) ? data.id : knownUuid && isValidUuid(knownUuid) ? knownUuid : isUuid ? clean : null,
    orderNumber: data?.order_number || (!isUuid ? clean : idOrNumber),
  };
}

async function fetchRawShippingMethodsInternal(
  client: any
): Promise<{ id: string; name: string; is_pickup: boolean }[]> {
  try {
    const { data, error } = await client
      .from("shipping_methods")
      .select("id, name, is_pickup")
      .eq("is_active", true);
    if (error || !data || data.length === 0) {
      return [
        {
          id: "f6e5986b-b545-4023-9b6b-abf7bdb2d5d3",
          name: "Courier delivery",
          is_pickup: false,
        },
        {
          id: "e09c2596-174e-45a8-95b8-81c62744e5e3",
          name: "Pickup from warehouse",
          is_pickup: true,
        },
      ];
    }
    return data;
  } catch {
    return [
      {
        id: "f6e5986b-b545-4023-9b6b-abf7bdb2d5d3",
        name: "Courier delivery",
        is_pickup: false,
      },
    ];
  }
}

async function convertStorefrontInquiryForOrderInternal(
  client: any,
  params: {
    orderId?: string | null;
    attribution?: Order["attribution"];
    normalizedPhone?: string | null;
    flowContext: string;
  }
): Promise<boolean> {
  const { orderId, attribution, normalizedPhone, flowContext } = params;
  const matchedInquiryId =
    attribution?.matched_inquiry_id ||
    attribution?.meta_tracking?.matched_inquiry_id;

  let converted = false;
  if (matchedInquiryId && isValidUuid(matchedInquiryId) && orderId) {
    try {
      const idUpdatePayload: Record<string, unknown> = {
        status: "converted",
        converted_order_id: orderId,
        updated_at: new Date().toISOString(),
      };
      if (normalizedPhone) {
        idUpdatePayload.customer_phone = normalizedPhone;
      }
      const { data, error } = await client
        .from("storefront_inquiries")
        .update(idUpdatePayload)
        .eq("id", matchedInquiryId)
        .neq("status", "converted")
        .select("id");

      if (!error && data && data.length > 0) {
        converted = true;
      } else if (error) {
        console.warn(`Could not mark inquiry converted by ID in ${flowContext}:`, error);
      }
    } catch (inqErr) {
      console.warn(`Error marking inquiry converted by ID in ${flowContext}:`, inqErr);
    }
  }

  if (!converted && attribution?.inquiry_ref_code) {
    try {
      const cleanRef = String(attribution.inquiry_ref_code)
        .replace(/^#/, "")
        .trim();
      if (cleanRef) {
        const candidateRefs = Array.from(
          new Set([cleanRef, cleanRef.toUpperCase(), cleanRef.toLowerCase()])
        );

        const { data: matchingInquiries, error: searchErr } = await client
          .from("storefront_inquiries")
          .select("id, ref_code")
          .in("ref_code", candidateRefs)
          .neq("status", "converted");

        if (!searchErr && matchingInquiries && matchingInquiries.length > 0) {
          let resolvedInquiryId: string | null = null;
          if (matchingInquiries.length === 1) {
            resolvedInquiryId = matchingInquiries[0].id;
          } else {
            const exactMatches = matchingInquiries.filter(
              (row: any) => row.ref_code === cleanRef
            );
            if (exactMatches.length === 1) {
              resolvedInquiryId = exactMatches[0].id;
            }
          }

          if (resolvedInquiryId && orderId) {
            const refUpdatePayload: Record<string, unknown> = {
              status: "converted",
              converted_order_id: orderId,
              updated_at: new Date().toISOString(),
            };
            if (normalizedPhone) {
              refUpdatePayload.customer_phone = normalizedPhone;
            }
            const { data: updatedRows, error: updateErr } = await client
              .from("storefront_inquiries")
              .update(refUpdatePayload)
              .eq("id", resolvedInquiryId)
              .neq("status", "converted")
              .select("id");

            if (!updateErr && updatedRows && updatedRows.length > 0) {
              converted = true;
            }
          }
        }
      }
    } catch (inqErr) {
      console.warn(`Could not mark inquiry converted in ${flowContext}:`, inqErr);
    }
  }

  return converted;
}

function getCanonicalPhoneMatchKey(
  customerPhone?: string | null,
  shippingPhone?: string | null,
  addressPhone?: string | null
): { key: string; variants: string[] } | null {
  const primaryRaw =
    (customerPhone || "").trim() ||
    (shippingPhone || "").trim() ||
    (addressPhone || "").trim();
  if (!primaryRaw) return null;

  const bdVariants = getBdPhoneQueryVariants(primaryRaw);
  if (bdVariants) {
    return { key: bdVariants.normalized, variants: bdVariants.variants };
  }

  const parsed = parseBdPhone(primaryRaw);
  if (parsed.isValid) {
    return { key: parsed.normalized, variants: [parsed.normalized, parsed.local] };
  }

  const digits = primaryRaw.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return {
    key: digits.length >= 10 ? digits.slice(-10) : digits,
    variants: [primaryRaw],
  };
}

function attachOtherOrdersFromSiblingRows(
  rawOrders: any[],
  orders: Order[],
  siblingRows: any[]
): string[] {
  const allVariantsSet = new Set<string>();
  const orderMatchKeys: Array<string | null> = [];

  for (let i = 0; i < orders.length; i++) {
    const raw = rawOrders[i];
    const ord = orders[i];
    const custPhone = raw?.customer_phone ?? ord?.phone;
    const shipPhone = raw?.shipping_phone ?? ord?.shipping_phone;
    const addrPhone = raw?.shipping_address?.phone ?? ord?.address?.phone;
    const matchInfo = getCanonicalPhoneMatchKey(custPhone, shipPhone, addrPhone);
    if (matchInfo) {
      orderMatchKeys.push(matchInfo.key);
      for (const v of matchInfo.variants) {
        allVariantsSet.add(v);
      }
    } else {
      orderMatchKeys.push(null);
    }
  }

  const allVariants = Array.from(allVariantsSet);
  if (allVariants.length === 0 || !Array.isArray(siblingRows) || siblingRows.length === 0) {
    return allVariants;
  }

  const siblingMap = new Map<string, Order[]>();
  const seenSiblingIds = new Set<string>();

  for (const row of siblingRows) {
    if (!row || !row.id || seenSiblingIds.has(String(row.id))) continue;
    seenSiblingIds.add(String(row.id));

    const rowMatch = getCanonicalPhoneMatchKey(row.customer_phone, row.shipping_phone);
    if (!rowMatch) continue;

    const effectiveStatus = resolveEffectiveOrderStatus(row.status, row.order_events);
    const orderNum = row.order_number || row.id;
    const list = siblingMap.get(rowMatch.key) || [];
    list.push({
      id: orderNum,
      order_number: orderNum,
      uuid: row.id,
      db_id: row.id,
      status: effectiveStatus,
      payment: (row.payment_status as Order["payment"]) || "unpaid",
      fulfillment: "unfulfilled",
      method: "cod",
      channel: "web",
      subtotal: Number(row.grand_total) || 0,
      discount_total: 0,
      shipping_total: null,
      grand_total: Number(row.grand_total) || 0,
      amount_paid: Number(row.amount_paid) || 0,
      currency: "BDT",
      date: row.placed_at || row.created_at || "",
      customer: row.customer_name || "",
      phone: row.customer_phone || row.shipping_phone || "",
      email: "",
      address: { division: "", district: "", address_line: "" },
      items: [],
      notes: [],
      events: [],
    });
    siblingMap.set(rowMatch.key, list);
  }

  for (let i = 0; i < orders.length; i++) {
    const key = orderMatchKeys[i];
    if (!key) continue;
    const ord = orders[i];
    const candidates = siblingMap.get(key) || [];
    ord.other_orders = candidates.filter((cand) => {
      if (ord.uuid && cand.uuid && cand.uuid === ord.uuid) return false;
      if (ord.db_id && cand.db_id && cand.db_id === ord.db_id) return false;
      if (ord.order_number && cand.order_number && cand.order_number === ord.order_number) return false;
      if (ord.id && (cand.id === ord.id || cand.order_number === ord.id)) return false;
      return true;
    });
  }

  return allVariants;
}

/**
 * Batch-enriches formatted orders with all live sibling orders from the database
 * across every status (including delivered, partially_delivered, cancelled, returned, etc.)
 * and all dates, keyed by normalized customer_phone (falling back to shipping_phone if empty).
 */
async function attachOtherOrdersFromDb(
  client: any,
  rawOrders: any[],
  orders: Order[]
): Promise<void> {
  if (!orders || orders.length === 0) return;

  try {
    const allVariants = attachOtherOrdersFromSiblingRows(rawOrders, orders, []);
    if (allVariants.length === 0) return;

    const selectCols =
      "id, order_number, status, payment_status, grand_total, amount_paid, placed_at, created_at, customer_phone, shipping_phone, customer_name, order_events(event_type, to_value, message)";

    const results = await Promise.all([
      client
        .from("orders")
        .select(selectCols)
        .in("customer_phone", allVariants)
        .order("placed_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(500),
      client
        .from("orders")
        .select(selectCols)
        .or("customer_phone.is.null,customer_phone.eq.")
        .in("shipping_phone", allVariants)
        .order("placed_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

    const combinedRows: any[] = [];
    for (const res of results) {
      if (!res?.error && Array.isArray(res?.data)) {
        combinedRows.push(...res.data);
      }
    }
    attachOtherOrdersFromSiblingRows(rawOrders, orders, combinedRows);
  } catch (err) {
    console.warn("[attachOtherOrdersFromDb] Could not resolve sibling orders:", err);
  }
}

function buildEmptyStatusCounts(): StatusCounts {
  return {
    all: 0,
    reprint_required: 0,
    paused: 0,
    incomplete_order: 0,
    pending: 0,
    confirmed: 0,
    processing: 0,
    shipped: 0,
    delivered: 0,
    partially_delivered: 0,
    cancelled: 0,
    returned: 0,
  };
}

/**
 * Server Action: Fetches a paginated slice of orders matching the given filter,
 * search term, and sort order, along with global status counts and revenue metrics.
 */
export async function getOrdersAction(
  params: GetOrdersParams = {}
): Promise<GetOrdersResult> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);

  const page = clampInt(params.page, 1, 1, 10000);
  const pageSize = clampInt(params.pageSize, 10, 1, 100);
  const status = (params.status || "all").trim();
  const channel = (params.channel || "all").trim();
  const payment = (params.payment || "all").trim();
  const cleanSearch = sanitizePostgrestFilterTerm(params.search || "");
  const sortByInput = (params.sortBy || "placed_at").trim();
  const sortColumn = VALID_SORT_COLUMNS[sortByInput] || "placed_at";
  const isAscending = params.sortOrder === "asc";

  const rawStart = (params.startDate || params.from || "").trim();
  const rawEnd = (params.endDate || params.to || "").trim();
  const isAllTime = rawStart.toLowerCase() === "all" || rawEnd.toLowerCase() === "all";
  const isSearching = Boolean(cleanSearch);

  let startDate = "";
  let endDate = "";

  // When searching, ignore date range bounds completely to search all-time records
  if (isSearching || isAllTime) {
    startDate = "";
    endDate = "";
  } else if (rawStart || rawEnd) {
    startDate = rawStart;
    endDate = rawEnd;
  } else {
    // Default to Last 30 Days (Asia/Dhaka timezone)
    const nowDhaka = toZonedTime(new Date(), DHAKA_TIMEZONE);
    const thirtyDaysAgo = startOfDay(subDays(nowDhaka, 29));
    startDate = format(thirtyDaysAgo, "yyyy-MM-dd");
    endDate = format(endOfDay(nowDhaka), "yyyy-MM-dd");
  }

  const startIso = startDate
    ? startDate.includes("T")
      ? startDate
      : `${startDate}T00:00:00+06:00`
    : null;
  const endIso = endDate
    ? endDate.includes("T")
      ? endDate
      : `${endDate}T23:59:59.999+06:00`
    : null;

  const client = getSupabaseAdmin();

  // Fast single-roundtrip PostgreSQL RPC path (uses pg_trgm GIN index + SQL aggregation + pre-joined relations)
  if (typeof (client as any).rpc === "function") {
    try {
      const { data: rpcData, error: rpcError } = await client.rpc("admin_search_orders", {
        p_page: page,
        p_page_size: pageSize,
        p_status: status,
        p_channel: channel,
        p_payment: payment,
        p_search: cleanSearch,
        p_sort_by: sortColumn,
        p_sort_order: isAscending ? "asc" : "desc",
        p_start_at: startIso,
        p_end_at: endIso,
        p_reprint_required: params.reprint_required ?? null,
      });

      if (
        !rpcError &&
        rpcData &&
        typeof rpcData === "object" &&
        !Array.isArray(rpcData) &&
        Array.isArray((rpcData as any).orders)
      ) {
        const rawOrders: any[] = (rpcData as any).orders;
        const totalCount = Number((rpcData as any).total_count) || 0;
        const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
        const hasMore = page < pageCount;
        const orders: Order[] = rawOrders.map((row: any) => formatDbOrderRecord(row));
        const siblingRows: any[] = Array.isArray((rpcData as any).sibling_orders)
          ? (rpcData as any).sibling_orders
          : [];
        attachOtherOrdersFromSiblingRows(rawOrders, orders, siblingRows);

        const rawCounts = ((rpcData as any).status_counts || {}) as Record<string, unknown>;
        const statusCounts: StatusCounts = {
          all: Number(rawCounts.all) || 0,
          reprint_required: Number(rawCounts.reprint_required) || 0,
          paused: Number(rawCounts.paused) || 0,
          incomplete_order: Number(rawCounts.incomplete_order) || 0,
          pending: Number(rawCounts.pending) || 0,
          confirmed: Number(rawCounts.confirmed) || 0,
          processing: Number(rawCounts.processing) || 0,
          shipped: Number(rawCounts.shipped) || 0,
          delivered: Number(rawCounts.delivered) || 0,
          partially_delivered: Number(rawCounts.partially_delivered) || 0,
          cancelled: Number(rawCounts.cancelled) || 0,
          returned: Number(rawCounts.returned) || 0,
        };

        return {
          orders,
          totalCount,
          pageCount,
          page,
          pageSize,
          hasMore,
          statusCounts,
          totalRevenue: Number((rpcData as any).total_revenue) || 0,
        };
      }

      if (rpcError && rpcError.code !== "42883") {
        console.warn("admin_search_orders RPC fallback triggered:", rpcError.message);
      }
    } catch (rpcErr) {
      console.warn("admin_search_orders RPC exception, falling back to query builder:", rpcErr);
    }
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let partialDeliveredOrderIds: string[] | null = null;
  if (status === "partially_delivered") {
    const { data: partialEvents } = await client
      .from("order_events")
      .select("order_id")
      .or("event_type.eq.courier_status_partial_delivered,to_value.eq.partially_delivered")
      .limit(1000);
    partialDeliveredOrderIds = Array.from(
      new Set((partialEvents || []).map((e: any) => e.order_id).filter(Boolean))
    );
  }

  const buildQuery = (selectString: string) => {
    let q = client.from("orders").select(selectString, { count: "exact" });

    if (status === "reprint_required") {
      q = q.eq("reprint_required", true).not("status", "in", '("cancelled","returned","delivered")');
    } else if (status === "paused") {
      q = q.eq("is_paused", true).not("status", "in", '("shipped","delivered","cancelled","returned")');
    } else if (status === "partially_delivered") {
      if (!partialDeliveredOrderIds || partialDeliveredOrderIds.length === 0) {
        q = q.in("id", ["00000000-0000-0000-0000-000000000000"]);
      } else {
        q = q.eq("status", "delivered").in("id", partialDeliveredOrderIds);
      }
    } else if (status && status !== "all") {
      q = q.eq("status", status);
    }

    if (params.reprint_required !== undefined) {
      q = q.eq("reprint_required", params.reprint_required);
      if (params.reprint_required) {
        q = q.not("status", "in", '("cancelled","returned","delivered")');
      }
    }

    if (channel && channel !== "all") {
      q = q.eq("channel", channel);
    }

    if (payment && payment !== "all") {
      q = q.eq("payment_status", payment);
    }

    if (startIso) {
      q = q.gte("placed_at", startIso);
    }

    if (endIso) {
      q = q.lte("placed_at", endIso);
    }

    if (cleanSearch) {
      q = q.or(
        `order_number.ilike.%${cleanSearch}%,customer_name.ilike.%${cleanSearch}%,customer_phone.ilike.%${cleanSearch}%,customer_alternative_phone.ilike.%${cleanSearch}%,shipping_phone.ilike.%${cleanSearch}%,customer_note.ilike.%${cleanSearch}%,shipping_method_name.ilike.%${cleanSearch}%`
      );
    }

    q = q.order(sortColumn, { ascending: isAscending });
    if (sortColumn !== "placed_at") {
      q = q.order("placed_at", { ascending: false });
    }

    q = q.range(from, to);

    return q;
  };

  const fullSelect = `
    *,
    order_items (
      *,
      products (id, name, name_bn),
      product_variants (
        id,
        name,
        name_bn,
        weight_grams,
        is_combo,
        products (id, name, name_bn)
      )
    ),
    order_events (*),
    order_notes (*)
  `;

  const fallbackSelect = `
    *,
    order_items (*),
    order_events (*)
  `;

  const [ordersResResult, statsRes] = await Promise.all([
    buildQuery(fullSelect).then(async (res) => {
      if (res.error) {
        if (
          res.error.code === "PGRST103" ||
          res.error.message?.includes("Requested range not satisfiable")
        ) {
          return { data: [], count: res.count ?? null, error: null };
        }
        console.warn(
          "Full orders relation query encountered an issue, trying fallback select:",
          res.error.message
        );
        const fallbackRes = await buildQuery(fallbackSelect);
        if (fallbackRes.error) {
          if (
            fallbackRes.error.code === "PGRST103" ||
            fallbackRes.error.message?.includes("Requested range not satisfiable")
          ) {
            return { data: [], count: fallbackRes.count ?? null, error: null };
          }
          if (fallbackRes.error.code === "42501") {
            return await buildQuery("*");
          }
        }
        return fallbackRes;
      }
      return res;
    }),
    (() => {
      let sq = client.from("orders").select("status, grand_total, reprint_required, is_paused");
      if (cleanSearch) {
        sq = sq.or(
          `order_number.ilike.%${cleanSearch}%,customer_name.ilike.%${cleanSearch}%,customer_phone.ilike.%${cleanSearch}%,customer_alternative_phone.ilike.%${cleanSearch}%,shipping_phone.ilike.%${cleanSearch}%,customer_note.ilike.%${cleanSearch}%,shipping_method_name.ilike.%${cleanSearch}%`
        );
        if (channel && channel !== "all") {
          sq = sq.eq("channel", channel);
        }
        if (payment && payment !== "all") {
          sq = sq.eq("payment_status", payment);
        }
      } else {
        if (startIso) {
          sq = sq.gte("placed_at", startIso);
        }
        if (endIso) {
          sq = sq.lte("placed_at", endIso);
        }
      }
      return sq;
    })(),
  ]);

  let rawOrders: any[] = [];
  let totalCount = 0;

  if (ordersResResult.error) {
    if (
      ordersResResult.error.code === "PGRST103" ||
      ordersResResult.error.message?.includes("Requested range not satisfiable")
    ) {
      rawOrders = [];
      totalCount = statsRes.data?.length ?? 0;
    } else {
      console.error("Failed to query paginated orders:", ordersResResult.error);
      throw new Error(ordersResResult.error.message || "Failed to fetch orders");
    }
  } else {
    rawOrders = ordersResResult.data || [];
    totalCount =
      ordersResResult.count ?? (statsRes.data?.length ?? rawOrders.length);
  }
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
  const hasMore = page < pageCount;

  await enrichOrderItemsWithCombos(client, rawOrders);

  const orders: Order[] = rawOrders.map((row: any) => formatDbOrderRecord(row));
  await attachOtherOrdersFromDb(client, rawOrders, orders);

  const initialStatusCounts = buildEmptyStatusCounts();
  let totalRevenue = 0;

  if (statsRes.data && Array.isArray(statsRes.data)) {
    initialStatusCounts.all = statsRes.data.length;
    for (const row of statsRes.data) {
      if (
        row.reprint_required &&
        row.status !== "cancelled" &&
        row.status !== "returned" &&
        row.status !== "delivered"
      ) {
        initialStatusCounts.reprint_required = (initialStatusCounts.reprint_required || 0) + 1;
      }
      if (
        row.is_paused &&
        row.status !== "shipped" &&
        row.status !== "delivered" &&
        row.status !== "cancelled" &&
        row.status !== "returned"
      ) {
        initialStatusCounts.paused = (initialStatusCounts.paused || 0) + 1;
      }
      const st = row.status as keyof Omit<StatusCounts, "all" | "reprint_required" | "paused">;
      if (st in initialStatusCounts) {
        initialStatusCounts[st] = (initialStatusCounts[st] || 0) + 1;
      }
      if (
        row.status !== "cancelled" &&
        row.status !== "returned" &&
        row.status !== "incomplete_order"
      ) {
        totalRevenue += Number(row.grand_total) || 0;
      }
    }
  }

  return {
    orders,
    totalCount,
    pageCount,
    page,
    pageSize,
    hasMore,
    statusCounts: initialStatusCounts,
    totalRevenue,
  };
}

/**
 * Server Action (Staff Only): Fetches a single order by either its UUID or order_number,
 * including related order_items, order_events, and order_notes.
 */
export async function getOrderAction(idOrNumber: string): Promise<Order | null> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);

  if (!idOrNumber || !idOrNumber.trim()) return null;

  const client = getSupabaseAdmin();
  const cleanId = idOrNumber.trim();
  const isUuid = isValidUuid(cleanId);

  const fullSelect = `
    *,
    order_items (
      *,
      products (id, name, name_bn),
      product_variants (
        id,
        name,
        name_bn,
        weight_grams,
        products (id, name, name_bn)
      )
    ),
    order_events (*),
    order_notes (*)
  `;

  let query = client.from("orders").select(fullSelect);
  if (isUuid) {
    query = query.eq("id", cleanId);
  } else {
    query = query.eq("order_number", cleanId);
  }

  const { data, error } = await query.maybeSingle();

  if (error) {
    let fallbackQuery = client.from("orders").select(`
      *,
      order_items (*),
      order_events (*)
    `);
    if (isUuid) {
      fallbackQuery = fallbackQuery.eq("id", cleanId);
    } else {
      fallbackQuery = fallbackQuery.eq("order_number", cleanId);
    }
    const fallbackRes = await fallbackQuery.maybeSingle();
    if (fallbackRes.error || !fallbackRes.data) {
      return null;
    }
    await enrichOrderItemsWithCombos(client, [fallbackRes.data]);
    await enrichOrderItemsWithImages(client, fallbackRes.data);
    const formattedFallback = formatDbOrderRecord(fallbackRes.data);
    await attachOtherOrdersFromDb(client, [fallbackRes.data], [formattedFallback]);
    return formattedFallback;
  }

  if (!data) return null;
  await enrichOrderItemsWithCombos(client, [data]);
  await enrichOrderItemsWithImages(client, data);
  const formatted = formatDbOrderRecord(data);
  await attachOtherOrdersFromDb(client, [data], [formatted]);
  return formatted;
}

/**
 * Server Action (Public Customer Receipt): Fetches a single scrubbed order ONLY if a valid
 * `public_token` matching `orders.public_token` is presented. Strips internal staff notes,
 * attribution, snapshots, and raw secret tokens before returning to the storefront.
 */
export async function getPublicOrderAction(
  idOrNumber: string,
  publicToken?: string | null
): Promise<Order | null> {
  const cleanId = typeof idOrNumber === "string" ? idOrNumber.trim() : "";
  const cleanToken = typeof publicToken === "string" ? publicToken.trim() : "";
  if (!cleanId || !cleanToken || cleanToken.length < 16) {
    return null;
  }

  const client = getSupabaseAdmin();
  const publicSelect = `
    id,
    order_number,
    public_token,
    status,
    payment_status,
    fulfillment_status,
    payment_method,
    channel,
    subtotal,
    discount_total,
    shipping_total,
    grand_total,
    advance_paid,
    amount_paid,
    delivered_at,
    currency,
    placed_at,
    created_at,
    customer_name,
    customer_phone,
    shipping_phone,
    customer_alternative_phone,
    customer_email,
    shipping_address,
    shipping_method_name,
    customer_note,
    courier_consignment_id,
    courier_tracking_code,
    courier_tracking_url,
    courier_invoice,
    courier_delivery_charge,
    printed_at,
    order_items (*),
    order_events (id, event_type, message, created_at)
  `;

  let query = client.from("orders").select(publicSelect);
  if (isValidUuid(cleanId)) {
    query = query.eq("id", cleanId);
  } else {
    query = query.eq("order_number", cleanId);
  }

  const { data, error } = await query.maybeSingle();
  if (error || !data || !data.public_token) {
    return null;
  }

  if (!timingSafeTokenEqual(cleanToken, String(data.public_token))) {
    return null;
  }

  await enrichOrderItemsWithCombos(client, [data]);
  await enrichOrderItemsWithImages(client, data);

  const seo = await getCachedSeoSettings().catch(() => null);
  const formatted = formatDbOrderRecord(data);
  return {
    ...formatted,
    brand_name: seo?.storeName || undefined,
    brand_logo_url: seo?.logoUrl || undefined,
    notes: [],
    attribution: undefined,
    cancel_reason: undefined,
    printed_courier_snapshot: undefined,
    courier_payload_snapshot: undefined,
    public_token: undefined,
    review_token: undefined,
  };
}

/**
 * Server Action: Returns sidebar navigation badge counts across protected admin queues.
 */
export async function getAdminBadgeCountsAction(): Promise<AdminBadgeCounts> {
  await assertStaffRole([...ALL_STAFF_ROLES]);

  const client = getSupabaseAdmin();
  const [
    pendingOrdersRes,
    incompleteOrdersRes,
    reviewsRes,
    quotesRes,
    messagesRes,
    callbacksRes,
  ] = await Promise.all([
    client
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    client
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "incomplete_order"),
    client
      .from("product_reviews")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    client
      .from("quote_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "new"),
    client
      .from("contact_messages")
      .select("id", { count: "exact", head: true })
      .eq("status", "new"),
    client
      .from("call_list_items")
      .select("id", { count: "exact", head: true })
      .eq("status", "call_later")
      .lte("callback_at", new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()),
  ]);

  return {
    pendingOrders: pendingOrdersRes.count || 0,
    incompleteOrders: incompleteOrdersRes.count || 0,
    pendingReviews: reviewsRes.count || 0,
    newQuotes: quotesRes.count || 0,
    newMessages: messagesRes.count || 0,
    dueCallbacks: callbacksRes.count || 0,
  };
}

/**
 * Server Action: Fetches a list of orders by their order numbers or UUIDs for invoice printing,
 * ordered Urgent first, then Normal in oldest-first order.
 */
export async function getOrdersByIdsAction(
  orderNumbers: string[]
): Promise<Order[]> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);

  const cleanIds = Array.from(
    new Set(
      (orderNumbers || [])
        .map((n) => String(n || "").trim())
        .filter(Boolean)
    )
  ).slice(0, 200);
  if (cleanIds.length === 0) return [];

  const uuidList = cleanIds.filter((id) => isValidUuid(id));
  const numberList = cleanIds.filter((id) => !isValidUuid(id));

  const client = getSupabaseAdmin();
  let query = client
    .from("orders")
    .select(
      `
      *,
      order_items (
        *,
        products (id, name, name_bn),
        product_variants (
          id,
          name,
          name_bn,
          weight_grams,
          products (id, name, name_bn)
        )
      ),
      order_events (*),
      order_notes (*)
    `
    );

  if (uuidList.length > 0 && numberList.length > 0) {
    const safeNumbers = numberList.map((n) => sanitizePostgrestFilterTerm(n)).filter(Boolean);
    query = query.or(
      `id.in.(${uuidList.join(",")}),order_number.in.(${safeNumbers.join(",")})`
    );
  } else if (uuidList.length > 0) {
    query = query.in("id", uuidList);
  } else {
    query = query.in("order_number", numberList);
  }

  const { data, error } = await query
    .order("is_urgent", { ascending: false })
    .order("placed_at", { ascending: true });

  if (error || !data) {
    console.error("Error fetching orders by ids:", error);
    return [];
  }

  await enrichOrderItemsWithCombos(client, data);
  const formatted = data.map((d: any) => formatDbOrderRecord(d));
  return sortOrdersForPrint(formatted);
}

/**
 * Server Action: Fetches all active print-queue orders (pending, confirmed, processing)
 * sorted Urgent first, then Normal in oldest-first order.
 * Sending-date filtering and optional status/print-state narrowing are applied cleanly on top.
 */
export async function getPrintQueueOrdersAction(): Promise<Order[]> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);

  const client = getSupabaseAdmin();
  const { data, error } = await client
    .from("orders")
    .select(
      `
      *,
      order_items (
        *,
        products (id, name, name_bn),
        product_variants (
          id,
          name,
          name_bn,
          weight_grams,
          products (id, name, name_bn)
        )
      ),
      order_events (*),
      order_notes (*)
    `
    )
    .in("status", ["pending", "confirmed", "processing"])
    .order("is_urgent", { ascending: false })
    .order("placed_at", { ascending: true })
    .limit(500);

  if (error || !data) {
    console.error("Error fetching print queue orders:", error);
    return [];
  }

  await enrichOrderItemsWithCombos(client, data);
  const formatted = data.map((d: any) => formatDbOrderRecord(d));
  return sortOrdersForPrint(formatted);
}

export interface UpdateOrderDispatchSettingsInput {
  orderId: string;
  isPaused?: boolean;
  sendingDate?: string | null;
  pauseReason?: string | null;
  isUrgent?: boolean;
}

/**
 * Server Action: Updates an order's pause state, scheduled sending_date, and/or urgency,
 * and logs descriptive timeline events.
 */
export async function updateOrderDispatchSettingsAction(
  input: UpdateOrderDispatchSettingsInput
): Promise<{ success: boolean; order?: Order; error?: string }> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();
  const actorUuid = getActorUuid(session);
  const actorName = session.user.name || "Admin Staff";

  const cleanId = String(input.orderId || "").trim();
  if (!cleanId) {
    return { success: false, error: "Order ID is required." };
  }

  const isUuid = isValidUuid(cleanId);
  const { data: existing, error: fetchErr } = await client
    .from("orders")
    .select("id, order_number, status, is_paused, sending_date, pause_reason, is_urgent")
    .eq(isUuid ? "id" : "order_number", cleanId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { success: false, error: fetchErr?.message || "Order not found." };
  }

  const normalizedDate =
    input.sendingDate !== undefined
      ? normalizeSendingDate(input.sendingDate)
      : existing.sending_date
      ? String(existing.sending_date).slice(0, 10)
      : null;

  const isFinalOrDispatched = ["shipped", "delivered", "cancelled", "returned"].includes(
    existing.status
  );

  const nextPaused =
    isFinalOrDispatched
      ? false
      : input.isPaused !== undefined
      ? Boolean(input.isPaused)
      : Boolean(existing.is_paused);

  if (input.isPaused && isFinalOrDispatched) {
    return {
      success: false,
      error: `Cannot pause an order that is already ${existing.status}.`,
    };
  }

  const nextPauseReason =
    input.pauseReason !== undefined
      ? input.pauseReason
        ? input.pauseReason.trim().slice(0, 500)
        : null
      : existing.pause_reason;

  const nextUrgent =
    input.isUrgent !== undefined ? Boolean(input.isUrgent) : Boolean(existing.is_urgent);

  const updatePayload: Record<string, any> = {
    is_paused: nextPaused,
    sending_date: normalizedDate,
    pause_reason: nextPaused ? nextPauseReason : input.pauseReason === null ? null : nextPauseReason,
    is_urgent: nextUrgent,
    updated_at: new Date().toISOString(),
  };

  const { data: updatedRow, error: updateErr } = await client
    .from("orders")
    .update(updatePayload)
    .eq("id", existing.id)
    .select(
      `
      *,
      order_items (
        *,
        products (id, name, name_bn),
        product_variants (
          id,
          name,
          name_bn,
          weight_grams,
          products (id, name, name_bn)
        )
      ),
      order_events (*),
      order_notes (*)
    `
    )
    .single();

  if (updateErr || !updatedRow) {
    return {
      success: false,
      error: updateErr?.message || "Failed to update order dispatch settings.",
    };
  }

  // Record clear timeline events
  const eventsToInsert: Array<{
    order_id: string;
    event_type: string;
    message: string;
    actor_id: string | null;
  }> = [];

  const prevPaused = Boolean(existing.is_paused);
  const prevSend = existing.sending_date ? String(existing.sending_date).slice(0, 10) : null;
  const prevUrgent = Boolean(existing.is_urgent);

  if (prevPaused !== nextPaused) {
    if (nextPaused) {
      const dateStr = normalizedDate ? ` (Send on ${formatSendingDateDisplay(normalizedDate)})` : "";
      const reasonStr = nextPauseReason ? ` — ${nextPauseReason}` : "";
      eventsToInsert.push({
        order_id: existing.id,
        event_type: "order_paused",
        message: `Order paused by ${actorName}${dateStr}${reasonStr}`,
        actor_id: actorUuid,
      });
    } else {
      eventsToInsert.push({
        order_id: existing.id,
        event_type: "order_resumed",
        message: `Order resumed by ${actorName}`,
        actor_id: actorUuid,
      });
    }
  } else if (prevSend !== normalizedDate) {
    eventsToInsert.push({
      order_id: existing.id,
      event_type: "sending_date_updated",
      message: normalizedDate
        ? `Sending date set to ${formatSendingDateDisplay(normalizedDate)} by ${actorName}`
        : `Scheduled sending date cleared by ${actorName}`,
      actor_id: actorUuid,
    });
  }

  if (prevUrgent !== nextUrgent) {
    eventsToInsert.push({
      order_id: existing.id,
      event_type: "priority_changed",
      message: nextUrgent
        ? `Marked as URGENT parcel by ${actorName}`
        : `Priority changed to Normal by ${actorName}`,
      actor_id: actorUuid,
    });
  }

  if (eventsToInsert.length > 0) {
    await client.from("order_events").insert(eventsToInsert);
  }

  await enrichOrderItemsWithCombos(client, [updatedRow]);
  return { success: true, order: formatDbOrderRecord(updatedRow) };
}

/**
 * Server Action: Bulk-updates pause / sending date / urgency across multiple orders.
 */
export async function bulkUpdateOrderDispatchSettingsAction(input: {
  orderIds: string[];
  isPaused?: boolean;
  sendingDate?: string | null;
  pauseReason?: string | null;
  isUrgent?: boolean;
}): Promise<{
  success: boolean;
  updatedCount: number;
  skippedCount: number;
  errors: string[];
}> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);
  const ids = (input.orderIds || []).filter(Boolean);
  if (ids.length === 0) {
    return { success: true, updatedCount: 0, skippedCount: 0, errors: [] };
  }

  let updatedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for (const id of ids) {
    const res = await updateOrderDispatchSettingsAction({
      orderId: id,
      isPaused: input.isPaused,
      sendingDate: input.sendingDate,
      pauseReason: input.pauseReason,
      isUrgent: input.isUrgent,
    });
    if (res.success) {
      updatedCount++;
    } else {
      skippedCount++;
      if (res.error) errors.push(`${id}: ${res.error}`);
    }
  }

  return {
    success: updatedCount > 0,
    updatedCount,
    skippedCount,
    errors,
  };
}

/**
 * Server Action: Marks orders as printed, capturing their current courier-related
 * fields into printed_courier_snapshot and setting printed_at timestamp.
 */
export async function markOrdersAsPrintedAction(orderNumbers: string[]): Promise<{
  success: boolean;
  count: number;
  error?: string;
}> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);

  if (!orderNumbers || orderNumbers.length === 0) {
    return { success: true, count: 0 };
  }

  const client = getSupabaseAdmin();
  try {
    const { data, error } = await client.rpc("mark_orders_as_printed", {
      p_order_numbers: orderNumbers,
    });

    if (error) {
      console.error("[markOrdersAsPrintedAction] Error marking orders as printed:", error);
      return { success: false, count: 0, error: error.message };
    }

    return { success: true, count: Number(data) || 0 };
  } catch (err: any) {
    console.error("[markOrdersAsPrintedAction] Unexpected exception:", err);
    return {
      success: false,
      count: 0,
      error: err.message || "Failed to mark orders as printed",
    };
  }
}

export interface UpdateOrderStatusParams {
  orderId: string; // UUID or order_number
  newStatus: Order["status"];
  cancelReason?: string;
  note?: string;
  eventMsg?: string;
  currentOrder?: Order;
  courierName?: string;
  forceWithoutCourier?: boolean;
  customCodAmount?: number;
}

export interface UpdateOrderStatusResult {
  success: boolean;
  order?: Order;
  bookedWithSteadfast?: boolean;
  consignment?: SteadfastConsignmentResult;
  requiresPrompt?: boolean;
  fieldErrors?: Record<string, string[]>;
  error?: string;
}

async function updateOrderStatusWithSession(
  params: UpdateOrderStatusParams,
  session: StaffSession
): Promise<UpdateOrderStatusResult> {
  const {
    orderId,
    newStatus,
    cancelReason,
    note,
    eventMsg,
    currentOrder,
    courierName = "",
    forceWithoutCourier = false,
    customCodAmount,
  } = params;

  const client = getSupabaseAdmin();
  const actorUuid = getActorUuid(session);
  const actorName = session.user.name || "Admin Staff";
  const isSteadfast = courierName.toLowerCase().includes("steadfast");
  const isEnteringProcessing = newStatus === "processing";

  try {
    const cleanOrderId = sanitizePostgrestFilterTerm(orderId);
    const isUuid = isValidUuid(cleanOrderId);

    let fetchQuery = client
      .from("orders")
      .select("*, order_items(*), order_events(*), order_notes(*)");

    if (isUuid) {
      fetchQuery = fetchQuery.or(`id.eq.${cleanOrderId},order_number.eq.${cleanOrderId}`);
    } else {
      fetchQuery = fetchQuery.eq("order_number", orderId.trim());
    }

    const { data: dbRow, error: fetchErr } = await fetchQuery.maybeSingle();

    if (fetchErr || !dbRow) {
      if (!currentOrder) {
        return {
          success: false,
          error: `Order '${orderId}' not found in database.`,
        };
      }
    }

    const resolvedOrder: Order = dbRow
      ? formatDbOrderRecord(dbRow)
      : currentOrder!;

    let finalOrderUuid: string | null =
      dbRow?.id && isValidUuid(dbRow.id) ? dbRow.id : isUuid ? cleanOrderId : null;

    if (!finalOrderUuid) {
      const orderNumToFind = resolvedOrder.order_number || orderId;
      const { data: match } = await client
        .from("orders")
        .select("id")
        .eq("order_number", orderNumToFind)
        .maybeSingle();
      if (match?.id && isValidUuid(match.id)) {
        finalOrderUuid = match.id;
      }
    }

    const orderDivision = (
      resolvedOrder.address?.division ||
      dbRow?.shipping_address?.division ||
      ""
    ).trim();
    const orderDistrict = (
      resolvedOrder.address?.district ||
      dbRow?.shipping_address?.district ||
      ""
    ).trim();
    const orderPostalCode = (
      resolvedOrder.address?.postal_code ||
      dbRow?.shipping_address?.postal_code ||
      dbRow?.shipping_address?.zip ||
      ""
    ).trim();
    if (newStatus !== "cancelled" && (!orderDivision || !orderDistrict)) {
      return {
        success: false,
        error: `Cannot change status for Order ${resolvedOrder.order_number || orderId}: Delivery division and district are required before changing order status.`,
      };
    }

    const val = validateOrderStatusTransition(
      resolvedOrder.status,
      newStatus === "partially_delivered" ? "delivered" : newStatus,
      resolvedOrder.customer || resolvedOrder.address?.recipient_name,
      resolvedOrder.phone || resolvedOrder.address?.phone,
      resolvedOrder.address?.address_line,
      Array.isArray(resolvedOrder.items) ? resolvedOrder.items.length : 0,
      courierName || resolvedOrder.courier_name,
      cancelReason,
      orderDivision,
      orderDistrict,
      orderPostalCode,
      resolvedOrder.shipping_total,
      resolvedOrder.channel
    );

    if (!val.valid) {
      return {
        success: false,
        error: val.reason,
      };
    }

    const hasExistingBooking = Boolean(
      dbRow?.courier_consignment_id ||
        dbRow?.courier_tracking_code ||
        resolvedOrder.courier_consignment_id ||
        resolvedOrder.courier_tracking_code
    );

    let bookingResult: any = null;

    if (
      isSteadfast &&
      isEnteringProcessing &&
      !hasExistingBooking &&
      !forceWithoutCourier
    ) {
      bookingResult = await bookSteadfastParcelInternal(
        resolvedOrder,
        customCodAmount
      );

      if (!bookingResult.success) {
        return {
          success: false,
          requiresPrompt: true,
          error: bookingResult.error,
          fieldErrors: bookingResult.fieldErrors,
          order: resolvedOrder,
        };
      }
    }

    const nowIso = new Date().toISOString();
    const dbStatus =
      newStatus === "partially_delivered" ? "delivered" : newStatus;

    const updatePayload: Record<string, any> = {
      status: dbStatus,
      updated_at: nowIso,
    };

    const cleanCourierForUpdate = sanitizeCourierName(courierName);
    if (cleanCourierForUpdate) {
      updatePayload.shipping_method_name = cleanCourierForUpdate;
    }

    if (bookingResult?.success && bookingResult.consignment) {
      updatePayload.courier_consignment_id = String(
        bookingResult.consignment.consignment_id
      );
      updatePayload.courier_tracking_code =
        bookingResult.consignment.tracking_code;
      updatePayload.courier_tracking_url =
        bookingResult.consignment.tracking_link;
      updatePayload.courier_invoice = bookingResult.consignment.invoice;
      updatePayload.courier_payload_snapshot = buildSteadfastPayloadSnapshot(
        resolvedOrder,
        customCodAmount,
        bookingResult.consignment.invoice
      );
    }

    const advancePaid = getOrderAdvancePaid(resolvedOrder);
    const grandTotal = Math.max(0, Number(resolvedOrder.grand_total) || 0);

    if (newStatus === "cancelled") {
      updatePayload.cancel_reason = cancelReason?.trim() || "";
      updatePayload.cancelled_at = nowIso;
      updatePayload.is_paused = false;
    } else if (newStatus === "returned") {
      updatePayload.is_paused = false;
    } else if (newStatus === "confirmed") {
      updatePayload.confirmed_at = nowIso;
    } else if (newStatus === "shipped") {
      updatePayload.shipped_at = nowIso;
      updatePayload.is_paused = false;
    } else if (newStatus === "delivered") {
      updatePayload.delivered_at = nowIso;
      updatePayload.amount_paid = grandTotal;
      updatePayload.payment_status = "paid";
      updatePayload.is_paused = false;
    } else if (newStatus === "partially_delivered") {
      updatePayload.delivered_at = nowIso;
      const partialPaid = Math.max(Number(resolvedOrder.amount_paid) || 0, advancePaid);
      updatePayload.amount_paid = partialPaid;
      updatePayload.payment_status = deriveOrderPaymentStatus(
        grandTotal,
        partialPaid,
        resolvedOrder.payment
      );
      updatePayload.is_paused = false;
    }

    let updateQuery = client.from("orders").update(updatePayload);
    if (finalOrderUuid) {
      updateQuery = updateQuery.eq("id", finalOrderUuid);
    } else {
      updateQuery = updateQuery.eq(
        "order_number",
        resolvedOrder.order_number || orderId
      );
    }

    const { data: updatedRows, error: updateErr } = await updateQuery.select(
      "*, order_items(*), order_events(*), order_notes(*)"
    );

    if (updateErr) {
      console.error("[updateOrderStatusAction] Database update error:", updateErr);
      return {
        success: false,
        error:
          updateErr.message || "Failed to persist order status in database.",
      };
    }

    if (dbStatus === "delivered") {
      const targetOrderUuid =
        updatedRows?.[0]?.id && isValidUuid(updatedRows[0].id)
          ? updatedRows[0].id
          : finalOrderUuid;
      if (targetOrderUuid) {
        try {
          await reconcileOrderPaymentsInLedger({
            client,
            orderUuid: targetOrderUuid,
            status: dbStatus,
            deliveredAt: nowIso,
            paymentMethod: resolvedOrder.method || "cod",
            targetAdvancePaid: advancePaid,
            targetAmountPaid: Number(updatePayload.amount_paid ?? advancePaid) || 0,
            paidAtIso: nowIso,
          });
        } catch (ledgerErr) {
          console.warn(
            "[updateOrderStatusAction] Could not sync delivery payment to ledger:",
            ledgerErr
          );
        }
      }
    }

    try {
      const orderUuidForRelations =
        updatedRows?.[0]?.id && isValidUuid(updatedRows[0].id)
          ? updatedRows[0].id
          : finalOrderUuid;

      if (orderUuidForRelations) {
        if (bookingResult?.success && bookingResult.consignment) {
          const c = bookingResult.consignment;
          await client.from("order_events").insert({
            order_id: orderUuidForRelations,
            event_type: "courier_consignment_created",
            message: `Steadfast Consignment #${c.consignment_id} created (Tracking: ${c.tracking_code})${c.item_description ? ` • Items: ${c.item_description}` : ""}`,
            actor_id: actorUuid,
          });
        } else if (
          forceWithoutCourier &&
          isSteadfast &&
          isEnteringProcessing
        ) {
          await client.from("order_events").insert({
            order_id: orderUuidForRelations,
            event_type: "status_changed",
            message: `Order status moved to PROCESSING without Steadfast booking (Admin Forced)`,
            actor_id: actorUuid,
          });
        } else {
          const detailParts: string[] = [];
          if (cancelReason) detailParts.push(`Reason: ${cancelReason}`);
          if (courierName) detailParts.push(`Courier: ${courierName}`);
          const detailsStr =
            detailParts.length > 0 ? ` (${detailParts.join(" | ")})` : "";

          await client.from("order_events").insert({
            order_id: orderUuidForRelations,
            event_type: "status_changed",
            to_value: newStatus,
            message:
              eventMsg ||
              `Order status updated to ${newStatus.toUpperCase()}${detailsStr}`,
            actor_id: actorUuid,
          });

          if (note && note.trim()) {
            await client.from("order_notes").insert({
              order_id: orderUuidForRelations,
              order_number: resolvedOrder.order_number || orderId,
              type: "internal",
              note: note.trim(),
              author: actorName,
            });
          }
        }
      }
    } catch (logErr) {
      console.warn(
        "[updateOrderStatusAction] Could not insert order event log:",
        logErr
      );
    }

    if (
      [
        "confirmed",
        "processing",
        "shipped",
        "delivered",
        "partially_delivered",
      ].includes(newStatus) ||
      [
        "confirmed",
        "processing",
        "shipped",
        "delivered",
        "partially_delivered",
      ].includes(dbStatus)
    ) {
      const trackingCode =
        bookingResult?.consignment?.tracking_code ||
        resolvedOrder.courier_tracking_code ||
        updatePayload.courier_tracking_code;
      const trackingUrl =
        bookingResult?.consignment?.tracking_link ||
        resolvedOrder.courier_tracking_url ||
        updatePayload.courier_tracking_url;

      dispatchOrderStatusOutbox({
        orderId: finalOrderUuid || resolvedOrder.order_number || orderId,
        orderNumber: resolvedOrder.order_number || orderId,
        newStatus: newStatus as any,
        previousStatus: resolvedOrder.status,
        customerPhone:
          resolvedOrder.phone ||
          resolvedOrder.shipping_phone ||
          resolvedOrder.address?.phone ||
          "",
        customerName:
          resolvedOrder.customer || resolvedOrder.address?.recipient_name,
        grandTotal: resolvedOrder.grand_total,
        courierName:
          courierName || resolvedOrder.courier_name || undefined,
        trackingCode,
        trackingUrl,
        triggerMetaCapi: true,
        idempotencyStatusKey: newStatus,
      }).catch((outboxErr) => {
        console.warn(
          "[updateOrderStatusAction] Background Outbox enqueue error:",
          outboxErr
        );
      });
    }

    const updatedOrder =
      updatedRows && updatedRows[0]
        ? formatDbOrderRecord(updatedRows[0])
        : {
            ...resolvedOrder,
            status: newStatus,
            courier_name: courierName || resolvedOrder.courier_name,
            courier_consignment_id: bookingResult?.consignment
              ? String(bookingResult.consignment.consignment_id)
              : dbRow?.courier_consignment_id ||
                resolvedOrder.courier_consignment_id,
            courier_tracking_code: bookingResult?.consignment
              ? bookingResult.consignment.tracking_code
              : dbRow?.courier_tracking_code ||
                resolvedOrder.courier_tracking_code,
            courier_tracking_url: bookingResult?.consignment
              ? bookingResult.consignment.tracking_link
              : dbRow?.courier_tracking_url ||
                resolvedOrder.courier_tracking_url,
          };

    return {
      success: true,
      order: updatedOrder,
      bookedWithSteadfast: Boolean(bookingResult?.success),
      consignment: bookingResult?.consignment,
    };
  } catch (err: any) {
    console.error("[updateOrderStatusAction] Unexpected error:", err);
    return {
      success: false,
      error:
        err.message ||
        "An unexpected error occurred while updating order status.",
    };
  }
}

/**
 * Server Action: Central Order Status Changer
 */
export async function updateOrderStatusAction(
  params: UpdateOrderStatusParams
): Promise<UpdateOrderStatusResult> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  return updateOrderStatusWithSession(params, session);
}

export interface BulkUpdateStatusResult {
  success: boolean;
  totalRequested: number;
  updatedCount: number;
  skippedCount: number;
  updatedOrderNumbers: string[];
  skippedOrders: { id: string; reason: string }[];
}

/**
 * Server Action: Bulk Order Status Changer
 */
export async function bulkUpdateOrderStatusAction(
  orderIds: string[],
  newStatus: Order["status"],
  batchNote?: string,
  courierName?: string
): Promise<BulkUpdateStatusResult> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);

  if (!orderIds || orderIds.length === 0) {
    return {
      success: true,
      totalRequested: 0,
      updatedCount: 0,
      skippedCount: 0,
      updatedOrderNumbers: [],
      skippedOrders: [],
    };
  }

  const updatedOrderNumbers: string[] = [];
  const skippedOrders: { id: string; reason: string }[] = [];

  const promises = orderIds.map(async (id) => {
    try {
      const res = await updateOrderStatusWithSession(
        {
          orderId: id,
          newStatus,
          cancelReason: newStatus === "cancelled" ? batchNote : undefined,
          note: batchNote
            ? `[Batch Status Update → ${newStatus.toUpperCase()}]: ${batchNote}`
            : undefined,
          eventMsg: batchNote
            ? `[Batch Status Update → ${newStatus.toUpperCase()}]: ${batchNote}`
            : undefined,
          courierName,
        },
        session
      );

      if (res.success && res.order) {
        updatedOrderNumbers.push(res.order.order_number || id);
      } else {
        skippedOrders.push({ id, reason: res.error || "Failed to update" });
      }
    } catch (err: any) {
      skippedOrders.push({ id, reason: err.message || "Failed to update" });
    }
  });

  await Promise.allSettled(promises);

  return {
    success: updatedOrderNumbers.length > 0,
    totalRequested: orderIds.length,
    updatedCount: updatedOrderNumbers.length,
    skippedCount: skippedOrders.length,
    updatedOrderNumbers,
    skippedOrders,
  };
}

/**
 * Server Action: Creates a new admin/phone/WhatsApp order in database.
 */
export async function createAdminOrderAction(savedOrder: Order): Promise<Order> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();
  const actorName = session.user.name || "Admin Staff";

  const isDraft =
    savedOrder.status === "incomplete_order" || savedOrder.status === "pending";

  if (!isDraft && (!savedOrder.items || savedOrder.items.length === 0)) {
    throw new Error("Cannot place a confirmed or processing order with no items.");
  }

  const normalizedPhone = normalizeBdPhone(savedOrder.phone);
  const normalizedAltPhone = savedOrder.alternative_phone
    ? normalizeBdPhone(savedOrder.alternative_phone)
    : "";
  const rawShippingPhone =
    savedOrder.address?.phone || savedOrder.shipping_phone || savedOrder.phone;
  const normalizedShippingPhone = rawShippingPhone
    ? normalizeBdPhone(rawShippingPhone)
    : "";
  const customerName = (savedOrder.customer || "").trim();
  const recipientName = (
    savedOrder.address?.recipient_name ||
    savedOrder.recipient_name ||
    customerName
  ).trim();
  const nowStr = new Date().toISOString();

  const subtotal = (savedOrder.items || []).reduce(
    (sum, item) =>
      sum +
      (Number(item.line_total) ||
        Number(item.quantity) * Number(item.unit_price) ||
        0),
    0
  );
  const rawShipping = savedOrder.shipping_total;
  const shippingTotal: number | null =
    rawShipping === null || rawShipping === undefined || Number.isNaN(Number(rawShipping))
      ? null
      : Math.max(0, Number(rawShipping));
  const discountTotal = Number(savedOrder.discount_total) || 0;
  const grandTotal = Math.max(0, subtotal - discountTotal + (shippingTotal ?? 0));
  const isDelivered = isOrderDeliveredStatus(savedOrder.status);
  const dbStatus =
    savedOrder.status === "partially_delivered"
      ? "delivered"
      : savedOrder.status;
  const advancePaid = Math.max(0, Number(savedOrder.advance_paid) || 0);
  const rawAmountPaid = Math.max(0, Number(savedOrder.amount_paid) || 0);
  const finalAmountPaid = isDelivered
    ? rawAmountPaid > 0
      ? rawAmountPaid
      : savedOrder.payment === "paid"
      ? grandTotal
      : advancePaid
    : 0;
  const effectivePaid = isDelivered ? finalAmountPaid : advancePaid;
  const resolvedPaymentStatus =
    savedOrder.payment === "refunded" ||
    savedOrder.payment === "partially_refunded"
      ? savedOrder.payment
      : effectivePaid > 0 && effectivePaid >= grandTotal && grandTotal > 0
      ? "paid"
      : effectivePaid > 0
      ? "partially_paid"
      : savedOrder.payment || "unpaid";

  let matchedCustomerId: string | null = null;
  const cleanEmail = cleanCustomerEmail(savedOrder.email);
  const cleanName = cleanCustomerName(customerName).slice(0, 120) || null;
  const isDifferentRecipient = Boolean(
    (normalizedShippingPhone && normalizedPhone && normalizedShippingPhone !== normalizedPhone) ||
      (recipientName && customerName && recipientName.toLowerCase() !== customerName.toLowerCase())
  );
  const addrDivision = (savedOrder.address?.division || "").trim();
  const addrDistrict = (savedOrder.address?.district || "").trim();
  const addrLine = (savedOrder.address?.address_line || "").trim();
  const addrPostal = (savedOrder.address?.postal_code || "").trim();
  const hasAddressData = Boolean(addrDivision || addrDistrict || addrLine || addrPostal);
  const defaultAddressPayload =
    !isDifferentRecipient && hasAddressData
      ? {
          division: addrDivision,
          district: addrDistrict,
          postal_code: addrPostal,
          address_line: addrLine,
          recipient_name: cleanName || "",
          phone: normalizedPhone,
          ...(normalizedAltPhone ? { alternative_phone: normalizedAltPhone } : {}),
        }
      : undefined;

  if (normalizedPhone) {
    try {
      const { data: existingCust } = await client
        .from("customers")
        .select("id")
        .eq("phone", normalizedPhone)
        .maybeSingle();
      if (existingCust?.id) {
        matchedCustomerId = existingCust.id;
        const customerUpdatePayload: Record<string, any> = {
          updated_at: nowStr,
        };
        if (cleanName) customerUpdatePayload.full_name = cleanName;
        if (cleanEmail) customerUpdatePayload.email = cleanEmail;
        if (defaultAddressPayload) customerUpdatePayload.default_address = defaultAddressPayload;

        if (cleanName || cleanEmail || defaultAddressPayload) {
          await client
            .from("customers")
            .update(customerUpdatePayload)
            .eq("id", existingCust.id);
        }
      } else {
        const { data: newCust } = await client
          .from("customers")
          .insert({
            phone: normalizedPhone,
            full_name: cleanName,
            ...(cleanEmail ? { email: cleanEmail } : {}),
            ...(defaultAddressPayload ? { default_address: defaultAddressPayload } : {}),
          })
          .select("id")
          .maybeSingle();
        if (newCust?.id) matchedCustomerId = newCust.id;
      }
    } catch (custErr) {
      console.warn("Could not match or create customer for manual order:", custErr);
    }
  }

  let resolvedShippingMethodId: string | null = null;
  const addressMentionsPickup = (savedOrder.address?.address_line || "")
    .toLowerCase()
    .includes("pickup");
  const shouldResolveShippingMethod =
    addressMentionsPickup || shippingTotal !== null;

  if (shouldResolveShippingMethod) {
    const isPickup = addressMentionsPickup || shippingTotal === 0;
    try {
      const { data: methods } = await client
        .from("shipping_methods")
        .select("id, code, is_pickup")
        .eq("is_active", true);

      if (methods && methods.length > 0) {
        const matched =
          methods.find((m) => m.is_pickup === isPickup) ||
          methods.find((m) => !m.is_pickup) ||
          methods[0];
        resolvedShippingMethodId = matched?.id || null;
      }
    } catch (mErr) {
      console.warn("Could not look up shipping method:", mErr);
    }
  }

  const resolvedItemsPlan = await resolveOrderItemsWithWeightsInternal(
    client,
    savedOrder.items || []
  );

  const resolvedChannel = (savedOrder.channel || "").trim() as Order["channel"];

  const createdOrder: Order = {
    id: "",
    customer: customerName,
    phone: normalizedPhone,
    alternative_phone: normalizedAltPhone,
    shipping_phone: normalizedShippingPhone || normalizedPhone,
    recipient_name: recipientName || customerName,
    email: cleanEmail,
    address: {
      division: addrDivision,
      district: addrDistrict,
      address_line: addrLine,
      postal_code: addrPostal,
      recipient_name: recipientName || customerName,
      phone: normalizedShippingPhone || normalizedPhone,
    },
    status: savedOrder.status,
    payment: resolvedPaymentStatus,
    fulfillment: savedOrder.fulfillment || "unfulfilled",
    method: savedOrder.method || "cod",
    channel: resolvedChannel,
    subtotal,
    discount_total: discountTotal,
    shipping_total: shippingTotal,
    grand_total: grandTotal,
    advance_paid: advancePaid,
    amount_paid: finalAmountPaid,
    total_weight_kg: resolvedItemsPlan.totalWeightKg,
    currency: "BDT",
    date: savedOrder.date || nowStr,
    customer_note: savedOrder.customer_note || "",
    courier_name: savedOrder.courier_name || "",
    cancel_reason: savedOrder.cancel_reason || "",
    is_paused: ["shipped", "delivered", "cancelled", "returned"].includes(dbStatus)
      ? false
      : Boolean(savedOrder.is_paused),
    sending_date: normalizeSendingDate(savedOrder.sending_date),
    pause_reason: savedOrder.pause_reason ? savedOrder.pause_reason.trim() : null,
    is_urgent: Boolean(savedOrder.is_urgent),
    items: resolvedItemsPlan.domainItems,
    notes: savedOrder.notes && savedOrder.notes.length > 0 ? savedOrder.notes : [],
    events:
      savedOrder.events && savedOrder.events.length > 0
        ? savedOrder.events
        : [
            {
              id: `ev-${Date.now()}`,
              event_type: "placed",
              message: `Order created (${savedOrder.status.replace(/_/g, " ")})`,
              actor: actorName,
              created_at: formatDateTime(nowStr),
            },
          ],
    isFromDb: false,
  };

  try {
    // Omit order_number so PostgreSQL trigger trg_orders_number automatically assigns sequence.
    const dbInsertPayload: Record<string, any> = {
      customer_id: matchedCustomerId,
      status: dbStatus,
      channel: resolvedChannel || null,
      payment_status: resolvedPaymentStatus,
      fulfillment_status: savedOrder.fulfillment || "unfulfilled",
      payment_method: savedOrder.method || "cod",
      currency: "BDT",
      placed_at: savedOrder.date || nowStr,
      ...(isDelivered ? { delivered_at: new Date().toISOString() } : {}),
      customer_name: customerName || null,
      customer_phone: normalizedPhone || null,
      customer_alternative_phone: normalizedAltPhone || null,
      shipping_phone: normalizedShippingPhone || normalizedPhone || null,
      customer_email: savedOrder.email ? savedOrder.email.trim() : null,
      shipping_address: {
        division: savedOrder.address?.division || "",
        district: savedOrder.address?.district || "",
        address_line: savedOrder.address?.address_line || "",
        postal_code: savedOrder.address?.postal_code || "",
        phone: normalizedShippingPhone || normalizedPhone || "",
        alternative_phone: normalizedAltPhone || "",
        recipient_name: recipientName || customerName || "",
      },
      shipping_method_id: resolvedShippingMethodId,
      shipping_method_name: sanitizeCourierName(savedOrder.courier_name) || null,
      subtotal,
      discount_total: discountTotal,
      shipping_total: shippingTotal,
      tax_total: 0,
      grand_total: grandTotal,
      total_weight_kg: resolvedItemsPlan.totalWeightKg,
      advance_paid: advancePaid,
      amount_paid: finalAmountPaid,
      customer_note: savedOrder.customer_note || null,
      attribution: savedOrder.attribution || {},
      cancel_reason: savedOrder.cancel_reason || null,
      is_paused: ["shipped", "delivered", "cancelled", "returned"].includes(dbStatus)
        ? false
        : Boolean(savedOrder.is_paused),
      sending_date: normalizeSendingDate(savedOrder.sending_date),
      pause_reason: savedOrder.pause_reason ? savedOrder.pause_reason.trim() : null,
      is_urgent: Boolean(savedOrder.is_urgent),
    };

    const { data: dbData, error: dbErr } = await client
      .from("orders")
      .insert(dbInsertPayload)
      .select("id, order_number, public_token")
      .single();

    if (dbErr || !dbData?.id || !dbData?.order_number) {
      throw new Error(dbErr?.message || "Failed to create order in database");
    }

    const orderDbId = dbData.id;
    const orderNumber = dbData.order_number;
    createdOrder.id = orderNumber;
    createdOrder.uuid = orderDbId;
    createdOrder.db_id = orderDbId;
    createdOrder.order_number = orderNumber;
    createdOrder.isFromDb = true;
    createdOrder.public_token = dbData.public_token;

    if (orderDbId && (advancePaid > 0 || finalAmountPaid > 0)) {
      try {
        await reconcileOrderPaymentsInLedger({
          client,
          orderUuid: orderDbId,
          status: dbStatus,
          deliveredAt: isDelivered ? new Date().toISOString() : null,
          paymentMethod: savedOrder.method || "cod",
          targetAdvancePaid: advancePaid,
          targetAmountPaid: finalAmountPaid,
        });
      } catch (ledgerErr) {
        console.warn("Could not record initial payment in ledger:", ledgerErr);
      }
    }

    if (orderDbId && resolvedItemsPlan.dbRows.length > 0) {
      try {
        const candidateVarIds = resolvedItemsPlan.dbRows
          .map((it) => it.variant_id)
          .filter((id): id is string => isValidUuid(id));

        const varStockMap = new Map<string, number>();

        if (candidateVarIds.length > 0) {
          // Fetch stock levels to detect out-of-stock items
          const { data: invData } = await client
            .from("inventory_levels")
            .select("variant_id, on_hand, reserved, available")
            .in("variant_id", candidateVarIds);
          (invData || []).forEach((inv: any) => {
            const avail = Number(
              inv.available ?? (Number(inv.on_hand || 0) - Number(inv.reserved || 0))
            );
            varStockMap.set(inv.variant_id, avail);
          });
        }

        const itemRows = resolvedItemsPlan.dbRows.map((row) => ({
          order_id: orderDbId,
          ...row,
        }));

        const { data: insertedItems, error: itemInsertErr } = await client
          .from("order_items")
          .insert(itemRows)
          .select();
        if (itemInsertErr) {
          console.error("Direct order_items insert error:", itemInsertErr);
        } else if (Array.isArray(insertedItems) && insertedItems.length > 0) {
          createdOrder.items = insertedItems.map((it: any, idx: number) => ({
            ...(resolvedItemsPlan.domainItems[idx] || {}),
            id: it.id || resolvedItemsPlan.domainItems[idx]?.id || `item-${idx}`,
          }));
        }

        // Atomically reserve warehouse stock for active order statuses
        if (!["incomplete_order", "cancelled"].includes(savedOrder.status)) {
          try {
            await client.rpc("reserve_order_stock", { p_order_id: orderDbId });
          } catch (stockErr) {
            console.warn("Could not reserve stock for manual order:", stockErr);
          }
        }

        // Record an alert note if any item had low or zero available warehouse stock
        const lowStockWarnings: string[] = [];
        for (const it of savedOrder.items) {
          const vId = it.variant_id || (it as any).variantId;
          if (vId && varStockMap.has(vId)) {
            const avail = varStockMap.get(vId) ?? 0;
            const reqQty = Number(it.quantity) || 1;
            if (avail <= 0 || avail < reqQty) {
              lowStockWarnings.push(
                `${it.product_name || "Product"} (${it.variant_name || it.sku}): available ${avail}, ordered ${reqQty}`
              );
            }
          }
        }
        if (lowStockWarnings.length > 0) {
          try {
            await client.from("order_notes").insert({
              order_id: orderDbId,
              order_number: orderNumber,
              type: "internal",
              author: "Stock Alert",
              note: `[Low/Out-of-Stock Alert]: ${lowStockWarnings.join("; ")}. Inventory has been reserved.`,
              created_at: new Date().toISOString(),
            });
          } catch (alertErr) {
            console.warn("Could not log low stock alert note:", alertErr);
          }
        }
      } catch (itemErr) {
        console.warn("Could not insert order items directly:", itemErr);
      }
    }

    if (orderDbId && savedOrder.notes && savedOrder.notes.length > 0) {
      try {
        const nonCustomerNotes = savedOrder.notes.filter(
          (n) => n && n.text && n.text.trim() && n.type !== "customer"
        );
        if (nonCustomerNotes.length > 0) {
          const noteRows = nonCustomerNotes.map((n) => {
            const dbType =
              n.type === "delivery" || n.type === "delivery_note"
                ? "delivery"
                : n.type === "packaging" || n.type === "packaging_note"
                ? "packaging"
                : n.type === "system" || n.type === "system_note"
                ? "system"
                : "internal";
            return {
              order_id: orderDbId,
              order_number: orderNumber,
              type: dbType,
              author: n.author || actorName,
              note: n.text
                .trim()
                .replace(/^\[(Delivery|Packaging|Internal|System) Note\]\s*/i, ""),
              created_at: n.created_at || new Date().toISOString(),
            };
          });
          await client.from("order_notes").insert(noteRows);
        }
      } catch (noteInsErr) {
        console.warn("Notice inserting notes into order_notes:", noteInsErr);
      }
    }

    if (orderDbId && savedOrder.status === "partially_delivered") {
      try {
        await client.from("order_events").insert({
          order_id: orderDbId,
          event_type: "status_changed",
          to_value: "partially_delivered",
          message: "Order created (partially delivered)",
          actor_id: getActorUuid(session),
        });
      } catch (evErr) {
        console.warn("Could not log partial delivery event for manual order:", evErr);
      }
    }

    await convertStorefrontInquiryForOrderInternal(client, {
      orderId: orderDbId,
      attribution: savedOrder.attribution,
      normalizedPhone,
      flowContext: "direct insert flow",
    });
  } catch (insertErr: any) {
    console.error("Error attempting order insert:", insertErr);
    throw new Error(insertErr?.message || "Failed to save order in database");
  }

  if (
    [
      "confirmed",
      "processing",
      "shipped",
      "delivered",
      "partially_delivered",
    ].includes(createdOrder.status)
  ) {
    triggerCapiPurchaseInternal(createdOrder.id).catch(() => {});
  }

  if (isDelivered && createdOrder.uuid) {
    dispatchOrderStatusOutbox({
      orderId: createdOrder.uuid,
      orderNumber: createdOrder.order_number || createdOrder.id,
      newStatus:
        createdOrder.status === "partially_delivered"
          ? "partially_delivered"
          : "delivered",
      previousStatus: "pending",
      customerPhone:
        createdOrder.shipping_phone ||
        createdOrder.phone ||
        createdOrder.address?.phone ||
        "",
      customerName:
        createdOrder.customer || createdOrder.address?.recipient_name,
      grandTotal: createdOrder.grand_total,
      courierName: createdOrder.courier_name || undefined,
      triggerMetaCapi: false,
      idempotencyStatusKey: createdOrder.status,
    }).catch((outboxErr) => {
      console.warn(
        "[createAdminOrderAction] Background Outbox enqueue error:",
        outboxErr
      );
    });
  }

  return createdOrder;
}

/**
 * Server Action: Updates an existing order, line items, and notes via admin client.
 */
export async function updateAdminOrderAction(
  updatedOrder: Order,
  syncItems: boolean = true
): Promise<Order> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  return persistOrderUpdateInternal(
    updatedOrder,
    syncItems,
    session.user.name || "Admin Staff"
  );
}

/**
 * Server Action: Appends a customer or internal note to an order.
 */
export async function addOrderNoteAction(
  orderId: string,
  note: OrderNote,
  currentOrder?: Order
): Promise<Order> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();

  const { orderUuid, orderNumber } = await resolveOrderIdentity(
    client,
    orderId,
    (currentOrder as any)?.uuid || (currentOrder as any)?.db_id
  );

  const baseOrder =
    currentOrder ||
    (await getOrderAction(orderNumber || orderId)) ||
    ({
      id: orderNumber || orderId,
      customer: "",
      phone: "",
      email: "",
      address: { division: "", district: "", address_line: "" },
      status: "pending",
      payment: "unpaid",
      fulfillment: "unfulfilled",
      method: "cod",
      channel: "web",
      subtotal: 0,
      discount_total: 0,
      shipping_total: null,
      grand_total: 0,
      advance_paid: 0,
      amount_paid: 0,
      currency: "BDT",
      date: new Date().toISOString(),
      items: [],
      notes: [],
      events: [],
    } as Order);

  const trimmedText = note.text.trim();
  const authorName = note.author || session.user.name || "Admin Staff";
  const nowIso = new Date().toISOString();

  if (note.type === "customer") {
    await client
      .from("orders")
      .update({ customer_note: trimmedText })
      .eq("order_number", orderNumber);

    if (orderUuid) {
      await client
        .from("order_notes")
        .delete()
        .eq("order_id", orderUuid)
        .eq("type", "customer");
    }
    await client
      .from("order_notes")
      .delete()
      .eq("order_number", orderNumber)
      .eq("type", "customer");

    baseOrder.customer_note = trimmedText;
    baseOrder.notes = (baseOrder.notes || []).filter(
      (n) => n.type !== "customer"
    );
    return baseOrder;
  }

  const dbType =
    note.type === "delivery" || note.type === "delivery_note"
      ? "delivery"
      : note.type === "packaging" || note.type === "packaging_note"
      ? "packaging"
      : note.type === "system" || note.type === "system_note"
      ? "system"
      : "internal";

  const cleanNoteText = trimmedText.replace(
    /^\[(Delivery|Packaging|Internal|System) Note\]\s*/i,
    ""
  );

  const insertPayload = {
    order_id: orderUuid || null,
    order_number: orderNumber,
    type: dbType,
    author: authorName,
    note: cleanNoteText,
    created_at: nowIso,
  };

  const { data: insData, error: insErr } = await client
    .from("order_notes")
    .insert(insertPayload)
    .select();

  if (insErr) {
    console.error("Failed to insert order note into database:", insErr);
    throw new Error(insErr.message || "Failed to add note to database");
  }

  const insertedRow = insData?.[0];

  const { data: dbNotes } = await client
    .from("order_notes")
    .select("*")
    .or(buildOrderNotesOrFilter(orderUuid, orderNumber))
    .order("created_at", { ascending: false });

  if (dbNotes && dbNotes.length > 0) {
    baseOrder.notes = dbNotes
      .filter((n: any) => n.type !== "customer")
      .map((n: any) => parseDbNoteToDomainInternal(n, orderNumber));
  } else if (insertedRow) {
    const parsed = parseDbNoteToDomainInternal(insertedRow, orderNumber);
    baseOrder.notes = [
      parsed,
      ...(baseOrder.notes || []).filter((n) => n.id !== parsed.id),
    ];
  }

  return baseOrder;
}

/**
 * Server Action: Updates an existing note on an order (handles customer/internal transitions safely).
 */
export async function updateOrderNoteAction(
  orderId: string,
  noteId: string,
  updatedText: string,
  updatedType?: OrderNoteType,
  currentOrder?: Order
): Promise<Order> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();
  const actorName = session.user.name || "Admin Staff";

  const { orderUuid, orderNumber } = await resolveOrderIdentity(
    client,
    orderId,
    (currentOrder as any)?.uuid || (currentOrder as any)?.db_id
  );

  const baseOrder =
    currentOrder ||
    (await getOrderAction(orderNumber || orderId)) ||
    ({ id: orderNumber || orderId, notes: [] } as any as Order);

  const trimmed = updatedText.trim();
  const targetNote = (baseOrder.notes || []).find((n) => n.id === noteId);
  const finalType =
    updatedType ||
    targetNote?.type ||
    (noteId === "customer_note" ? "customer" : "internal");
  const nowIso = new Date().toISOString();

  if (noteId === "customer_note" || targetNote?.type === "customer") {
    if (finalType === "customer") {
      await client
        .from("orders")
        .update({ customer_note: trimmed })
        .eq("order_number", orderNumber);

      if (orderUuid) {
        await client
          .from("order_notes")
          .delete()
          .eq("order_id", orderUuid)
          .eq("type", "customer");
      }
      await client
        .from("order_notes")
        .delete()
        .eq("order_number", orderNumber)
        .eq("type", "customer");

      baseOrder.customer_note = trimmed;
      baseOrder.notes = (baseOrder.notes || []).filter(
        (n) => n.id !== noteId && n.type !== "customer"
      );
      return baseOrder;
    } else {
      await client
        .from("orders")
        .update({ customer_note: null })
        .eq("order_number", orderNumber);

      baseOrder.customer_note = "";
      return await addOrderNoteAction(
        orderNumber,
        {
          id: `note-${Date.now()}`,
          author: actorName,
          text: trimmed,
          type: finalType,
          created_at: formatDateTime(nowIso),
        },
        baseOrder
      );
    }
  }

  if (finalType === "customer") {
    if (isValidUuid(noteId)) {
      await client.from("order_notes").delete().eq("id", noteId);
    } else if (targetNote?.text) {
      const { data: existingRows } = await client
        .from("order_notes")
        .select("id, note")
        .eq("order_number", orderNumber);
      const needle = targetNote.text.trim().toLowerCase();
      const matchingIds = (existingRows || [])
        .filter((r: any) =>
          String(r.note || "").toLowerCase().includes(needle)
        )
        .map((r: any) => r.id);
      if (matchingIds.length > 0) {
        await client.from("order_notes").delete().in("id", matchingIds);
      }
    }

    await client
      .from("orders")
      .update({ customer_note: trimmed })
      .eq("order_number", orderNumber);

    baseOrder.customer_note = trimmed;

    const { data: dbNotes } = await client
      .from("order_notes")
      .select("*")
      .or(buildOrderNotesOrFilter(orderUuid, orderNumber))
      .order("created_at", { ascending: false });

    if (dbNotes) {
      baseOrder.notes = dbNotes
        .filter((n: any) => n.type !== "customer")
        .map((n: any) => parseDbNoteToDomainInternal(n, orderNumber));
    } else {
      baseOrder.notes = (baseOrder.notes || []).filter((n) => n.id !== noteId);
    }
    return baseOrder;
  }

  const cleanText = trimmed.replace(
    /^\[(Delivery|Packaging|Internal|System) Note\]\s*/i,
    ""
  );
  const dbFinalType =
    finalType === "delivery" || finalType === "delivery_note"
      ? "delivery"
      : finalType === "packaging" || finalType === "packaging_note"
      ? "packaging"
      : finalType === "system" || finalType === "system_note"
      ? "system"
      : "internal";

  if (isValidUuid(noteId)) {
    const { error: updErr } = await client
      .from("order_notes")
      .update({
        note: cleanText,
        type: dbFinalType,
      })
      .eq("id", noteId);

    if (updErr) {
      console.error("Failed to update order note in DB:", updErr);
      throw new Error(updErr.message || "Failed to update note in database");
    }
  } else {
    const { data: existingRows } = await client
      .from("order_notes")
      .select("id, note")
      .eq("order_number", orderNumber);

    const matchingRow = existingRows?.find((r: any) =>
      targetNote?.text ? String(r.note || "").includes(targetNote.text.trim()) : false
    );

    if (matchingRow && isValidUuid(matchingRow.id)) {
      await client
        .from("order_notes")
        .update({ note: cleanText, type: dbFinalType })
        .eq("id", matchingRow.id);
    } else {
      return await addOrderNoteAction(
        orderNumber,
        {
          id: noteId,
          author: targetNote?.author || actorName,
          text: trimmed,
          type: finalType,
          created_at: formatDateTime(nowIso),
        },
        baseOrder
      );
    }
  }

  const { data: dbNotes } = await client
    .from("order_notes")
    .select("*")
    .or(buildOrderNotesOrFilter(orderUuid, orderNumber))
    .order("created_at", { ascending: false });

  if (dbNotes && dbNotes.length > 0) {
    baseOrder.notes = dbNotes
      .filter((n: any) => n.type !== "customer")
      .map((n: any) => parseDbNoteToDomainInternal(n, orderNumber));
  } else {
    baseOrder.notes = (baseOrder.notes || []).map((n) =>
      n.id === noteId ? { ...n, text: trimmed, type: finalType } : n
    );
  }

  return baseOrder;
}

/**
 * Server Action: Deletes a customer or internal note from an order.
 */
export async function deleteOrderNoteAction(
  orderId: string,
  noteId: string,
  currentOrder?: Order
): Promise<Order> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();

  const { orderUuid, orderNumber } = await resolveOrderIdentity(
    client,
    orderId,
    (currentOrder as any)?.uuid || (currentOrder as any)?.db_id
  );

  const baseOrder =
    currentOrder ||
    (await getOrderAction(orderNumber || orderId)) ||
    ({ id: orderNumber || orderId, notes: [] } as any as Order);

  const targetNote = (baseOrder.notes || []).find((n) => n.id === noteId);

  if (noteId === "customer_note" || targetNote?.type === "customer") {
    await client
      .from("orders")
      .update({ customer_note: null })
      .eq("order_number", orderNumber);

    if (orderUuid) {
      await client
        .from("order_notes")
        .delete()
        .eq("order_id", orderUuid)
        .eq("type", "customer");
    }
    await client
      .from("order_notes")
      .delete()
      .eq("order_number", orderNumber)
      .eq("type", "customer");

    baseOrder.customer_note = "";
    baseOrder.notes = (baseOrder.notes || []).filter(
      (n) => n.id !== noteId && n.type !== "customer"
    );
    return baseOrder;
  }

  if (isValidUuid(noteId)) {
    await client.from("order_notes").delete().eq("id", noteId);
  } else if (targetNote?.text) {
    const { data: existingRows } = await client
      .from("order_notes")
      .select("id, note")
      .or(buildOrderNotesOrFilter(orderUuid, orderNumber));
    const needle = targetNote.text.trim().toLowerCase();
    const matchingIds = (existingRows || [])
      .filter((r: any) => String(r.note || "").toLowerCase().includes(needle))
      .map((r: any) => r.id);
    if (matchingIds.length > 0) {
      await client.from("order_notes").delete().in("id", matchingIds);
    }
  }

  const { data: dbNotes } = await client
    .from("order_notes")
    .select("*")
    .or(buildOrderNotesOrFilter(orderUuid, orderNumber))
    .order("created_at", { ascending: false });

  if (dbNotes) {
    baseOrder.notes = dbNotes
      .filter((n: any) => n.type !== "customer")
      .map((n: any) => parseDbNoteToDomainInternal(n, orderNumber));
  } else {
    baseOrder.notes = (baseOrder.notes || []).filter((n) => n.id !== noteId);
  }

  return baseOrder;
}

/**
 * Server Action: Records payment amount and status on an order.
 * Pre-delivery updates `advance_paid` (keeping `amount_paid = 0`);
 * post-delivery updates `amount_paid` (total paid after delivery).
 */
export async function recordOrderPaymentAction(
  orderId: string,
  amountPaid: number,
  paymentStatus: Order["payment"],
  paymentMethod?: Order["method"],
  transactionRef?: string,
  noteText?: string,
  currentOrder?: Order,
  advancePaid?: number
): Promise<Order> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  const actorName = session.user.name || "Admin Staff";

  const nowStr = new Date().toISOString();
  const baseOrder =
    currentOrder ||
    (await getOrderAction(orderId)) ||
    ({
      id: orderId,
      customer: "",
      phone: "",
      email: "",
      address: { division: "", district: "", address_line: "" },
      status: "confirmed",
      payment: paymentStatus,
      fulfillment: "unfulfilled",
      method: paymentMethod || "cod",
      channel: "web",
      subtotal: 0,
      discount_total: 0,
      shipping_total: null,
      grand_total: 0,
      advance_paid: 0,
      amount_paid: 0,
      currency: "BDT",
      date: nowStr,
      items: [],
      notes: [],
      events: [],
    } as Order);

  const isDelivered = isOrderDeliveredStatus(baseOrder.status);
  const finalAdvancePaid =
    advancePaid !== undefined
      ? Math.max(0, Number(advancePaid) || 0)
      : !isDelivered
      ? Math.max(0, Number(amountPaid) || 0)
      : Math.max(0, Number(baseOrder.advance_paid) || 0);
  const finalAmountPaid = isDelivered ? Math.max(0, Number(amountPaid) || 0) : 0;
  const loggedAmount = isDelivered ? finalAmountPaid : finalAdvancePaid;

  const paymentEvent: OrderEvent = {
    id: `ev-pay-${Date.now()}`,
    event_type: "payment_recorded",
    to_value: paymentStatus,
    message: `${isDelivered ? "Total paid" : "Advance payment"} updated: ৳ ${loggedAmount.toLocaleString()} (${paymentStatus.replace("_", " ")})${transactionRef ? ` via ${transactionRef}` : ""}`,
    actor: actorName,
    created_at: formatDateTime(nowStr),
  };

  const newNotes = [...(baseOrder.notes || [])];
  if (noteText && noteText.trim()) {
    newNotes.unshift({
      id: `note-pay-${Date.now()}`,
      author: actorName,
      text: `[Payment Record]: ${noteText.trim()}${transactionRef ? ` (Ref: ${transactionRef})` : ""}`,
      type: "internal",
      created_at: formatDateTime(nowStr),
    });
  }

  const updated: Order = {
    ...baseOrder,
    payment: paymentStatus,
    advance_paid: finalAdvancePaid,
    amount_paid: finalAmountPaid,
    method: paymentMethod || baseOrder.method || "cod",
    notes: newNotes,
    events: [paymentEvent, ...(baseOrder.events || [])],
  };

  return await persistOrderUpdateInternal(updated, false, actorName, transactionRef);
}

/**
 * Server Action: Deletes an order by order_number (or falls back to cancelled on FK constraint).
 */
export async function deleteOrderAction(orderId: string): Promise<boolean> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();
  const cleanId = orderId.trim();

  const { error } = isValidUuid(cleanId)
    ? await client.from("orders").delete().eq("id", cleanId)
    : await client.from("orders").delete().eq("order_number", cleanId);

  if (error) {
    console.warn("Direct delete failed, marking order as cancelled:", error);
    const { error: cancelError } = await client
      .from("orders")
      .update({
        status: "cancelled",
        cancel_reason: "Cancelled by Admin",
      })
      .eq(isValidUuid(cleanId) ? "id" : "order_number", cleanId);

    if (cancelError) {
      throw new Error(
        cancelError.message || "Failed to delete or cancel order in database"
      );
    }
  }

  return true;
}

/**
 * Server Action: Bulk-assigns a courier partner across eligible selected orders.
 */
export async function bulkAssignCourierAction(
  orderIds: string[],
  courierName: string,
  batchNote?: string
): Promise<BulkCourierUpdateResult> {
  const session = await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();
  const actorUuid = getActorUuid(session);
  const actorName = session.user.name || "Admin Staff";

  if (!orderIds || orderIds.length === 0) {
    return {
      success: true,
      totalRequested: 0,
      updatedCount: 0,
      skippedCount: 0,
      updatedOrderNumbers: [],
      skippedOrders: [],
    };
  }

  const cleanCourier = sanitizeCourierName(courierName);
  if (cleanCourier.length < 2) {
    throw new DatabaseOperationError(
      parseDatabaseError({
        code: "COURIER_REQUIRED",
        message:
          "A valid courier partner name is required before assigning in bulk.",
      })
    );
  }

  const nowIso = new Date().toISOString();

  const { data: dbOrders, error: fetchErr } = await client
    .from("orders")
    .select(
      "id, order_number, status, courier_consignment_id, courier_tracking_code"
    )
    .in("order_number", orderIds);

  if (fetchErr) {
    console.error("Failed to query orders for bulk courier assignment:", fetchErr);
    throw new DatabaseOperationError(parseDatabaseError(fetchErr));
  }

  const ordersList = dbOrders || [];
  const eligibleOrders: typeof ordersList = [];
  const skippedOrders: { id: string; reason: string }[] = [];

  const foundOrderNumbers = new Set(ordersList.map((o: any) => o.order_number));
  for (const id of orderIds) {
    if (!foundOrderNumbers.has(id)) {
      skippedOrders.push({ id, reason: "Order not found in database" });
    }
  }

  for (const o of ordersList) {
    if (o.status === "cancelled" || o.status === "returned") {
      skippedOrders.push({
        id: o.order_number,
        reason: `Order is already ${o.status.replace(/_/g, " ")} and cannot be assigned a courier`,
      });
    } else if (o.status === "delivered") {
      skippedOrders.push({
        id: o.order_number,
        reason:
          "Order is already delivered and courier partner cannot be reassigned",
      });
    } else if (o.courier_consignment_id) {
      skippedOrders.push({
        id: o.order_number,
        reason: `Order is already booked with courier (Consignment #${o.courier_consignment_id}) and cannot be reassigned`,
      });
    } else {
      eligibleOrders.push(o);
    }
  }

  if (eligibleOrders.length === 0) {
    const reasonSummary = skippedOrders
      .map((s) => `${s.id}: ${s.reason}`)
      .join("; ");
    throw new DatabaseOperationError(
      parseDatabaseError({
        code: "ORDER_FINAL",
        message: `Cannot assign courier to selected order(s): ${skippedOrders[0]?.reason || "Orders are finalized"}`,
        details: reasonSummary,
        hint: "Select orders that are in pending, confirmed, or processing status.",
      })
    );
  }

  const eligibleOrderNumbers = eligibleOrders.map((o: any) => o.order_number);

  const { data: updatedOrders, error: updateErr } = await client
    .from("orders")
    .update({
      shipping_method_name: cleanCourier,
      updated_at: nowIso,
    })
    .in("order_number", eligibleOrderNumbers)
    .select("id, order_number");

  if (updateErr) {
    console.error("Failed to bulk assign courier:", updateErr);
    throw new DatabaseOperationError(parseDatabaseError(updateErr));
  }

  const actuallyUpdated = (updatedOrders || []).map((o: any) => o.order_number);

  if (batchNote && batchNote.trim()) {
    const cleanNote = batchNote.trim();
    const ordersMap = updatedOrders || [];

    const noteRows = ordersMap.map((o: any) => ({
      order_id: o.id,
      order_number: o.order_number,
      type: "internal",
      author: actorName,
      note: `[Courier Assigned → ${cleanCourier}]: ${cleanNote}`,
      created_at: nowIso,
    }));

    if (noteRows.length > 0) {
      try {
        await client.from("order_notes").insert(noteRows);
      } catch (noteErr) {
        console.warn("Could not record batch courier note:", noteErr);
      }
    }
  }

  if (updatedOrders && updatedOrders.length > 0) {
    try {
      const eventRows = updatedOrders.map((o: any) => ({
        order_id: o.id,
        event_type: "courier_assigned",
        message: `Courier partner assigned to ${cleanCourier} (Bulk Action)`,
        actor_id: actorUuid,
      }));
      await client.from("order_events").insert(eventRows);
    } catch (eventErr) {
      console.warn(
        "Could not record timeline events for bulk courier:",
        eventErr
      );
    }
  }

  return {
    success: true,
    totalRequested: orderIds.length,
    updatedCount: actuallyUpdated.length,
    skippedCount: skippedOrders.length,
    updatedOrderNumbers: actuallyUpdated,
    skippedOrders,
  };
}

/**
 * Server Action: Bulk-deletes eligible orders (never shipped/delivered).
 */
export async function bulkDeleteOrdersAction(
  orderIds: string[]
): Promise<BulkDeleteResult> {
  await assertStaffRole([...ORDER_STAFF_ROLES]);
  const client = getSupabaseAdmin();

  if (!orderIds || orderIds.length === 0) {
    return {
      success: true,
      totalRequested: 0,
      deletedCount: 0,
      skippedCount: 0,
      deletedOrderNumbers: [],
      skippedOrders: [],
    };
  }

  const { data: dbOrders, error: fetchErr } = await client
    .from("orders")
    .select(
      "id, order_number, status, courier_consignment_id, courier_tracking_code"
    )
    .in("order_number", orderIds);

  if (fetchErr) {
    console.error("Failed to query orders for bulk delete:", fetchErr);
    throw new DatabaseOperationError(parseDatabaseError(fetchErr));
  }

  const ordersList = dbOrders || [];
  const eligibleOrders: typeof ordersList = [];
  const skippedOrders: { id: string; reason: string }[] = [];

  const foundOrderNumbers = new Set(ordersList.map((o: any) => o.order_number));
  for (const id of orderIds) {
    if (!foundOrderNumbers.has(id)) {
      skippedOrders.push({ id, reason: "Order not found in database" });
    }
  }

  for (const o of ordersList) {
    if (o.status === "shipped" || o.status === "delivered") {
      skippedOrders.push({
        id: o.order_number,
        reason: `Orders already ${o.status} cannot be deleted. Use return or cancellation workflows instead.`,
      });
    } else {
      eligibleOrders.push(o);
    }
  }

  if (eligibleOrders.length === 0) {
    const reasonSummary = skippedOrders
      .map((s) => `${s.id}: ${s.reason}`)
      .join("; ");
    throw new DatabaseOperationError(
      parseDatabaseError({
        code: "ORDER_NOT_CANCELLABLE",
        message: `Cannot delete selected orders: ${skippedOrders[0]?.reason || "Orders cannot be deleted"}`,
        details: reasonSummary,
        hint: "Only draft, pending, or cancelled orders can be deleted.",
      })
    );
  }

  const eligibleOrderNumbers = eligibleOrders.map((o: any) => o.order_number);

  const { error } = await client
    .from("orders")
    .delete()
    .in("order_number", eligibleOrderNumbers);

  if (error) {
    console.warn("Bulk delete failed, falling back to cancel:", error);
    const { error: cancelError } = await client
      .from("orders")
      .update({
        status: "cancelled",
        cancel_reason: "Bulk cancelled by Admin",
        cancelled_at: new Date().toISOString(),
      })
      .in("order_number", eligibleOrderNumbers);

    if (cancelError) {
      throw new DatabaseOperationError(parseDatabaseError(cancelError));
    }
  }

  return {
    success: true,
    totalRequested: orderIds.length,
    deletedCount: eligibleOrderNumbers.length,
    skippedCount: skippedOrders.length,
    deletedOrderNumbers: eligibleOrderNumbers,
    skippedOrders,
  };
}

/**
 * Server Action: Fetches Bangladesh divisions and districts for admin order dialogs.
 */
export async function getGeoDataAction(): Promise<{
  divisions: DbGeoDivision[];
  districts: DbGeoDistrict[];
}> {
  await assertStaffRole([...ALL_STAFF_ROLES]);
  const client = getSupabaseAdmin();

  try {
    const [divRes, distRes] = await Promise.all([
      client.from("geo_divisions").select("*").order("name", { ascending: true }),
      client.from("geo_districts").select("*").order("name", { ascending: true }),
    ]);

    return {
      divisions:
        divRes.data && divRes.data.length > 0 ? divRes.data : fallbackDivisions,
      districts:
        distRes.data && distRes.data.length > 0
          ? distRes.data
          : fallbackDistricts,
    };
  } catch (err) {
    console.error("Error fetching geo divisions and districts:", err);
    return {
      divisions: fallbackDivisions,
      districts: fallbackDistricts,
    };
  }
}

/**
 * Server Action: Fetches Bangladesh districts filtered optionally by division ID.
 */
export async function getGeoDistrictsAction(
  divisionId?: number
): Promise<DbGeoDistrict[]> {
  await assertStaffRole([...ALL_STAFF_ROLES]);
  const client = getSupabaseAdmin();

  try {
    let query = client
      .from("geo_districts")
      .select("*")
      .order("name", { ascending: true });
    if (divisionId) {
      query = query.eq("division_id", divisionId);
    }
    const { data, error } = await query;
    if (error || !data || data.length === 0) {
      if (divisionId) {
        return fallbackDistricts.filter((d) => d.division_id === divisionId);
      }
      return fallbackDistricts;
    }
    return data;
  } catch (err) {
    console.error("Error fetching geo_districts:", err);
    if (divisionId) {
      return fallbackDistricts.filter((d) => d.division_id === divisionId);
    }
    return fallbackDistricts;
  }
}

/**
 * Server Action: Fetches active variant catalog items for admin order entry forms.
 */
export async function getCatalogProductsAction(): Promise<CatalogProduct[]> {
  await assertStaffRole([...ALL_STAFF_ROLES]);
  const client = getSupabaseAdmin();

  try {
    const [prodRes, varRes, catRes, imgRes, invRes, comboRes] = await Promise.all([
      client
        .from("products")
        .select("id, name, name_bn, slug, category_id, sort_order")
        .order("sort_order", { ascending: true }),
      client
        .from("product_variants")
        .select(
          "id, product_id, sku, name, name_bn, price, stock_status, pack_type, weight_grams, is_combo, sort_order, low_stock_threshold"
        )
        .eq("is_active", true)
        .order("sort_order", { ascending: true }),
      client.from("categories").select("id, name"),
      client
        .from("product_images")
        .select("id, product_id, storage_path, is_primary, sort_order")
        .order("sort_order", { ascending: true }),
      client
        .from("inventory_levels")
        .select("variant_id, on_hand, reserved, available"),
      client
        .from("combo_items")
        .select("combo_variant_id, component_variant_id, quantity"),
    ]);

    if (varRes.error || !varRes.data || varRes.data.length === 0) {
      return [];
    }

    const categoryMap = new Map<string, string>();
    if (catRes.data) {
      catRes.data.forEach((c: any) => categoryMap.set(c.id, c.name));
    }

    const productMap = new Map<string, any>();
    if (prodRes.data) {
      prodRes.data.forEach((p: any) => productMap.set(p.id, p));
    }

    const imageMap = new Map<string, string>();
    if (imgRes.data) {
      for (const img of imgRes.data) {
        if (!imageMap.has(img.product_id) || img.is_primary) {
          const pubUrl = resolveCdnImageUrl(img.storage_path);
          if (pubUrl) {
            imageMap.set(img.product_id, pubUrl);
          }
        }
      }
    }

    const inventoryMap = new Map<string, number>();
    if (!invRes.error && Array.isArray(invRes.data)) {
      for (const inv of invRes.data) {
        if (!inv?.variant_id) continue;
        const avail = Number(
          inv.available ?? Number(inv.on_hand || 0) - Number(inv.reserved || 0)
        );
        if (Number.isFinite(avail)) {
          inventoryMap.set(
            inv.variant_id,
            (inventoryMap.get(inv.variant_id) ?? 0) + avail
          );
        }
      }
    }

    const comboComponentsMap = new Map<
      string,
      Array<{ component_variant_id: string; quantity: number }>
    >();
    if (!comboRes.error && Array.isArray(comboRes.data)) {
      for (const row of comboRes.data) {
        if (!row?.combo_variant_id || !row?.component_variant_id) continue;
        const list = comboComponentsMap.get(row.combo_variant_id) ?? [];
        list.push({
          component_variant_id: row.component_variant_id,
          quantity: Math.max(1, Number(row.quantity) || 1),
        });
        comboComponentsMap.set(row.combo_variant_id, list);
      }
    }

    const sortedVariants = [...varRes.data].sort((a: any, b: any) => {
      const prodOrderA = productMap.get(a.product_id)?.sort_order ?? 9999;
      const prodOrderB = productMap.get(b.product_id)?.sort_order ?? 9999;
      if (prodOrderA !== prodOrderB) return prodOrderA - prodOrderB;
      return (a.sort_order ?? 9999) - (b.sort_order ?? 9999);
    });

    return sortedVariants.map((v: any) => {
      const prod = productMap.get(v.product_id);
      const catName = prod?.category_id
        ? categoryMap.get(prod.category_id) || "Molasses"
        : "Pure Molasses";

      let availableQty: number | null = null;
      const comboComps = comboComponentsMap.get(v.id);
      if (Boolean(v.is_combo) && comboComps && comboComps.length > 0) {
        const hasAnyTrackedComponent = comboComps.some((c) =>
          inventoryMap.has(c.component_variant_id)
        );
        if (hasAnyTrackedComponent) {
          availableQty = Math.min(
            ...comboComps.map((c) =>
              Math.floor(
                Math.max(0, inventoryMap.get(c.component_variant_id) ?? 0) /
                  c.quantity
              )
            )
          );
        }
      } else if (inventoryMap.has(v.id)) {
        availableQty = Math.max(0, Math.floor(inventoryMap.get(v.id)!));
      }

      const rawStatus = String(v.stock_status || "in_stock").toLowerCase();
      const threshold = Math.max(1, Number(v.low_stock_threshold) || 5);
      let effectiveStatus = rawStatus;
      if (availableQty !== null && rawStatus !== "backorder") {
        if (availableQty <= 0) {
          effectiveStatus = "out_of_stock";
        } else if (availableQty <= threshold || rawStatus === "low_stock") {
          effectiveStatus = "low_stock";
        } else {
          effectiveStatus = "in_stock";
        }
      }

      const stockDisplay =
        effectiveStatus === "out_of_stock"
          ? "Out of Stock"
          : effectiveStatus === "backorder"
            ? "Backorder"
            : effectiveStatus === "low_stock"
              ? availableQty !== null
                ? `Low Stock (${availableQty})`
                : "Low Stock"
              : availableQty !== null
                ? `${availableQty} in stock`
                : "In Stock";

      return {
        variant_id: v.id,
        product_id: v.product_id,
        sku: v.sku,
        product_name: prod ? prod.name : "Pure Cane Molasses",
        product_name_bn: prod?.name_bn ?? null,
        variant_name: v.name,
        variant_name_bn: v.name_bn ?? null,
        category: catName,
        unit_price: Number(v.price) || 0,
        stock: stockDisplay,
        stock_status: effectiveStatus,
        available_qty: availableQty,
        weight_grams: typeof v.weight_grams === "number" ? v.weight_grams : null,
        is_combo: Boolean(v.is_combo),
        image:
          imageMap.get(v.product_id) || "/images/products/raw-sugarcane-drum.jpg",
        pack_type: v.pack_type || "jar",
      };
    });
  } catch (err) {
    console.error("Error fetching catalog products:", err);
    return [];
  }
}
