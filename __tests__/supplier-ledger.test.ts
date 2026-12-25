import { describe, it, expect } from "vitest";
import {
  allocatePaymentFifo,
  computePurchaseSettlement,
  computePurchaseTotals,
  buildSupplierKhata,
  getBalanceStatus,
} from "@/lib/supplier-ledger";
import {
  supplierPaymentFormSchema,
  supplierPurchaseFormSchema,
} from "@/lib/validations/supplier";

describe("Supplier Purchase & Cash Ledger Math", () => {
  it("computes multi-line purchase totals with extra charges and discount", () => {
    const res = computePurchaseTotals(
      [
        { quantity: 42.5, unitPrice: 310 }, // 13,175.00
        { quantity: 10, unitPrice: 280.25 }, // 2,802.50
      ],
      450,
      200
    );

    expect(res.subtotal).toBe(15977.5);
    expect(res.extraCharges).toBe(450);
    expect(res.discountAmount).toBe(200);
    expect(res.totalAmount).toBe(16227.5);
    expect(res.isDiscountValid).toBe(true);
  });

  it("flags invalid discounts exceeding subtotal + extra charges without going negative", () => {
    const res = computePurchaseTotals([{ quantity: 5, unitPrice: 100 }], 50, 700);
    expect(res.isDiscountValid).toBe(false);
    expect(res.totalAmount).toBe(0);
  });

  it("builds chronological khata running balances with opening balance, advances, and voided entries", () => {
    const khata = buildSupplierKhata(
      1500, // existing opening due
      [
        {
          id: "p1",
          number: "PUR-2611-01001",
          date: "2026-11-10",
          createdAt: "2026-11-10T08:00:00Z",
          totalAmount: 10000,
          summary: "Patali Gur 30 kg",
          status: "active",
        },
        {
          id: "p-void",
          number: "PUR-2611-01002",
          date: "2026-11-11",
          createdAt: "2026-11-11T08:00:00Z",
          totalAmount: 5000,
          summary: "Duplicate entry",
          status: "voided",
        },
      ],
      [
        {
          id: "pay1",
          number: "PAY-2611-01001",
          date: "2026-11-10",
          createdAt: "2026-11-10T08:00:00Z",
          amount: 6000,
          method: "cash",
          paidBy: "Rahim",
          status: "active",
        },
        {
          id: "pay2",
          number: "PAY-2611-01002",
          date: "2026-11-12",
          createdAt: "2026-11-12T09:00:00Z",
          amount: 8000,
          method: "cash",
          status: "active",
        },
      ]
    );

    expect(khata.totalPurchased).toBe(10000);
    expect(khata.totalPaid).toBe(14000);
    // 1500 + 10000 - 14000 = -2500 (advance credit with supplier)
    expect(khata.netBalance).toBe(-2500);
    expect(getBalanceStatus(khata.netBalance)).toBe("advance");

    // Chronological order: opening (1500) -> p1 (11500) -> pay1 (5500) -> p-void (still 5500) -> pay2 (-2500)
    expect(khata.entries.map((e) => e.runningBalance)).toEqual([
      1500,
      11500,
      5500,
      5500,
      -2500,
    ]);
  });

  it("classifies balance status around zero accurately", () => {
    expect(getBalanceStatus(0.001)).toBe("settled");
    expect(getBalanceStatus(-0.001)).toBe("settled");
    expect(getBalanceStatus(120)).toBe("due");
    expect(getBalanceStatus(-50)).toBe("advance");
  });

  it("computes purchase settlement status for unpaid, partial, full, overpaid, and voided purchases", () => {
    expect(computePurchaseSettlement(10000, 0, "active")).toEqual({
      paidAmount: 0,
      remainingDue: 10000,
      settlementStatus: "active",
      isPartiallyPaid: false,
    });

    expect(computePurchaseSettlement(10000, 4000, "active")).toEqual({
      paidAmount: 4000,
      remainingDue: 6000,
      settlementStatus: "active",
      isPartiallyPaid: true,
    });

    expect(computePurchaseSettlement(10000, 10000, "active")).toEqual({
      paidAmount: 10000,
      remainingDue: 0,
      settlementStatus: "paid",
      isPartiallyPaid: false,
    });

    expect(computePurchaseSettlement(10000, 10500, "active")).toEqual({
      paidAmount: 10500,
      remainingDue: 0,
      settlementStatus: "paid",
      isPartiallyPaid: false,
    });

    expect(computePurchaseSettlement(10000, 5000, "voided")).toEqual({
      paidAmount: 0,
      remainingDue: 0,
      settlementStatus: "voided",
      isPartiallyPaid: false,
    });
  });
});

