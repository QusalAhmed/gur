import { describe, it, expect } from "vitest";
import type { RowSelectionState } from "@tanstack/react-table";
import {
  buildRowLookupMap,
  pruneRowSelectionIds,
  resolveSelectedRowsAcrossPages,
  syncSelectedRowCache,
} from "@/components/ui/data-table/selection-utils";

interface MockOrder {
  id: string;
  status: string;
  customer: string;
}

const getOrderId = (o: MockOrder) => o.id;

describe("Cross-page DataTable selection utilities", () => {
  it("resolves selected rows from multiple pages using current page + cache", () => {
    const page1: MockOrder[] = [
      { id: "ORD-1", status: "pending", customer: "Alice" },
      { id: "ORD-2", status: "pending", customer: "Bob" },
    ];
    const page2: MockOrder[] = [
      { id: "ORD-3", status: "pending", customer: "Charlie" },
      { id: "ORD-4", status: "pending", customer: "Diana" },
    ];

    const cache = new Map<string, MockOrder>();

    // User selects ORD-1 on page 1
    let rowSelection: RowSelectionState = { "ORD-1": true };
    const page1Map = buildRowLookupMap(page1, getOrderId);
    syncSelectedRowCache(cache, rowSelection, page1Map);

    expect(resolveSelectedRowsAcrossPages(rowSelection, page1Map, cache)).toEqual([
      { id: "ORD-1", status: "pending", customer: "Alice" },
    ]);

    // User navigates to page 2 and selects ORD-4
    rowSelection = { "ORD-1": true, "ORD-4": true };
    const page2Map = buildRowLookupMap(page2, getOrderId);
    syncSelectedRowCache(cache, rowSelection, page2Map);

    expect(resolveSelectedRowsAcrossPages(rowSelection, page2Map, cache)).toEqual([
      { id: "ORD-1", status: "pending", customer: "Alice" },
      { id: "ORD-4", status: "pending", customer: "Diana" },
    ]);
  });

  it("prefers fresh row instances from current page over stale cached snapshots", () => {
    const cache = new Map<string, MockOrder>([
      ["ORD-1", { id: "ORD-1", status: "pending", customer: "Old Name" }],
    ]);
    const refreshedPage1: MockOrder[] = [
      { id: "ORD-1", status: "pending", customer: "Updated Name" },
    ];
    const rowSelection: RowSelectionState = { "ORD-1": true };
    const page1Map = buildRowLookupMap(refreshedPage1, getOrderId);

    const resolved = resolveSelectedRowsAcrossPages(rowSelection, page1Map, cache);
    expect(resolved).toEqual([{ id: "ORD-1", status: "pending", customer: "Updated Name" }]);

    syncSelectedRowCache(cache, rowSelection, page1Map);
    expect(cache.get("ORD-1")?.customer).toBe("Updated Name");
  });

  it("evicts deselected or cleared items from the cache", () => {
    const cache = new Map<string, MockOrder>([
      ["ORD-1", { id: "ORD-1", status: "pending", customer: "Alice" }],
      ["ORD-3", { id: "ORD-3", status: "pending", customer: "Charlie" }],
    ]);
    const page2Map = buildRowLookupMap(
      [{ id: "ORD-3", status: "pending", customer: "Charlie" }],
      getOrderId
    );

    // Deselect ORD-1 while viewing page 2
    syncSelectedRowCache(cache, { "ORD-3": true }, page2Map);
    expect(Array.from(cache.keys())).toEqual(["ORD-3"]);

    // Clear all
    syncSelectedRowCache(cache, {}, page2Map);
    expect(cache.size).toBe(0);
  });

  it("prunes deleted or status-changed IDs while preserving reference when unchanged", () => {
    const initial: RowSelectionState = { "ORD-1": true, "ORD-2": true };

    // Pruning an unselected ID returns the exact same object reference
    expect(pruneRowSelectionIds(initial, ["ORD-99"])).toBe(initial);
    expect(pruneRowSelectionIds(initial, [])).toBe(initial);

    // Pruning a selected ID removes only that ID
    const pruned = pruneRowSelectionIds(initial, ["ORD-1"]);
    expect(pruned).toEqual({ "ORD-2": true });
  });
});
