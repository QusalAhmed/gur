"use client";

import * as React from "react";
import { useForm, revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCheck, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import {
  ResponsiveDialog as Dialog,
  ResponsiveDialogContent as DialogContent,
  ResponsiveDialogDescription as DialogDescription,
  ResponsiveDialogFooter as DialogFooter,
  ResponsiveDialogHeader as DialogHeader,
  ResponsiveDialogTitle as DialogTitle,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createShallowSelector,
  ErrorSummaryItem,
  FormErrorSummary,
  FormFieldError,
  getFieldErrorMessage,
} from "@/components/ui/tanstack-form";
import {
  HubPayment,
  HubPurchase,
  HubSupplier,
  saveSupplierPaymentAction,
} from "@/actions/supplier-ops";
import { formatBDT } from "@/lib/admin-format";
import {
  allocatePaymentFifo,
  roundMoney,
  SUPPLIER_PAYMENT_METHODS,
} from "@/lib/supplier-ledger";
import {
  PaymentAllocationFormValue,
  supplierPaymentFormSchema,
  SupplierPaymentFormValues,
} from "@/lib/validations/supplier";
import { cn } from "@/lib/utils";
import { Database } from "@/types/database.types";

type PaymentMethod = Database["public"]["Enums"]["payment_method"];

interface PaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suppliers: HubSupplier[];
  purchases: HubPurchase[];
  defaultSupplierId?: string;
  defaultPurchaseId?: string;
  defaultAmount?: number;
  defaultSelectAll?: boolean;
  payment?: HubPayment | null;
  onSuccess?: () => void;
}

interface SelectablePurchase {
  purchase: HubPurchase;
  availableDue: number;
}

function buildPaymentErrorSummary(
  fieldMeta: Record<string, { errors?: unknown[] } | undefined>
): ErrorSummaryItem[] {
  const staticMap: Record<string, { id: string; label: string }> = {
    supplierId: { id: "pay-supplier", label: "Supplier / Gachi" },
    amount: { id: "pay-amount", label: "Amount" },
    paymentDate: { id: "pay-date", label: "Payment Date" },
    paymentMethod: { id: "pay-method", label: "Method" },
    allocations: { id: "pay-purchases-section", label: "Selected Purchases" },
    reference: { id: "pay-ref", label: "Transaction / Reference ID" },
    notes: { id: "pay-notes", label: "Notes" },
  };

  const results: ErrorSummaryItem[] = [];
  for (const [name, meta] of Object.entries(fieldMeta)) {
    const firstErr = meta?.errors?.find(Boolean);
    if (!firstErr) continue;

    const allocMatch = /^allocations\[(\d+)\]\.allocatedAmount$/.exec(name);
    if (allocMatch) {
      results.push({
        id: "pay-purchases-section",
        label: `Allocation #${Number(allocMatch[1]) + 1}`,
        message: getFieldErrorMessage(firstErr),
      });
      continue;
    }

    const mapped = staticMap[name];
    if (mapped) {
      results.push({
        id: mapped.id,
        label: mapped.label,
        message: getFieldErrorMessage(firstErr),
      });
    }
  }
  return results;
}

const paymentContextSelector = createShallowSelector(
  (state: { values: SupplierPaymentFormValues }) => ({
    supplierId: state.values.supplierId,
    amount: state.values.amount,
    paymentMethod: state.values.paymentMethod,
  })
);

