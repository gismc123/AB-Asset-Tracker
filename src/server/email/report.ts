import { daysInMonth, parseISODate, type Cents, type ISODate } from '../../engine/index.js';
import type { ActivityLine, BudgetAccount, BudgetMonth, BudgetSource } from '../actual.js';
import type { LoanType } from '../db.js';
import { SourceUnavailable } from '../source-error.js';
import { computeReport, reportRange, unsupportedReason, type CustomReportResult } from './custom-report.js';

/**
 * The email report's numbers. `gatherReport` reads them (from Actual, and
 * from the tracker for loans and assets); `buildReport` does the math and
 * has no I/O, so it can be tested on its own. Nothing here writes anything.
 */

/** A loan as the report sees it. */
export interface LoanHolding {
  nickname: string;
  type: LoanType;
  owed: Cents;
  nextPayment: { dueDate: ISODate; total: Cents; daysUntil: number } | null;
  /** The Actual account that tracks this loan's balance, if one is linked. */
  balanceAccountId: string | null;
  asset: { name: string; value: Cents; equity: Cents; accountId: string | null } | null;
  /** Set when the loan's numbers couldn't be worked out. */
  error: string | null;
}

/** An asset that isn't tied to a loan (kept after the loan was paid off, say). */
export interface AssetHolding {
  name: string;
  value: Cents;
  accountId: string | null;
}

export interface Holdings {
  loans: LoanHolding[];
  assets: AssetHolding[];
}

export interface ReportInput {
  today: ISODate;
  generatedAt: Date;
  greetingName: string;
  budgetUrl: string;
  accounts: (BudgetAccount & { balance: Cents })[];
  /** Every transaction line from the first day of `months[0]` to today. */
  activity: ActivityLine[];
  /** This month's budget, or null when Actual couldn't give it. */
  budget: BudgetMonth | null;
  holdings: Holdings;
  /** Watched categories that are in the budget, in the order chosen. */
  watched: { id: string; name: string }[];
  /** Watched category ids no longer in the budget. */
  missingWatched: number;
  /** The picked custom reports from Actual, worked out, in the order chosen. */
  customReports?: CustomReportResult[];
  /** Picked custom reports that were deleted in Actual. */
  missingReports?: number;
}

export type BudgetVerdict = 'onTrack' | 'ahead' | 'over' | 'noBudget';

export interface ReportData {
  today: ISODate;
  generatedAt: string;
  greetingName: string;
  budgetUrl: string;
  /** Open on-budget accounts. */
  accounts: { name: string; balance: Cents; lastActivity: { date: ISODate; payee: string | null } | null }[];
  /** Open off-budget accounts (investments, loans and assets tracked in Actual). */
  offBudget: { name: string; balance: Cents }[];
  loans: (Omit<LoanHolding, 'balanceAccountId' | 'asset'> & { asset: { name: string; value: Cents; equity: Cents } | null })[];
  otherAssets: { name: string; value: Cents }[];
  netWorth: {
    onBudget: Cents;
    offBudget: Cents;
    /** Asset values from the tracker that no open Actual account already counts. */
    trackerAssets: Cents;
    /** What's owed on loans that no open Actual account already counts. Positive. */
    trackerLoans: Cents;
    total: Cents;
  };
  budget: {
    month: string;
    budgeted: Cents;
    spent: Cents;
    remaining: Cents;
    /** Share of the budget spent, 0-100+. */
    percentSpent: number;
    /** Share of the month gone, 0-100. */
    percentOfMonth: number;
    verdict: BudgetVerdict;
  } | null;
  /** The last three whole months, then this month so far. */
  months: { month: string; income: Cents; spent: Cents; saved: Cents; soFar: boolean }[];
  watched: { name: string; thisMonth: Cents; /** Average of the three whole months before. */ average: Cents }[];
  customReports: CustomReportResult[];
  notes: string[];
}

/** "Ahead of pace" when the share of the budget spent runs this many points ahead of the share of the month gone. */
const PACE_SLACK = 10;

const monthKey = (d: ISODate) => d.slice(0, 7);

