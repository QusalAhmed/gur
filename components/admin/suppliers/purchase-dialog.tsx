"use client";

import * as React from "react";
import { useForm, revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Plus, RotateCcw, Scale, Trash2 } from "lucide-react";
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
  CatalogProductOption,
  HubPurchase,
  HubSupplier,
  saveSupplierPurchaseAction,
} from "@/actions/supplier-ops";
import { formatBDT } from "@/lib/admin-format";
import { computePurchaseTotals, roundMoney } from "@/lib/supplier-ledger";
import {
  PurchaseLineFormValue,
  supplierPurchaseFormSchema,
  SupplierPurchaseFormValues,
} from "@/lib/validations/supplier";

interface PurchaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suppliers: HubSupplier[];
  products: CatalogProductOption[];
  defaultSupplierId?: string;
  purchase?: HubPurchase | null;
  onRequestNewSupplier?: () => void;
  onSuccess?: () => void;
}

function emptyLine(seed = 0): PurchaseLineFormValue {
  return {
    key: `line-${seed}-${Date.now()}`,
    productId: "",
    itemName: "",
    quantity: "",
    unitPrice: "",
  };
}

function buildPurchaseErrorSummary(
  fieldMeta: Record<string, { errors?: unknown[] } | undefined>
): ErrorSummaryItem[] {
  const staticMap: Record<string, { id: string; label: string }> = {
    supplierId: { id: "pur-supplier", label: "Supplier / Gachi" },
    purchaseDate: { id: "pur-date", label: "Purchase Date" },
    items: { id: "pur-item-0-product", label: "Products" },
    extraCharges: { id: "pur-extra", label: "Extra / Transport" },
    discountAmount: { id: "pur-discount", label: "Discount" },
    paidNowAmount: { id: "pur-paid-now", label: "Cash Paid Now" },
    notes: { id: "pur-notes", label: "Notes" },
  };

  const results: ErrorSummaryItem[] = [];
  for (const [name, meta] of Object.entries(fieldMeta)) {
    const firstErr = meta?.errors?.find(Boolean);
    if (!firstErr) continue;

    const itemMatch = /^items\[(\d+)\]\.(productId|quantity|unitPrice)$/.exec(name);
    if (itemMatch) {
      const idx = Number(itemMatch[1]);
      const prop = itemMatch[2];
      const propMeta =
        prop === "productId"
          ? { id: `pur-item-${idx}-product`, label: `Product #${idx + 1}` }
          : prop === "quantity"
            ? { id: `pur-item-${idx}-qty`, label: `Weight #${idx + 1}` }
            : { id: `pur-item-${idx}-rate`, label: `Rate #${idx + 1}` };
      results.push({
        id: propMeta.id,
        label: propMeta.label,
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

const purchaseTotalsSelector = createShallowSelector(
  (state: {
    values: SupplierPurchaseFormValues;
    isDirty: boolean;
    isSubmitting: boolean;
    submissionAttempts: number;
  }) => ({
    items: state.values.items,
    extraCharges: state.values.extraCharges,
    discountAmount: state.values.discountAmount,
    isDirty: state.isDirty,
    isSubmitting: state.isSubmitting,
    submissionAttempts: state.submissionAttempts,
  })
);

export function PurchaseDialog({
  open,
  onOpenChange,
  suppliers,
  products,
  defaultSupplierId,
  purchase,
  onRequestNewSupplier,
  onSuccess,
}: PurchaseDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-1rem)] sm:max-w-[740px] max-h-[90dvh] overflow-y-auto">
        {open && (
          <PurchaseFormBody
            key={purchase?.id ?? "new"}
            suppliers={suppliers}
            products={products}
            defaultSupplierId={defaultSupplierId}
            purchase={purchase}
            onRequestNewSupplier={onRequestNewSupplier}
            onClose={() => onOpenChange(false)}
            onSuccess={onSuccess}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PurchaseFormBody({
  suppliers,
  products,
  defaultSupplierId,
  purchase,
  onRequestNewSupplier,
  onClose,
  onSuccess,
}: Omit<PurchaseDialogProps, "open" | "onOpenChange"> & { onClose: () => void }) {
  const queryClient = useQueryClient();
  const nextLineSeedRef = React.useRef(1);
  const errorSummaryRef = React.useRef<HTMLDivElement>(null);

  const initialValues = React.useMemo<SupplierPurchaseFormValues>(
    () => ({
      supplierId: purchase?.supplierId || defaultSupplierId || "",
      purchaseDate: purchase?.purchaseDate || "",
      items:
        purchase && purchase.items.length > 0
          ? purchase.items.map((it) => {
              const matched = it.productId
                ? products.find((p) => p.productId === it.productId)
                : undefined;
              return {
                key: it.id,
                productId: matched ? matched.productId : "",
                itemName: matched ? matched.name : "",
                quantity: String(it.quantity),
                unitPrice: String(it.unitPrice),
              };
            })
          : [emptyLine(0)],
      extraCharges: String(purchase?.extraCharges ?? 0),
      discountAmount: String(purchase?.discountAmount ?? 0),
      paidNowAmount: "",
      notes: purchase?.notes ?? "",
    }),
    [purchase, defaultSupplierId, products]
  );

  const saveMutation = useMutation({
    mutationFn: async (values: SupplierPurchaseFormValues) => {
      const prepared = values.items.map((l) => ({
        productId: l.productId,
        itemName: l.itemName.trim(),
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
      }));

      const res = await saveSupplierPurchaseAction({
        id: purchase?.id,
        supplierId: values.supplierId,
        purchaseDate: values.purchaseDate,
        extraCharges: Number(values.extraCharges || 0),
        discountAmount: Number(values.discountAmount || 0),
        notes: values.notes.trim() || undefined,
        items: prepared,
        paidNowAmount:
          !purchase && values.paidNowAmount ? Number(values.paidNowAmount) : undefined,
      });

      if (!res.ok) {
        throw new Error(res.message || "Could not save purchase.");
      }
      return res;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "supplier-hub"] });
      toast.success(purchase ? "Purchase updated." : "Purchase recorded.");
      onClose();
      onSuccess?.();
    },
    onError: (err: Error) => {
      toast.error(err.message || "Could not save purchase.");
    },
  });

  const form = useForm({
    defaultValues: initialValues,
    validationLogic: revalidateLogic({
      mode: "blur",
      modeAfterSubmission: "change",
    }),
    validators: {
      onDynamic: supplierPurchaseFormSchema,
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

  const prevDefaultSupplierIdRef = React.useRef(defaultSupplierId);
  React.useEffect(() => {
    if (
      !purchase &&
      defaultSupplierId &&
      defaultSupplierId !== prevDefaultSupplierIdRef.current
    ) {
      prevDefaultSupplierIdRef.current = defaultSupplierId;
      form.setFieldValue("supplierId", defaultSupplierId);
    }
  }, [defaultSupplierId, purchase, form]);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        form.handleSubmit();
      }}
      className="space-y-4"
    >
      <DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
          <DialogTitle>
            {purchase ? `Edit Purchase ${purchase.purchaseNumber}` : "Record Supplier Purchase"}
          </DialogTitle>
          <form.Subscribe selector={(state) => state.isDirty}>
            {(isDirty) =>
              isDirty ? (
                <Badge
                  variant="outline"
                  className="text-[10px] border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                >
                  Unsaved changes
                </Badge>
              ) : null
            }
          </form.Subscribe>
        </div>
        <DialogDescription className="text-xs">
          Log supplier deliveries by main product and weight in kilograms (kg), with optional immediate cash payout.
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
          const summaryItems = buildPurchaseErrorSummary(fieldMeta);
          return <FormErrorSummary ref={errorSummaryRef} items={summaryItems} />;
        }}
      </form.Subscribe>

      <div className="space-y-4 py-1 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <form.Field name="supplierId">
            {(field) => {
              const showErr =
                (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                field.state.meta.errors.length > 0;
              return (
                <div className="sm:col-span-2 space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="pur-supplier" className="text-xs">
                      Supplier / Gachi <span className="text-destructive">*</span>
                    </Label>
                    {!purchase && onRequestNewSupplier && (
                      <button
                        type="button"
                        onClick={onRequestNewSupplier}
                        className="text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                      >
                        + Quick add supplier
                      </button>
                    )}
                  </div>
                  <Select
                    value={field.state.value}
                    onValueChange={(v) => field.handleChange(v ?? "")}
                  >
                    <SelectTrigger
                      id="pur-supplier"
                      onBlur={field.handleBlur}
                      aria-invalid={showErr || undefined}
                      className="h-9 w-full min-w-0 text-xs"
                    >
                      <SelectValue placeholder="Choose supplier" />
                    </SelectTrigger>
                    <SelectContent>
                      {suppliers.map((s) => (
                        <SelectItem key={s.id} value={s.id} className="text-xs">
                          {s.name} {!s.isActive && "(Inactive)"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {showErr && <FormFieldError field={field} />}
                </div>
              );
            }}
          </form.Field>

          <form.Field name="purchaseDate">
            {(field) => {
              const showErr =
                (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                field.state.meta.errors.length > 0;
              return (
                <div className="space-y-1">
                  <Label htmlFor="pur-date" className="text-xs">
                    Purchase Date <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="pur-date"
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

        {/* Weighbridge / Product Lines (TanStack Form Array Field) */}
        <form.Field name="items" mode="array">
          {(itemsField) => (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium">Products (Weight in kg)</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => {
                    const seed = nextLineSeedRef.current++;
                    itemsField.pushValue(emptyLine(seed));
                  }}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                  Add Product
                </Button>
              </div>

              <div className="rounded-lg border border-border overflow-hidden bg-card">
                <div className="divide-y divide-border/70">
                  {itemsField.state.value.map((line, index) => {
                    const lineTotal = roundMoney(
                      (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0)
                    );

                    return (
                      <div key={line.key} className="p-3 space-y-2.5">
                        <form.Field
                          name={`items[${index}].productId`}
                          listeners={{
                            onChange: ({ value }) => {
                              const found = products.find((p) => p.productId === value);
                              form.setFieldValue(
                                `items[${index}].itemName`,
                                found?.name ?? ""
                              );
                            },
                          }}
                        >
                          {(prodField) => {
                            const showErr =
                              (prodField.state.meta.isTouched ||
                                form.state.submissionAttempts > 0) &&
                              prodField.state.meta.errors.length > 0;
                            return (
                              <div className="space-y-1 min-w-0">
                                <Label
                                  htmlFor={`pur-item-${index}-product`}
                                  className="text-[11px] text-muted-foreground"
                                >
                                  Product #{index + 1}{" "}
                                  <span className="text-destructive">*</span>
                                </Label>
                                <Select
                                  value={prodField.state.value}
                                  onValueChange={(val) => prodField.handleChange(val ?? "")}
                                >
                                  <SelectTrigger
                                    id={`pur-item-${index}-product`}
                                    onBlur={prodField.handleBlur}
                                    aria-invalid={showErr || undefined}
                                    className="h-9 w-full min-w-0 text-xs bg-background"
                                    aria-label={`Select product for row ${index + 1}`}
                                  >
                                    <SelectValue placeholder="Choose product" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {products.length === 0 ? (
                                      <div className="px-2 py-2 text-xs text-muted-foreground">
                                        No active main products found.
                                      </div>
                                    ) : (
                                      products.map((p) => (
                                        <SelectItem
                                          key={p.productId}
                                          value={p.productId}
                                          className="text-xs"
                                        >
                                          {p.name}
                                        </SelectItem>
                                      ))
                                    )}
                                  </SelectContent>
                                </Select>
                                {showErr && <FormFieldError field={prodField} />}
                              </div>
                            );
                          }}
                        </form.Field>

                        <div className="grid grid-cols-12 gap-2.5 items-start">
                          <form.Field name={`items[${index}].quantity`}>
                            {(qtyField) => {
                              const showErr =
                                (qtyField.state.meta.isTouched ||
                                  form.state.submissionAttempts > 0) &&
                                qtyField.state.meta.errors.length > 0;
                              return (
                                <div className="col-span-5 sm:col-span-4 space-y-1">
                                  <Label
                                    htmlFor={`pur-item-${index}-qty`}
                                    className="text-[11px] text-muted-foreground"
                                  >
                                    Weight (kg){" "}
                                    <span className="text-destructive">*</span>
                                  </Label>
                                  <div className="relative">
                                    <Input
                                      id={`pur-item-${index}-qty`}
                                      type="number"
                                      min="0.001"
                                      step="any"
                                      placeholder="0"
                                      value={qtyField.state.value}
                                      onChange={(e) => qtyField.handleChange(e.target.value)}
                                      onBlur={qtyField.handleBlur}
                                      aria-invalid={showErr || undefined}
                                      aria-label={`Weight in kg for row ${index + 1}`}
                                      className="h-9 pr-8 text-right text-xs bg-background font-mono tabular-nums"
                                    />
                                    <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[11px] font-medium text-muted-foreground">
                                      kg
                                    </span>
                                  </div>
                                  {showErr && <FormFieldError field={qtyField} />}
                                </div>
                              );
                            }}
                          </form.Field>

                          <form.Field name={`items[${index}].unitPrice`}>
                            {(rateField) => {
                              const showErr =
                                (rateField.state.meta.isTouched ||
                                  form.state.submissionAttempts > 0) &&
                                rateField.state.meta.errors.length > 0;
                              return (
                                <div className="col-span-7 sm:col-span-4 space-y-1">
                                  <Label
                                    htmlFor={`pur-item-${index}-rate`}
                                    className="text-[11px] text-muted-foreground"
                                  >
                                    Rate (৳/kg){" "}
                                    <span className="text-destructive">*</span>
                                  </Label>
                                  <Input
                                    id={`pur-item-${index}-rate`}
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    placeholder="0"
                                    value={rateField.state.value}
                                    onChange={(e) => rateField.handleChange(e.target.value)}
                                    onBlur={rateField.handleBlur}
                                    aria-invalid={showErr || undefined}
                                    aria-label={`Price per kg for row ${index + 1}`}
                                    className="h-9 text-right text-xs bg-background font-mono tabular-nums"
                                  />
                                  {showErr && <FormFieldError field={rateField} />}
                                </div>
                              );
                            }}
                          </form.Field>

                          <div className="col-span-10 sm:col-span-3 space-y-1">
                            <Label className="text-[11px] text-muted-foreground">
                              Amount
                            </Label>
                            <div className="h-9 flex items-center justify-end px-2.5 rounded-md border bg-muted/25 font-mono tabular-nums font-semibold text-foreground">
                              {formatBDT(lineTotal, {
                                decimals: lineTotal % 1 !== 0 ? 2 : 0,
                              })}
                            </div>
                          </div>

                          <div className="col-span-2 sm:col-span-1 flex justify-end pt-5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-9 w-9 text-muted-foreground hover:text-destructive"
                              disabled={itemsField.state.value.length === 1}
                              onClick={() => itemsField.removeValue(index)}
                              aria-label={`Remove row ${index + 1}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Live Weight & Subtotal footer bar via form.Subscribe */}
                <form.Subscribe selector={purchaseTotalsSelector}>
                  {({ items, extraCharges, discountAmount }) => {
                    const totalWeightKg = roundMoney(
                      items.reduce(
                        (sum, l) => sum + Math.max(0, Number(l.quantity) || 0),
                        0
                      )
                    );
                    const totals = computePurchaseTotals(
                      items.map((l) => ({
                        quantity: Number(l.quantity) || 0,
                        unitPrice: Number(l.unitPrice) || 0,
                      })),
                      Number(extraCharges) || 0,
                      Number(discountAmount) || 0
                    );

                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/25 px-3 py-2 text-xs">
                        <div className="inline-flex items-center gap-1.5 text-muted-foreground">
                          <Scale
                            className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400"
                            aria-hidden="true"
                          />
                          <span>Total weight:</span>
                          <strong className="font-mono tabular-nums text-foreground">
                            {totalWeightKg} kg
                          </strong>
                        </div>
                        <div className="flex items-center gap-1.5 text-muted-foreground">
                          <span>Items subtotal:</span>
                          <strong className="font-mono tabular-nums text-foreground">
                            {formatBDT(totals.subtotal, {
                              decimals: totals.subtotal % 1 !== 0 ? 2 : 0,
                            })}
                          </strong>
                        </div>
                      </div>
                    );
                  }}
                </form.Subscribe>
              </div>
            </div>
          )}
        </form.Field>

        {/* Adjustments & Payable Total */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3 rounded-lg border bg-muted/15 p-3">
          <form.Field name="extraCharges">
            {(field) => {
              const showErr =
                (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                field.state.meta.errors.length > 0;
              return (
                <div className="space-y-1">
                  <Label htmlFor="pur-extra" className="text-xs">
                    Extra / Transport (৳)
                  </Label>
                  <Input
                    id="pur-extra"
                    type="number"
                    min="0"
                    step="0.01"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={showErr || undefined}
                    className="h-9 text-xs font-mono tabular-nums bg-background"
                  />
                  {showErr && <FormFieldError field={field} />}
                </div>
              );
            }}
          </form.Field>

          <form.Field name="discountAmount">
            {(field) => {
              const showErr =
                (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                field.state.meta.errors.length > 0;
              return (
                <div className="space-y-1">
                  <Label htmlFor="pur-discount" className="text-xs">
                    Discount (৳)
                  </Label>
                  <Input
                    id="pur-discount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={showErr || undefined}
                    className="h-9 text-xs font-mono tabular-nums bg-background"
                  />
                  {showErr && <FormFieldError field={field} />}
                </div>
              );
            }}
          </form.Field>

          <form.Subscribe selector={purchaseTotalsSelector}>
            {({ items, extraCharges, discountAmount }) => {
              const totals = computePurchaseTotals(
                items.map((l) => ({
                  quantity: Number(l.quantity) || 0,
                  unitPrice: Number(l.unitPrice) || 0,
                })),
                Number(extraCharges) || 0,
                Number(discountAmount) || 0
              );
              return (
                <div className="col-span-2 sm:col-span-1 space-y-1">
                  <Label className="text-xs">Total Payable</Label>
                  <div className="h-9 flex items-center justify-between px-2.5 rounded-md border border-amber-700/30 bg-amber-500/10 font-mono tabular-nums font-bold text-sm text-amber-900 dark:text-amber-300">
                    <span>Total</span>
                    <span>
                      {formatBDT(totals.totalAmount, {
                        decimals: totals.totalAmount % 1 !== 0 ? 2 : 0,
                      })}
                    </span>
                  </div>
                </div>
              );
            }}
          </form.Subscribe>
        </div>

        {!purchase && (
          <form.Field name="paidNowAmount">
            {(field) => {
              const showErr =
                (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
                field.state.meta.errors.length > 0;
              return (
                <div className="space-y-1 rounded-lg border border-emerald-600/20 bg-emerald-500/5 p-3">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="pur-paid-now" className="text-xs">
                      Cash Paid Now (৳, Optional)
                    </Label>
                    <form.Subscribe selector={purchaseTotalsSelector}>
                      {({ items, extraCharges, discountAmount }) => {
                        const totals = computePurchaseTotals(
                          items.map((l) => ({
                            quantity: Number(l.quantity) || 0,
                            unitPrice: Number(l.unitPrice) || 0,
                          })),
                          Number(extraCharges) || 0,
                          Number(discountAmount) || 0
                        );
                        if (totals.totalAmount <= 0) return null;
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              form.setFieldValue("paidNowAmount", String(totals.totalAmount))
                            }
                            className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            Pay Full ({formatBDT(totals.totalAmount)})
                          </button>
                        );
                      }}
                    </form.Subscribe>
                  </div>
                  <Input
                    id="pur-paid-now"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0 (leave blank if unpaid / on credit)"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    onBlur={field.handleBlur}
                    aria-invalid={showErr || undefined}
                    className="h-9 text-xs font-mono tabular-nums bg-background"
                  />
                  {showErr && <FormFieldError field={field} />}
                </div>
              );
            }}
          </form.Field>
        )}

        <form.Field name="notes">
          {(field) => {
            const showErr =
              (field.state.meta.isTouched || form.state.submissionAttempts > 0) &&
              field.state.meta.errors.length > 0;
            return (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label htmlFor="pur-notes" className="text-xs">
                    Notes / মন্তব্য
                  </Label>
                  <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {field.state.value.length}/2000
                  </span>
                </div>
                <Textarea
                  id="pur-notes"
                  rows={2}
                  placeholder="Delivery vehicle, quality notes, or verbal agreement..."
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
                    className="bg-amber-700 hover:bg-amber-800 text-white"
                  >
                    {busy && (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                    )}
                    {purchase ? "Save Changes" : "Record Purchase"}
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
