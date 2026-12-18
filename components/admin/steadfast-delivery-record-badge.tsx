"use client";

import * as React from "react";
import {
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
  RefreshCw,
  Truck,
  Flag,
  HelpCircle,
  Database,
  Calendar,
  Sparkles,
} from "lucide-react";
import { useSteadfastDeliveryRecord } from "@/hooks/use-steadfast-delivery-record";
import {
  assessSteadfastDeliveryRisk,
  getEffectiveDeliveryOverview,
  type SteadfastDeliveryRecord,
} from "@/lib/steadfast";
import type { BdCourierRecord } from "@/lib/bdcourier";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

export interface SteadfastDeliveryRecordBadgeProps {
  phone?: string | null;
  variant?: "compact" | "expanded" | "inline";
  autoFetch?: boolean;
  className?: string;
}

/**
 * Format timestamp into relative display and human-readable string.
 */
function formatRelativeTime(dateString?: string | null): { relative: string; full: string } {
  if (!dateString) return { relative: "Just now", full: "" };
  try {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return { relative: "Recently", full: "" };

    const full = date.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

    const diffMs = Date.now() - date.getTime();
    const diffSecs = Math.floor(diffMs / 1000);
    const diffMins = Math.floor(diffSecs / 60);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 2) return { relative: "Just now", full };
    if (diffMins < 60) return { relative: `${diffMins}m ago`, full };
    if (diffHours < 24) return { relative: `${diffHours}h ago`, full };
    if (diffDays === 1) return { relative: "Yesterday", full };
    if (diffDays < 7) return { relative: `${diffDays}d ago`, full };
    return {
      relative: date.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      full,
    };
  } catch {
    return { relative: "Recently", full: "" };
  }
}

