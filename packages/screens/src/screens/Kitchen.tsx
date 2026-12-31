/** The Production Packing Sheet: combined totals the kitchen lead copies to the whiteboard. */
import { useState, type CSSProperties } from "react";
import { Candy, ChefHat, ClipboardList, Package, Printer, Scale } from "lucide-react";
import { CATEGORY_LABELS, addDays, formatDateTime, formatWeight, relativeDay, todayIso, type ProductionSheet, type Settings } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, EmptyState, Notice, PrintSheet, StatCard, cn, useShortcuts, useToast } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { ExportButton } from "../parts/ExportControls";
import { SheetPrint } from "../parts/prints";
import { DayPicker, LoadError, Loading, Page } from "../parts/shared";

export function KitchenScreen() {
  const { client } = useApp();
  const toast = useToast();
  const today = todayIso();
  // The kitchen plans the day before fulfilment.
  const [date, setDate] = useRemembered("kitchen-date", addDays(today, 1));
  const [printing, setPrinting] = useState<{ sheet: ProductionSheet; settings: Settings } | null>(null);
  const query = useQuery(() => client.get<ProductionSheet>("/api/kitchen", { date }), [date], ["orders", "catalogue"]);
  const sheet = query.data;

  const print = async () => {
    if (!sheet?.rows.length) return;
    try {
      const settings = await client.get<Settings>("/api/settings");
      setPrinting({ sheet, settings });
      query.set(await client.post<ProductionSheet>("/api/kitchen", { date }));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  useShortcuts([
    { keys: "arrowleft", label: "Previous day", group: "Kitchen", bar: true, run: () => setDate(addDays(date, -1)) },
    { keys: "arrowright", label: "Next day", group: "Kitchen", bar: true, run: () => setDate(addDays(date, 1)) },
    { keys: "t", label: "Today", group: "Kitchen", bar: true, run: () => setDate(today) },
    { keys: "p", label: "Print sheet", group: "Kitchen", bar: true, disabled: !sheet?.rows.length, run: () => void print() },
    { keys: "ctrl+p", label: "Print sheet", group: "Kitchen", run: () => void print() },
  ]);

  return (
    <Page
      wide
      title="Kitchen: production packing sheet"
      description={`${relativeDay(date)} · confirmed orders only`}
      actions={
        <>
          <ExportButton kind="production" params={{ date }} group="Kitchen" disabled={!sheet?.rows.length} />
          <Button disabled={!sheet?.rows.length} onClick={() => void print()}>
            <Printer size={16} /> Print sheet (P)
          </Button>
        </>
      }
    >
      <div className="mb-4">
        <DayPicker date={date} onChange={setDate} />
      </div>
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {query.loading || !sheet ? (
        query.error ? null : <Loading />
      ) : (
        <div className="stagger space-y-3">
          {sheet.changedSincePrint ? <Notice tone="error">Totals changed after the last print ({formatDateTime(sheet.lastPrintedAt)}). Print again and update the whiteboard.</Notice> : null}
          {sheet.unconfirmedCount ? <Notice tone="warning">{sheet.unconfirmedCount} order(s) for this day are still draft, held or awaiting approval and are NOT in these totals.</Notice> : null}
          <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 md:grid-cols-4">
            <StatCard label="Orders" value={sheet.orderCount} icon={<ClipboardList />} />
            <StatCard label="Boxes" value={sheet.totalBoxes} icon={<Package />} />
            <StatCard label="Pieces for special boxes" value={sheet.totalPieces} icon={<Candy />} tone="brand" />
            <StatCard label="Weight" value={formatWeight(sheet.totalWeightGrams)} icon={<Scale />} />
          </div>
          {sheet.rows.length ? (
            <div className="table-card">
              <table className="table-quiet">
                <thead>
                  <tr>
                    {["Item", "250 g", "300 g", "500 g", "1 kg", "Each", "Loose (bulk)", "Mixed portions", "Special boxes", "Weight"].map((h, i) => (
                      // The sweet's name stays put while its packs scroll past it on a phone.
                      <th key={h} className={i ? undefined : "max-md:sticky max-md:left-0 max-md:bg-surface"}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.map((r, at) => (
                    <tr key={r.productId} className={cn(at < 12 && "row-enter")} style={at < 12 ? ({ "--i": Math.min(at, 6) } as CSSProperties) : undefined}>
                      <td className="max-md:sticky max-md:left-0 max-md:bg-surface">
                        <span className="font-semibold">{r.name}</span>
                        <span className="block text-xs text-slate-500">
                          {r.code ? <span className="mr-1.5 font-semibold tabular-nums">{r.code}</span> : null}
                          {CATEGORY_LABELS[r.category]}
                        </span>
                      </td>
                      {[r.boxes250, r.boxes300, r.boxes500, r.boxes1000, r.boxesEach].map((n, i) => (
                        <td key={i} className="text-lg font-bold tabular-nums">
                          {n || <span className="text-slate-300">·</span>}
                        </td>
                      ))}
                      <td className="text-lg font-bold whitespace-nowrap tabular-nums">{r.looseGrams ? formatWeight(r.looseGrams) : <span className="text-slate-300">·</span>}</td>
                      <td>{r.mixed.map((m) => `${m.portions} × ${formatWeight(m.portionGrams)}`).join(", ")}</td>
                      <td>
                        {r.specialPieces ? <b className="text-base">{r.specialPieces} pc</b> : null}
                        {r.special.map((s) => (
                          <span key={s.boxName} className="block text-xs text-slate-500">
                            {s.boxName}: {s.pieces}
                          </span>
                        ))}
                      </td>
                      <td className="tabular-nums">{r.weightGrams ? formatWeight(r.weightGrams) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState className="panel" icon={ChefHat} title="No confirmed orders for this day" />
          )}
        </div>
      )}
      {printing ? (
        <PrintSheet name="Kitchen sheet" onDone={() => setPrinting(null)}>
          <SheetPrint {...printing} />
        </PrintSheet>
      ) : null}
    </Page>
  );
}
