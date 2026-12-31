/**
 * Bringing lists in from Excel (administrators): download the template, fill it in, drop it back, look at what will
 * happen row by row, then import. Nothing is written before that last press.
 */
import { useRef, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { IMPORT_KINDS, IMPORT_KIND_LABELS, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, type ExportFile, type ImportAction, type ImportKind, type ImportResult } from "@hetal/core";
import { ApiError, errorMessage } from "@hetal/core/client";
import { Button, Card, FileDrop, Kbd, Notice, SegmentedControl, StatusBadge, keyLabel, useShortcuts, useToast, type StatusTone } from "@hetal/ui";
import { useApp } from "../context";
import { saveFile } from "../parts/download";
import { Page } from "../parts/shared";

const ABOUT: Record<ImportKind, string> = {
  customers: "Recognised by mobile number: a number already saved is updated, never added twice.",
  items: "What you sell, with its code and prices. Recognised by code, else by name.",
  materials: "Raw materials and packaging. Recognised by code, else by name. Add their suppliers under Purchases first.",
  opening: "What is on the shelf now. The sheet comes with your materials and items in it: type the quantity and what it cost. Add those first.",
  levels: "The quantity to warn below. The sheet comes with your materials and items in it: type only the new levels.",
};

const ACTION: Record<ImportAction, { label: string; tone: StatusTone }> = {
  add: { label: "Add", tone: "success" },
  update: { label: "Update", tone: "info" },
  same: { label: "Already there", tone: "neutral" },
  reject: { label: "Rejected", tone: "error" },
};
const ACTIONS = ["add", "update", "same", "reject"] as const;

/** A long list is drawn a part at a time. */
const SHOWN = 300;

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

interface Chosen {
  name: string;
  file: string;
  result: ImportResult;
}

export function ImportScreen() {
  const { client, nav } = useApp();
  const toast = useToast();
  const [kind, setKind] = useState<ImportKind>("customers");
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [only, setOnly] = useState<ImportAction | "all">("all");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<"" | "template" | "check" | "import">("");
  const [error, setError] = useState("");
  const running = useRef(false);

  const clear = () => {
    setChosen(null);
    setError("");
    setOnly("all");
    setAll(false);
  };

  /** One thing at a time, with its failure on screen. */
  const run = async (what: "template" | "check" | "import", work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(what);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(
        what === "import" && err instanceof ApiError && err.code === "NETWORK_ERROR"
          ? "The server is taking long to answer. Choose the file again in a minute: the preview shows what is still to add, and nothing is added twice."
          : errorMessage(err),
      );
    } finally {
      running.current = false;
      setBusy("");
    }
  };

  const template = () => void run("template", async () => saveFile(await client.get<ExportFile>(`/api/import/${kind}`)));

  const check = (picked: File | undefined) => {
    if (!picked) return;
    void run("check", async () => {
      clear();
      if (!picked.name.toLowerCase().endsWith(".xlsx")) throw new Error("Choose an Excel file ending in .xlsx: the filled template");
      if (picked.size > IMPORT_MAX_BYTES) throw new Error("The file is larger than 2 MB. Split it.");
      const file = await base64Of(picked);
      setChosen({ name: picked.name, file, result: await client.post<ImportResult>(`/api/import/${kind}`, { file }) });
    });
  };

  const result = chosen?.result;
  const writing = result ? result.counts.add + result.counts.update : 0;
  const ready = Boolean(result && !result.done && writing);

  const commit = () => {
    if (!chosen || !ready) return;
    void run("import", async () => {
      const done = await client.post<ImportResult>(`/api/import/${kind}`, { file: chosen.file, confirm: chosen.result.digest });
      setChosen({ ...chosen, file: "", result: done });
      toast.success(`Imported: ${done.counts.add} added, ${done.counts.update} updated`);
    });
  };

  useShortcuts([
    { keys: "d", label: "Download template", group: "Import", bar: true, run: template },
    { keys: "ctrl+enter", label: "Import", group: "Import", bar: true, disabled: !ready, run: commit },
    { keys: "esc", label: "Back to settings", group: "Import", run: () => nav.push("/settings") },
  ]);

  const matching = result ? result.rows.filter((r) => only === "all" || r.action === only) : [];
  const shown = all ? matching : matching.slice(0, SHOWN);

  return (
    <Page
      wide
      title="Import from Excel"
      description="Bring your lists in: download the template, fill it in, drop it here. Nothing is saved until you have seen what will happen."
      actions={
        <Button variant="secondary" onClick={() => nav.push("/settings")}>
          Back to settings
        </Button>
      }
    >
      <Card className="space-y-3">
        <SegmentedControl
          label="What to import"
          wrap
          value={kind}
          disabled={Boolean(busy)}
          onChange={(next) => {
            setKind(next);
            clear();
          }}
          options={IMPORT_KINDS.map((k) => ({ value: k, label: IMPORT_KIND_LABELS[k] }))}
        />
        <p className="text-sm text-slate-600">{ABOUT[kind]}</p>
        <div className="grid gap-3 md:grid-cols-[auto_1fr] md:items-stretch">
          <Step n={1} title="Fill in the template">
            <Button variant="secondary" disabled={Boolean(busy)} onClick={template}>
              <Download size={15} /> {busy === "template" ? "Preparing…" : "Download template"} <Kbd className="pointer-coarse:hidden">D</Kbd>
            </Button>
          </Step>
          <Step n={2} title="Add the filled file">
            <FileDrop
              anywhere
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={Boolean(busy)}
              label={busy === "check" ? "Checking every row…" : chosen ? `${chosen.name} — choose another` : "Drag the Excel file here, or press to choose"}
              hint={`.xlsx, up to 2 MB and ${IMPORT_MAX_ROWS[kind].toLocaleString("en-IN")} rows. The file is not kept.`}
              onFiles={(files) => check(files[0])}
            />
          </Step>
        </div>
        {error ? <Notice tone="error">{error}</Notice> : null}
      </Card>

      {result ? (
        <div className="mt-3 space-y-2">
          {result.done ? (
            <Notice tone="success">
              Done: {result.counts.add} added and {result.counts.update} updated.
              {result.counts.reject ? ` ${result.counts.reject} rejected rows were left out: correct them in the file and add it again.` : ""}
            </Notice>
          ) : writing ? null : (
            <Notice tone="warning">There is nothing to import from this file.</Notice>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              label="Show"
              wrap
              value={only}
              onChange={(next) => {
                setOnly(next);
                setAll(false);
              }}
              options={[{ value: "all" as const, label: "All", count: result.rows.length }, ...ACTIONS.map((a) => ({ value: a, label: ACTION[a].label, count: result.counts[a] }))]}
            />
            {result.blank ? <span className="text-xs text-slate-500">{result.blank} rows left empty</span> : null}
            {ready ? (
              <Button className="ml-auto" disabled={Boolean(busy)} onClick={commit}>
                {busy === "import" ? "Importing…" : `Import ${writing} ${writing === 1 ? "row" : "rows"}`} <Kbd className="pointer-coarse:hidden">{keyLabel("ctrl+enter")}</Kbd>
              </Button>
            ) : null}
          </div>
          {shown.length ? (
            <div className="table-card">
              <table className="table-quiet">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Name</th>
                    <th>{result.done ? "Result" : "What will happen"}</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.row}>
                      <td className="tabular-nums text-slate-500">{r.row}</td>
                      <td className="font-medium">{r.name || "—"}</td>
                      <td className="whitespace-nowrap">
                        <StatusBadge tone={ACTION[r.action].tone}>{result.done && r.action === "add" ? "Added" : result.done && r.action === "update" ? "Updated" : ACTION[r.action].label}</StatusBadge>
                      </td>
                      <td className="text-slate-600">{r.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No rows like this.</p>
          )}
          {matching.length > shown.length ? (
            <Button variant="secondary" onClick={() => setAll(true)}>
              Show all {matching.length} rows
            </Button>
          ) : null}
        </div>
      ) : null}
    </Page>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-sm font-semibold">
        <span className="mr-1.5 inline-flex size-5 items-center justify-center rounded-full bg-brand-100 text-xs tabular-nums">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}
