/** Saving files to this PC. Excel files are built on the server; here they are only fetched and saved. */
import { useRef, useState } from "react";
import type { ExportFile, ExportKind, Permission } from "@hetal/core";
import { errorMessage, type Params } from "@hetal/core/client";
import { useToast } from "@hetal/ui";
import { useApp } from "../context";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Works the same in a browser and in Electron: a temporary link with a `download` name. */
function save(content: BlobPart, type: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Not at once: the desktop app is still reading it while its Save dialog is open.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function saveFile(file: ExportFile): void {
  save(Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0)), XLSX, file.fileName);
}

/** A file for a government portal, exactly as the server wrote it. */
export function saveJson(fileName: string, content: string): void {
  save(content, "application/json", fileName);
}

/** A plain text file written here, not on the server. */
export function saveText(fileName: string, lines: string[]): void {
  save(lines.join("\r\n") + "\r\n", "text/plain;charset=utf-8", fileName);
}

/** The same as the server asks (apps/web/src/app/api/exports): a choice nobody may use is not offered. */
const EXPORT_PERMISSIONS: Record<ExportKind, Permission> = {
  sales: "reports",
  orders: "reports",
  items: "reports",
  payments: "reports",
  invoices: "reports",
  customers: "customers",
  production: "orders.view",
  collections: "billing",
  dues: "billing",
  discounts: "discounts",
  audit: "audit",
  purchases: "reports",
  stock: "reports",
  batches: "reports",
  gst: "reports",
  advance: "reports",
  packs: "reports",
  monthly: "reports",
  platforms: "reports",
  creditnotes: "billing",
  debitnotes: "purchase",
  daybook: "accounts",
  statement: "accounts",
  trialbalance: "accounts",
  profitloss: "accounts",
  balancesheet: "accounts",
  partydues: "accounts",
};

export const exportPermission = (kind: ExportKind): Permission => EXPORT_PERMISSIONS[kind];

/** One export at a time, with the result said out loud. */
export function useExport() {
  const { client } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const run = async (kind: ExportKind, params?: Params) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const file = await client.get<ExportFile>(`/api/exports/${kind}`, params);
      saveFile(file);
      toast.success(`Downloading ${file.fileName} (${file.rows} ${file.rows === 1 ? "row" : "rows"})`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { busy, run };
}
