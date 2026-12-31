/**
 * In the GST report: invoices of the period that still wait for the government portals, and cancelled ones still live
 * there. With no row ticked, every row that is ready goes into the file.
 */
import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { errorMessage } from "@hetal/core/client";
import { formatMoney, portalWarning, todayIso, type PortalFile, type PortalFileKind, type PortalQueue, type PortalRow, type PortalState } from "@hetal/core";
import { Button, Checkbox, Link, Notice, SegmentedControl, StatusBadge, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useQuery } from "../../context";
import { PORTAL_STATE, ResultFileButton } from "../Compliance";
import { saveJson } from "../download";
import { plural, shortDate } from "../period";
import { LoadError } from "../shared";
import { ReportTable, type Column } from "./ReportTable";

/** The most one file is asked to hold. */
const AT_ONCE = 200;

const badge = (state: PortalState) => (state === "not_needed" ? <span className="text-slate-400">—</span> : <StatusBadge tone={PORTAL_STATE[state][1]}>{PORTAL_STATE[state][0]}</StatusBadge>);
const day = (at: string) => shortDate(todayIso(new Date(at)));

/** Why a row cannot go into a file yet: the first reason, and how many more. "" when it is ready. */
function stillNeeded(r: PortalRow): { short: string; all: string } {
  const problems = [...new Set([...r.einvoiceProblems, ...r.ewayProblems])];
  return { short: problems.length > 1 ? `${problems[0]} (+${problems.length - 1} more)` : (problems[0] ?? ""), all: problems.join("\n") };
}

