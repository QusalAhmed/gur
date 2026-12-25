"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import {
  ResponsiveDialog as Dialog,
  ResponsiveDialogContent as DialogContent,
  ResponsiveDialogDescription as DialogDescription,
  ResponsiveDialogFooter as DialogFooter,
  ResponsiveDialogHeader as DialogHeader,
  ResponsiveDialogTitle as DialogTitle,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { useSiteSettings } from "@/hooks/use-site-settings";
import { formatBDT } from "@/lib/admin-format";
import { roundMoney, SUPPLIER_PAYMENT_METHODS } from "@/lib/supplier-ledger";
import type { HubPayment, HubPurchase, HubSupplier } from "@/actions/supplier-ops";

const METHOD_LABEL_MAP = new Map<string, string>(
  SUPPLIER_PAYMENT_METHODS.map((m) => [m.value, m.label.split(" / ")[0]])
);

function formatMethodLabel(method: string): string {
  return METHOD_LABEL_MAP.get(method) || method.replace(/_/g, " ");
}

function useIsClient(): boolean {
  return React.useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
}

interface PaymentPrintDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When provided, prints a single cash payment voucher; otherwise prints the filtered statement. */
  payment?: HubPayment | null;
  payments: HubPayment[];
  purchases: HubPurchase[];
  suppliers: HubSupplier[];
  filterSummary?: string;
}

