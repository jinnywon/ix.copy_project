// Pure table sorting (no React), shared by every sortable table.

export interface SortState { key: string; dir: "asc" | "desc" }
export type SortValue = string | number | null | undefined;

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" }); // INV-9 before INV-10

/** Sorted copy of rows. Blank values always go last, whichever direction. */
export function sortRows<T>(rows: T[], sort: SortState | null, get: (row: T, key: string) => SortValue): T[] {
  if (!sort) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a, sort.key);
    const y = get(b, sort.key);
    const xBlank = x === null || x === undefined || x === "";
    const yBlank = y === null || y === undefined || y === "";
    if (xBlank || yBlank) return xBlank === yBlank ? 0 : xBlank ? 1 : -1;
    if (typeof x === "number" && typeof y === "number") return (x - y) * sign;
    return collator.compare(String(x), String(y)) * sign;
  });
}

/** Row property getter for sortRows when column keys are plain row fields. */
export const byField = <T,>(row: T, key: string): SortValue => (row as Record<string, SortValue>)[key];