export function PortalSection({ from, to }: { from: string; to: string }) {
  const { client, nav } = useApp();
  const toast = useToast();
  const query = useQuery(() => client.get<PortalQueue>("/api/compliance/pending", { from, to }), [from, to], ["orders", "settings"]);
  const [only, setOnly] = useState<"all" | "online">("all");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [left, setLeft] = useState<PortalFile["skipped"]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const data = query.data;
  const waiting = (data?.waiting ?? []).filter((r) => only === "all" || r.source === "online");
  const ticked = waiting.filter((r) => picked.has(r.invoiceId));
  const chosen = ticked.length ? ticked : waiting;
  const ready = (wanted: (r: PortalRow) => boolean) => chosen.filter(wanted).map((r) => r.invoiceId);
  const files: { kind: PortalFileKind; label: string; key?: string; ids: string[] }[] = [
    { kind: "einvoice", label: "E-invoice file", key: "j", ids: ready((r) => r.einvoice === "waiting" && !r.einvoiceProblems.length) },
    { kind: "eway", label: "E-way bill file", key: "w", ids: ready((r) => r.eway === "waiting" && r.einvoice !== "done" && !r.ewayProblems.length) },
    // With an IRN, the e-way bill is made from it on the e-invoice portal.
    { kind: "eway_irn", label: "E-way from IRN", ids: ready((r) => r.eway === "waiting" && r.einvoice === "done" && !r.ewayProblems.length) },
  ];

  const download = async (kind: PortalFileKind, ids: string[]) => {
    if (running.current || !ids.length) return;
    running.current = true;
    setBusy(true);
    try {
      const file = await client.post<PortalFile>("/api/compliance/files", { kind, invoiceIds: ids.slice(0, AT_ONCE) });
      setLeft(file.skipped);
      if (file.count) {
        saveJson(file.fileName, file.content);
        toast.success(`Downloading ${file.fileName}: ${plural(file.count, "invoice")}${ids.length > AT_ONCE ? `, the first ${AT_ONCE}` : ""}`);
      } else toast.error("No invoice could go into the file");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  useShortcuts(
    files.filter((f) => f.key).map((f) => ({ keys: f.key!, label: f.label, group: "GST report", bar: f.ids.length > 0, disabled: !f.ids.length || busy, run: () => void download(f.kind, f.ids) })),
  );

  if (query.error && !data) return <LoadError message={query.error} onRetry={query.reload} />;
  if (!data) return null;

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  const open = (r: PortalRow) => nav.push(`/orders/${r.ref}`);

  // On a phone the buyer and the total sit under the invoice number, so nothing that matters is off to the side.
  const invoice: Column<PortalRow> = {
    key: "no",
    header: "Invoice",
    sort: (r) => r.invoiceNo,
    cell: (r) => (
      <>
        <Link href={`/orders/${r.ref}`} className="font-medium whitespace-nowrap hover:underline">
          {r.invoiceNo}
        </Link>
        {r.against ? <span className="block text-xs whitespace-nowrap text-slate-600">Credit note against {r.against}</span> : null}
        <span className="flex flex-wrap items-center gap-x-1.5 text-xs whitespace-nowrap text-slate-500">
          {r.orderNo}
          {/* An element of its own, so the gap falls between it and the number. */}
          {r.source === "online" ? <StatusBadge tone="info">Online</StatusBadge> : r.channel === "pos" ? <span>· counter</span> : null}
        </span>
        <span className="block text-xs text-slate-600 sm:hidden">
          {r.buyer} · {formatMoney(r.totalPaise)}
        </span>
        {r.voidedAt ? <span className="block min-w-44 text-xs text-status-error-fg md:hidden">{portalWarning(r.onPortal)}</span> : null}
        {/* Narrower screens have no "Still needed" column, and a greyed-out download button says nothing by itself. */}
        {stillNeeded(r).short ? <span className="block text-xs text-slate-600 lg:hidden">{stillNeeded(r).short}</span> : null}
      </>
    ),
  };
  const buyer: Column<PortalRow> = {
    key: "buyer",
    header: "Buyer",
    from: "sm",
    sort: (r) => r.buyer,
    cell: (r) => (
      <>
        <span className="block">{r.buyer}</span>
        <span className="block text-xs text-slate-500">{r.gstin || "Cash customer"}</span>
      </>
    ),
  };
  const total: Column<PortalRow> = { key: "total", header: "Total", numeric: true, from: "sm", sort: (r) => r.totalPaise, cell: (r) => <span className="font-medium">{formatMoney(r.totalPaise)}</span> };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">E-invoices and e-way bills</h2>
        {data.waiting.length ? (
          <SegmentedControl
            label="Which orders are listed"
            size="sm"
            value={only}
            onChange={(next) => {
              setOnly(next);
              setPicked(new Set());
            }}
            options={[
              { value: "all", label: "All orders" },
              { value: "online", label: "Online", count: data.waiting.filter((r) => r.source === "online").length },
            ]}
          />
        ) : null}
        {files.map((f) =>
          waiting.length && (f.kind !== "eway_irn" || f.ids.length) ? (
            <Button key={f.kind} size="sm" variant="secondary" disabled={busy || !f.ids.length} onClick={() => void download(f.kind, f.ids)}>
              <Download size={14} /> {f.label} ({Math.min(f.ids.length, AT_ONCE)}){f.key ? ` · ${f.key.toUpperCase()}` : ""}
            </Button>
          ) : null,
        )}
        <ResultFileButton onDone={query.reload} />
      </div>
      {!data.einvoiceEnabled ? <p className="text-xs text-slate-500">E-invoicing is switched off in Settings, so only e-way bills are listed.</p> : null}
      {left.length ? (
        <Notice tone="warning" title="Left out of the file">
          <ul className="list-disc pl-4">
            {left.slice(0, 8).map((s) => (
              <li key={s.invoiceNo}>
                {s.invoiceNo}: {s.problems.join(" ")}
              </li>
            ))}
            {left.length > 8 ? <li>and {left.length - 8} more</li> : null}
          </ul>
        </Notice>
      ) : null}

      {data.toCancel.length ? (
        <ReportTable
          title="Cancelled here, still on a portal"
          noun="invoice"
          rows={data.toCancel}
          rowKey={(r) => r.invoiceId}
          onOpen={open}
          columns={[
            invoice,
            { key: "voided", header: "Cancelled", from: "sm", sort: (r) => r.voidedAt ?? "", cell: (r) => <span className="whitespace-nowrap">{day(r.voidedAt!)}</span> },
            buyer,
            total,
            { key: "todo", header: "To do", from: "md", cell: (r) => <span className="block min-w-48 text-xs text-status-error-fg">{portalWarning(r.onPortal)}</span> },
          ]}
        />
      ) : null}

      {data.waiting.length ? (
        <ReportTable
          key={only}
          title="Waiting for the portals"
          noun="document"
          rows={waiting}
          rowKey={(r) => r.invoiceId}
          onOpen={open}
          empty="No online order is waiting."
          columns={[
            {
              key: "pick",
              header: "",
              cell: (r) => (
                // Ticking a row is not opening it.
                <span onClick={(e) => e.stopPropagation()}>
                  <Checkbox aria-label={`Choose ${r.invoiceNo}`} checked={picked.has(r.invoiceId)} onChange={() => toggle(r.invoiceId)} />
                </span>
              ),
            },
            invoice,
            { key: "date", header: "Date", from: "sm", sort: (r) => r.at, cell: (r) => <span className="whitespace-nowrap">{day(r.at)}</span> },
            buyer,
            total,
            { key: "einvoice", header: "E-invoice", sort: (r) => r.einvoice, cell: (r) => badge(r.einvoice) },
            { key: "eway", header: "E-way bill", sort: (r) => r.eway, cell: (r) => badge(r.eway) },
            {
              key: "fix",
              header: "Still needed",
              from: "lg",
              cell: (r) => {
                const { short, all } = stillNeeded(r);
                return short ? (
                  <span className="block min-w-48 text-xs text-slate-600" title={all}>
                    {short}
                  </span>
                ) : (
                  <span className="text-xs text-status-success-fg">Ready</span>
                );
              },
            },
          ]}
        />
      ) : (
        <p className="panel px-4 py-3 text-center text-sm text-slate-600">No invoice or credit note of this period is waiting for a portal.</p>
      )}
    </div>
  );
}
