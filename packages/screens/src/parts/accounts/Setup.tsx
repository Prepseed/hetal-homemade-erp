/** Setting up the books: the day they start, where money goes, opening balances, and the chart of accounts. */
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { errorMessage } from "@hetal/core/client";
import { MONEY_METHODS, PAYMENT_METHOD_LABELS, accountKey, formatMoney, todayIso, type AccountRef, type BooksSetup, type Ledger, type MoneyMethod } from "@hetal/core";
import { Button, Checkbox, Combobox, Field, IconButton, Input, Notice, Picker, StatusBadge, useConfirm, useToast } from "@hetal/ui";
import { useApp } from "../../context";
import { FormDialog, moneyText, toPaise, useSave } from "../FormDialog";
import { ReportTable } from "../reports/ReportTable";
import { AccountPicker, balance } from "./common";

export function Setup({ setup, onChanged }: { setup: BooksSetup; onChanged: () => void }) {
  return (
    <div className="space-y-6">
      <Start setup={setup} onChanged={onChanged} />
      <Openings setup={setup} onChanged={onChanged} />
      <Chart setup={setup} onChanged={onChanged} />
    </div>
  );
}

/* ---------------------------------------------------------------- the day the books start, and where money goes */

function Start({ setup, onChanged }: { setup: BooksSetup; onChanged: () => void }) {
  const { client } = useApp();
  const form = useSave();
  const [startsOn, setStartsOn] = useState(setup.startsOn);
  const [methods, setMethods] = useState(setup.methodLedgers);
  const money = setup.ledgers.filter((l) => l.money && l.isActive).map((l) => ({ value: l.id, label: l.name, description: l.group }));
  const changed = startsOn !== setup.startsOn || MONEY_METHODS.some((m) => methods[m] !== setup.methodLedgers[m]);

  return (
    <section aria-label="Start of the books" className="panel p-4">
      <h2 className="text-base font-semibold">Start of the books</h2>
      <p className="mb-3 text-sm text-slate-600">Sales, payments and purchases from this day on are entered in the books by themselves. What was owed and held before it goes in the opening balances.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Books start on" error={form.fields.startsOn} hint="Chosen by itself: 1 April. Opening balances are optional">
          <Picker aria-label="Books start on" clearable={false} max={todayIso()} value={startsOn} onChange={(next) => next && setStartsOn(next)} />
        </Field>
        {MONEY_METHODS.map((method: MoneyMethod) => (
          <Field key={method} label={`${PAYMENT_METHOD_LABELS[method]} goes into`} error={form.fields[`methodLedgers.${method}`]}>
            <Combobox aria-label={`${PAYMENT_METHOD_LABELS[method]} goes into`} value={methods[method]} options={money} onChange={(id) => setMethods({ ...methods, [method]: id })} />
          </Field>
        ))}
      </div>
      {form.error ? (
        <Notice tone="error" className="mt-3">
          {form.error}
        </Notice>
      ) : null}
      <div className="mt-3 flex justify-end">
        <Button
          loading={form.busy}
          disabled={!changed}
          onClick={() =>
            void form.save(async () => {
              await client.post("/api/accounts", { startsOn, methodLedgers: methods });
              onChanged();
            }, "Set-up saved")
          }
        >
          Save
        </Button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- opening balances */

interface Opening extends AccountRef {
  key: string;
  name: string;
  detail: string;
  /** As saved: positive is a debit. */
  saved: number;
}

function Openings({ setup, onChanged }: { setup: BooksSetup; onChanged: () => void }) {
  const { client } = useApp();
  const form = useSave();
  const [edits, setEdits] = useState<Record<string, { debit: string; credit: string }>>({});
  const [added, setAdded] = useState<Opening[]>([]);

  const saved = new Map(setup.openings.map((o) => [accountKey(o), o.amountPaise]));
  // Sales, purchases and expenses start each year at nothing, so they have no opening balance.
  const own: Opening[] = setup.ledgers
    .filter((l) => l.isActive && (l.nature === "asset" || l.nature === "liability"))
    .map((l) => ({ kind: "ledger", id: l.id, key: accountKey({ kind: "ledger", id: l.id }), name: l.name, detail: l.group, saved: saved.get(accountKey({ kind: "ledger", id: l.id })) ?? 0 }));
  const parties: Opening[] = setup.openings.filter((o) => o.kind !== "ledger").map((o) => ({ kind: o.kind, id: o.id, key: accountKey(o), name: o.name, detail: o.kind === "customer" ? "Customer" : "Supplier", saved: o.amountPaise }));
  const rows = [...own, ...parties, ...added.filter((a) => !saved.has(a.key))];

  const shown = (row: Opening) => edits[row.key] ?? { debit: row.saved > 0 ? String(row.saved / 100) : "", credit: row.saved < 0 ? String(-row.saved / 100) : "" };
  const worth = (row: Opening) => toPaise(shown(row).debit) - toPaise(shown(row).credit);
  const changed = rows.filter((row) => worth(row) !== row.saved);
  const difference = rows.reduce((sum, row) => sum + worth(row), 0) + setup.openingStockPaise;

  const save = () =>
    void form.save(async () => {
      await client.post("/api/accounts/openings", { openings: changed.map((row) => ({ kind: row.kind, id: row.id, amountPaise: worth(row) })) });
      setEdits({});
      setAdded([]);
      onChanged();
    }, "Opening balances saved");

  const input = (row: Opening, column: "debit" | "credit") => (
    <Input
      aria-label={`${column === "debit" ? "Debit" : "Credit"} opening balance of ${row.name}`}
      inputMode="decimal"
      className="w-32 text-right tabular-nums"
      value={shown(row)[column]}
      onChange={(e) => setEdits((all) => ({ ...all, [row.key]: { debit: "", credit: "", [column]: moneyText(e.target.value) } }))}
    />
  );

  return (
    <section aria-label="Opening balances">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Opening balances</h2>
          <p className="text-sm text-slate-600">What you had or were owed is a debit; what you owed, and your capital, is a credit.</p>
        </div>
        <AccountPicker
          label="Add a customer or supplier"
          className="w-full sm:w-72"
          value={null}
          onChange={(a) => {
            if (a.kind !== "ledger" && !rows.some((r) => r.key === accountKey(a))) setAdded((all) => [...all, { kind: a.kind, id: a.id, key: accountKey(a), name: a.name, detail: a.kind === "customer" ? "Customer" : "Supplier", saved: 0 }]);
          }}
        />
      </div>
      <div className="table-card">
        <table className="table-quiet">
          <thead>
            <tr>
              <th>Account</th>
              <th className="max-sm:hidden">Group</th>
              <th className="text-right">Debit</th>
              <th className="text-right">Credit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td className="min-w-32">{row.name}</td>
                <td className="text-slate-600 max-sm:hidden">{row.detail}</td>
                <td className="text-right">{input(row, "debit")}</td>
                <td className="text-right">{input(row, "credit")}</td>
              </tr>
            ))}
            <tr>
              <td>Opening stock</td>
              <td className="text-slate-600 max-sm:hidden">From the stock records</td>
              <td className="px-3 text-right tabular-nums">{formatMoney(setup.openingStockPaise)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium" role="status">
          {difference ? <span className="text-status-warning-fg">Debits and credits differ by {balance(difference)}. The balance sheet shows this as a difference in opening balances.</span> : "Debits and credits agree."}
        </p>
        <Button loading={form.busy} disabled={!changed.length} onClick={save}>
          Save opening balances
        </Button>
      </div>
      {form.error ? (
        <Notice tone="error" className="mt-2">
          {form.error}
        </Notice>
      ) : null}
    </section>
  );
}

