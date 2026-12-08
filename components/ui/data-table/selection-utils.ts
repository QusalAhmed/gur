import type { RowSelectionState } from "@tanstack/react-table";

/**
 * Builds a lookup map of row ID -> row data for the current table data slice.
 */
export function buildRowLookupMap<TData>(
  data: TData[],
  getRowId: (row: TData, index: number) => string
): Map<string, TData> {
  const map = new Map<string, TData>();
  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    map.set(getRowId(row, i), row);
  }
  return map;
}

/**
 * Keeps the cross-page row cache synchronized with the active rowSelection map
 * and refreshes cached objects when updated rows appear in the current page.
 */
export function syncSelectedRowCache<TData>(
  cache: Map<string, TData>,
  rowSelection: RowSelectionState,
  currentPageById: Map<string, TData>
): void {
  for (const cachedId of Array.from(cache.keys())) {
    if (!rowSelection[cachedId]) {
      cache.delete(cachedId);
    }
  }

  for (const [id, isSelected] of Object.entries(rowSelection)) {
    if (!isSelected) continue;
    const currentRow = currentPageById.get(id);
    if (currentRow !== undefined) {
      cache.set(id, currentRow);
    }
  }
}

/**
 * Resolves all selected row objects across pages, preferring fresh instances
 * from the current page and falling back to cached snapshots from other pages.
 */
export function resolveSelectedRowsAcrossPages<TData>(
  rowSelection: RowSelectionState,
  currentPageById: Map<string, TData>,
  cache: Map<string, TData>
): TData[] {
  const resolved: TData[] = [];
  for (const [id, isSelected] of Object.entries(rowSelection)) {
    if (!isSelected) continue;
    const row = currentPageById.get(id) ?? cache.get(id);
    if (row !== undefined) {
      resolved.push(row);
    }
  }
  return resolved;
}

/**
 * Removes specific row IDs from a RowSelectionState without mutating or
 * creating a new object if none of those IDs are currently selected.
 */
export function pruneRowSelectionIds(
  prev: RowSelectionState,
  idsToRemove: string[]
): RowSelectionState {
  if (idsToRemove.length === 0) return prev;
  let changed = false;
  for (const id of idsToRemove) {
    if (prev[id]) {
      changed = true;
      break;
    }
  }
  if (!changed) return prev;

  const next = { ...prev };
  for (const id of idsToRemove) {
    delete next[id];
  }
  return next;
}
