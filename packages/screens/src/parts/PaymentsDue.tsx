/** Payment commitments that have fallen due, at the top of the Dashboard for the person who has to follow them up. */
import { useState } from "react";
import { BellRing, Phone } from "lucide-react";
import { TIME_ZONE, addDays, formatDay, formatMoney, timeLabel, todayIso, type PaymentPromise } from "@hetal/core";
import { Button, Card, Link, SegmentedControl, StatusBadge, cn, keyLabel, type StatusTone } from "@hetal/ui";
import { useApp, useCan, useQuery, useRemembered } from "../context";
import { plural, shortDate, sumOf } from "./period";
import { LoadError } from "./shared";

const SHOWN = 3;
const LINK = "font-medium text-brand-700 hover:underline";

/** `HH:MM` now, in India. */
const clockNow = () => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TIME_ZONE }).format(new Date());

function dueState(promise: PaymentPromise, today: string): { text: string; tone: StatusTone; overdue: boolean } {
  const at = promise.dueTime ? timeLabel(promise.dueTime) : "";
  if (promise.dueDate < today) {
    let days = 1;
    while (days < 999 && addDays(promise.dueDate, days) < today) days++;
    return { text: `Overdue by ${plural(days, "day")}`, tone: "error", overdue: true };
  }
  if (promise.dueDate === today) {
    if (promise.dueTime && promise.dueTime < clockNow()) return { text: `Overdue since ${at}`, tone: "error", overdue: true };
    return { text: at ? `Today, ${at}` : "Due today", tone: "warning", overdue: false };
  }
  return { text: `${shortDate(promise.dueDate)}${at ? `, ${at}` : ""}`, tone: "neutral", overdue: false };
}

export function PaymentsDue() {
  const { client, user } = useApp();
  const can = useCan();
  const billing = can("billing");
  // Without `billing` the server answers with the caller's own only.
  const query = useQuery(() => client.get<PaymentPromise[]>("/api/promises", { due: 1 }), []);
  const [scope, setScope] = useRemembered<"mine" | "all">("due-scope", "mine");
  const [all, setAll] = useState(false);

  if (query.error && !query.data) return <div className="mb-3"><LoadError message={`Payments to follow up: ${query.error}`} onRetry={query.reload} /></div>;
  if (!query.data?.length) return null;

  const today = todayIso();
  const promises = [...query.data].sort((a, b) => `${a.dueDate} ${a.dueTime}`.localeCompare(`${b.dueDate} ${b.dueTime}`));
  // "Mine" includes what nobody was given: the billing desk answers for those.
  const mine = promises.filter((p) => !p.assignedTo || p.assignedTo === user?.id);
  const rows = billing && scope === "mine" ? mine : promises;
  const others = billing ? promises.length - mine.length : 0;
  const overdue = rows.filter((p) => dueState(p, today).overdue).length;
  const visible = all ? rows : rows.slice(0, SHOWN);

  return (
    <Card padded={false} className={cn("mb-3 min-w-0 overflow-hidden", overdue && "ring-status-error-fg/40")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" className={cn("grid size-6 shrink-0 place-content-center rounded-md", overdue ? "bg-status-error-bg text-status-error-fg" : "bg-status-warning-bg text-status-warning-fg")}>
            <BellRing size={14} />
          </span>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <h2 className="text-base font-semibold">Payments to collect</h2>
            <p className="text-sm text-slate-600">
              {rows.length ? (
                <>
                  <span className="font-semibold text-ink tabular-nums">{formatMoney(sumOf(rows, (p) => p.amountPaise))}</span> promised by now in {plural(rows.length, "commitment")}
                  {overdue ? <span className="font-medium text-status-error-fg">, {overdue} overdue</span> : null}
                </>
              ) : (
                "Nothing assigned to you is due."
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {others || (billing && scope === "all") ? (
            <SegmentedControl
              label="Whose commitments"
              size="sm"
              value={scope}
              onChange={setScope}
              options={[
                { value: "mine", label: "Mine", count: mine.length },
                { value: "all", label: "Everyone", count: promises.length },
              ]}
            />
          ) : null}
          {billing ? (
            <Link href="/collections" className="text-sm font-semibold text-brand-700 hover:underline">
              Open collections ({keyLabel("alt+m")})
            </Link>
          ) : null}
        </div>
      </div>
      {rows.length ? (
        <div className="overflow-x-auto border-t border-border">
          <table className="table-quiet">
            <thead>
              <tr>
                <th>Customer</th>
                <th className="text-right">Amount</th>
                <th className="max-sm:hidden">Due</th>
                <th className="max-lg:hidden">Assigned to</th>
                <th className="max-xl:hidden">Note</th>
                <th className="max-sm:hidden">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((p) => {
                const state = dueState(p, today);
                return (
                  <tr key={p.id}>
                    <td>
                      {can("customers") && p.customerRef ? (
                        <Link href={`/customers/${p.customerRef}`} className={LINK}>
                          {p.customerName}
                        </Link>
                      ) : (
                        <span className="font-medium">{p.customerName}</span>
                      )}
                      <span className="block text-xs text-slate-500 lg:ml-2 lg:inline">
                        <Link href={`/orders/${p.orderRef}`} className="hover:underline">
                          {p.orderNo}
                        </Link>
                        {p.phone ? (
                          <>
                            {" · "}
                            <a href={`tel:${p.phone}`} className="inline-flex items-center gap-0.5 whitespace-nowrap tabular-nums hover:underline">
                              <Phone size={11} aria-hidden="true" />
                              {p.phone}
                            </a>
                          </>
                        ) : null}
                      </span>
                    </td>
                    <td className="text-right font-semibold whitespace-nowrap tabular-nums">
                      {formatMoney(p.amountPaise)}
                      <span className="mt-1 block sm:hidden">
                        <StatusBadge tone={state.tone}>{state.text}</StatusBadge>
                      </span>
                    </td>
                    <td className="whitespace-nowrap max-sm:hidden">
                      <StatusBadge tone={state.tone}>{state.text}</StatusBadge>
                      <span className="ml-2 text-xs text-slate-500 max-xl:hidden">{formatDay(p.dueDate)}</span>
                    </td>
                    <td className="max-lg:hidden">{p.assignedName || <span className="text-slate-500">Billing desk</span>}</td>
                    <td className="max-w-64 text-slate-600 max-xl:hidden">
                      <span className="line-clamp-1" title={p.note}>
                        {p.note || "—"}
                      </span>
                    </td>
                    <td className="text-right whitespace-nowrap max-sm:hidden">
                      <Link href={`/orders/${p.orderRef}`} className={cn(LINK, "text-sm")}>
                        Open order
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {rows.length > SHOWN ? (
        <div className="border-t border-border px-3 py-0.5 text-center">
          <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${rows.length}`}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
