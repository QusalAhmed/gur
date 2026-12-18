export interface BdCourierStats {
  key: string;
  name: string;
  logo?: string | null;
  total_parcel: number;
  success_parcel: number;
  cancelled_parcel: number;
  success_ratio: number;
}

export interface BdCourierSummary {
  total_parcel: number;
  success_parcel: number;
  cancelled_parcel: number;
  success_ratio: number;
}

export interface BdCourierFraudReport {
  id?: string;
  name?: string | null;
  details?: string | null;
  created_at?: string | null;
  courierLogo?: string | null;
  courierName?: string | null;
}

export interface BdCourierRecord {
  couriers: BdCourierStats[];
  summary: BdCourierSummary | null;
  reports: BdCourierFraudReport[];
  updated_at?: string | null;
  source?: "db" | "api" | "db_fallback";
  error?: string | null;
}

export interface BdCourierConnectionResult {
  success: boolean;
  connected?: boolean;
  authenticated?: boolean;
  user_id?: number;
  timestamp?: string;
  server_time?: string;
  message?: string;
  error?: string;
}

export interface BdCourierPlanData {
  has_subscription: boolean;
  plan_id: number | null;
  plan_name: string | null;
  plan_type: string | null;
  is_free: boolean | null;
  status: string;
  next_due_date: string | null;
  expires_at: string | null;
  days_remaining: number | null;
  frequency: string | null;
  price: number | null;
  api_calls: number;
  paid_calls: number;
  call_limit: number | null;
  paid_limit: number | null;
  remaining_free_calls?: number | null;
  remaining_paid_calls?: number | null;
}

export interface BdCourierPlanResult {
  success: boolean;
  data?: BdCourierPlanData;
  error?: string;
}

const CANONICAL_COURIER_ORDER = [
  "steadfast",
  "pathao",
  "redx",
  "paperfly",
  "carrybee",
  "parceldex",
  "courrierfast",
];

function toSafeNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function roundRatio(num: number): number {
  return Math.round(num * 100) / 100;
}

export function createEmptyBdCourierRecord(updatedAt?: string): BdCourierRecord {
  return {
    couriers: [],
    summary: {
      total_parcel: 0,
      success_parcel: 0,
      cancelled_parcel: 0,
      success_ratio: 0,
    },
    reports: [],
    updated_at: updatedAt,
    source: "api",
  };
}

/**
 * Parses a BD Courier `/courier-check` (or legacy `/old/courier-check`) payload
 * into a normalized `BdCourierRecord`.
 */