export function PaymentDialog({
  open,
  onOpenChange,
  suppliers,
  purchases,
  defaultSupplierId,
  defaultPurchaseId,
  defaultAmount,
  defaultSelectAll,
  payment,
  onSuccess,
}: PaymentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-1rem)] sm:max-w-[640px] max-h-[90dvh] overflow-y-auto">
        {open && (
          <PaymentFormBody
            key={
              payment?.id ??
              `new-${defaultSupplierId ?? "any"}-${defaultPurchaseId ?? "none"}-${defaultSelectAll ? "all" : "pick"}`
            }
            suppliers={suppliers}
            purchases={purchases}
            defaultSupplierId={defaultSupplierId}
            defaultPurchaseId={defaultPurchaseId}
            defaultAmount={defaultAmount}
            defaultSelectAll={defaultSelectAll}
            payment={payment}
            onClose={() => onOpenChange(false)}
            onSuccess={onSuccess}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PaymentFormBody({
  suppliers,
  purchases,
  defaultSupplierId,
  defaultPurchaseId,
  defaultAmount,
  defaultSelectAll,
  payment,
  onClose,
  onSuccess,
}: Omit<PaymentDialogProps, "open" | "onOpenChange"> & { onClose: () => void }) {
  const queryClient = useQueryClient();
  const errorSummaryRef = React.useRef<HTMLDivElement>(null);

  const ownAllocationMap = React.useMemo(() => {
    const map = new Map<string, number>();
    if (payment?.allocations) {
      for (const a of payment.allocations) {
        map.set(a.purchaseId, roundMoney(a.allocatedAmount));
      }
    }
    return map;
  }, [payment]);

  const getSelectablePurchases = React.useCallback(
    (supplierId: string): SelectablePurchase[] => {
      if (!supplierId) return [];
      return purchases
        .filter((p) => {
          if (p.supplierId !== supplierId || p.status !== "active") return false;
          const ownAmt = ownAllocationMap.get(p.id) || 0;
          const availableDue = roundMoney(p.remainingDue + ownAmt);
          // Show unpaid active purchases; when editing, keep already-allocated ones visible
          return availableDue > 0.005 || ownAmt > 0.005;
        })
        .sort((a, b) => {
          const dateDiff = a.purchaseDate.localeCompare(b.purchaseDate);
          if (dateDiff !== 0) return dateDiff;
          const createdDiff = a.createdAt.localeCompare(b.createdAt);
          if (createdDiff !== 0) return createdDiff;
          return a.purchaseNumber.localeCompare(b.purchaseNumber);
        })
        .map((p) => ({
          purchase: p,
          availableDue: roundMoney(p.remainingDue + (ownAllocationMap.get(p.id) || 0)),
        }));
    },
    [purchases, ownAllocationMap]
  );

  const initialComputed = React.useMemo<{
    values: SupplierPaymentFormValues;
    amountManuallyEdited: boolean;
    splitsManuallyEdited: boolean;
  }>(() => {
    const supplierId = payment?.supplierId || defaultSupplierId || "";
    const selectable = getSelectablePurchases(supplierId);

    if (payment) {
      const allocs: PaymentAllocationFormValue[] = [];
      for (const saved of payment.allocations) {
        const match = selectable.find((s) => s.purchase.id === saved.purchaseId);
        allocs.push({
          purchaseId: saved.purchaseId,
          purchaseNumber: match?.purchase.purchaseNumber || saved.purchaseNumber,
          maxDue: match ? match.availableDue : saved.allocatedAmount,
          allocatedAmount: String(saved.allocatedAmount),
        });
      }
      return {
        values: {
          supplierId,
          allocations: allocs,
          paymentDate: payment.paymentDate || "",
          amount: String(payment.amount),
          paymentMethod: payment.paymentMethod || "cash",
          reference: payment.reference ?? "",
          notes: payment.notes ?? "",
        },
        amountManuallyEdited: true,
        splitsManuallyEdited: allocs.length > 0,
      };
    }

    let initialAllocations: PaymentAllocationFormValue[] = [];
    let initialAmount =
      defaultAmount && defaultAmount > 0 ? String(roundMoney(defaultAmount)) : "";

    if (defaultSelectAll && supplierId && selectable.length > 0) {
      initialAllocations = selectable.map((s) => ({
        purchaseId: s.purchase.id,
        purchaseNumber: s.purchase.purchaseNumber,
        maxDue: s.availableDue,
        allocatedAmount: String(s.availableDue),
      }));
      const totalDue = roundMoney(
        selectable.reduce((sum, s) => sum + s.availableDue, 0)
      );
      if (totalDue > 0) {
        initialAmount = String(totalDue);
      }
    } else if (defaultPurchaseId) {
      const target = selectable.find((s) => s.purchase.id === defaultPurchaseId);
      if (target) {
        const allocAmt =
          defaultAmount && defaultAmount > 0
            ? roundMoney(Math.min(defaultAmount, target.availableDue))
            : target.availableDue;
        initialAllocations = [
          {
            purchaseId: target.purchase.id,
            purchaseNumber: target.purchase.purchaseNumber,
            maxDue: target.availableDue,
            allocatedAmount: String(allocAmt),
          },
        ];
        if (!initialAmount && target.availableDue > 0) {
          initialAmount = String(target.availableDue);
        }
      }
    }

    return {
      values: {
        supplierId,
        allocations: initialAllocations,
        paymentDate: "",
        amount: initialAmount,
        paymentMethod: "cash",
        reference: "",
        notes: "",
      },
      amountManuallyEdited: Boolean(defaultAmount && defaultAmount > 0),
      splitsManuallyEdited: false,
    };
  }, [
    payment,
    defaultSupplierId,
    defaultPurchaseId,
    defaultAmount,
    defaultSelectAll,
    getSelectablePurchases,
  ]);

  const amountManuallyEditedRef = React.useRef(initialComputed.amountManuallyEdited);
  const splitsManuallyEditedRef = React.useRef(initialComputed.splitsManuallyEdited);

  const saveMutation = useMutation({
    mutationFn: async (values: SupplierPaymentFormValues) => {
      const cleanAllocations = values.allocations
        .map((a) => ({
          purchaseId: a.purchaseId,
          allocatedAmount: roundMoney(Number(a.allocatedAmount) || 0),
        }))
        .filter((a) => a.allocatedAmount > 0);

      const res = await saveSupplierPaymentAction({
        id: payment?.id,
        supplierId: values.supplierId,
        allocations: cleanAllocations,
        paymentDate: values.paymentDate,
        amount: Number(values.amount),
        paymentMethod: values.paymentMethod as PaymentMethod,
        reference: values.reference.trim() || undefined,
        notes: values.notes.trim() || undefined,
      });
      if (!res.ok) {
        throw new Error(res.message || "Could not record payment.");
      }
      return res;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "supplier-hub"] });
      toast.success(payment ? "Payment updated." : "Cash payment recorded.");
      onClose();
      onSuccess?.();
    },
    onError: (err: Error) => {
      toast.error(err.message || "Could not record payment.");
    },
  });

  const form = useForm({
    defaultValues: initialComputed.values,
    validationLogic: revalidateLogic({
      mode: "blur",
      modeAfterSubmission: "change",
    }),
    validators: {
      onDynamic: supplierPaymentFormSchema,
    },
    onSubmit: async ({ value }) => {
      await saveMutation.mutateAsync(value);
    },
    onSubmitInvalid: () => {
      requestAnimationFrame(() => {
        errorSummaryRef.current?.focus();
      });
    },
  });

  /**
   * Re-applies oldest-first (FIFO) allocation across the given selected purchases.
   * When `syncAmountToDue` is true (i.e. user hasn't manually edited Amount), updates
   * Amount to the sum of the selected purchases' dues as well.
   */
  const applyFifoForSelection = React.useCallback(
    (selectedItems: SelectablePurchase[], options?: { forceSyncAmount?: boolean }) => {
      const selectedDueTotal = roundMoney(
        selectedItems.reduce((sum, s) => sum + s.availableDue, 0)
      );
      const shouldSyncAmount =
        Boolean(options?.forceSyncAmount) || !amountManuallyEditedRef.current;

      const targetAmount = shouldSyncAmount
        ? selectedDueTotal
        : roundMoney(Math.max(0, Number(form.getFieldValue("amount")) || 0));

      const { allocations } = allocatePaymentFifo(
        targetAmount,
        selectedItems.map((s) => ({
          purchaseId: s.purchase.id,
          purchaseDate: s.purchase.purchaseDate,
          createdAt: s.purchase.createdAt,
          remainingDue: s.availableDue,
        }))
      );

      const allocMap = new Map(allocations.map((a) => [a.purchaseId, a.allocatedAmount]));
      const nextRows: PaymentAllocationFormValue[] = selectedItems.map((s) => {
        const val = allocMap.get(s.purchase.id) ?? 0;
        return {
          purchaseId: s.purchase.id,
          purchaseNumber: s.purchase.purchaseNumber,
          maxDue: s.availableDue,
          allocatedAmount: val > 0 ? String(val) : "",
        };
      });

      splitsManuallyEditedRef.current = false;
      form.setFieldValue("allocations", nextRows);
      if (shouldSyncAmount) {
        form.setFieldValue("amount", selectedDueTotal > 0 ? String(selectedDueTotal) : "");
      }
    },
    [form]
  );

  const handleTogglePurchase = (
    target: SelectablePurchase,
    selectable: SelectablePurchase[],
    checked: boolean
  ) => {
    const currentIds = new Set(form.getFieldValue("allocations").map((a) => a.purchaseId));
    if (checked) currentIds.add(target.purchase.id);
    else currentIds.delete(target.purchase.id);
    const nextSelected = selectable.filter((s) => currentIds.has(s.purchase.id));
    applyFifoForSelection(nextSelected);
  };

  const handleSelectAll = (selectable: SelectablePurchase[]) => {
    applyFifoForSelection(selectable);
  };

  const handleClearSelection = () => {
    splitsManuallyEditedRef.current = false;
    form.setFieldValue("allocations", []);
    if (!amountManuallyEditedRef.current) {
      form.setFieldValue("amount", "");
    }
  };

  const handleAmountChange = (rawVal: string, selectable: SelectablePurchase[]) => {
    amountManuallyEditedRef.current = true;
    form.setFieldValue("amount", rawVal);

    if (splitsManuallyEditedRef.current) return;
    const currentIds = new Set(form.getFieldValue("allocations").map((a) => a.purchaseId));
    if (currentIds.size === 0) return;

    const selectedItems = selectable.filter((s) => currentIds.has(s.purchase.id));
    const amt = roundMoney(Math.max(0, Number(rawVal) || 0));
    const { allocations } = allocatePaymentFifo(
      amt,
      selectedItems.map((s) => ({
        purchaseId: s.purchase.id,
        purchaseDate: s.purchase.purchaseDate,
        createdAt: s.purchase.createdAt,
        remainingDue: s.availableDue,
      }))
    );
    const allocMap = new Map(allocations.map((a) => [a.purchaseId, a.allocatedAmount]));
    form.setFieldValue(
      "allocations",
      selectedItems.map((s) => {
        const v = allocMap.get(s.purchase.id) ?? 0;
        return {
          purchaseId: s.purchase.id,
          purchaseNumber: s.purchase.purchaseNumber,
          maxDue: s.availableDue,
          allocatedAmount: v > 0 ? String(v) : "",
        };
      })
    );
  };

  const handleReset = () => {
    amountManuallyEditedRef.current = initialComputed.amountManuallyEdited;
    splitsManuallyEditedRef.current = initialComputed.splitsManuallyEdited;
    form.reset();
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        form.handleSubmit();
      }}
      className="space-y-3.5"
    >
      <DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
          <DialogTitle>
            {payment ? `Edit Payment ${payment.paymentNumber}` : "Record Cash Payment"}
          </DialogTitle>
          <form.Subscribe selector={(state) => state.isDirty}>
            {(isDirty) =>
              isDirty ? (
                <Badge
                  variant="outline"
                  className="text-[10px] border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                >
                  Unsaved changes
                </Badge>
              ) : null
            }
          </form.Subscribe>
        </div>
        <DialogDescription className="text-xs">
          Settle one, multiple, or all unpaid purchases of a supplier in a single clean payment record.
        </DialogDescription>
      </DialogHeader>

      <form.Subscribe
        selector={(state) => ({
          submissionAttempts: state.submissionAttempts,
          fieldMeta: state.fieldMeta,
        })}
      >
        {({ submissionAttempts, fieldMeta }) => {
          if (submissionAttempts === 0) return null;
          const summaryItems = buildPaymentErrorSummary(fieldMeta);
          return <FormErrorSummary ref={errorSummaryRef} items={summaryItems} />;
        }}
      </form.Subscribe>

      <div className="space-y-3.5 py-1 text-xs">
        <form.Field
          name="supplierId"
          listeners={{
            onChange: () => {
              amountManuallyEditedRef.current = false;
              splitsManuallyEditedRef.current = false;
              form.setFieldValue("allocations", []);
              if (!payment) {
                form.setFieldValue("amount", "");
              }
            },
          }}
        >
          {(field) => {
            const showErr =
              (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
              field.state.meta.errors.length > 0;
            const selectedSupplier = suppliers.find((s) => s.id === field.state.value);
            return (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label htmlFor="pay-supplier" className="text-xs">
                    Supplier / Gachi <span className="text-destructive">*</span>
                  </Label>
                  {selectedSupplier && (
                    <span
                      className={`text-[11px] font-mono tabular-nums font-medium ${
                        selectedSupplier.netBalance > 0
                          ? "text-rose-700 dark:text-rose-400"
                          : selectedSupplier.netBalance < 0
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-muted-foreground"
                      }`}
                    >
                      {selectedSupplier.netBalance > 0
                        ? `Due: ${formatBDT(selectedSupplier.netBalance)}`
                        : selectedSupplier.netBalance < 0
                          ? `Advance: ${formatBDT(Math.abs(selectedSupplier.netBalance))}`
                          : "Settled"}
                    </span>
                  )}
                </div>
                <Select
                  value={field.state.value}
                  onValueChange={(v) => field.handleChange(v ?? "")}
                >
                  <SelectTrigger
                    id="pay-supplier"
                    onBlur={field.handleBlur}
                    aria-invalid={showErr || undefined}
                    className="h-9 w-full min-w-0 text-xs"
                  >
                    <SelectValue placeholder="Choose supplier" />
                  </SelectTrigger>
                  <SelectContent>
                    {suppliers.map((s) => (
                      <SelectItem key={s.id} value={s.id} className="text-xs">
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {showErr && <FormFieldError field={field} />}
              </div>
            );
          }}
        </form.Field>

        {/* Multi-Purchase Allocation Selector */}
        <form.Subscribe
          selector={(state) => ({
            supplierId: state.values.supplierId,
            amount: state.values.amount,
            allocations: state.values.allocations,
            allocationsMeta: state.fieldMeta.allocations,
            submissionAttempts: state.submissionAttempts,
          })}
        >
          {({ supplierId, amount, allocations, allocationsMeta, submissionAttempts }) => {
            const selectable = getSelectablePurchases(supplierId);
            const selectedSupplier = suppliers.find((s) => s.id === supplierId);
            const selectedMap = new Map(allocations.map((a, idx) => [a.purchaseId, { a, idx }]));
            const selectedDueTotal = roundMoney(
              selectable
                .filter((s) => selectedMap.has(s.purchase.id))
                .reduce((sum, s) => sum + s.availableDue, 0)
            );
            const allSelected =
              selectable.length > 0 && selectedMap.size === selectable.length;
            const allocatedTotal = roundMoney(
              allocations.reduce((sum, a) => sum + Math.max(0, Number(a.allocatedAmount) || 0), 0)
            );
            const paymentAmt = roundMoney(Math.max(0, Number(amount) || 0));
            const unallocated = roundMoney(paymentAmt - allocatedTotal);
            const overAllocated = paymentAmt > 0 && unallocated < -0.005;
            const sectionErr =
              submissionAttempts > 0 && allocationsMeta?.errors?.length
                ? allocationsMeta.errors
                : undefined;

            return (
              <div
                id="pay-purchases-section"
                tabIndex={-1}
                aria-required="true"
                className="space-y-1.5 outline-none"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-xs font-medium">
                    Purchases to Settle <span className="text-destructive">*</span>
                  </Label>
                  {selectable.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {allocations.length > 0 && splitsManuallyEditedRef.current && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          onClick={() => {
                            const selectedItems = selectable.filter((s) =>
                              selectedMap.has(s.purchase.id)
                            );
                            applyFifoForSelection(selectedItems, {
                              forceSyncAmount: false,
                            });
                            splitsManuallyEditedRef.current = false;
                          }}
                        >
                          <Sparkles className="h-3 w-3 mr-1" aria-hidden="true" />
                          Auto-split (FIFO)
                        </Button>
                      )}
                      {!allSelected && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => handleSelectAll(selectable)}
                        >
                          <CheckCheck className="h-3 w-3 mr-1" aria-hidden="true" />
                          Select all unpaid ({selectable.length})
                        </Button>
                      )}
                      {allocations.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
                          onClick={handleClearSelection}
                        >
                          <X className="h-3 w-3 mr-0.5" aria-hidden="true" />
                          Clear
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                <div
                  className={cn(
                    "rounded-lg border bg-card overflow-hidden",
                    sectionErr && "border-destructive/60"
                  )}
                >
                  {!supplierId ? (
                    <div className="px-3 py-4 text-center text-[11px] text-muted-foreground">
                      Choose a supplier above to view their unpaid purchases.
                    </div>
                  ) : selectable.length === 0 ? (
                    <div className="px-3 py-4 text-center text-[11px] text-muted-foreground">
                      No unpaid purchases available for this supplier to settle.
                    </div>
                  ) : (
                    <>
                      <div className="max-h-72 overflow-y-auto divide-y divide-border/70">
                        {selectable.map((item) => {
                          const entry = selectedMap.get(item.purchase.id);
                          const isChecked = Boolean(entry);
                          const checkboxId = `pay-pur-${item.purchase.id}`;
                          const allocErr =
                            entry && submissionAttempts > 0
                              ? form.state.fieldMeta[
                                  `allocations[${entry.idx}].allocatedAmount`
                                ]?.errors
                              : undefined;
                          const hasAllocErr = Boolean(allocErr && allocErr.length > 0);
                          const allocValNum = entry
                            ? roundMoney(Number(entry.a.allocatedAmount) || 0)
                            : 0;
                          const isPartial =
                            isChecked &&
                            allocValNum > 0 &&
                            allocValNum < item.availableDue - 0.005;
                          const otherPaid = roundMoney(
                            Math.max(0, item.purchase.totalAmount - item.availableDue)
                          );

                          return (
                            <div
                              key={item.purchase.id}
                              className={cn(
                                "flex flex-wrap sm:flex-nowrap items-start gap-2.5 px-3 py-2.5 transition-colors",
                                isChecked
                                  ? "bg-emerald-500/5 dark:bg-emerald-500/10"
                                  : "hover:bg-muted/30"
                              )}
                            >
                              <Checkbox
                                id={checkboxId}
                                checked={isChecked}
                                onCheckedChange={(checked) =>
                                  handleTogglePurchase(
                                    item,
                                    selectable,
                                    checked === true
                                  )
                                }
                                className="mt-0.5 shrink-0"
                              />
                              <label
                                htmlFor={checkboxId}
                                className="flex-1 min-w-[180px] cursor-pointer select-none space-y-1"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-xs font-semibold text-foreground">
                                    {item.purchase.purchaseNumber}
                                  </span>
                                  <span className="font-mono text-[11px] text-muted-foreground">
                                    {item.purchase.purchaseDate}
                                  </span>
                                  {isPartial && (
                                    <Badge
                                      variant="outline"
                                      className="h-4 px-1 py-0 text-[10px] border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                                    >
                                      Partial
                                    </Badge>
                                  )}
                                </div>

                                {/* Purchase item & adjustment details */}
                                {item.purchase.items.length > 0 && (
                                  <div className="space-y-0.5 rounded-md border border-border/60 bg-muted/25 px-2 py-1.5 text-[11px]">
                                    {item.purchase.items.map((pi) => (
                                      <div
                                        key={pi.id}
                                        className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5"
                                      >
                                        <span className="font-medium text-foreground">
                                          {pi.itemName}
                                        </span>
                                        <span className="font-mono tabular-nums text-muted-foreground">
                                          {pi.quantity} {pi.unit || "kg"} ×{" "}
                                          {formatBDT(pi.unitPrice)}/{pi.unit || "kg"} ={" "}
                                          <strong className="text-foreground">
                                            {formatBDT(pi.lineTotal)}
                                          </strong>
                                        </span>
                                      </div>
                                    ))}
                                    {(item.purchase.extraCharges > 0 ||
                                      item.purchase.discountAmount > 0) && (
                                      <div className="flex flex-wrap items-center gap-x-2 border-t border-border/50 pt-1 font-mono tabular-nums text-[10px] text-muted-foreground">
                                        {item.purchase.extraCharges > 0 && (
                                          <span>
                                            + Extra {formatBDT(item.purchase.extraCharges)}
                                          </span>
                                        )}
                                        {item.purchase.discountAmount > 0 && (
                                          <span>
                                            − Discount {formatBDT(item.purchase.discountAmount)}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                    {item.purchase.notes && (
                                      <p className="border-t border-border/50 pt-1 text-[10px] text-muted-foreground">
                                        Note: {item.purchase.notes}
                                      </p>
                                    )}
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-muted-foreground">
                                  <span>Total {formatBDT(item.purchase.totalAmount)}</span>
                                  {otherPaid > 0.005 && (
                                    <span>· Paid {formatBDT(otherPaid)}</span>
                                  )}
                                  <span>
                                    · Due{" "}
                                    <span className="font-semibold text-rose-700 dark:text-rose-400">
                                      {formatBDT(item.availableDue)}
                                    </span>
                                  </span>
                                </div>
                              </label>

                              {isChecked && entry && (
                                <div className="w-full sm:w-28 pl-6 sm:pl-0 shrink-0">
                                  <Input
                                    type="number"
                                    min="0"
                                    max={item.availableDue}
                                    step="0.01"
                                    value={entry.a.allocatedAmount}
                                    onChange={(e) => {
                                      splitsManuallyEditedRef.current = true;
                                      const nextAllocs = [
                                        ...form.getFieldValue("allocations"),
                                      ];
                                      nextAllocs[entry.idx] = {
                                        ...nextAllocs[entry.idx],
                                        allocatedAmount: e.target.value,
                                      };
                                      form.setFieldValue("allocations", nextAllocs);
                                    }}
                                    aria-label={`Allocated amount for ${item.purchase.purchaseNumber}`}
                                    aria-invalid={hasAllocErr || undefined}
                                    placeholder="0"
                                    className="h-8 text-right text-xs font-mono tabular-nums bg-background"
                                  />
                                  {hasAllocErr && (
                                    <p className="text-[10px] text-destructive mt-0.5 text-right">
                                      {getFieldErrorMessage(allocErr?.[0])}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Allocation summary footer bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/25 px-3 py-1.5 text-[11px]">
                        <div className="text-muted-foreground">
                          {selectedMap.size === 0 ? (
                            "Select at least one purchase to settle"
                          ) : (
                            <>
                              Selected{" "}
                              <strong className="font-mono tabular-nums text-foreground">
                                {selectedMap.size}
                              </strong>{" "}
                              · Due{" "}
                              <strong className="font-mono tabular-nums text-foreground">
                                {formatBDT(selectedDueTotal)}
                              </strong>
                            </>
                          )}
                        </div>
                        {selectedMap.size > 0 && (
                          <div className="flex items-center gap-2 font-mono tabular-nums">
                            <span>
                              Allocated:{" "}
                              <strong className="text-foreground">
                                {formatBDT(allocatedTotal)}
                              </strong>
                            </span>
                            {overAllocated && (
                              <span className="font-semibold text-destructive">
                                Exceeds by {formatBDT(Math.abs(unallocated))}
                              </span>
                            )}
                            {!overAllocated && unallocated > 0.005 && (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                +{formatBDT(unallocated)} Advance
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {selectedSupplier && selectedSupplier.openingBalance > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed bg-muted/20 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    <span>
                      Opening balance due:{" "}
                      <strong className="font-mono tabular-nums text-foreground">
                        {formatBDT(selectedSupplier.openingBalance)}
                      </strong>{" "}
                      (settles as unallocated balance)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const base =
                          selectedDueTotal > 0 ? selectedDueTotal : 0;
                        const nextTotal = roundMoney(
                          base + selectedSupplier.openingBalance
                        );
                        handleAmountChange(String(nextTotal), selectable);
                      }}
                      className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      + Include in amount
                    </button>
                  </div>
                )}

                {sectionErr && <FormFieldError errors={sectionErr} />}
              </div>
            );
          }}
        </form.Subscribe>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <form.Field name="amount">
            {(field) => {
              const showErr =
                (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                field.state.meta.errors.length > 0;
              return (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="pay-amount" className="text-xs">
                      Amount (৳ BDT) <span className="text-destructive">*</span>
                    </Label>
                    <form.Subscribe
                      selector={(state) => ({
                        supplierId: state.values.supplierId,
                        allocations: state.values.allocations,
                      })}
                    >
                      {({ supplierId, allocations }) => {
                        const selectable = getSelectablePurchases(supplierId);
                        const selectedIds = new Set(allocations.map((a) => a.purchaseId));
                        const selectedDue = roundMoney(
                          selectable
                            .filter((s) => selectedIds.has(s.purchase.id))
                            .reduce((sum, s) => sum + s.availableDue, 0)
                        );
                        const selectedSupplier = suppliers.find((s) => s.id === supplierId);

                        if (selectedDue > 0) {
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                amountManuallyEditedRef.current = false;
                                applyFifoForSelection(
                                  selectable.filter((s) => selectedIds.has(s.purchase.id)),
                                  { forceSyncAmount: true }
                                );
                              }}
                              className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              Use selected due
                            </button>
                          );
                        }
                        if (!payment && selectedSupplier && selectedSupplier.netBalance > 0) {
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                handleAmountChange(
                                  String(selectedSupplier.netBalance),
                                  selectable
                                )
                              }
                              className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              Full Due
                            </button>
                          );
                        }
                        return null;
                      }}
                    </form.Subscribe>
                  </div>
                  <form.Subscribe selector={(state) => state.values.supplierId}>
                    {(supplierId) => (
                      <Input
                        id="pay-amount"
                        type="number"
                        min="0.01"
                        step="0.01"
                        placeholder="e.g. 5000"
                        value={field.state.value}
                        onChange={(e) =>
                          handleAmountChange(
                            e.target.value,
                            getSelectablePurchases(supplierId)
                          )
                        }
                        onBlur={field.handleBlur}
                        aria-invalid={showErr || undefined}
                        className="h-9 text-xs font-mono tabular-nums"
                      />
                    )}
                  </form.Subscribe>
                  {showErr && <FormFieldError field={field} />}
                </div>
              );
            }}
          </form.Field>

          <form.Field name="paymentDate">
            {(field) => {
              const showErr =
                (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                field.state.meta.errors.length > 0;
              return (
                <div className="space-y-1">
                  <Label htmlFor="pay-date" className="text-xs">
                    Payment Date <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="pay-date"
                    type="date"
                    required
                    aria-required="true"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={showErr || undefined}
                    className="h-9 text-xs font-mono"
                  />
                  {showErr && <FormFieldError field={field} />}
                </div>
              );
            }}
          </form.Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <form.Field name="paymentMethod">
            {(field) => (
              <div className="space-y-1">
                <Label htmlFor="pay-method" className="text-xs">
                  Method
                </Label>
                <Select
                  value={field.state.value}
                  onValueChange={(v) =>
                    field.handleChange((v as PaymentMethod) || "cash")
                  }
                >
                  <SelectTrigger
                    id="pay-method"
                    onBlur={field.handleBlur}
                    className="h-9 w-full min-w-0 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPLIER_PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m.value} value={m.value} className="text-xs">
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </form.Field>

          <form.Subscribe selector={paymentContextSelector}>
            {({ paymentMethod }) =>
              paymentMethod !== "cash" ? (
                <form.Field name="reference">
                  {(field) => {
                    const showErr =
                      (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                      field.state.meta.errors.length > 0;
                    return (
                      <div className="space-y-1">
                        <Label htmlFor="pay-ref" className="text-xs">
                          Transaction / Reference ID
                        </Label>
                        <Input
                          id="pay-ref"
                          placeholder="bKash TrxID or bank slip no."
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          onBlur={field.handleBlur}
                          aria-invalid={showErr || undefined}
                          className="h-9 text-xs font-mono"
                        />
                        {showErr && <FormFieldError field={field} />}
                      </div>
                    );
                  }}
                </form.Field>
              ) : null
            }
          </form.Subscribe>
        </div>

        <form.Field name="notes">
          {(field) => {
            const showErr =
              (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
              field.state.meta.errors.length > 0;
            return (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label htmlFor="pay-notes" className="text-xs">
                    Notes
                  </Label>
                  <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {field.state.value.length}/2000
                  </span>
                </div>
                <Textarea
                  id="pay-notes"
                  rows={2}
                  placeholder="Optional note about this cash payout..."
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  aria-invalid={showErr || undefined}
                  className="text-xs resize-none"
                />
                {showErr && <FormFieldError field={field} />}
              </div>
            );
          }}
        </form.Field>
      </div>

      <DialogFooter className="flex-wrap gap-2 sm:justify-between">
        <form.Subscribe
          selector={(state) => ({
            isDirty: state.isDirty,
            isSubmitting: state.isSubmitting,
          })}
        >
          {({ isDirty, isSubmitting }) => {
            const busy = isSubmitting || saveMutation.isPending;
            return (
              <>
                <div>
                  {isDirty && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleReset}
                      disabled={busy}
                      className="text-xs text-muted-foreground"
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                      Reset
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2 ml-auto">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onClose}
                    disabled={busy}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={busy}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white"
                  >
                    {busy && (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                    )}
                    {payment ? "Save Payment" : "Record Cash Payment"}
                  </Button>
                </div>
              </>
            );
          }}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}
