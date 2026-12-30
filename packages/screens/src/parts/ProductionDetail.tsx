/** One batch: what went into it and what each part cost. */
import { useState, type KeyboardEvent } from "react";
import { Check, Undo2, X } from "lucide-react";
import { PRODUCTION_STATUS_LABELS, formatDateTime, formatDay, formatMoney, formatQty, type ProductionStatus, type RunDetail } from "@hetal/core";
import { Button, Checkbox, Modal, Notice, Skeleton, StatusBadge, keyLabel, type StatusTone } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { BuyButton, Facts, itemId, perUnit } from "./BomFields";
import { AuditList } from "./History";
import { LoadError } from "./shared";
import { UndoDialog } from "./UndoDialog";

export const RUN_TONES: Record<ProductionStatus, StatusTone> = { planned: "info", done: "success", cancelled: "neutral" };

export function RunDetailModal({ id, onClose, onRecord, onCancel }: { id: string; onClose: () => void; onRecord: (run: RunDetail) => void; onCancel: (run: RunDetail) => void }) {
  const { client } = useApp();
  const query = useQuery(() => client.get<RunDetail>(`/api/production/${id}`), [id], ["production", "stock"]);
  const run = query.data;
  return (
    <Modal open onClose={onClose} size="xl" title={run ? `${run.runNo} · ${run.productName}` : "Batch"}>
      {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
      {run ? <Body run={run} onRecord={onRecord} onCancel={onCancel} onUndone={query.set} /> : query.error ? null : <Skeleton className="h-48 w-full" />}
    </Modal>
  );
}

function Body({ run, onRecord, onCancel, onUndone }: { run: RunDetail; onRecord: (run: RunDetail) => void; onCancel: (run: RunDetail) => void; onUndone: (run: RunDetail) => void }) {
  const { client } = useApp();
  const [undoing, setUndoing] = useState(false);
  const [drop, setDrop] = useState(false);
  const planned = run.status === "planned";
  const done = run.status === "done";
  const per = perUnit(run.unit);
  const about = planned ? "About " : "";
  const short = run.inputs.filter((i) => i.shortQty > 0);
  const incomplete = run.inputs.filter((i) => i.unpriced);

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!planned || !e.altKey) return;
    if (e.code === "KeyM") {
      e.preventDefault();
      onRecord(run);
    } else if (e.code === "KeyC") {
      e.preventDefault();
      onCancel(run);
    }
  };

  return (
    <div className="space-y-4" onKeyDown={keys}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={RUN_TONES[run.status]}>{PRODUCTION_STATUS_LABELS[run.status]}</StatusBadge>
        <span className="text-sm text-slate-600">
          Planned by {run.createdBy}, {formatDateTime(run.createdAt)}
          {run.doneBy && run.doneAt ? `. ${done ? "Made" : "Cancelled"} by ${run.doneBy}, ${formatDateTime(run.doneAt)}` : ""}
        </span>
        <span className="flex-1" />
        {planned ? (
          <>
            <BuyButton items={short} />
            <Button size="sm" variant="secondary" onClick={() => onCancel(run)}>
              <X size={16} /> Cancel batch ({keyLabel("alt+c")})
            </Button>
            <Button size="sm" autoFocus onClick={() => onRecord(run)}>
              <Check size={16} /> Record what was made ({keyLabel("alt+m")})
            </Button>
          </>
        ) : null}
        {done && run.canUndo ? (
          <Button size="sm" variant="secondary" onClick={() => setUndoing(true)}>
            <Undo2 size={16} /> Undo made
          </Button>
        ) : null}
      </div>

      {done && run.canUndo === false ? <p className="text-sm text-slate-500">Some of what was made has been sold or used, so it can no longer be undone.</p> : null}
      {undoing ? (
        <UndoDialog
          title={`Undo made: ${run.runNo}`}
          submit="Undo made"
          done={`${run.runNo} is no longer marked made`}
          onClose={() => setUndoing(false)}
          onUndo={async (reason) => onUndone(await client.post<RunDetail>(`/api/production/${run.id}/undo`, { reason, to: drop ? "cancelled" : "planned" }))}
        >
          <p className="text-sm text-slate-600">
            <b className="text-ink">
              {formatQty(run.madeQty ?? 0, run.unit)} of {run.productName}
            </b>{" "}
            leaves stock, and the materials go back where they came from.
          </p>
          <Checkbox label="Cancel the batch as well (otherwise it is planned again)" checked={drop} onChange={(e) => setDrop(e.target.checked)} />
        </UndoDialog>
      ) : null}

      <Facts
        facts={[
          [done ? "Made on" : "For", formatDay(run.date)],
          ["Planned", formatQty(run.plannedQty, run.unit)],
          done ? ["Made", formatQty(run.madeQty ?? 0, run.unit)] : null,
          run.status === "cancelled" ? null : ["Cost", run.totalCostPaise ? `${about}${formatMoney(run.totalCostPaise)}` : "—"],
          run.status === "cancelled" ? null : [`Cost per ${per}`, run.totalCostPaise ? `${about}${formatMoney(run.unitCostPaise)}` : "—"],
          run.expiresOn ? ["Best before", formatDay(run.expiresOn)] : null,
        ]}
      />

      {done && short.length ? (
        <Notice tone="warning">
          {short.map((i) => `${i.name} ${formatQty(i.shortQty, i.unit)}`).join(", ")} was used before it was bought. Its cost is added here once the purchase is entered.
        </Notice>
      ) : null}
      {incomplete.length && run.status !== "cancelled" ? <Notice tone="warning">No price for {incomplete.map((i) => i.name).join(", ")}, so the cost is not complete.</Notice> : null}

      {run.inputs.length ? (
        <div className="table-card">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Material</th>
                <th className="text-right">Planned</th>
                {done ? <th className="text-right">Used</th> : null}
                {planned ? (
                  <>
                    <th className="text-right">In stock</th>
                    <th className="text-right">Short</th>
                  </>
                ) : null}
                {run.status === "cancelled" ? null : <th className="text-right">Cost</th>}
              </tr>
            </thead>
            <tbody>
              {run.inputs.map((input) => (
                <tr key={itemId(input)}>
                  <td className="font-medium">{input.name}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{input.plannedQty ? formatQty(input.plannedQty, input.unit) : "—"}</td>
                  {done ? <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatQty(input.usedQty ?? 0, input.unit)}</td> : null}
                  {planned ? (
                    <>
                      <td className="text-right whitespace-nowrap tabular-nums">{formatQty(input.onHandQty, input.unit)}</td>
                      <td className="text-right whitespace-nowrap">{input.shortQty > 0 ? <StatusBadge tone="warning">{formatQty(input.shortQty, input.unit)}</StatusBadge> : <span className="text-slate-300">·</span>}</td>
                    </>
                  ) : null}
                  {run.status === "cancelled" ? null : <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(input.costPaise)}</td>}
                </tr>
              ))}
              {run.status === "cancelled"
                ? null
                : run.otherCosts.map((c) => (
                    <tr key={c.label}>
                      <td colSpan={planned ? 4 : 3} className="text-slate-600">
                        {c.label}
                      </td>
                      <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(c.amountPaise)}</td>
                    </tr>
                  ))}
              {run.status === "cancelled" ? null : (
                <tr>
                  <td colSpan={planned ? 4 : 3} className="font-semibold">
                    Total
                  </td>
                  <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(run.totalCostPaise)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-slate-500">No materials listed.</p>
      )}

      {run.notes ? (
        <section>
          <h3 className="mb-1 text-sm font-semibold">Notes</h3>
          <p className="text-sm whitespace-pre-wrap">{run.notes}</p>
        </section>
      ) : null}
      <section>
        <h3 className="mb-2 text-sm font-semibold">History</h3>
        <AuditList entries={run.history} />
      </section>
    </div>
  );
}
