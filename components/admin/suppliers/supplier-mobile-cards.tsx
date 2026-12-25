"use client";

import * as React from "react";
import {
  Ban,
  Banknote,
  BookOpen,
  MoreHorizontal,
  Pencil,
  Phone,
  Printer,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatBDT } from "@/lib/admin-format";
import { getBalanceStatus, SUPPLIER_TYPE_LABELS } from "@/lib/supplier-ledger";
import type { HubPayment, HubPurchase, HubSupplier } from "@/actions/supplier-ops";
import { PaymentAllocationChips } from "./payment-allocation-chips";

export function SupplierMobileList({
  suppliers,
  canManage,
  onOpenKhata,
  onBuy,
  onPay,
  onEdit,
  emptyMessage,
}: {
  suppliers: HubSupplier[];
  canManage: boolean;
  onOpenKhata: (supplierId: string) => void;
  onBuy: (supplierId: string) => void;
  onPay: (supplierId: string) => void;
  onEdit: (supplier: HubSupplier) => void;
  emptyMessage: string;
}) {
  if (suppliers.length === 0) {
    return (
      <div className="rounded-xl border border-dashed bg-card/50 px-4 py-8 text-center text-xs text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {suppliers.map((s) => {
        const balanceState = getBalanceStatus(s.netBalance);
        return (
          <div
            key={s.id}
            onClick={() => canManage && onOpenKhata(s.id)}
            className={cn(
              "rounded-xl border bg-card p-3.5 space-y-3 shadow-xs transition-colors",
              canManage && "cursor-pointer active:bg-muted/30"
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="font-semibold text-sm text-foreground break-words">
                    {s.name}
                  </p>
                  {!s.isActive && (
                    <Badge variant="outline" className="text-[10px] text-muted-foreground">
                      Inactive
                    </Badge>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span className="rounded bg-muted/60 px-1.5 py-0 text-foreground/80">
                    {SUPPLIER_TYPE_LABELS[s.supplierType].en}
                  </span>
                  {s.phone && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Phone className="h-3 w-3" aria-hidden="true" />
                      {s.phone}
                    </span>
                  )}
                  {s.address && <span className="break-words">{s.address}</span>}
                </div>
              </div>

              {canManage && (
                <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  {balanceState === "due" && (
                    <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-mono tabular-nums font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20">
                      Due {formatBDT(s.netBalance)}
                    </span>
                  )}
                  {balanceState === "advance" && (
                    <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-mono tabular-nums font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                      Adv {formatBDT(Math.abs(s.netBalance))}
                    </span>
                  )}
                  {balanceState === "settled" && (
                    <Badge variant="outline" className="text-[11px] text-muted-foreground">
                      Settled
                    </Badge>
                  )}
                </div>
              )}
            </div>

            {canManage && (
              <>
                <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/20 p-2.5 text-xs">
                  <div>
                    <p className="text-[10px] text-muted-foreground">Purchased</p>
                    <p className="font-mono tabular-nums font-semibold text-foreground">
                      {formatBDT(s.totalPurchased)}
                    </p>
                    {s.openingBalance !== 0 && (
                      <p className="text-[10px] font-mono text-muted-foreground">
                        Open: {formatBDT(s.openingBalance)}
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] text-muted-foreground">Cash Paid</p>
                    <p className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatBDT(s.totalPaid)}
                    </p>
                  </div>
                </div>

                <div
                  className="flex items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="flex-1 min-h-10 text-xs"
                    onClick={() => onBuy(s.id)}
                  >
                    Buy
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="flex-1 min-h-10 text-xs text-emerald-700 dark:text-emerald-400 border-emerald-600/30 hover:bg-emerald-500/10"
                    onClick={() => onPay(s.id)}
                  >
                    Pay
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-10 w-10 shrink-0"
                        aria-label={`Actions for ${s.name}`}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-40">
                      <DropdownMenuItem onClick={() => onOpenKhata(s.id)}>
                        <BookOpen className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> View Khata
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => onEdit(s)}>
                        <Pencil className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> Edit Supplier
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PurchaseMobileList({
  purchases,
  onMarkPaid,
  onPaySupplier,
  onEdit,
  onVoid,
  emptyMessage,
}: {
  purchases: HubPurchase[];
  onMarkPaid: (purchase: HubPurchase) => void;
  onPaySupplier: (supplierId: string) => void;
  onEdit: (purchase: HubPurchase) => void;
  onVoid: (purchase: HubPurchase) => void;
  emptyMessage: string;
}) {
  if (purchases.length === 0) {
    return (
      <div className="rounded-xl border border-dashed bg-card/50 px-4 py-8 text-center text-xs text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {purchases.map((p) => {
        const isVoided = p.status === "voided";
        return (
          <div
            key={p.id}
            className={cn(
              "rounded-xl border bg-card p-3.5 space-y-2.5 shadow-xs",
              isVoided && "opacity-65"
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={cn("font-semibold text-sm text-foreground break-words", isVoided && "line-through")}>
                  {p.supplierName}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-muted-foreground">
                  <span>{p.purchaseDate}</span>
                  <span>·</span>
                  <span>{p.purchaseNumber}</span>
                </div>
              </div>

              <div className="shrink-0">
                {p.settlementStatus === "voided" ? (
                  <Badge variant="outline" className="text-[11px] text-destructive">
                    Voided
                  </Badge>
                ) : p.settlementStatus === "paid" ? (
                  <Badge
                    variant="outline"
                    className="text-[11px] border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  >
                    Paid
                  </Badge>
                ) : p.paidAmount > 0 ? (
                  <Badge
                    variant="outline"
                    className="text-[11px] font-mono border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  >
                    Due {formatBDT(p.remainingDue)}
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="text-[11px] border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400"
                  >
                    Active
                  </Badge>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-border/70 bg-muted/20 p-2.5 space-y-1 text-xs">
              {p.items.map((it) => (
                <div
                  key={it.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5"
                >
                  <span className="font-medium text-foreground">{it.itemName}</span>
                  <span className="font-mono tabular-nums text-[11px] text-muted-foreground">
                    {it.quantity} {it.unit || "kg"} × {formatBDT(it.unitPrice)}/{it.unit || "kg"} ={" "}
                    <strong className="text-foreground">{formatBDT(it.lineTotal)}</strong>
                  </span>
                </div>
              ))}
              {(p.extraCharges > 0 || p.discountAmount > 0) && (
                <div className="border-t border-border/50 pt-1 text-[11px] font-mono text-muted-foreground">
                  {p.extraCharges > 0 && `+ Extra ${formatBDT(p.extraCharges)} `}
                  {p.discountAmount > 0 && `− Disc ${formatBDT(p.discountAmount)}`}
                </div>
              )}
              {p.notes && (
                <p className="border-t border-border/50 pt-1 text-[11px] text-muted-foreground">
                  {p.notes}
                </p>
              )}
              {isVoided && p.voidReason && (
                <p className="text-[11px] text-destructive">Voided: {p.voidReason}</p>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-mono tabular-nums">
                <span className="text-muted-foreground">Total: </span>
                <strong className={cn("text-sm text-foreground", isVoided && "line-through")}>
                  {formatBDT(p.totalAmount)}
                </strong>
                {p.settlementStatus === "active" && p.paidAmount > 0 && (
                  <span className="ml-2 text-[11px] text-muted-foreground">
                    Paid {formatBDT(p.paidAmount)}
                  </span>
                )}
              </div>

              {!isVoided && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {p.settlementStatus === "active" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-10 px-3 text-xs text-emerald-700 dark:text-emerald-400 border-emerald-600/30 hover:bg-emerald-500/10"
                      onClick={() => onMarkPaid(p)}
                    >
                      Mark Paid
                    </Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-10 w-10"
                        aria-label={`Actions for ${p.purchaseNumber}`}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-40">
                      <DropdownMenuItem onClick={() => onEdit(p)}>
                        <Pencil className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> Edit Purchase
                      </DropdownMenuItem>
                      {p.settlementStatus === "active" ? (
                        <DropdownMenuItem onClick={() => onMarkPaid(p)}>
                          <Banknote className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> Pay / Partial
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onClick={() => onPaySupplier(p.supplierId)}>
                          <Banknote className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> Pay Supplier
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onClick={() => onVoid(p)}
                      >
                        <Ban className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> Void Purchase
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PaymentMobileList({
  payments,
  onPrint,
  onEdit,
  onVoid,
  emptyMessage,
}: {
  payments: HubPayment[];
  onPrint: (payment: HubPayment) => void;
  onEdit: (payment: HubPayment) => void;
  onVoid: (payment: HubPayment) => void;
  emptyMessage: string;
}) {
  if (payments.length === 0) {
    return (
      <div className="rounded-xl border border-dashed bg-card/50 px-4 py-8 text-center text-xs text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {payments.map((pay) => {
        const isVoided = pay.status === "voided";
        return (
          <div
            key={pay.id}
            className={cn(
              "rounded-xl border bg-card p-3.5 space-y-2.5 shadow-xs",
              isVoided && "opacity-65"
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={cn("font-semibold text-sm text-foreground break-words", isVoided && "line-through")}>
                  {pay.supplierName}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-muted-foreground">
                  <span>{pay.paymentDate}</span>
                  <span>·</span>
                  <span>{pay.paymentNumber}</span>
                </div>
              </div>

              <div
                className={cn(
                  "shrink-0 text-right font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400",
                  isVoided && "line-through opacity-70"
                )}
              >
                {formatBDT(pay.amount)}
              </div>
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="text-[11px] capitalize">
                  {pay.paymentMethod.replace("_", " ")}
                </Badge>
                {pay.paidBy && (
                  <span className="text-muted-foreground">by {pay.paidBy}</span>
                )}
                {isVoided && (
                  <Badge variant="outline" className="text-[10px] text-destructive">
                    Voided
                  </Badge>
                )}
              </div>

              <PaymentAllocationChips
                allocations={pay.allocations}
                unallocatedAmount={pay.unallocatedAmount}
                legacyPurchaseNumber={pay.purchaseNumber}
              />

              {pay.reference && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  Ref: {pay.reference}
                </p>
              )}
              {pay.notes && (
                <p className="text-[11px] text-muted-foreground">{pay.notes}</p>
              )}
              {isVoided && pay.voidReason && (
                <p className="text-[11px] text-destructive">Voided: {pay.voidReason}</p>
              )}
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="flex-1 min-h-10 text-xs"
                onClick={() => onPrint(pay)}
              >
                <Printer className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                {isVoided ? "Print Voided" : "Print Receipt"}
              </Button>
              {!isVoided && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-10 w-10 shrink-0"
                      aria-label={`Actions for ${pay.paymentNumber}`}
                    >
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem onClick={() => onEdit(pay)}>
                      <Pencil className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> Edit Payment
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => onVoid(pay)}
                    >
                      <Ban className="h-3.5 w-3.5 mr-2" aria-hidden="true" /> Void Payment
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