export function parseBdCourierCheckResponse(
  payload: unknown,
  updatedAt?: string
): BdCourierRecord {
  const root = (payload && typeof payload === "object" ? payload : {}) as Record<string, any>;
  const container =
    root.data && typeof root.data === "object"
      ? (root.data as Record<string, any>)
      : root.courierData && typeof root.courierData === "object"
      ? (root.courierData as Record<string, any>)
      : {};

  const couriers: BdCourierStats[] = [];

  for (const [key, rawVal] of Object.entries(container)) {
    if (key === "summary" || !rawVal || typeof rawVal !== "object" || Array.isArray(rawVal)) {
      continue;
    }
    const val = rawVal as Record<string, any>;
    const totalParcel = Math.max(0, Math.round(toSafeNumber(val.total_parcel, 0)));
    const successParcel = Math.max(0, Math.round(toSafeNumber(val.success_parcel, 0)));
    const cancelledParcel = Math.max(0, Math.round(toSafeNumber(val.cancelled_parcel, 0)));
    const successRatio =
      val.success_ratio !== undefined && val.success_ratio !== null
        ? roundRatio(toSafeNumber(val.success_ratio, 0))
        : totalParcel > 0
        ? roundRatio((successParcel / totalParcel) * 100)
        : 0;

    couriers.push({
      key,
      name: typeof val.name === "string" && val.name.trim() ? val.name.trim() : key,
      logo: typeof val.logo === "string" ? val.logo : null,
      total_parcel: totalParcel,
      success_parcel: successParcel,
      cancelled_parcel: cancelledParcel,
      success_ratio: successRatio,
    });
  }

  couriers.sort((a, b) => {
    const aActive = a.total_parcel > 0 ? 1 : 0;
    const bActive = b.total_parcel > 0 ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    if (a.total_parcel !== b.total_parcel) return b.total_parcel - a.total_parcel;
    const aIdx = CANONICAL_COURIER_ORDER.indexOf(a.key.toLowerCase());
    const bIdx = CANONICAL_COURIER_ORDER.indexOf(b.key.toLowerCase());
    const aRank = aIdx === -1 ? 999 : aIdx;
    const bRank = bIdx === -1 ? 999 : bIdx;
    return aRank - bRank;
  });

  let summary: BdCourierSummary | null = null;
  if (container.summary && typeof container.summary === "object") {
    const s = container.summary as Record<string, any>;
    const totalParcel = Math.max(0, Math.round(toSafeNumber(s.total_parcel, 0)));
    const successParcel = Math.max(0, Math.round(toSafeNumber(s.success_parcel, 0)));
    const cancelledParcel = Math.max(0, Math.round(toSafeNumber(s.cancelled_parcel, 0)));
    const successRatio =
      s.success_ratio !== undefined && s.success_ratio !== null
        ? roundRatio(toSafeNumber(s.success_ratio, 0))
        : totalParcel > 0
        ? roundRatio((successParcel / totalParcel) * 100)
        : 0;

    summary = {
      total_parcel: totalParcel,
      success_parcel: successParcel,
      cancelled_parcel: cancelledParcel,
      success_ratio: successRatio,
    };
  } else if (couriers.length > 0) {
    const totalParcel = couriers.reduce((acc, c) => acc + c.total_parcel, 0);
    const successParcel = couriers.reduce((acc, c) => acc + c.success_parcel, 0);
    const cancelledParcel = couriers.reduce((acc, c) => acc + c.cancelled_parcel, 0);
    summary = {
      total_parcel: totalParcel,
      success_parcel: successParcel,
      cancelled_parcel: cancelledParcel,
      success_ratio: totalParcel > 0 ? roundRatio((successParcel / totalParcel) * 100) : 0,
    };
  }

  const rawReports = Array.isArray(root.reports) ? root.reports : [];
  const reports: BdCourierFraudReport[] = rawReports
    .filter((r) => r && typeof r === "object")
    .map((r: Record<string, any>) => ({
      id: r.id != null ? String(r.id) : undefined,
      name: typeof r.name === "string" ? r.name : null,
      details: typeof r.details === "string" ? r.details : null,
      created_at: typeof r.created_at === "string" ? r.created_at : null,
      courierLogo: typeof r.courierLogo === "string" ? r.courierLogo : null,
      courierName: typeof r.courierName === "string" ? r.courierName : null,
    }));

  return {
    couriers,
    summary,
    reports,
    updated_at: updatedAt,
    source: "api",
  };
}

/**
 * Reconstructs a `BdCourierRecord` from a `customer_delivery_reports` DB row.
 */
export function mapDbRowToBdCourierRecord(
  row: Record<string, any> | null | undefined,
  source: "db" | "api" | "db_fallback" = "db"
): BdCourierRecord | null {
  if (!row) return null;

  const hasSummary = row.bdcourier_summary != null || row.bdcourier_total_parcel != null;
  const hasCouriers = Array.isArray(row.bdcourier_couriers);
  const hasTimestamp = Boolean(row.bdcourier_updated_at);

  if (!hasSummary && !hasCouriers && !hasTimestamp) {
    return null;
  }

  const couriers: BdCourierStats[] = Array.isArray(row.bdcourier_couriers)
    ? row.bdcourier_couriers
    : [];

  let summary: BdCourierSummary | null = null;
  if (row.bdcourier_summary && typeof row.bdcourier_summary === "object") {
    const s = row.bdcourier_summary as Record<string, any>;
    summary = {
      total_parcel: Math.max(0, Math.round(toSafeNumber(s.total_parcel, 0))),
      success_parcel: Math.max(0, Math.round(toSafeNumber(s.success_parcel, 0))),
      cancelled_parcel: Math.max(0, Math.round(toSafeNumber(s.cancelled_parcel, 0))),
      success_ratio: roundRatio(toSafeNumber(s.success_ratio, 0)),
    };
  } else if (row.bdcourier_total_parcel != null) {
    const total = Math.max(0, Math.round(toSafeNumber(row.bdcourier_total_parcel, 0)));
    const success = Math.max(0, Math.round(toSafeNumber(row.bdcourier_success_parcel, 0)));
    const cancelled = Math.max(0, Math.round(toSafeNumber(row.bdcourier_cancelled_parcel, 0)));
    summary = {
      total_parcel: total,
      success_parcel: success,
      cancelled_parcel: cancelled,
      success_ratio:
        row.bdcourier_success_ratio != null
          ? roundRatio(toSafeNumber(row.bdcourier_success_ratio, 0))
          : total > 0
          ? roundRatio((success / total) * 100)
          : 0,
    };
  }

  const reports: BdCourierFraudReport[] = Array.isArray(row.bdcourier_reports)
    ? row.bdcourier_reports
    : [];

  return {
    couriers,
    summary,
    reports,
    updated_at: row.bdcourier_updated_at || row.updated_at || null,
    source,
  };
}