describe("Supplier Form Validation Schemas", () => {
  const VALID_SUPPLIER_ID = "11111111-1111-4111-8111-111111111111";
  const VALID_PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
  const VALID_PURCHASE_ID = "33333333-3333-4333-8333-333333333333";

  it("rejects unselected supplier, missing date, or product and invalid discount in purchase form", () => {
    const emptyRes = supplierPurchaseFormSchema.safeParse({
      supplierId: "",
      purchaseDate: "",
      items: [{ key: "1", productId: "", itemName: "", quantity: "0", unitPrice: "-5" }],
      extraCharges: "0",
      discountAmount: "0",
      paidNowAmount: "",
      notes: "",
    });
    expect(emptyRes.success).toBe(false);
    if (!emptyRes.success) {
      const paths = emptyRes.error.issues.map((i) => i.path.join("."));
      expect(paths).toContain("supplierId");
      expect(paths).toContain("purchaseDate");
      expect(paths).toContain("items.0.productId");
      expect(paths).toContain("items.0.quantity");
      expect(paths).toContain("items.0.unitPrice");
    }

    const overDiscount = supplierPurchaseFormSchema.safeParse({
      supplierId: VALID_SUPPLIER_ID,
      purchaseDate: "2026-12-14",
      items: [
        {
          key: "1",
          productId: VALID_PRODUCT_ID,
          itemName: "Patali Gur",
          quantity: "10",
          unitPrice: "200",
        },
      ],
      extraCharges: "100",
      discountAmount: "2500",
      paidNowAmount: "",
      notes: "",
    });
    expect(overDiscount.success).toBe(false);
    if (!overDiscount.success) {
      expect(overDiscount.error.issues.some((i) => i.path.join(".") === "discountAmount")).toBe(true);
    }
  });

  it("accepts a valid main-product purchase payload", () => {
    const valid = supplierPurchaseFormSchema.safeParse({
      supplierId: VALID_SUPPLIER_ID,
      purchaseDate: "2026-12-14",
      items: [
        {
          key: "1",
          productId: VALID_PRODUCT_ID,
          itemName: "Patali Gur",
          quantity: "25.5",
          unitPrice: "320",
        },
      ],
      extraCharges: "150",
      discountAmount: "100",
      paidNowAmount: "5000",
      notes: "Delivered fresh",
    });
    expect(valid.success).toBe(true);
  });

  it("validates supplier cash payment fields and multi-purchase allocations accurately", () => {
    const SECOND_PURCHASE_ID = "44444444-4444-4444-8444-444444444444";

    const invalid = supplierPaymentFormSchema.safeParse({
      supplierId: "",
      allocations: [],
      paymentDate: "",
      amount: "0",
      paymentMethod: "cash",
      reference: "",
      notes: "",
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      const paths = invalid.error.issues.map((i) => i.path.join("."));
      expect(paths).toContain("supplierId");
      expect(paths).toContain("allocations");
      expect(paths).toContain("paymentDate");
      expect(paths).toContain("amount");
    }

    const zeroAllocation = supplierPaymentFormSchema.safeParse({
      supplierId: VALID_SUPPLIER_ID,
      allocations: [
        {
          purchaseId: VALID_PURCHASE_ID,
          purchaseNumber: "PUR-1001",
          maxDue: 5000,
          allocatedAmount: "0",
        },
      ],
      paymentDate: "2026-12-14",
      amount: "5000",
      paymentMethod: "cash",
      reference: "",
      notes: "",
    });
    expect(zeroAllocation.success).toBe(false);
    if (!zeroAllocation.success) {
      expect(zeroAllocation.error.issues.some((i) => i.path.join(".") === "allocations")).toBe(true);
    }

    const valid = supplierPaymentFormSchema.safeParse({
      supplierId: VALID_SUPPLIER_ID,
      allocations: [
        {
          purchaseId: VALID_PURCHASE_ID,
          purchaseNumber: "PUR-1001",
          maxDue: 5000,
          allocatedAmount: "3000",
        },
        {
          purchaseId: SECOND_PURCHASE_ID,
          purchaseNumber: "PUR-1002",
          maxDue: 4000,
          allocatedAmount: "2000",
        },
      ],
      paymentDate: "2026-12-14",
      amount: "5500", // 500 advance excess is allowed
      paymentMethod: "bkash",
      reference: "TRX998877",
      notes: "Covers two purchases + advance",
    });
    expect(valid.success).toBe(true);

    const overAllocated = supplierPaymentFormSchema.safeParse({
      supplierId: VALID_SUPPLIER_ID,
      allocations: [
        {
          purchaseId: VALID_PURCHASE_ID,
          purchaseNumber: "PUR-1001",
          maxDue: 3000,
          allocatedAmount: "3500",
        },
      ],
      paymentDate: "2026-12-14",
      amount: "3000",
      paymentMethod: "cash",
      reference: "",
      notes: "",
    });
    expect(overAllocated.success).toBe(false);
    if (!overAllocated.success) {
      const paths = overAllocated.error.issues.map((i) => i.path.join("."));
      expect(paths).toContain("allocations.0.allocatedAmount");
      expect(paths).toContain("allocations");
    }
  });

  it("allocates payment FIFO oldest-first and keeps overpayment as unallocated advance", () => {
    const partial = allocatePaymentFifo(10000, [
      { purchaseId: "p-new", purchaseDate: "2026-12-10", remainingDue: 6000 },
      { purchaseId: "p-old", purchaseDate: "2026-12-01", remainingDue: 5000 },
      { purchaseId: "p-mid", purchaseDate: "2026-12-05", remainingDue: 4000 },
    ]);
    expect(partial.allocations).toEqual([
      { purchaseId: "p-old", allocatedAmount: 5000 },
      { purchaseId: "p-mid", allocatedAmount: 4000 },
      { purchaseId: "p-new", allocatedAmount: 1000 },
    ]);
    expect(partial.allocatedTotal).toBe(10000);
    expect(partial.unallocatedAmount).toBe(0);

    const overpay = allocatePaymentFifo(18000, [
      { purchaseId: "p-old", purchaseDate: "2026-12-01", remainingDue: 5000 },
      { purchaseId: "p-mid", purchaseDate: "2026-12-05", remainingDue: 4000 },
    ]);
    expect(overpay.allocations).toEqual([
      { purchaseId: "p-old", allocatedAmount: 5000 },
      { purchaseId: "p-mid", allocatedAmount: 4000 },
    ]);
    expect(overpay.allocatedTotal).toBe(9000);
    expect(overpay.unallocatedAmount).toBe(9000);
  });

  it("formats multi-purchase payment descriptions in supplier khata", () => {
    const khata = buildSupplierKhata(
      0,
      [],
      [
        {
          id: "pay-multi",
          number: "PAY-2001",
          date: "2026-12-15",
          createdAt: "2026-12-15T10:00:00Z",
          amount: 12000,
          method: "cash",
          allocations: [
            { purchaseId: "p1", purchaseNumber: "PUR-1001", allocatedAmount: 5000 },
            { purchaseId: "p2", purchaseNumber: "PUR-1002", allocatedAmount: 6000 },
          ],
          unallocatedAmount: 1000,
          status: "active",
        },
      ]
    );
    expect(khata.entries[0].description).toBe("Cash payment (2 purchases)");
    expect(khata.entries[0].allocations).toHaveLength(2);
    expect(khata.entries[0].unallocatedAmount).toBe(1000);
  });
});
