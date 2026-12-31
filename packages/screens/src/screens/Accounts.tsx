/** The books of account: what happened said in plain words, the books read back, and vouchers for an accountant. */
import { useState } from "react";
import type { BooksSetup } from "@hetal/core";
import { Tabs } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { Everyday } from "../parts/accounts/Everyday";
import { Setup } from "../parts/accounts/Setup";
import { BalanceSheetReport, DayBookReport, DuesReport, LedgerReport, MoneyBook, ProfitLossReport, TrialBalanceReport } from "../parts/accounts/Statements";
import { Vouchers } from "../parts/accounts/Vouchers";
import type { Chosen } from "../parts/accounts/common";
import { LoadError, Loading, Page } from "../parts/shared";

// Day to day first; what an accountant wants comes after.
const TABS = [
  { key: "everyday", label: "Everyday" },
  { key: "daybook", label: "Day book" },
  { key: "ledger", label: "Ledger" },
  { key: "cash", label: "Cash book" },
  { key: "bank", label: "Bank book" },
  { key: "trial", label: "Trial balance" },
  { key: "profit", label: "Profit and loss" },
  { key: "balance", label: "Balance sheet" },
  { key: "dues", label: "Receivable and payable" },
  { key: "vouchers", label: "Vouchers (accountant)" },
  { key: "setup", label: "Set-up" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export function AccountsScreen() {
  const { client } = useApp();
  const [tab, setTab] = useRemembered<Tab>("accounts-tab", "everyday");
  /** Kept here, so that a click on any account in any statement opens its ledger. */
  const [ledger, setLedger] = useState<Chosen | null>(null);
  const setup = useQuery(() => client.get<BooksSetup>("/api/accounts"), [], ["accounts", "stock"]);

  const open = (account: Chosen) => {
    setLedger(account);
    setTab("ledger");
  };

  return (
    <Page wide title="Accounts" description="Sales, payments and purchases enter the books by themselves. Say what else happened and it is entered for you.">
      <Tabs label="Accounts" className="mb-3" value={tab} onChange={(next) => setTab(next as Tab)} tabs={TABS.map((t) => ({ ...t }))} />
      {setup.error ? <LoadError message={setup.error} onRetry={setup.reload} /> : null}
      {!setup.data ? (
        setup.error ? null : <Loading />
      ) : (
        <>
          {tab === "everyday" ? <Everyday business={setup.data.business} /> : null}
          {tab === "vouchers" ? <Vouchers setup={setup.data} /> : null}
          {tab === "daybook" ? <DayBookReport business={setup.data.business} /> : null}
          {tab === "ledger" ? <LedgerReport business={setup.data.business} account={ledger} onChoose={setLedger} /> : null}
          {tab === "cash" ? <MoneyBook key="cash" setup={setup.data} money="cash" /> : null}
          {tab === "bank" ? <MoneyBook key="bank" setup={setup.data} money="bank" /> : null}
          {tab === "trial" ? <TrialBalanceReport onOpen={open} /> : null}
          {tab === "profit" ? <ProfitLossReport onOpen={open} /> : null}
          {tab === "balance" ? <BalanceSheetReport onOpen={open} /> : null}
          {tab === "dues" ? <DuesReport onOpen={open} /> : null}
          {tab === "setup" ? <Setup setup={setup.data} onChanged={setup.reload} /> : null}
        </>
      )}
    </Page>
  );
}
