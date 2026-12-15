import { assertStaffRole } from "@/lib/admin-guard";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { formatDbOrderRecord } from "@/lib/supabase/api";
import { toZonedTime, format as formatZoned } from "date-fns-tz";
import { subDays, startOfDay, endOfDay, differenceInDays } from "date-fns";
import { DHAKA_TIMEZONE } from "@/lib/admin-format";

export interface KpiStats {
  orders_count: number;
  revenue: number;
  average_order: number;
  amount_collected: number;
  new_customers: number;
  checkouts_started: number;
  conversion_rate: number;
  low_stock_count: number;
}

export interface KpiCardData {
  title: string;
  titleBn: string;
  value: string;
  deltaPercent: number;
  deltaLabel: string;
  isPositiveGood?: boolean;
}

export interface NeedsAttentionItem {
  id: string;
  title: string;
  titleBn: string;
  count: number;
  href: string;
  severity: "urgent" | "warning" | "info";
  description: string;
}

export async function getAdminOverviewData(fromParam?: string, toParam?: string) {
  await assertStaffRole(["owner", "admin", "manager", "editor", "support"]);
  const supabase = getSupabaseAdmin();

  // 1. Calculate time windows anchored to Asia/Dhaka
  const nowInDhaka = toZonedTime(new Date(), DHAKA_TIMEZONE);

  let fromDate: Date;
  let toDate: Date;

  if (fromParam && toParam) {
    fromDate = startOfDay(new Date(fromParam));
    toDate = endOfDay(new Date(toParam));
  } else {
    // Default last 30 days
    fromDate = startOfDay(subDays(nowInDhaka, 29));
    toDate = endOfDay(nowInDhaka);
  }

  const durationDays = Math.max(1, differenceInDays(toDate, fromDate) + 1);
  const prevToDate = subDays(fromDate, 1);
  const prevFromDate = subDays(prevToDate, durationDays - 1);

  const fromIso = fromDate.toISOString();
  const toIso = toDate.toISOString();
  const prevFromIso = prevFromDate.toISOString();
  const prevToIso = prevToDate.toISOString();

  const bucket = durationDays > 45 ? "week" : "day";

  // 2. Fetch all overview data in parallel via RPC and PostgREST
  const [
    kpiCurrentRes,
    kpiPrevRes,
    seriesRes,
    topProductsRes,
    statusBreakdownRes,
    sourceBreakdownRes,
    pendingOrdersRes,
    incompleteOrdersRes,
    unreconciledPaymentsRes,
    quarantinedLotsRes,
    newQuotesRes,
    pendingReviewsRes,
    reprintOrdersRes,
    recentOrdersRes,
  ] = await Promise.all([
    supabase.rpc("admin_kpis", { p_from: fromIso, p_to: toIso }),
    supabase.rpc("admin_kpis", { p_from: prevFromIso, p_to: prevToIso }),
    supabase.rpc("admin_sales_series", { p_from: fromIso, p_to: toIso, p_bucket: bucket }),
    supabase.rpc("admin_top_products", { p_from: fromIso, p_to: toIso, p_limit: 5 }),
    supabase.rpc("admin_sales_breakdown", { p_from: fromIso, p_to: toIso, p_dimension: "status" }),
    supabase.rpc("admin_sales_breakdown", { p_from: fromIso, p_to: toIso, p_dimension: "utm_source" }),
    // Needs attention queries (cheap head/limited)
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "incomplete_order"),
    supabase
      .from("payments")
      .select("id", { count: "exact", head: true })
      .in("status", ["failed", "pending"]),
    supabase
      .from("batches")
      .select("id", { count: "exact", head: true })
      .eq("status", "quarantine"),
    supabase
      .from("quote_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "new"),
    supabase
      .from("product_reviews")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    // Orders requiring reprint (printed + courier modified, active pre-delivery status)
    supabase
      .from("orders")
      .select("id, order_number, created_at, customer_name, customer_phone, customer_alternative_phone, grand_total, advance_paid, amount_paid, delivered_at, total_weight_kg, status, payment_status, fulfillment_status, channel, printed_at, printed_courier_snapshot, reprint_required, shipping_address, customer_note, order_items(id, product_name, variant_name, quantity, unit_price, weight_grams)")
      .eq("reprint_required", true)
      .not("status", "in", '("cancelled","returned","delivered")')
      .order("updated_at", { ascending: false })
      .limit(20),
    // Recent 10 orders with line item summary and print flags
    supabase
      .from("orders")
      .select("id, order_number, created_at, customer_name, customer_phone, grand_total, advance_paid, amount_paid, delivered_at, total_weight_kg, status, payment_status, fulfillment_status, channel, printed_at, reprint_required, printed_courier_snapshot, shipping_address, order_items(id, product_name, variant_name, quantity, unit_price, weight_grams)")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const currentKpisData = kpiCurrentRes.data as unknown as KpiStats | null;
  const prevKpisData = kpiPrevRes.data as unknown as KpiStats | null;
  const seriesData = seriesRes.data || [];
  const topProductsData = topProductsRes.data || [];
  const statusBreakdownData = statusBreakdownRes.data || [];
  const sourceBreakdownData = sourceBreakdownRes.data || [];
  const recentOrdersData = recentOrdersRes.data || [];

  const currentKpis: KpiStats = currentKpisData || {
    orders_count: 0,
    revenue: 0,
    average_order: 0,
    amount_collected: 0,
    new_customers: 0,
    checkouts_started: 0,
    conversion_rate: 0,
    low_stock_count: 0,
  };

  const prevKpis: KpiStats = prevKpisData || {
    orders_count: 0,
    revenue: 0,
    average_order: 0,
    amount_collected: 0,
    new_customers: 0,
    checkouts_started: 0,
    conversion_rate: 0,
    low_stock_count: 0,
  };

  const calcDelta = (curr: number, prev: number) => {
    if (!prev || prev === 0) return curr > 0 ? 100 : 0;
    return Math.round(((curr - prev) / prev) * 100 * 10) / 10;
  };

  const deltas = {
    orders: calcDelta(currentKpis.orders_count, prevKpis.orders_count),
    revenue: calcDelta(currentKpis.revenue, prevKpis.revenue),
    average_order: calcDelta(currentKpis.average_order, prevKpis.average_order),
    collected: calcDelta(currentKpis.amount_collected, prevKpis.amount_collected),
    checkouts: calcDelta(currentKpis.checkouts_started, prevKpis.checkouts_started),
    conversion: Math.round((currentKpis.conversion_rate - prevKpis.conversion_rate) * 10) / 10,
  };

  // Build Needs Attention Strip
  const needsAttention: NeedsAttentionItem[] = [];

  const reprintOrders = (reprintOrdersRes.data || []).map((d: any) => formatDbOrderRecord(d));
  if (reprintOrders.length > 0) {
    needsAttention.push({
      id: "orders_needing_reprint",
      title: "Orders Needing Reprint",
      titleBn: "রিপ্রিন্ট প্রয়োজন এমন অর্ডার",
      count: reprintOrders.length,
      href: "#reprint-orders-card",
      severity: "urgent",
      description: "Courier details modified after physical thermal stickers were printed",
    });
  }

  const pendingCount = pendingOrdersRes.count || 0;
  const incompleteCount = incompleteOrdersRes.count || 0;

  if (pendingCount > 0) {
    needsAttention.push({
      id: "pending_orders",
      title: "Pending Orders",
      titleBn: "পেন্ডিং অর্ডারসমূহ",
      count: pendingCount,
      href: "/admin/orders?status=pending",
      severity: "urgent",
      description: "Awaiting customer confirmation call or verification",
    });
  }

  if (incompleteCount > 0) {
    needsAttention.push({
      id: "incomplete_orders",
      title: "Incomplete Orders",
      titleBn: "অসম্পূর্ণ চেকআউট",
      count: incompleteCount,
      href: "/admin/orders?status=incomplete_order",
      severity: "warning",
      description: "Abandoned checkouts awaiting recovery outreach",
    });
  }

  if ((unreconciledPaymentsRes.count || 0) > 0) {
    needsAttention.push({
      id: "payments_unreconciled",
      title: "Failed / Pending Payments",
      titleBn: "পেন্ডিং বা ফেইল্ড পেমেন্ট",
      count: unreconciledPaymentsRes.count || 0,
      href: "/admin/payments",
      severity: "urgent",
      description: "Requires gateway reconciliation or customer follow-up",
    });
  }

  if ((quarantinedLotsRes.count || 0) > 0) {
    needsAttention.push({
      id: "quarantined_lots",
      title: "Quarantined Lots",
      titleBn: "কোয়ারেন্টাইন লট",
      count: quarantinedLotsRes.count || 0,
      href: "/admin/batches?status=quarantine",
      severity: "warning",
      description: "Batches awaiting lab approval (Brix / pH / Ash)",
    });
  }

  if ((newQuotesRes.count || 0) > 0) {
    needsAttention.push({
      id: "new_quotes",
      title: "New RFQ Quotes",
      titleBn: "নতুন কোটেশন আবেদন",
      count: newQuotesRes.count || 0,
      href: "/admin/quotes?status=new",
      severity: "info",
      description: "Wholesale bulk price inquiries waiting for reply",
    });
  }

  if ((pendingReviewsRes.count || 0) > 0) {
    needsAttention.push({
      id: "pending_reviews",
      title: "Reviews Pending Moderation",
      titleBn: "অনুমোদনের অপেক্ষায় রিভিউ",
      count: pendingReviewsRes.count || 0,
      href: "/admin/reviews?status=pending",
      severity: "info",
      description: "Customer feedback waiting to be published",
    });
  }

  return {
    kpis: currentKpis,
    prevKpis,
    deltas,
    salesSeries: seriesData,
    topProducts: topProductsData,
    statusBreakdown: statusBreakdownData,
    sourceBreakdown: sourceBreakdownData,
    needsAttention,
    recentOrders: recentOrdersData,
    reprintOrders,
    period: {
      from: fromParam || formatZoned(fromDate, "yyyy-MM-dd", { timeZone: DHAKA_TIMEZONE }),
      to: toParam || formatZoned(toDate, "yyyy-MM-dd", { timeZone: DHAKA_TIMEZONE }),
      days: durationDays,
    },
  };
}
