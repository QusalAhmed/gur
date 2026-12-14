"use client";

import * as React from "react";
import { useForm, revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, RotateCcw } from "lucide-react";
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
import { SUPPLIER_PAYMENT_METHODS, todayDhakaIso } from "@/lib/supplier-ledger";
import {
  supplierPaymentFormSchema,
  SupplierPaymentFormValues,
} from "@/lib/validations/supplier";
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
  payment?: HubPayment | null;
  onSuccess?: () => void;
}

function buildPaymentErrorSummary(
  fieldMeta: Record<string, { errors?: unknown[] } | undefined>
): ErrorSummaryItem[] {
  const staticMap: Record<string, { id: string; label: string }> = {
    supplierId: { id: "pay-supplier", label: "Supplier / Gachi" },
    amount: { id: "pay-amount", label: "Amount" },
    paymentDate: { id: "pay-date", label: "Payment Date" },
    paymentMethod: { id: "pay-method", label: "Method" },
    purchaseId: { id: "pay-purchase", label: "Against Purchase" },
    reference: { id: "pay-ref", label: "Transaction / Reference ID" },
    notes: { id: "pay-notes", label: "Notes" },
  };

  const results: ErrorSummaryItem[] = [];
  for (const [name, meta] of Object.entries(fieldMeta)) {
    const firstErr = meta?.errors?.find(Boolean);
    if (!firstErr) continue;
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
  (state: {
    values: SupplierPaymentFormValues;
  }) => ({
    supplierId: state.values.supplierId,
    purchaseId: state.values.purchaseId,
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
  payment,
  onSuccess,
}: PaymentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-1rem)] sm:max-w-[480px] max-h-[90dvh] overflow-y-auto">
        {open && (
          <PaymentFormBody
            key={payment?.id ?? `new-${defaultSupplierId ?? "any"}-${defaultPurchaseId ?? "none"}`}
            suppliers={suppliers}
            purchases={purchases}
            defaultSupplierId={defaultSupplierId}
            defaultPurchaseId={defaultPurchaseId}
            defaultAmount={defaultAmount}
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
  payment,
  onClose,
  onSuccess,
}: Omit<PaymentDialogProps, "open" | "onOpenChange"> & { onClose: () => void }) {
  const queryClient = useQueryClient();
  const errorSummaryRef = React.useRef<HTMLDivElement>(null);

  const initialValues = React.useMemo<SupplierPaymentFormValues>(
    () => ({
      supplierId: payment?.supplierId || defaultSupplierId || "",
      purchaseId: payment?.purchaseId || defaultPurchaseId || "__none__",
      paymentDate: payment?.paymentDate || todayDhakaIso(),
      amount: payment
        ? String(payment.amount)
        : defaultAmount && defaultAmount > 0
          ? String(defaultAmount)
          : "",
      paymentMethod: payment?.paymentMethod || "cash",
      reference: payment?.reference ?? "",
      notes: payment?.notes ?? "",
    }),
    [payment, defaultSupplierId, defaultPurchaseId, defaultAmount]
  );

  const getPurchasesForSupplier = React.useCallback(
    (supplierId: string, currentPurchaseId: string) =>
      purchases.filter(
        (p) =>
          p.supplierId === supplierId &&
          p.status === "active" &&
          (p.settlementStatus === "active" ||
            p.id === currentPurchaseId ||
            p.id === payment?.purchaseId)
      ),
    [purchases, payment?.purchaseId]
  );

  const saveMutation = useMutation({
    mutationFn: async (values: SupplierPaymentFormValues) => {
      const res = await saveSupplierPaymentAction({
        id: payment?.id,
        supplierId: values.supplierId,
        purchaseId:
          values.purchaseId && values.purchaseId !== "__none__"
            ? values.purchaseId
            : null,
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
    defaultValues: initialValues,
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
          Record a cash payout, partial installment, or advance paid to a supplier.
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
              form.setFieldValue("purchaseId", "__none__");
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
                    {!payment && (
                      <form.Subscribe selector={paymentContextSelector}>
                        {({ supplierId, purchaseId }) => {
                          const selectedSupplier = suppliers.find((s) => s.id === supplierId);
                          const supplierPurchases = getPurchasesForSupplier(
                            supplierId,
                            purchaseId
                          );
                          const selectedPurchase = supplierPurchases.find(
                            (p) => p.id === purchaseId
                          );

                          if (selectedPurchase && selectedPurchase.remainingDue > 0) {
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  form.setFieldValue(
                                    "amount",
                                    String(selectedPurchase.remainingDue)
                                  )
                                }
                                className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                Purchase Due ({formatBDT(selectedPurchase.remainingDue)})
                              </button>
                            );
                          }
                          if (selectedSupplier && selectedSupplier.netBalance > 0) {
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  form.setFieldValue(
                                    "amount",
                                    String(selectedSupplier.netBalance)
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
                    )}
                  </div>
                  <Input
                    id="pay-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    placeholder="e.g. 5000"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={showErr || undefined}
                    className="h-9 text-xs font-mono tabular-nums"
                  />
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
            {({ supplierId, purchaseId }) => {
              const supplierPurchases = getPurchasesForSupplier(supplierId, purchaseId);
              return (
                <form.Field
                  name="purchaseId"
                  listeners={{
                    onChange: ({ value }) => {
                      const nextId = value || "__none__";
                      const currentAmount = form.getFieldValue("amount").trim();
                      if (!payment && nextId !== "__none__" && !currentAmount) {
                        const chosen = supplierPurchases.find((p) => p.id === nextId);
                        if (chosen && chosen.remainingDue > 0) {
                          form.setFieldValue("amount", String(chosen.remainingDue));
                        }
                      }
                    },
                  }}
                >
                  {(field) => (
                    <div className="space-y-1">
                      <Label htmlFor="pay-purchase" className="text-xs">
                        Against Purchase (Optional)
                      </Label>
                      <Select
                        value={field.state.value}
                        onValueChange={(v) => field.handleChange(v || "__none__")}
                      >
                        <SelectTrigger
                          id="pay-purchase"
                          onBlur={field.handleBlur}
                          className="h-9 w-full min-w-0 text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__" className="text-xs">
                            General / Advance (against running balance)
                          </SelectItem>
                          {supplierPurchases.map((p) => (
                            <SelectItem key={p.id} value={p.id} className="text-xs">
                              {p.purchaseNumber} · {p.purchaseDate} ·{" "}
                              {p.remainingDue > 0
                                ? `Due ${formatBDT(p.remainingDue)}`
                                : "Paid"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </form.Field>
              );
            }}
          </form.Subscribe>
        </div>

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
                      onClick={() => form.reset()}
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
