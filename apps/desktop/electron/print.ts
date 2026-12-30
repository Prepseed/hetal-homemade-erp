/**
 * Printing without the system's print window, which Electron cannot give a preview. The page shows its own, and asks
 * here for the printers, to print, or to save the same pages as a PDF.
 */
import { BrowserWindow, app, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Windows keeps the usual printer as "name,driver,port". Elsewhere the list's own order is used. */
function usualPrinter(): Promise<string> {
  if (process.platform !== "win32") return Promise.resolve("");
  return new Promise((resolve) => {
    execFile("reg", ["query", "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows", "/v", "Device"], { windowsHide: true }, (err, out) => {
      resolve(err ? "" : (/Device\s+REG_SZ\s+([^,\r\n]+),/.exec(out)?.[1] ?? ""));
    });
  });
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));
const fileName = (name: unknown) => String(name).replace(/[^\p{L}\p{N} ()._-]+/gu, "-").slice(0, 80) || "Print";

export function registerPrinting(ours: (url: string) => boolean, saved: (file: string) => void): void {
  /** Only our own pages may print, and each prints itself. */
  const handle = (channel: string, run: (event: IpcMainInvokeEvent, job: Record<string, unknown>) => unknown) =>
    ipcMain.handle(channel, (event, job) => (event.senderFrame && ours(event.senderFrame.url) ? run(event, (job ?? {}) as Record<string, unknown>) : null));

  handle("print:printers", async (event) => {
    const [list, usual] = await Promise.all([event.sender.getPrintersAsync(), usualPrinter()]);
    return list
      .map((p) => ({ name: p.name, label: p.displayName || p.name }))
      .sort((a, b) => Number(b.name === usual) - Number(a.name === usual));
  });

  handle("print:paper", (event, job) => {
    const printer = typeof job.printer === "string" ? job.printer : "";
    return new Promise((resolve) => {
      event.sender.print(
        {
          silent: true,
          printBackground: true,
          ...(printer ? { deviceName: printer } : {}),
          copies: Math.min(Math.max(Math.trunc(Number(job.copies)) || 1, 1), 20),
          // A receipt goes on whatever roll the printer is set up with.
          ...(job.paper === "roll" ? { usePrinterDefaultPageSize: true } : { pageSize: "A4" as const }),
        },
        (ok, failure) => resolve(ok ? { ok } : { ok, error: failure }),
      );
    });
  });

  handle("print:pdf", async (event, job) => {
    try {
      // Made before asking where to put it, while the pages are sure to be there.
      const data = await event.sender.printToPDF(
        job.paper === "roll"
          ? // In inches. The receipt's own length, and a little over, so the last line does not spill onto a second page.
            { printBackground: true, pageSize: { width: 80 / 25.4, height: (Math.max(50, Number(job.heightMm) || 0) + 8) / 25.4 }, margins: { top: 0, bottom: 0, left: 0, right: 0 } }
          : { printBackground: true, preferCSSPageSize: true },
      );
      const options = {
        title: "Save as PDF",
        message: "Save as PDF",
        defaultPath: path.join(app.getPath("downloads"), `${fileName(job.name)}.pdf`),
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      };
      const window = BrowserWindow.fromWebContents(event.sender);
      const { canceled, filePath } = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options));
      if (canceled || !filePath) return { saved: false };
      await fs.promises.writeFile(filePath, data);
      saved(filePath);
      return { saved: true };
    } catch (err) {
      return { saved: false, error: reason(err) };
    }
  });
}