/* ---------------------------------------------------------------- ledgers and groups */

function Chart({ setup, onChanged }: { setup: BooksSetup; onChanged: () => void }) {
  const { client } = useApp();
  const confirm = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState<Ledger | "new" | null>(null);
  const [grouping, setGrouping] = useState(false);

  const remove = async (ledger: Ledger) => {
    if (!(await confirm({ title: `Remove ${ledger.name}?`, message: "A ledger that has never been used can be removed.", confirmLabel: "Remove", tone: "danger" }))) return;
    try {
      await client.delete(`/api/accounts/ledgers/${ledger.id}`);
      toast.success("Ledger removed");
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <section aria-label="Ledgers">
      <div className="mb-2 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={() => setGrouping(true)}>
          <Plus size={14} /> New group
        </Button>
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus size={14} /> New ledger
        </Button>
      </div>
      <ReportTable<Ledger>
        title="Ledgers"
        noun="ledger"
        rows={setup.ledgers}
        rowKey={(l) => l.id}
        columns={[
          {
            key: "name",
            header: "Ledger",
            sort: (l) => l.name,
            cell: (l) => (
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{l.name}</span>
                {l.automatic ? <StatusBadge tone="info">Filled in by itself</StatusBadge> : null}
                {!l.isActive ? <StatusBadge tone="neutral">Switched off</StatusBadge> : null}
              </span>
            ),
          },
          { key: "group", header: "Group", sort: (l) => l.group, cell: (l) => l.group },
          { key: "nature", header: "Kind", from: "md", sort: (l) => l.nature, cell: (l) => l.nature[0]!.toUpperCase() + l.nature.slice(1) },
          {
            key: "actions",
            header: "",
            cell: (l) => (
              <span className="flex justify-end gap-1">
                <IconButton icon={<Pencil size={14} />} label={`Change ${l.name}`} size="sm" onClick={() => setEditing(l)} />
                {l.system ? null : <IconButton icon={<Trash2 size={14} />} label={`Remove ${l.name}`} size="sm" onClick={() => void remove(l)} />}
              </span>
            ),
          },
        ]}
      />
      {editing ? <LedgerDialog setup={setup} ledger={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={onChanged} /> : null}
      {grouping ? <GroupDialog setup={setup} onClose={() => setGrouping(false)} onSaved={onChanged} /> : null}
    </section>
  );
}

const groupOptions = (setup: BooksSetup) => setup.groups.map((g) => ({ value: g.id, label: g.name, description: g.nature }));

function LedgerDialog({ setup, ledger, onClose, onSaved }: { setup: BooksSetup; ledger: Ledger | null; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  const form = useSave();
  const [name, setName] = useState(ledger?.name ?? "");
  const [groupId, setGroupId] = useState(ledger?.groupId ?? "");
  const [isActive, setActive] = useState(ledger?.isActive ?? true);

  return (
    <FormDialog
      title={ledger ? "Change ledger" : "New ledger"}
      submit="Save ledger"
      busy={form.busy}
      error={form.error}
      disabled={name.trim().length < 2 || !groupId}
      onClose={onClose}
      onSubmit={() =>
        void form.save(async () => {
          const body = { name, groupId, isActive };
          if (ledger) await client.patch(`/api/accounts/ledgers/${ledger.id}`, body);
          else await client.post("/api/accounts/ledgers", body);
          onSaved();
          onClose();
        }, "Ledger saved")
      }
    >
      <Field label="Name" htmlFor="ledger-name" required error={form.fields.name}>
        <Input id="ledger-name" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Group" required error={form.fields.groupId} hint={ledger?.system ? "Used by the system, so its group stays" : undefined}>
        <Combobox aria-label="Group" value={groupId || null} options={groupOptions(setup)} disabled={ledger?.system} onChange={setGroupId} />
      </Field>
      {ledger && !ledger.system ? <Checkbox label="In use" checked={isActive} onChange={(e) => setActive(e.target.checked)} /> : null}
    </FormDialog>
  );
}

function GroupDialog({ setup, onClose, onSaved }: { setup: BooksSetup; onClose: () => void; onSaved: () => void }) {
  const { client } = useApp();
  const form = useSave();
  const [name, setName] = useState("");
  const [parentId, setParent] = useState("");

  return (
    <FormDialog
      title="New group"
      submit="Save group"
      busy={form.busy}
      error={form.error}
      disabled={name.trim().length < 2 || !parentId}
      onClose={onClose}
      onSubmit={() =>
        void form.save(async () => {
          await client.post("/api/accounts/groups", { name, parentId });
          onSaved();
          onClose();
        }, "Group saved")
      }
    >
      <Field label="Name" htmlFor="group-name" required error={form.fields.name}>
        <Input id="group-name" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Under" required error={form.fields.parentId}>
        <Combobox aria-label="Under which group" value={parentId || null} options={groupOptions(setup)} onChange={setParent} />
      </Field>
    </FormDialog>
  );
}
