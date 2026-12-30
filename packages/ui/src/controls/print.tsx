/**
 * Printing. In a browser the page opens the browser's own print window, which has a preview. The desktop app cannot give
 * that window a preview, so there the pages are shown here and sent straight to the chosen printer.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FileDown, Printer } from "lucide-react";
import { Button } from "../kit/Button";
import { Combobox } from "../kit/Combobox";
import { Field } from "../kit/Field";
import { Modal } from "../kit/Modal";
import { Notice } from "../kit/Notice";
import { useToast } from "../kit/Toast";
import { Stepper } from "./misc";

export type Paper = "a4" | "roll";

export interface PrinterChoice {
  name: string;
  label: string;
}

/** A host that prints for itself. Each job takes what is in `.print-root` at that moment. */
export interface PrintPort {
  /** The computer's usual printer comes first. */
  printers(): Promise<PrinterChoice[]>;
  print(job: { printer: string; copies: number; paper: Paper }): Promise<{ ok: boolean; error?: string }>;
  /** Asks where to save; `saved` is false if the person cancelled or it failed. A roll's page is as long as `heightMm`. */
  savePdf(job: { name: string; paper: Paper; heightMm: number }): Promise<{ saved: boolean; error?: string }>;
}

export const PrintContext = createContext<PrintPort | null>(null);

const WIDTH_MM: Record<Paper, number> = { a4: 210, roll: 80 };
/** Receipts and A4 usually go to different printers, so each remembers its own. */
const remembered = (paper: Paper) => `hetal.printer.${paper}`;

interface SheetProps {
  children: ReactNode;
  onDone: () => void;
  /** What a saved PDF is called. */
  name?: string;
}

/**
 * Renders its children alone on paper. Mount it, and it opens the print window once: the browser's own, or the preview
 * here. `onDone` says it can be unmounted.
 */
export function PrintSheet(props: SheetProps) {
  const port = useContext(PrintContext);
  return port ? <Preview port={port} {...props} /> : <Browser {...props} />;
}

const paperRoot = (children: ReactNode) => createPortal(<div className="print-root">{children}</div>, document.body);

function Browser({ children, onDone }: SheetProps) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const finish = () => done.current();
    window.addEventListener("afterprint", finish, { once: true });
    const timer = setTimeout(() => window.print(), 100);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", finish);
    };
  }, []);
  return paperRoot(children);
}

function Preview({ port, children, onDone, name = "Hetal Homemade" }: SheetProps & { port: PrintPort }) {
  const toast = useToast();
  const [paper, setPaper] = useState<Paper | null>(null);
  const [zoom, setZoom] = useState(1);
  const [printers, setPrinters] = useState<PrinterChoice[] | null>(null);
  const [printer, setPrinter] = useState("");
  const [copies, setCopies] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sheet = useRef<HTMLDivElement | null>(null);
  const printButton = useRef<HTMLButtonElement>(null);

  // The paper is read off the document: a receipt says it is for a roll.
  const attach = useCallback((node: HTMLDivElement | null) => {
    sheet.current = node;
    if (!node) return;
    const kind: Paper = node.querySelector('[data-paper="roll"]') ? "roll" : "a4";
    setPaper(kind);
    setZoom(Math.min(1, (node.parentElement!.clientWidth - 32) / ((WIDTH_MM[kind] * 96) / 25.4)));
  }, []);

  useEffect(() => {
    if (!paper) return;
    port.printers().then(
      (list) => {
        setPrinters(list);
        const before = localStorage.getItem(remembered(paper));
        setPrinter((list.find((p) => p.name === before) ?? list[0])?.name ?? "");
      },
      () => setPrinters([]),
    );
  }, [port, paper]);

  // Enter prints, once it is known where to.
  useEffect(() => {
    if (printers?.length) printButton.current?.focus();
  }, [printers]);

  const print = async () => {
    if (!paper) return;
    setBusy(true);
    setError(null);
    const out = await port.print({ printer, copies: Math.max(1, copies), paper }).catch((err: unknown) => ({ ok: false, error: String(err) }));
    setBusy(false);
    if (out.ok) {
      localStorage.setItem(remembered(paper), printer);
      toast.success("Sent to the printer");
      onDone();
    } else if (!/cancel/i.test(out.error ?? "")) {
      setError(`The printer did not take it (${out.error ?? "no reason given"}). Check that it is on, or choose another.`);
    }
  };

  const save = async () => {
    const node = sheet.current;
    const first = node?.firstElementChild;
    if (!paper || !node || !first) return;
    setBusy(true);
    setError(null);
    // A ratio of the two widths on screen, so the preview's zoom does not come into it.
    const heightMm = (first.getBoundingClientRect().height / node.getBoundingClientRect().width) * WIDTH_MM[paper];
    const out = await port.savePdf({ name, paper, heightMm }).catch((err: unknown) => ({ saved: false, error: String(err) }));
    setBusy(false);
    if (out.saved) onDone();
    else if (out.error) setError(`The PDF was not saved (${out.error}).`);
  };

  return (
    <>
      {paperRoot(children)}
      <Modal
        open
        onClose={onDone}
        dismissible={!busy}
        size="xl"
        title="Print"
        description={paper === "roll" ? `${name} · 80 mm receipt roll` : `${name} · A4`}
        footer={
          <>
            <Button variant="ghost" className="sm:mr-auto" disabled={busy} onClick={onDone}>
              Cancel
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void save()}>
              <FileDown /> Save as PDF
            </Button>
            <Button ref={printButton} disabled={busy || !printers?.length} onClick={() => void print()}>
              <Printer /> Print
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Printer" htmlFor="print-printer" className="min-w-56 flex-1">
            <Combobox
              id="print-printer"
              value={printer || null}
              options={(printers ?? []).map((p) => ({ value: p.name, label: p.label }))}
              onChange={setPrinter}
              placeholder={printers ? "Choose a printer" : "Looking for printers…"}
            />
          </Field>
          <Field label="Copies" className="w-32">
            <Stepper value={copies} onChange={setCopies} min={1} max={20} aria-label="Copies" />
          </Field>
        </div>
        {printers && !printers.length ? <Notice className="mt-3">No printer is set up on this computer. Save as PDF instead.</Notice> : null}
        {error ? (
          <Notice tone="error" className="mt-3">
            {error}
          </Notice>
        ) : null}
        <div className="mt-3 max-h-[52dvh] overflow-auto rounded-card bg-surface-sunken p-4">
          <div
            ref={attach}
            aria-label="Preview"
            className="print-preview mx-auto bg-white text-black shadow-md"
            style={{ width: `${WIDTH_MM[paper ?? "a4"]}mm`, padding: paper === "roll" ? "4mm" : "12mm", minHeight: paper === "a4" ? "297mm" : undefined, zoom }}
          >
            {children}
          </div>
        </div>
      </Modal>
    </>
  );
}
