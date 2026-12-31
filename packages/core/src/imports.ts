/** Bringing the shop's existing lists in from Excel: a template for each kind, a preview, then the import. */
import { z } from "zod";

export const IMPORT_KINDS = ["customers", "items", "materials", "opening", "levels"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const IMPORT_KIND_LABELS: Record<ImportKind, string> = {
  customers: "Customers",
  items: "Items we sell",
  materials: "Materials",
  opening: "Opening stock",
  levels: "Low-stock levels",
};

export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_ROWS: Record<ImportKind, number> = { customers: 5000, items: 1000, materials: 1000, opening: 1000, levels: 1000 };

export const importSchema = z.object({
  /** The .xlsx bytes, base64. Read in memory and not kept. */
  file: z.string().min(1, "Choose the file").max(Math.ceil(IMPORT_MAX_BYTES / 3) * 4 + 4, "The file is larger than 2 MB"),
  /** Absent: only the preview. Given: the preview's `digest`, so what is written is what was shown. */
  confirm: z.string().max(100).optional(),
});
export type ImportRequest = z.input<typeof importSchema>;

/** `same`: already as the file says, so nothing is written for it. */
export type ImportAction = "add" | "update" | "same" | "reject";

export interface ImportRow {
  /** The row's number in the sheet, as Excel shows it. */
  row: number;
  action: ImportAction;
  name: string;
  /** What will be written, or why not. */
  detail: string;
}

export interface ImportResult {
  kind: ImportKind;
  rows: ImportRow[];
  counts: Record<ImportAction, number>;
  /** Rows of a filled-in list that were left empty. */
  blank: number;
  digest: string;
  /** True once it has been written. */
  done: boolean;
}
