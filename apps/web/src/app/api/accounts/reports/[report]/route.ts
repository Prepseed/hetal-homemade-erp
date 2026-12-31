import { ACCOUNT_REPORTS, type AccountReport } from "@hetal/core";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { accountAsked, balanceSheet, booksDay, booksRange, dayBook, partyDues, profitAndLoss, statement, trialBalance } from "@/server/services/accountsReports";

const REPORTS: Record<AccountReport, (query: Record<string, string>) => Promise<unknown>> = {
  daybook: (query) => {
    const { from, to } = booksRange(query);
    return dayBook(from, to);
  },
  statement: (query) => {
    const { from, to } = booksRange(query);
    return statement(accountAsked(query), from, to);
  },
  "trial-balance": (query) => trialBalance(booksDay(query)),
  "profit-loss": (query) => {
    const { from, to } = booksRange(query);
    return profitAndLoss(from, to);
  },
  "balance-sheet": (query) => balanceSheet(booksDay(query)),
  parties: (query) => partyDues(booksDay(query)),
};

export const GET = route(
  async ({ params, query }) => {
    const report = ACCOUNT_REPORTS.find((r) => r === params.report);
    if (!report) throw notFound("That report");
    return REPORTS[report](query);
  },
  { permission: "accounts" },
);