export function PaymentPrintDialog({
  open,
  onOpenChange,
  payment,
  payments,
  purchases,
  suppliers,
  filterSummary,
}: PaymentPrintDialogProps) {
  const isClient = useIsClient();
  const { storeName, supportPhone, address, logoUrl } = useSiteSettings();
  const printedAt = React.useMemo(
    () =>
      open && isClient
        ? new Date().toLocaleString("en-GB", {
            dateStyle: "medium",
            timeStyle: "short",
          })
        : "",
    [open, isClient]
  );

  React.useEffect(() => {
    if (!open || !isClient) return;

    const prevPrintPage = document.documentElement.dataset.printPage;
    document.documentElement.dataset.printPage = "supplier-payments";
    return () => {
      if (prevPrintPage) {
        document.documentElement.dataset.printPage = prevPrintPage;
      } else {
        delete document.documentElement.dataset.printPage;
      }
    };
  }, [open, isClient]);

  const purchaseById = React.useMemo(
    () => new Map(purchases.map((p) => [p.id, p])),
    [purchases]
  );

  const supplierById = React.useMemo(
    () => new Map(suppliers.map((s) => [s.id, s])),
    [suppliers]
  );

  const isReceiptMode = Boolean(payment);

  const sheetContent = (
    <div className="bg-white text-neutral-900 p-5 sm:p-6 text-[12px] leading-snug">
      {/* Brand Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-neutral-900 pb-3.5">
        <div className="flex items-start gap-3">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={storeName || "Store"}
              className="h-10 w-10 object-contain rounded-md border border-neutral-200 bg-white shrink-0"
            />
          ) : null}
          <div>
            <h2 className="text-lg font-bold tracking-tight text-neutral-900 leading-tight">
              {storeName || "Gramayon"}
            </h2>
            {address && (
              <p className="text-[11px] text-neutral-600 max-w-sm mt-0.5">{address}</p>
            )}
            {supportPhone && (
              <p className="text-[11px] font-mono text-neutral-600 mt-0.5">
                Phone: {supportPhone}
              </p>
            )}
          </div>
        </div>

        <div className="text-right">
          <p className="text-xs font-bold uppercase tracking-wider text-neutral-800">
            {isReceiptMode ? "Cash Payment Voucher" : "Cash Payments Report"}
          </p>
          {payment ? (
            <>
              <p className="text-sm font-bold font-mono text-neutral-900 mt-0.5">
                {payment.paymentNumber}
              </p>
              <p className="text-[11px] font-mono text-neutral-600">
                Date: {payment.paymentDate}
              </p>
            </>
          ) : (
            <p className="text-[11px] text-neutral-600 mt-0.5">
              {filterSummary || "All cash payments"}
            </p>
          )}
        </div>
      </div>

      {payment ? (
        <PaymentVoucherBody
          payment={payment}
          supplier={supplierById.get(payment.supplierId) || null}
          purchaseById={purchaseById}
        />
      ) : (
        <PaymentStatementBody payments={payments} purchaseById={purchaseById} />
      )}

      {/* Footer */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-2.5 text-[10px] text-neutral-500">
        <span>Printed on {printedAt || "—"}</span>
        <span>{storeName || "Gramayon"} · Supplier Ledger</span>
      </div>
    </div>
  );

  return (
    <>
      {open && (
        <style
          dangerouslySetInnerHTML={{
            __html: "@media print { @page { size: A4 portrait; margin: 12mm; } }",
          }}
        />
      )}

      {open &&
        isClient &&
        createPortal(
          <div id="supplier-payments-print-root" className="hidden" aria-hidden="true">
            {sheetContent}
          </div>,
          document.body
        )}

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[calc(100%-1rem)] sm:max-w-3xl max-h-[92dvh] flex flex-col p-0 overflow-hidden">
          <DialogHeader className="px-5 pt-5 pb-3 border-b shrink-0">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Printer className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              {isReceiptMode
                ? `Print Voucher · ${payment?.paymentNumber}`
                : "Print Cash Payments Report"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {isReceiptMode
                ? "Preview of the supplier payment voucher including all settled purchases."
                : `Preview of ${payments.length} ${payments.length === 1 ? "payment" : "payments"} matching your current filters.`}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto bg-muted/40 p-3 sm:p-5">
            <div className="mx-auto max-w-[210mm] rounded-lg border border-neutral-200 shadow-sm overflow-hidden">
              {sheetContent}
            </div>
          </div>

          <DialogFooter className="px-5 py-3 border-t shrink-0 flex-col-reverse sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 sm:min-h-0 sm:h-8 w-full sm:w-auto"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => window.print()}
              className="min-h-10 sm:min-h-0 sm:h-8 w-full sm:w-auto bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              <Printer className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function PaymentVoucherBody({
  payment,
  supplier,
  purchaseById,
}: {
  payment: HubPayment;
  supplier: HubSupplier | null;
  purchaseById: Map<string, HubPurchase>;
}) {
  const isVoided = payment.status === "voided";
  const hasExcess = payment.unallocatedAmount > 0.005;

  return (
    <div className="mt-4 space-y-4">
      {isVoided && (
        <div className="rounded border-2 border-red-600 bg-red-50 px-3 py-2 text-center text-xs font-bold uppercase tracking-wider text-red-700">
          VOIDED PAYMENT{payment.voidReason ? ` — ${payment.voidReason}` : ""}
        </div>
      )}

      {/* Supplier & Payment Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-md border border-neutral-200 bg-neutral-50 p-3">
        <div className="space-y-0.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
            Paid To (Supplier / Gachi)
          </p>
          <p className="text-sm font-bold text-neutral-900">{payment.supplierName}</p>
          {supplier?.contactName && (
            <p className="text-[11px] text-neutral-700">{supplier.contactName}</p>
          )}
          {supplier?.phone && (
            <p className="text-[11px] font-mono text-neutral-600">{supplier.phone}</p>
          )}
          {supplier?.address && (
            <p className="text-[11px] text-neutral-600">{supplier.address}</p>
          )}
        </div>

        <div className="space-y-1 sm:text-right">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
            Payment Method &amp; Status
          </p>
          <p className="text-xs font-semibold text-neutral-900">
            {formatMethodLabel(payment.paymentMethod)}
          </p>
          {payment.reference && (
            <p className="text-[11px] font-mono text-neutral-700">
              Ref / TrxID: {payment.reference}
            </p>
          )}
          {payment.paidBy && (
            <p className="text-[11px] text-neutral-600">Paid by: {payment.paidBy}</p>
          )}
          {supplier && (
            <p className="text-[11px] font-mono text-neutral-700 pt-1">
              Current Balance:{" "}
              <strong>
                {supplier.netBalance > 0.005
                  ? `Due ${formatBDT(supplier.netBalance)}`
                  : supplier.netBalance < -0.005
                    ? `Advance ${formatBDT(Math.abs(supplier.netBalance))}`
                    : "Settled"}
              </strong>
            </p>
          )}
        </div>
      </div>

      {/* Settled Purchases Table */}
      <div className="rounded-md border border-neutral-300 overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[440px] print:min-w-0 border-collapse text-left">
          <thead>
            <tr className="border-b border-neutral-300 bg-neutral-100 text-[10px] font-bold uppercase tracking-wider text-neutral-700">
              <th className="py-2 px-3">Purchase &amp; Items</th>
              <th className="py-2 px-2 text-right whitespace-nowrap">Purchase Total</th>
              <th className="py-2 px-3 text-right whitespace-nowrap">Amount Paid</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200">
            {payment.allocations.map((alloc) => {
              const pur = purchaseById.get(alloc.purchaseId);
              return (
                <tr key={alloc.purchaseId} className="align-top break-inside-avoid">
                  <td className="py-2.5 px-3">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-mono font-bold text-neutral-900">
                        {alloc.purchaseNumber}
                      </span>
                      {pur?.purchaseDate && (
                        <span className="font-mono text-[11px] text-neutral-500">
                          {pur.purchaseDate}
                        </span>
                      )}
                    </div>
                    {pur && pur.items.length > 0 && (
                      <div className="mt-1 space-y-0.5 text-[11px] text-neutral-700">
                        {pur.items.map((it) => (
                          <div key={it.id}>
                            {it.itemName} ·{" "}
                            <span className="font-mono tabular-nums">
                              {it.quantity} {it.unit || "kg"} × {formatBDT(it.unitPrice)}/
                              {it.unit || "kg"} = {formatBDT(it.lineTotal)}
                            </span>
                          </div>
                        ))}
                        {(pur.extraCharges > 0 || pur.discountAmount > 0) && (
                          <div className="font-mono text-[10px] text-neutral-500">
                            {pur.extraCharges > 0 && `+ Extra ${formatBDT(pur.extraCharges)} `}
                            {pur.discountAmount > 0 && `− Disc ${formatBDT(pur.discountAmount)}`}
                          </div>
                        )}
                      </div>
                    )}
                    {pur?.notes && (
                      <p className="mt-0.5 text-[10px] text-neutral-500">
                        Note: {pur.notes}
                      </p>
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-neutral-700">
                    {pur ? formatBDT(pur.totalAmount) : "—"}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap text-neutral-900">
                    {formatBDT(alloc.allocatedAmount)}
                  </td>
                </tr>
              );
            })}

            {payment.allocations.length === 0 && (
              <tr>
                <td className="py-2.5 px-3 text-neutral-700" colSpan={2}>
                  General / Advance payment (against running balance)
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-neutral-900">
                  {formatBDT(payment.amount)}
                </td>
              </tr>
            )}

            {hasExcess && payment.allocations.length > 0 && (
              <tr className="bg-neutral-50">
                <td className="py-2 px-3 text-neutral-700" colSpan={2}>
                  Unallocated / Advance Credit
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-neutral-900">
                  {formatBDT(payment.unallocatedAmount)}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-neutral-900 bg-neutral-100">
              <td
                colSpan={2}
                className="py-2.5 px-3 text-right text-xs font-bold uppercase tracking-wider text-neutral-800"
              >
                Total Cash Paid
              </td>
              <td
                className={`py-2.5 px-3 text-right font-mono tabular-nums text-base font-bold text-neutral-900 whitespace-nowrap ${
                  isVoided ? "line-through opacity-60" : ""
                }`}
              >
                {formatBDT(payment.amount)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {payment.notes && (
        <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-[11px]">
          <span className="font-semibold text-neutral-700">Notes: </span>
          <span className="text-neutral-800 whitespace-pre-wrap">{payment.notes}</span>
        </div>
      )}

      {/* Signature Lines */}
      <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-6 sm:gap-10 pt-8 sm:pt-10">
        <div className="border-t border-neutral-400 pt-1.5 text-center text-[11px] font-medium text-neutral-700">
          Paid By (Authorized Signature)
        </div>
        <div className="border-t border-neutral-400 pt-1.5 text-center text-[11px] font-medium text-neutral-700">
          Received By ({payment.supplierName})
        </div>
      </div>
    </div>
  );
}

function PaymentStatementBody({
  payments,
  purchaseById,
}: {
  payments: HubPayment[];
  purchaseById: Map<string, HubPurchase>;
}) {
  const { activePayments, totalActive, methodTotals } = React.useMemo(() => {
    const active = payments.filter((p) => p.status === "active");
    const total = roundMoney(active.reduce((sum, p) => sum + p.amount, 0));
    const map = new Map<string, number>();
    for (const p of active) {
      map.set(p.paymentMethod, roundMoney((map.get(p.paymentMethod) || 0) + p.amount));
    }
    return {
      activePayments: active,
      totalActive: total,
      methodTotals: Array.from(map.entries()).map(([method, sum]) => ({
        method,
        label: formatMethodLabel(method),
        total: sum,
      })),
    };
  }, [payments]);

  return (
    <div className="mt-4 space-y-4">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <div className="rounded-md border border-neutral-200 bg-neutral-50 p-2.5">
          <p className="text-[10px] uppercase tracking-wider text-neutral-500">
            Total Payouts
          </p>
          <p className="text-base font-bold font-mono tabular-nums text-neutral-900 mt-0.5">
            {payments.length}
          </p>
          {payments.length !== activePayments.length && (
            <p className="text-[10px] text-neutral-500">
              {activePayments.length} active · {payments.length - activePayments.length} voided
            </p>
          )}
        </div>
        <div className="rounded-md border border-neutral-200 bg-neutral-50 p-2.5">
          <p className="text-[10px] uppercase tracking-wider text-neutral-500">
            Total Cash Paid (Active)
          </p>
          <p className="text-base font-bold font-mono tabular-nums text-neutral-900 mt-0.5">
            {formatBDT(totalActive)}
          </p>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-md border border-neutral-200 bg-neutral-50 p-2.5">
          <p className="text-[10px] uppercase tracking-wider text-neutral-500">
            By Method
          </p>
          <div className="mt-0.5 space-y-0.5 text-[11px] font-mono tabular-nums text-neutral-800">
            {methodTotals.length === 0 ? (
              <span className="text-neutral-500">—</span>
            ) : (
              methodTotals.map((m) => (
                <div key={m.method} className="flex justify-between gap-2">
                  <span>{m.label}</span>
                  <strong>{formatBDT(m.total)}</strong>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Payments Table */}
      <div className="rounded-md border border-neutral-300 overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[520px] print:min-w-0 border-collapse text-left">
          <thead>
            <tr className="border-b border-neutral-300 bg-neutral-100 text-[10px] font-bold uppercase tracking-wider text-neutral-700">
              <th className="py-2 px-2.5 whitespace-nowrap">Date &amp; Ref</th>
              <th className="py-2 px-2.5">Supplier</th>
              <th className="py-2 px-2.5">Method &amp; Settled Purchases</th>
              <th className="py-2 px-2.5 text-right whitespace-nowrap">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200">
            {payments.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-6 text-center text-neutral-500">
                  No payments match the selected filters.
                </td>
              </tr>
            ) : (
              payments.map((pay) => {
                const isVoided = pay.status === "voided";
                return (
                  <tr
                    key={pay.id}
                    className={`align-top break-inside-avoid ${
                      isVoided ? "opacity-55 line-through" : ""
                    }`}
                  >
                    <td className="py-2 px-2.5 font-mono whitespace-nowrap">
                      <div className="font-semibold text-neutral-900">{pay.paymentDate}</div>
                      <div className="text-[10px] text-neutral-600">{pay.paymentNumber}</div>
                    </td>
                    <td className="py-2 px-2.5 font-semibold text-neutral-900 whitespace-nowrap">
                      {pay.supplierName}
                    </td>
                    <td className="py-2 px-2.5 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-semibold text-neutral-800">
                          {formatMethodLabel(pay.paymentMethod)}
                        </span>
                        {pay.reference && (
                          <span className="font-mono text-[10px] text-neutral-600">
                            Ref: {pay.reference}
                          </span>
                        )}
                        {pay.paidBy && (
                          <span className="text-[10px] text-neutral-500">
                            by {pay.paidBy}
                          </span>
                        )}
                      </div>
                      {pay.allocations.length > 0 ? (
                        <div className="space-y-0.5 text-[10px] font-mono text-neutral-700">
                          {pay.allocations.map((a) => {
                            const pur = purchaseById.get(a.purchaseId);
                            return (
                              <div key={a.purchaseId}>
                                {a.purchaseNumber}
                                {pur?.purchaseDate ? ` (${pur.purchaseDate})` : ""}:{" "}
                                <strong>{formatBDT(a.allocatedAmount)}</strong>
                              </div>
                            );
                          })}
                          {pay.unallocatedAmount > 0.005 && (
                            <div className="text-neutral-600">
                              Advance: <strong>{formatBDT(pay.unallocatedAmount)}</strong>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-[10px] text-neutral-500">
                          {pay.purchaseNumber
                            ? `for ${pay.purchaseNumber}`
                            : "General / Advance"}
                        </div>
                      )}
                      {pay.notes && (
                        <p className="text-[10px] text-neutral-500">{pay.notes}</p>
                      )}
                      {isVoided && pay.voidReason && (
                        <p className="text-[10px] font-semibold text-red-700 no-underline">
                          Voided: {pay.voidReason}
                        </p>
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap text-neutral-900">
                      {formatBDT(pay.amount)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-neutral-900 bg-neutral-100">
              <td
                colSpan={3}
                className="py-2 px-2.5 text-right text-xs font-bold uppercase tracking-wider text-neutral-800"
              >
                Total Active Cash Paid
              </td>
              <td className="py-2 px-2.5 text-right font-mono tabular-nums text-sm font-bold text-neutral-900 whitespace-nowrap">
                {formatBDT(totalActive)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
