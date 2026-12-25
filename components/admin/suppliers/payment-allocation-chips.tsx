"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { formatBDT } from "@/lib/admin-format";
import type { KhataAllocationDetail } from "@/lib/supplier-ledger";

const DEFAULT_VISIBLE_CHIPS = 3;

interface PaymentAllocationChipsProps {
  allocations?: KhataAllocationDetail[];
  unallocatedAmount?: number;
  legacyPurchaseNumber?: string | null;
  compact?: boolean;
}

/**
 * Displays how a supplier payment is allocated across one or more purchases,
 * collapsing beyond 3 chips with an expandable "+N more" toggle.
 */
export function PaymentAllocationChips({
  allocations = [],
  unallocatedAmount = 0,
  legacyPurchaseNumber,
  compact = false,
}: PaymentAllocationChipsProps) {
  const [expanded, setExpanded] = React.useState(false);
  const hasExcess = unallocatedAmount > 0.005;

  if (allocations.length === 0) {
    if (legacyPurchaseNumber) {
      return (
        <span className="font-mono text-[11px] text-muted-foreground">
          for {legacyPurchaseNumber}
        </span>
      );
    }
    return (
      <span className="text-[11px] text-muted-foreground">
        General / Advance
      </span>
    );
  }

  if (allocations.length === 1 && !hasExcess && !compact) {
    return (
      <span className="font-mono text-[11px] text-muted-foreground">
        for {allocations[0].purchaseNumber}
      </span>
    );
  }

  const visible = expanded
    ? allocations
    : allocations.slice(0, DEFAULT_VISIBLE_CHIPS);
  const hiddenCount = allocations.length - visible.length;

  return (
    <div
      className="flex flex-wrap items-center gap-1 pt-0.5"
      onClick={(e) => e.stopPropagation()}
    >
      {visible.map((alloc) => (
        <Badge
          key={`${alloc.purchaseId}-${alloc.purchaseNumber}`}
          variant="outline"
          className="h-5 px-1.5 py-0 text-[10px] font-mono tabular-nums font-medium bg-muted/40 text-foreground/85 border-border/80 whitespace-nowrap"
        >
          {alloc.purchaseNumber} · {formatBDT(alloc.allocatedAmount)}
        </Badge>
      ))}
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="inline-flex items-center h-5 px-1.5 rounded-md border border-dashed border-border text-[10px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 cursor-pointer transition-colors"
          aria-expanded={false}
        >
          +{hiddenCount} more
        </button>
      )}
      {expanded && allocations.length > DEFAULT_VISIBLE_CHIPS && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="inline-flex items-center h-5 px-1.5 rounded-md text-[10px] font-medium text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
          aria-expanded={true}
        >
          Show less
        </button>
      )}
      {hasExcess && (
        <Badge
          variant="outline"
          className="h-5 px-1.5 py-0 text-[10px] font-mono tabular-nums font-medium border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 whitespace-nowrap"
        >
          Advance · {formatBDT(unallocatedAmount)}
        </Badge>
      )}
    </div>
  );
}