export function SteadfastDeliveryRecordBadge({
  phone,
  variant = "compact",
  autoFetch,
  className = "",
}: SteadfastDeliveryRecordBadgeProps) {
  // Determine default autoFetch policy based on variant:
  // - "compact" (table rows): on-demand by default (or loads from batch DB cache)
  // - "expanded" (details sheet) & "inline" (edit modal): autoFetch=true (one order at a time)
  const defaultAutoFetch = variant === "compact" ? false : true;
  const shouldAutoFetch = autoFetch !== undefined ? autoFetch : defaultAutoFetch;

  const {
    data: record,
    isLoading,
    isError,
    error,
    isValidPhone,
    isTriggered,
    source,
    storedAt,
    triggerFetch,
    refetchFresh,
    isFetching,
  } = useSteadfastDeliveryRecord(phone, { autoFetch: shouldAutoFetch });

  const [isOpen, setIsOpen] = React.useState(false);
  const [isManualRefreshing, setIsManualRefreshing] = React.useState(false);

  if (!phone || !isValidPhone) {
    return null;
  }

  const handleRefresh = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsManualRefreshing(true);
    try {
      await refetchFresh();
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const handleTrigger = (e: React.MouseEvent) => {
    e.stopPropagation();
    triggerFetch();
  };

  // 1. Not yet triggered (on-demand mode for table cells if not present in DB cache)
  if (!isTriggered && !record) {
    return (
      <div className={`mt-0.5 ${className}`}>
        <button
          type="button"
          onClick={handleTrigger}
          className="group inline-flex items-center gap-1 text-[10px] text-amber-800 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 hover:border-amber-500/40 px-1.5 py-0.5 rounded font-medium transition-all cursor-pointer shadow-xs"
          title="Click to check customer delivery record from DB / Steadfast Courier"
        >
          <Truck className="h-2.5 w-2.5 text-amber-600 dark:text-amber-400 group-hover:scale-110 transition-transform shrink-0" />
          <span>Check Delivery History</span>
        </button>
      </div>
    );
  }

  // 2. Loading state
  if (isLoading && !record) {
    return (
      <div
        className={`mt-0.5 inline-flex items-center gap-1.5 text-xs text-amber-700/80 dark:text-amber-400/80 animate-pulse px-2 py-0.5 rounded bg-amber-500/5 border border-amber-500/15 ${className}`}
      >
        <RefreshCw className="h-3 w-3 animate-spin text-amber-600 shrink-0" />
        <span>Searching DB & courier...</span>
      </div>
    );
  }

  // 3. Error state (Rate limit or network error)
  if (isError && !record) {
    const isRateLimited =
      error?.message?.toLowerCase().includes("rate limit") || error?.message?.includes("429");
    return (
      <div className={`mt-0.5 inline-flex items-center gap-1 text-xs ${className}`}>
        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border border-rose-200 dark:border-rose-900/40 bg-rose-50/70 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300 hover:bg-rose-100 transition-colors cursor-pointer"
          title={error?.message || "Failed to load delivery record. Click to retry."}
        >
          <AlertTriangle className="h-3 w-3 text-rose-500 shrink-0" />
          <span>{isRateLimited ? "Rate limit (10/window)" : "Check failed"} • Retry</span>
        </button>
      </div>
    );
  }

  if (!record) {
    return null;
  }

  const risk = assessSteadfastDeliveryRisk(record);
  const overview = getEffectiveDeliveryOverview(record);
  const deliveryRatio = overview.deliveryRatio;
  const cancellationRatio = overview.cancellationRatio;
  const bdCouriers = record.bdcourier?.couriers ?? [];
  const activeBdCouriers = bdCouriers.filter((c) => c.total_parcel > 0);
  const volumeLabel = overview.hasBdCourierParcels && overview.bdSummary
    ? `${overview.bdSummary.success_parcel}/${overview.bdSummary.total_parcel} parcels`
    : record.volume_range
    ? `${record.volume_range} parcels`
    : record.volume_band
    ? `${record.volume_band} vol`
    : "";
  const reportsCount = overview.totalReports;
  const fraudCategories =
    record.fraud_categories &&
    typeof record.fraud_categories === "object" &&
    !Array.isArray(record.fraud_categories)
      ? Object.entries(record.fraud_categories)
      : [];

  const timeInfo = formatRelativeTime(
    record.bdcourier?.updated_at || record.updated_at || record.stored_at || record.fetchedAt
  );
  const recordSource = record.source || source || "api";

  // =========================================================================
  // 1. COMPACT VARIANT (For Orders Table)
  // =========================================================================
  if (variant === "compact") {
    const compactCountLabel =
      overview.hasBdCourierParcels && overview.bdSummary
        ? ` (${overview.bdSummary.success_parcel}/${overview.bdSummary.total_parcel})`
        : record.volume_range
        ? ` (${record.volume_range})`
        : "";

    const courierTooltipSuffix =
      overview.hasBdCourierParcels && overview.bdSummary
        ? ` • All Couriers: ${overview.bdSummary.success_parcel}/${overview.bdSummary.total_parcel}` +
          (overview.steadfastRatio !== null ? ` • Steadfast: ${overview.steadfastRatio}%` : "")
        : "";

    return (
      <div className={`mt-0.5 ${className}`}>
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className={`group inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium border transition-all cursor-pointer select-none max-w-full truncate shadow-xs ${risk.badgeClass}`}
              title={`Delivery record: ${risk.badgeLabel}${courierTooltipSuffix} • Click for details (${
                recordSource === "db" ? `DB: ${timeInfo.relative}` : "Live API"
              })`}
            >
              {risk.level === "safe" ? (
                <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : risk.level === "moderate" ? (
                <AlertTriangle className="h-3 w-3 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : risk.level === "risk" ? (
                <ShieldAlert className="h-3 w-3 text-rose-600 dark:text-rose-400 shrink-0" />
              ) : (
                <HelpCircle className="h-3 w-3 text-slate-500 shrink-0" />
              )}

              <span className="truncate">
                {deliveryRatio !== null ? `${deliveryRatio}% Delivered` : "New Buyer"}
                {compactCountLabel}
              </span>

              {reportsCount > 0 && (
                <span className="inline-flex items-center gap-0.5 bg-rose-600 text-white text-[10px] px-1.5 py-0.2 rounded-full font-bold ml-0.5">
                  <Flag className="h-2.5 w-2.5" />
                  {reportsCount}
                </span>
              )}

              {/* Source marker pill */}
              {recordSource === "db" ? (
                <span title={`Stored in DB (${timeInfo.relative})`}>
                  <Database className="h-3 w-3 text-muted-foreground/70 shrink-0 ml-0.5" />
                </span>
              ) : (
                <span title="Live Courier API">
                  <Sparkles className="h-3 w-3 text-amber-500 shrink-0 ml-0.5" />
                </span>
              )}
            </button>
          </PopoverTrigger>

          <PopoverContent
            className="w-96 max-w-[calc(100vw-2rem)] max-h-[75vh] overflow-y-auto p-3.5 shadow-xl rounded-xl border bg-popover text-popover-foreground z-50 text-xs"
            align="start"
            sideOffset={6}
            onClick={(e) => e.stopPropagation()}
          >
            <DeliveryRecordContent
              record={record}
              risk={risk}
              source={recordSource}
              timeInfo={timeInfo}
              onRefresh={handleRefresh}
              isRefreshing={isManualRefreshing || isFetching}
            />
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  // =========================================================================
  // 2. INLINE VARIANT (For Form Inputs in OrderFormDialog)
  // =========================================================================
  if (variant === "inline") {
    return (
      <div className={`mt-1.5 p-2.5 rounded-lg border text-xs shadow-xs ${risk.badgeClass} ${className}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {risk.level === "safe" ? (
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : risk.level === "moderate" ? (
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : risk.level === "risk" ? (
              <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <HelpCircle className="h-4 w-4 text-slate-500 shrink-0" />
            )}
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold text-foreground">
                  {deliveryRatio !== null
                    ? `${deliveryRatio}% Delivery Success Rate`
                    : "New Buyer (No Prior Courier Record)"}
                </span>
                {volumeLabel && (
                  <span className="text-[11px] text-muted-foreground font-normal">
                    • {volumeLabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5">
                {recordSource === "db" ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                    <Database className="h-3 w-3" />
                    <span>Stored in DB ({timeInfo.relative})</span>
                  </span>
                ) : recordSource === "db_fallback" ? (
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                    <Database className="h-3 w-3" />
                    <span>DB Record (API fallback)</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400">
                    <Sparkles className="h-3 w-3" />
                    <span>Live API ({timeInfo.relative})</span>
                  </span>
                )}
                {timeInfo.full && <span>• {timeInfo.full}</span>}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isManualRefreshing || isFetching}
            className="p-1 rounded text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            title="Refresh record from Steadfast & BD Courier"
          >
            <RefreshCw className={`h-3 w-3 ${isManualRefreshing || isFetching ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* Per-courier inline pills + Steadfast Direct */}
        {(activeBdCouriers.length > 0 || overview.steadfastRatio !== null) && (
          <div className="mt-2 flex flex-wrap gap-1">
            {activeBdCouriers.map((c) => (
              <span
                key={c.key}
                className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-background/70 border border-border/60 font-medium text-foreground"
              >
                <span>{c.name}:</span>
                <span className="font-mono font-semibold">{c.success_ratio}%</span>
                <span className="text-muted-foreground font-mono">
                  ({c.success_parcel}/{c.total_parcel})
                </span>
              </span>
            ))}
            {overview.steadfastRatio !== null && (
              <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-background/70 border border-amber-500/30 font-medium text-foreground">
                <span>Steadfast Direct:</span>
                <span className="font-mono font-semibold">{overview.steadfastRatio}%</span>
                {record.volume_range && (
                  <span className="text-muted-foreground font-mono">({record.volume_range})</span>
                )}
              </span>
            )}
          </div>
        )}

        {/* Short advice & summary */}
        <p className="mt-1.5 text-[11px] text-foreground/80 leading-relaxed">
          {risk.recommendation}
        </p>

        {reportsCount > 0 && (
          <div className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
            <Flag className="h-3 w-3 shrink-0" />
            <span>{reportsCount} merchant dispute/fraud report(s) on file</span>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 3. EXPANDED VARIANT (For Order Details Sheet & Call Drawer)
  // =========================================================================
  return (
    <div className={`mt-2 p-3 rounded-xl border bg-card/60 space-y-2.5 shadow-xs ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400">
            <Truck className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-bold text-foreground">Courier Delivery Record</span>
              <span className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${risk.badgeClass}`}>
                {risk.level === "safe"
                  ? "Trusted"
                  : risk.level === "moderate"
                  ? "Moderate"
                  : risk.level === "risk"
                  ? "High Risk"
                  : "Unverified"}
              </span>
            </div>
            {/* Storage status & source indicator */}
            <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5">
              {recordSource === "db" ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                  <Database className="h-2.5 w-2.5" />
                  <span>Stored in DB ({timeInfo.relative})</span>
                </span>
              ) : recordSource === "db_fallback" ? (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                  <Database className="h-2.5 w-2.5" />
                  <span>Saved DB (API fallback)</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 font-medium">
                  <Sparkles className="h-2.5 w-2.5" />
                  <span>Live Courier APIs</span>
                </span>
              )}
              {timeInfo.full && (
                <span title={timeInfo.full} className="cursor-help">
                  • {timeInfo.full}
                </span>
              )}
            </div>
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleRefresh}
          disabled={isManualRefreshing || isFetching}
          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground cursor-pointer"
          title="Force refresh from BD Courier & Steadfast"
        >
          <RefreshCw className={`h-3 w-3 ${isManualRefreshing || isFetching ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {/* Progress Bar (Overall Delivery Ratio vs Cancellation Ratio) */}
      {deliveryRatio !== null ? (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
              {deliveryRatio}% Delivered
            </span>
            <span className="font-semibold text-rose-600 dark:text-rose-400">
              {cancellationRatio}% Cancelled
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-rose-200 dark:bg-rose-950 overflow-hidden flex">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(0, deliveryRatio))}%` }}
            />
          </div>
        </div>
      ) : (
        <div className="p-2 rounded bg-muted/50 text-[11px] text-muted-foreground italic text-center">
          No finished parcels recorded across couriers for this phone number yet.
        </div>
      )}

      {/* Stats 4-Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 text-center">
        <div className="p-1.5 rounded-lg bg-muted/40 border border-border/50">
          <span className="text-[10px] text-muted-foreground block">Delivered</span>
          <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 font-mono">
            {overview.hasBdCourierParcels && overview.bdSummary
              ? `${overview.bdSummary.success_parcel} (${deliveryRatio}%)`
              : deliveryRatio !== null
              ? `${deliveryRatio}%`
              : "N/A"}
          </span>
        </div>

        <div className="p-1.5 rounded-lg bg-muted/40 border border-border/50">
          <span className="text-[10px] text-muted-foreground block">Cancelled</span>
          <span className="text-xs font-bold text-rose-600 dark:text-rose-400 font-mono">
            {overview.hasBdCourierParcels && overview.bdSummary
              ? `${overview.bdSummary.cancelled_parcel} (${cancellationRatio}%)`
              : cancellationRatio !== null
              ? `${cancellationRatio}%`
              : "N/A"}
          </span>
        </div>

        <div className="p-1.5 rounded-lg bg-muted/40 border border-border/50">
          <span className="text-[10px] text-muted-foreground block">
            {overview.hasBdCourierParcels ? "Total Parcels" : "Volume"}
          </span>
          <span className="text-xs font-semibold text-foreground font-mono">
            {overview.hasBdCourierParcels && overview.bdSummary
              ? overview.bdSummary.total_parcel
              : record.volume_range || record.volume_band || "None"}
          </span>
        </div>

        <div className="p-1.5 rounded-lg bg-muted/40 border border-border/50">
          <span className="text-[10px] text-muted-foreground block">Reports</span>
          <span
            className={`text-xs font-bold font-mono ${
              reportsCount > 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {reportsCount}
          </span>
        </div>
      </div>

      {/* BD Courier All-Courier Breakdown */}
      <BdCourierBreakdownSection
        bdcourier={record.bdcourier}
        error={record.bdcourier_error}
      />

      {/* Steadfast Direct Score */}
      <SteadfastDirectSection record={record} />

      {/* Fraud/Dispute reports breakdown (Steadfast categories + BD Courier detailed reports) */}
      <FraudReportsSection
        fraudCategories={fraudCategories}
        bdReports={record.bdcourier?.reports ?? []}
      />

      {/* Recommendation alert */}
      <p className="text-[11px] text-muted-foreground leading-normal italic px-0.5">
        💡 {risk.recommendation}
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared Breakdown & Reports Subcomponents
// ─────────────────────────────────────────────────────────────────────────────
function BdCourierBreakdownSection({
  bdcourier,
  error,
}: {
  bdcourier?: BdCourierRecord | null;
  error?: string | null;
}) {
  const effectiveError = error || bdcourier?.error;
  const couriers = bdcourier?.couriers ?? [];
  const activeCouriers = couriers.filter((c) => c.total_parcel > 0);
  const zeroCouriers = couriers.filter((c) => c.total_parcel === 0);

  if (!bdcourier && !effectiveError) {
    return null;
  }

  return (
    <div className="p-2 rounded-lg bg-muted/30 border border-border/60 space-y-1.5 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-foreground">
          All Couriers (BD Courier)
        </span>
        {bdcourier?.summary && (
          <span className="font-mono text-[10px] text-muted-foreground">
            {bdcourier.summary.success_parcel}/{bdcourier.summary.total_parcel} delivered
          </span>
        )}
      </div>

      {activeCouriers.length > 0 ? (
        <div className="space-y-1">
          {activeCouriers.map((courier) => (
            <div key={courier.key} className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="font-medium text-foreground truncate">
                  {courier.name}
                </span>
                <div className="flex items-center gap-2 font-mono shrink-0">
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {courier.success_parcel}✓
                  </span>
                  {courier.cancelled_parcel > 0 && (
                    <span className="text-rose-600 dark:text-rose-400">
                      {courier.cancelled_parcel}✕
                    </span>
                  )}
                  <span className="text-muted-foreground">
                    /{courier.total_parcel}
                  </span>
                  <span
                    className={`font-semibold w-11 text-right ${
                      courier.success_ratio >= 80
                        ? "text-emerald-700 dark:text-emerald-400"
                        : courier.success_ratio >= 50
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {courier.success_ratio}%
                  </span>
                </div>
              </div>
              <div className="h-1 w-full rounded-full bg-rose-200/70 dark:bg-rose-950/70 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 rounded-full"
                  style={{
                    width: `${Math.min(100, Math.max(0, courier.success_ratio))}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : !effectiveError ? (
        <p className="text-[10px] text-muted-foreground italic">
          No parcel history found across Pathao, SteadFast, Redx, PaperFly, CarryBee, ParcelDex, or CourrierFast.
        </p>
      ) : null}

      {zeroCouriers.length > 0 && (
        <p className="text-[9px] text-muted-foreground truncate" title={zeroCouriers.map((c) => c.name).join(", ")}>
          0 parcels: {zeroCouriers.map((c) => c.name).join(", ")}
        </p>
      )}

      {effectiveError && (
        <p className="text-[10px] text-amber-700 dark:text-amber-400">
          BD Courier notice: {effectiveError}
        </p>
      )}
    </div>
  );
}

function SteadfastDirectSection({ record }: { record: SteadfastDeliveryRecord }) {
  const hasSteadfastRatio = record.delivery_ratio !== null;
  if (!hasSteadfastRatio && !record.steadfast_error && !record.volume_range && !record.volume_band) {
    return null;
  }

  return (
    <div className="px-2 py-1.5 rounded-lg bg-amber-500/5 border border-amber-500/20 flex items-center justify-between gap-2 text-[10px]">
      <span className="font-semibold text-amber-900 dark:text-amber-300">
        Steadfast Direct
      </span>
      {hasSteadfastRatio ? (
        <div className="flex items-center gap-2 font-mono">
          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
            {record.delivery_ratio}% Del
          </span>
          {(record.volume_range || record.volume_band) && (
            <span className="text-muted-foreground">
              • Vol: {record.volume_range || record.volume_band}
            </span>
          )}
        </div>
      ) : (
        <span className="text-amber-700 dark:text-amber-400 truncate">
          {record.steadfast_error || "Unavailable"}
        </span>
      )}
    </div>
  );
}

function FraudReportsSection({
  fraudCategories,
  bdReports,
}: {
  fraudCategories: [string, any][];
  bdReports: NonNullable<BdCourierRecord["reports"]>;
}) {
  if (fraudCategories.length === 0 && bdReports.length === 0) {
    return null;
  }

  return (
    <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs space-y-1.5">
      <div className="flex items-center gap-1 font-semibold text-rose-800 dark:text-rose-300 text-[11px]">
        <Flag className="h-3 w-3 text-rose-600 shrink-0" />
        <span>Merchant Complaint &amp; Fraud Reports:</span>
      </div>

      {fraudCategories.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {fraudCategories.map(([cat, count]) => (
            <span
              key={cat}
              className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-200/60 dark:bg-rose-900/40 text-rose-900 dark:text-rose-200 font-medium"
            >
              <span>{cat.replace(/_/g, " ")}:</span>
              <b className="font-mono">{String(count)}</b>
            </span>
          ))}
        </div>
      )}

      {bdReports.length > 0 && (
        <div className="space-y-1 pt-0.5">
          {bdReports.slice(0, 5).map((rep, idx) => (
            <div
              key={rep.id || idx}
              className="p-1.5 rounded bg-background/70 border border-rose-500/20 text-[10px] space-y-0.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-rose-800 dark:text-rose-300">
                  {rep.courierName || "Courier"}
                  {rep.name ? ` • ${rep.name}` : ""}
                </span>
                {rep.created_at && (
                  <span className="text-[9px] text-muted-foreground font-mono">
                    {formatRelativeTime(rep.created_at).relative}
                  </span>
                )}
              </div>
              {rep.details && (
                <p className="text-foreground/90 leading-snug">{rep.details}</p>
              )}
            </div>
          ))}
          {bdReports.length > 5 && (
            <p className="text-[9px] text-rose-700 dark:text-rose-300">
              +{bdReports.length - 5} more report(s)
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Subcomponent: Content for Popover View
// ─────────────────────────────────────────────────────────────────────────────
function DeliveryRecordContent({
  record,
  risk,
  source,
  timeInfo,
  onRefresh,
  isRefreshing,
}: {
  record: SteadfastDeliveryRecord;
  risk: ReturnType<typeof assessSteadfastDeliveryRisk>;
  source: string;
  timeInfo: { relative: string; full: string };
  onRefresh: (e: React.MouseEvent) => void;
  isRefreshing: boolean;
}) {
  const overview = getEffectiveDeliveryOverview(record);
  const deliveryRatio = overview.deliveryRatio;
  const cancellationRatio = overview.cancellationRatio;
  const reportsCount = overview.totalReports;
  const fraudCategories =
    record.fraud_categories &&
    typeof record.fraud_categories === "object" &&
    !Array.isArray(record.fraud_categories)
      ? Object.entries(record.fraud_categories)
      : [];

  return (
    <div className="space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b pb-2">
        <div className="flex items-center gap-1.5">
          <Truck className="h-4 w-4 text-amber-600 shrink-0" />
          <div>
            <h4 className="font-semibold text-xs leading-none text-foreground">
              Courier Delivery History
            </h4>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="font-mono text-[10px] text-muted-foreground">{record.phone}</span>
              <span className="text-[9px] text-muted-foreground">•</span>
              {source === "db" ? (
                <span className="inline-flex items-center gap-0.5 text-[9px] text-emerald-700 dark:text-emerald-400 font-medium">
                  <Database className="h-2.5 w-2.5" />
                  <span>DB: {timeInfo.relative}</span>
                </span>
              ) : source === "db_fallback" ? (
                <span className="inline-flex items-center gap-0.5 text-[9px] text-amber-700 dark:text-amber-400 font-medium">
                  <Database className="h-2.5 w-2.5" />
                  <span>DB Fallback</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-0.5 text-[9px] text-sky-700 dark:text-sky-400 font-medium">
                  <Sparkles className="h-2.5 w-2.5" />
                  <span>Live APIs</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          title={`Refresh live data from BD Courier & Steadfast${timeInfo.full ? ` (Stored: ${timeInfo.full})` : ""}`}
        >
          <RefreshCw className={`h-3 w-3 ${isRefreshing ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Progress & Ratios */}
      {deliveryRatio !== null ? (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
              {deliveryRatio}% Delivered
            </span>
            <span className="font-semibold text-rose-600 dark:text-rose-400">
              {cancellationRatio}% Cancelled
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-rose-200 dark:bg-rose-950 overflow-hidden flex">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, deliveryRatio))}%` }}
            />
          </div>
        </div>
      ) : (
        <div className="p-2 rounded bg-muted/60 text-[11px] text-muted-foreground italic text-center">
          No finished parcels recorded across couriers for this customer yet.
        </div>
      )}

      {/* 3-Column Mini Grid */}
      <div className="grid grid-cols-3 gap-1 text-center pt-0.5">
        <div className="p-1.5 rounded-lg bg-muted/50 border">
          <span className="text-[10px] text-muted-foreground block">
            {overview.hasBdCourierParcels ? "Parcels" : "Volume"}
          </span>
          <span className="text-xs font-semibold text-foreground font-mono">
            {overview.hasBdCourierParcels && overview.bdSummary
              ? `${overview.bdSummary.success_parcel}/${overview.bdSummary.total_parcel}`
              : record.volume_range || record.volume_band || "0"}
          </span>
        </div>

        <div className="p-1.5 rounded-lg bg-muted/50 border">
          <span className="text-[10px] text-muted-foreground block">Delivered</span>
          <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 font-mono">
            {deliveryRatio !== null ? `${deliveryRatio}%` : "—"}
          </span>
        </div>

        <div className="p-1.5 rounded-lg bg-muted/50 border">
          <span className="text-[10px] text-muted-foreground block">Reports</span>
          <span
            className={`text-xs font-bold font-mono ${
              reportsCount > 0 ? "text-rose-600" : "text-emerald-600"
            }`}
          >
            {reportsCount}
          </span>
        </div>
      </div>

      <BdCourierBreakdownSection
        bdcourier={record.bdcourier}
        error={record.bdcourier_error}
      />

      <SteadfastDirectSection record={record} />

      <FraudReportsSection
        fraudCategories={fraudCategories}
        bdReports={record.bdcourier?.reports ?? []}
      />

      {/* Storing timestamp details */}
      {timeInfo.full && (
        <div className="flex items-center justify-between text-[9px] text-muted-foreground px-0.5 pt-0.5">
          <span className="flex items-center gap-1">
            <Calendar className="h-2.5 w-2.5" />
            <span>Last stored / updated:</span>
          </span>
          <span className="font-mono">{timeInfo.full}</span>
        </div>
      )}

      {/* Recommendation footnote */}
      <div className="text-[10px] text-muted-foreground leading-tight pt-1 border-t">
        <p className="font-medium text-foreground">{risk.summary}</p>
        <p className="mt-0.5 text-muted-foreground">{risk.recommendation}</p>
      </div>
    </div>
  );
}
