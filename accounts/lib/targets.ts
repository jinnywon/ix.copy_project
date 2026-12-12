// Site-count groups (all from repeating invoices) and 2035 targets (owner's definitions, 2026-09-27). Pure — used by the Monthly sales tab
// and the Excel download.

export type CountSource =
  | { kind: "segment"; org: string; key: string } // live sales invoices in a breakdown category
  | { kind: "templates"; org: string; key: "commercial" | "residential" | "strata" | "retail" } // repeating invoices (lib/template-counts.ts)
  | { kind: "foc" } // sites (lines) on Timeless Clean's FOC repeating template
  | { kind: "cash" }; // Timeless Clean repeating templates (not FOC / Invoices only)

export interface CountGroup {
  key: string;
  label: string;
  target2035: number;
  items: { label: string; source: CountSource }[];
}

export const COUNT_GROUPS: CountGroup[] = [
  {
    key: "strata",
    label: "Strata",
    target2035: 10_000,
    items: [
      { label: "SOR strata", source: { kind: "templates", org: "SOR", key: "strata" } },
      { label: "TF strata", source: { kind: "templates", org: "TF", key: "strata" } },
    ],
  },
  {
    key: "commercial",
    label: "Commercial",
    target2035: 4_000,
    items: [
      { label: "TF retail", source: { kind: "templates", org: "TF", key: "retail" } },
      { label: "TF commercial", source: { kind: "templates", org: "TF", key: "commercial" } },
      { label: "SOR commercial", source: { kind: "templates", org: "SOR", key: "commercial" } },
      { label: "TCCS commercial", source: { kind: "templates", org: "TCCS", key: "commercial" } },
      { label: "TPM commercial", source: { kind: "templates", org: "TPM", key: "commercial" } },
    ],
  },
  {
    key: "residential",
    label: "Residential",
    target2035: 1_000,
    items: [
      { label: "TPM residential (..)", source: { kind: "templates", org: "TPM", key: "residential" } },
      { label: "TCCS residential (..)", source: { kind: "templates", org: "TCCS", key: "residential" } },
      { label: "Timeless Clean repeating", source: { kind: "cash" } },
    ],
  },
];

/** Which line count on the FOC template is "number of FOC sites" (checked against the owner's 28 in Sep 2026). */
export const FOC_LINE_METRIC = "described" as const;

/** End of the target year. */
export const TARGET_DATE = "2035-12-31";

/** Growth per year needed to go from `current` (at month YYYY-MM) to `target` by TARGET_DATE. */
export function neededGrowthPerYear(current: number, target: number, month: string): number | null {
  if (current <= 0) return null;
  const years = (Date.parse(TARGET_DATE) - Date.parse(`${month}-15`)) / (365.25 * 86_400_000);
  if (years <= 0) return null;
  return Math.pow(target / current, 1 / years) - 1;
}

export function sumItems(values: (number | null)[]): number | null {
  return values.every((v) => v === null) ? null : values.reduce<number>((a, v) => a + (v ?? 0), 0);
}
