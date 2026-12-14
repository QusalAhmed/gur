import { z } from "zod";
import { computePurchaseTotals } from "@/lib/supplier-ledger";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseOptionalNonNegativeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return num;
}

export const purchaseLineSchema = z.object({
  key: z.string(),
  productId: z
    .string()
    .trim()
    .min(1, "Select a main product.")
    .regex(UUID_REGEX, "Select a valid main product."),
  itemName: z.string(),
  quantity: z
    .string()
    .trim()
    .min(1, "Enter weight (kg).")
    .refine(
      (val) => {
        const n = Number(val);
        return Number.isFinite(n) && n > 0;
      },
      { message: "Weight must be greater than 0 kg." }
    ),
  unitPrice: z
    .string()
    .trim()
    .min(1, "Enter rate (৳/kg).")
    .refine(
      (val) => {
        const n = Number(val);
        return Number.isFinite(n) && n >= 0;
      },
      { message: "Rate cannot be negative." }
    ),
});

export const supplierPurchaseFormSchema = z
  .object({
    supplierId: z
      .string()
      .trim()
      .min(1, "Select a supplier.")
      .regex(UUID_REGEX, "Select a valid supplier."),
    purchaseDate: z
      .string()
      .trim()
      .regex(ISO_DATE_REGEX, "Choose a valid purchase date."),
    items: z
      .array(purchaseLineSchema)
      .min(1, "Add at least one product row."),
    extraCharges: z.string().refine(
      (val) => {
        const n = parseOptionalNonNegativeNumber(val);
        return n !== null && n >= 0;
      },
      { message: "Extra charges cannot be negative." }
    ),
    discountAmount: z.string().refine(
      (val) => {
        const n = parseOptionalNonNegativeNumber(val);
        return n !== null && n >= 0;
      },
      { message: "Discount cannot be negative." }
    ),
    paidNowAmount: z.string().refine(
      (val) => {
        const n = parseOptionalNonNegativeNumber(val);
        return n !== null && n >= 0;
      },
      { message: "Cash paid now cannot be negative." }
    ),
    notes: z
      .string()
      .max(2000, "Notes must be 2000 characters or fewer."),
  })
  .superRefine((data, ctx) => {
    const totals = computePurchaseTotals(
      data.items.map((item) => ({
        quantity: Number(item.quantity) || 0,
        unitPrice: Number(item.unitPrice) || 0,
      })),
      Number(data.extraCharges) || 0,
      Number(data.discountAmount) || 0
    );

    if (!totals.isDiscountValid) {
      ctx.addIssue({
        code: "custom",
        path: ["discountAmount"],
        message: "Discount cannot exceed subtotal plus extra charges.",
      });
    }
  });

export type PurchaseLineFormValue = z.infer<typeof purchaseLineSchema>;
export type SupplierPurchaseFormValues = z.infer<typeof supplierPurchaseFormSchema>;

export const supplierPaymentFormSchema = z.object({
  supplierId: z
    .string()
    .trim()
    .min(1, "Select a supplier.")
    .regex(UUID_REGEX, "Select a valid supplier."),
  purchaseId: z
    .string()
    .trim()
    .refine(
      (val) => val === "" || val === "__none__" || UUID_REGEX.test(val),
      { message: "Select a valid purchase." }
    ),
  paymentDate: z
    .string()
    .trim()
    .regex(ISO_DATE_REGEX, "Choose a valid payment date."),
  amount: z
    .string()
    .trim()
    .min(1, "Enter a cash payment amount.")
    .refine(
      (val) => {
        const n = Number(val);
        return Number.isFinite(n) && n > 0;
      },
      { message: "Amount must be greater than zero." }
    ),
  paymentMethod: z.enum([
    "cash",
    "bkash",
    "nagad",
    "rocket",
    "bank_transfer",
    "cod",
    "card",
    "credit_terms",
  ]),
  reference: z
    .string()
    .max(120, "Reference ID must be 120 characters or fewer."),
  notes: z
    .string()
    .max(2000, "Notes must be 2000 characters or fewer."),
});

export type SupplierPaymentFormValues = z.infer<typeof supplierPaymentFormSchema>;
