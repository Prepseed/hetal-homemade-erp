/** What the Accounts screens share: choosing an account, writing a balance, and the periods books are read by. */
import { useState } from "react";
import { accountKey, financialYearOf, formatDay, formatMoney, todayIso, type AccountOption, type AccountRef } from "@hetal/core";
import { Combobox, Picker, type ComboboxOption, type DateRangePreset } from "@hetal/ui";
import { useApp, useRemembered } from "../../context";

/** An account with what it is called, as a screen holds the one chosen. */
export interface Chosen extends AccountRef {
  name: string;
  detail: string;
}

export const optionOf = (a: Chosen): ComboboxOption<Chosen> => ({ value: accountKey(a), label: a.name, description: a.detail, data: a });

/** A ledger, a customer or a supplier. Type a few letters and press Enter; `money` keeps to cash and bank. */
export function AccountPicker({ value, onChange, money, label, autoFocus, invalid, className }: { value: Chosen | null; onChange: (account: Chosen) => void; money?: boolean; label: string; autoFocus?: boolean; invalid?: boolean; className?: string }) {
  const { client } = useApp();
  return (
    <Combobox<Chosen>
      mode="type"
      aria-label={label}
      placeholder={money ? "Cash or bank" : "Ledger, customer or supplier"}
      className={className}
      autoFocus={autoFocus}
      invalid={invalid}
      value={value ? accountKey(value) : null}
      selectedOption={value ? optionOf(value) : undefined}
      loadOptions={async (search) => (await client.get<AccountOption[]>("/api/accounts/parties", { search, money: money ? 1 : undefined })).map(optionOf)}
      onChange={(_, option) => onChange(option.data!)}
    />
  );
}

/** A balance with the side it is on: "₹1,250.00 Dr". */
export const balance = (paise: number) => (paise ? `${formatMoney(Math.abs(paise))} ${paise > 0 ? "Dr" : "Cr"}` : formatMoney(0));

/** A column of debits or credits: nothing is left empty rather than written as zero. */
export const amount = (paise: number) => (paise ? formatMoney(paise) : "");

export const day = (date: string) => <span className="whitespace-nowrap">{formatDay(date)}</span>;

const year = (from: number) => ({ from: `${from}-04-01`, to: `${from + 1}-03-31` });

const month = (date: string, back: number) => {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m - back, 0)).toISOString().slice(0, 10);
  return { from: first, to: back ? last : date };
};

const PRESETS: DateRangePreset[] = [
  { label: "Today", range: (today) => ({ from: today, to: today }) },
  { label: "This month", range: (today) => month(today, 0) },
  { label: "Last month", range: (today) => month(today, 1) },
  { label: "This financial year", range: (today) => ({ from: year(financialYearOf(today)).from, to: today }) },
  { label: "Last financial year", range: (today) => year(financialYearOf(today) - 1) },
];

export interface Period {
  from: string;
  to: string;
  setRange(from: string, to: string): void;
}

/** The period of a report, remembered while the app is open. Books are read by the financial year unless told otherwise. */
export function usePeriod(key: string, initial: "today" | "month" | "year"): Period {
  const today = todayIso();
  const start = initial === "today" ? today : initial === "month" ? month(today, 0).from : year(financialYearOf(today)).from;
  const [from, setFrom] = useRemembered(`${key}-from`, start);
  const [to, setTo] = useRemembered(`${key}-to`, today);
  return {
    from,
    to,
    setRange(nextFrom, nextTo) {
      setFrom(nextFrom);
      setTo(nextTo);
    },
  };
}

export function PeriodPicker({ period }: { period: Period }) {
  return <Picker range aria-label="Period" className="w-full sm:w-72" presets={PRESETS} clearable={false} from={period.from} to={period.to} onChange={({ from, to }) => from && to && period.setRange(from, to)} />;
}

/** The day a balance is wanted "as on". */
export function useAsOn(): [string, (date: string) => void] {
  return useState(todayIso);
}

export function AsOnPicker({ on, onChange }: { on: string; onChange: (date: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm font-medium text-slate-600 max-sm:w-full">
      As on
      <Picker aria-label="As on" className="min-w-0 flex-1 sm:w-44 sm:flex-none" clearable={false} value={on} onChange={(next) => next && onChange(next)} />
    </label>
  );
}
