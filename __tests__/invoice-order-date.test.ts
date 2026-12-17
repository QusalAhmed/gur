import { describe, it, expect } from "vitest";
import { formatInvoiceOrderDate } from "@/app/admin/(protected)/orders/print/page";

describe("Invoice Order Placed Date Formatting", () => {
  it("formats UTC ISO timestamps in Asia/Dhaka timezone", () => {
    // 2026-12-16T19:19:55Z is 2026-12-17T01:19:55+06:00 in Asia/Dhaka
    expect(formatInvoiceOrderDate("2026-12-16T19:19:55Z")).toBe("17 Dec 2026");
  });

  it("formats offset-aware timestamps cleanly", () => {
    expect(formatInvoiceOrderDate("2026-11-28T14:30:00+06:00")).toBe("28 Nov 2026");
  });

  it("preserves pure YYYY-MM-DD date strings without timezone drift", () => {
    expect(formatInvoiceOrderDate("2026-12-17")).toBe("17 Dec 2026");
  });

  it("returns null for missing or invalid dates", () => {
    expect(formatInvoiceOrderDate(null)).toBeNull();
    expect(formatInvoiceOrderDate(undefined)).toBeNull();
    expect(formatInvoiceOrderDate("")).toBeNull();
    expect(formatInvoiceOrderDate("not-a-date")).toBeNull();
  });
});