/** `count` whole months before `today`'s month, then `today`'s month: `['2026-09', '2026-10', '2026-11', '2026-12']`. */
export function reportMonths(today: ISODate, count = 3): string[] {
  const { y, m } = parseISODate(today);
  const out: string[] = [];
  for (let i = count; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/**
 * Income and spending of one transaction line, the way Actual's budget sees
 * it: only on-budget accounts count, and a transfer between two on-budget
 * accounts (no category) is neither. A transfer to an off-budget account
 * carries a category in Actual, so a loan payment booked that way counts as
 * spending. An uncategorized line counts as income when money comes in and
 * as spending when it goes out.
 */
export function classify(line: ActivityLine): { income: Cents; spent: Cents } {
  if (line.transfer && !line.categoryId) return { income: 0, spent: 0 };
  if (line.income) return { income: line.amount, spent: 0 };
  if (line.categoryId) return { income: 0, spent: -line.amount };
  return line.amount > 0 ? { income: line.amount, spent: 0 } : { income: 0, spent: -line.amount };
}

export function budgetVerdict(percentSpent: number, percentOfMonth: number, budgeted: Cents): BudgetVerdict {
  if (budgeted <= 0) return 'noBudget';
  if (percentSpent > 100) return 'over';
  if (percentSpent > percentOfMonth + PACE_SLACK) return 'ahead';
  return 'onTrack';
}

export function buildReport(input: ReportInput): ReportData {
  const months = reportMonths(input.today);
  const thisMonth = months.at(-1)!;
  const open = input.accounts.filter((a) => !a.closed);
  const openIds = new Set(open.map((a) => a.id));
  const onBudgetIds = new Set(input.accounts.filter((a) => !a.offBudget).map((a) => a.id));
  const notes: string[] = [];

  // Income, spending and watched categories, per month.
  const byMonth = new Map(months.map((m) => [m, { income: 0, spent: 0 }]));
  const watchedIds = new Set(input.watched.map((w) => w.id));
  const watchedByMonth = new Map<string, Map<string, Cents>>();
  const lastActivity = new Map<string, { date: ISODate; payee: string | null }>();
  for (const line of input.activity) {
    const prev = lastActivity.get(line.accountId);
    if (!prev || line.date >= prev.date) lastActivity.set(line.accountId, { date: line.date, payee: line.payee });
    if (!onBudgetIds.has(line.accountId)) continue;
    const bucket = byMonth.get(monthKey(line.date));
    if (!bucket) continue;
    const { income, spent } = classify(line);
    bucket.income += income;
    bucket.spent += spent;
    if (line.categoryId && watchedIds.has(line.categoryId)) {
      const perCat = watchedByMonth.get(line.categoryId) ?? new Map<string, Cents>();
      perCat.set(monthKey(line.date), (perCat.get(monthKey(line.date)) ?? 0) - line.amount);
      watchedByMonth.set(line.categoryId, perCat);
    }
  }

  // Net worth: every open Actual account, plus what the tracker knows that
  // Actual doesn't. A loan or asset linked to an open Actual account is
  // already in that account's balance, so it isn't counted twice.
  const inActual = (id: string | null) => id !== null && openIds.has(id);
  let trackerAssets = 0;
  let trackerLoans = 0;
  for (const loan of input.holdings.loans) {
    if (loan.error) continue;
    if (!inActual(loan.balanceAccountId)) trackerLoans += loan.owed;
    if (loan.asset && !inActual(loan.asset.accountId)) trackerAssets += loan.asset.value;
  }
  for (const asset of input.holdings.assets) if (!inActual(asset.accountId)) trackerAssets += asset.value;
  const onBudget = open.filter((a) => !a.offBudget).reduce((s, a) => s + a.balance, 0);
  const offBudget = open.filter((a) => a.offBudget).reduce((s, a) => s + a.balance, 0);
  const errored = input.holdings.loans.filter((l) => l.error).length;
  if (errored) notes.push(`${errored === 1 ? 'One loan has' : `${errored} loans have`} a problem in the tracker and ${errored === 1 ? 'is' : 'are'} left out of net worth.`);

  let budget: ReportData['budget'] = null;
  if (input.budget) {
    const { d } = parseISODate(input.today);
    const { y, m } = parseISODate(`${thisMonth}-01`);
    const percentOfMonth = Math.round((d / daysInMonth(y, m)) * 100);
    const { budgeted, spent } = input.budget;
    const percentSpent = budgeted > 0 ? Math.round((spent / budgeted) * 100) : 0;
    budget = {
      month: thisMonth,
      budgeted,
      spent,
      remaining: budgeted - spent,
      percentSpent,
      percentOfMonth,
      verdict: budgetVerdict(percentSpent, percentOfMonth, budgeted),
    };
  } else {
    notes.push("This month's budget couldn't be read from Actual.");
  }
  if (input.missingWatched) {
    notes.push(`${input.missingWatched === 1 ? 'A watched category is' : `${input.missingWatched} watched categories are`} no longer in the budget. Pick again on the Email report screen.`);
  }

  if (input.missingReports) {
    notes.push(`${input.missingReports === 1 ? 'A report you picked is' : `${input.missingReports} reports you picked are`} no longer in Actual. Pick again on the Email report screen.`);
  }

  return {
    today: input.today,
    generatedAt: input.generatedAt.toISOString(),
    greetingName: input.greetingName,
    budgetUrl: input.budgetUrl,
    accounts: open
      .filter((a) => !a.offBudget)
      .map((a) => ({ name: a.name, balance: a.balance, lastActivity: lastActivity.get(a.id) ?? null })),
    offBudget: open.filter((a) => a.offBudget).map((a) => ({ name: a.name, balance: a.balance })),
    loans: input.holdings.loans.map(({ balanceAccountId: _b, asset, ...l }) => ({
      ...l,
      asset: asset ? { name: asset.name, value: asset.value, equity: asset.equity } : null,
    })),
    otherAssets: input.holdings.assets.map((a) => ({ name: a.name, value: a.value })),
    netWorth: { onBudget, offBudget, trackerAssets, trackerLoans, total: onBudget + offBudget + trackerAssets - trackerLoans },
    budget,
    months: months.map((m) => {
      const { income, spent } = byMonth.get(m)!;
      return { month: m, income, spent, saved: income - spent, soFar: m === thisMonth };
    }),
    watched: input.watched.map((w) => {
      const perMonth = watchedByMonth.get(w.id);
      const past = months.slice(0, -1).map((m) => perMonth?.get(m) ?? 0);
      return { name: w.name, thisMonth: perMonth?.get(thisMonth) ?? 0, average: Math.round(past.reduce((s, v) => s + v, 0) / past.length) };
    }),
    customReports: input.customReports ?? [],
    notes,
  };
}

export interface GatherDeps {
  source: BudgetSource;
  holdings(): Promise<Holdings>;
  today: ISODate;
  now?: Date;
  greetingName: string;
  budgetUrl: string;
  watchedCategories: readonly string[];
  customReports?: readonly string[];
}

/**
 * Work out the picked custom reports. One that can't be worked out says so
 * in its place, so it never shows wrong numbers or holds up the email.
 */
export async function gatherCustomReports(source: BudgetSource, ids: readonly string[], today: ISODate): Promise<{ reports: CustomReportResult[]; missing: number }> {
  if (!ids.length) return { reports: [], missing: 0 };
  const saved = new Map((await source.getCustomReports()).map((r) => [r.id, r]));
  const picked = ids.flatMap((id) => saved.get(id) ?? []);
  const lookups = picked.length ? await source.getReportLookups() : null;
  const reports: CustomReportResult[] = [];
  for (const def of picked) {
    const reason = unsupportedReason(def);
    if (reason) {
      reports.push({ ok: false, name: def.name, reason });
      continue;
    }
    try {
      const rows = await source.getReportRows(def, ...reportRange(def, lookups!, today));
      reports.push({ ok: true, report: computeReport(def, rows, lookups!, today) });
    } catch (e) {
      if (e instanceof SourceUnavailable) throw e;
      console.warn(`[asset-tracker] the email couldn't work out a report from Actual: ${(e as Error).message}`);
      reports.push({ ok: false, name: def.name, reason: 'something in it couldn’t be read from Actual' });
    }
  }
  return { reports, missing: ids.length - picked.length };
}

/** Read everything the report needs. Throws when Actual can't be reached (the report is mostly Actual's numbers). */
export async function gatherReport(deps: GatherDeps): Promise<ReportData> {
  const { source, today } = deps;
  const months = reportMonths(today);
  const accounts = await source.getAccounts();
  const withBalances: ReportInput['accounts'] = [];
  for (const a of accounts) {
    // Closed accounts don't show, but their transactions still count toward past months.
    withBalances.push({ ...a, balance: a.closed ? 0 : await source.getAccountBalance(a.id, today) });
  }
  const activity = await source.getActivity(`${months[0]}-01`, today);
  const budget = await source.getBudgetMonth(months.at(-1)!).catch(() => null);
  const groups = deps.watchedCategories.length ? await source.getCategories() : [];
  const names = new Map(groups.flatMap((g) => g.categories.map((c) => [c.id, c.name] as const)));
  const watched = deps.watchedCategories.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []));
  const custom = await gatherCustomReports(source, deps.customReports ?? [], today);
  return buildReport({
    today,
    generatedAt: deps.now ?? new Date(),
    greetingName: deps.greetingName,
    budgetUrl: deps.budgetUrl,
    accounts: withBalances,
    activity,
    budget,
    holdings: await deps.holdings(),
    watched,
    missingWatched: deps.watchedCategories.length - watched.length,
    customReports: custom.reports,
    missingReports: custom.missing,
  });
}
