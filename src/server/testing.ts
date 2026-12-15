import type { ISODate, LoanSetup } from '../engine/index.js';
import type { CustomReportDef, ReportLookups, ReportRow, ReportRows } from './email/custom-report.js';
import {
  SourceUnavailable,
  type ActivityLine,
  type BudgetAccount,
  type BudgetMonth,
  type BudgetSource,
  type BudgetTransaction,
  type CategoryGroup,
  type SourceStatus,
} from './actual.js';

/** Made-up sample loan used across the backend tests. Not real numbers. */
export const SAMPLE_SETUP: LoanSetup = {
  originalAmount: 32_000_000,
  annualRatePercent: 6.5,
  termYears: 30,
  openDate: '2025-02-14',
  firstPaymentDate: '2025-04-01',
  paymentDay: 1,
  piPaymentOverride: null,
  originalHomeValue: 35_500_000,
  pmiMonthly: 14_800,
  pmiStartDate: null,
  pmiRemovalRule: 'auto78Scheduled',
  escrowMonthly: 41_250,
  extraPrincipal: 0,
};

/** Made-up sample car loan: 60 months, no PMI or escrow. Not real numbers. */
export const AUTO_SETUP: LoanSetup = {
  originalAmount: 3_000_000,
  annualRatePercent: 6.9,
  termYears: 5,
  termMonths: 60,
  openDate: '2025-03-10',
  firstPaymentDate: '2025-04-10',
  paymentDay: 10,
  piPaymentOverride: null,
  originalHomeValue: 0,
  pmiMonthly: 0,
  pmiStartDate: null,
  pmiRemovalRule: 'auto78Scheduled',
  escrowMonthly: 0,
  extraPrincipal: 0,
  modules: { pmi: false, escrow: false },
};

/** Made-up sample student loan: 10 years, daily simple interest, no asset. Not real numbers. */
export const STUDENT_SETUP: LoanSetup = {
  ...AUTO_SETUP,
  originalAmount: 2_700_000,
  annualRatePercent: 5.5,
  termYears: 10,
  termMonths: 120,
  openDate: '2025-01-15',
  firstPaymentDate: '2025-02-15',
  paymentDay: 15,
  interestMethod: 'daily',
};

export const MORTGAGE_CATEGORY = 'cat-mortgage';
export const CAR_CATEGORY = 'cat-car';
export const STUDENT_CATEGORY = 'cat-student';

/** In-memory stand-in for Actual. */
export class FakeSource implements BudgetSource {
  transactions: (BudgetTransaction & { category: string })[] = [];
  /** Accounts and their transactions (date, cents), for balances. */
  accounts: (BudgetAccount & { entries: { date: ISODate; amount: number }[] })[] = [];
  /** Set to make every account read fail as if Actual were down. */
  down = false;
  /** How many times balances were read, to check nothing is read without a link. */
  balanceReads = 0;
  /** Transaction lines for the email report. */
  activity: ActivityLine[] = [];
  /** Budget months for the email report, by `YYYY-MM`. A missing month fails like Actual would. */
  budgetMonths: Record<string, Omit<BudgetMonth, 'month'>> = {};

  /** Custom reports saved in Actual, and the rows Actual would return for each, by report id. A missing id fails. */
  customReports: CustomReportDef[] = [];
  reportRows: Record<string, ReportRows> = {};

  async getCustomReports(): Promise<CustomReportDef[]> {
    if (this.down) throw new SourceUnavailable('Could not load the budget from Actual: network-failure');
    return this.customReports;
  }

  async getReportLookups(): Promise<ReportLookups> {
    return {
      groups: await this.getCategories(),
      payees: [],
      accounts: this.accounts.map((a) => ({ id: a.id, name: a.name })),
      earliest: '2025-01-01',
      latest: '2026-12-10',
      firstDayOfWeek: 0,
    };
  }

  async getReportRows(report: CustomReportDef): Promise<ReportRows> {
    const rows = this.reportRows[report.id];
    if (!rows) throw new Error('no such column');
    return rows;
  }

  status(): SourceStatus {
    return { connected: true, lastSync: '2025-01-01T00:00:00.000Z', error: null };
  }

  async checkConnection(): Promise<void> {}

  async getCategories(): Promise<CategoryGroup[]> {
    return [
      {
        id: 'grp-housing',
        name: 'Housing',
        categories: [
          { id: MORTGAGE_CATEGORY, name: 'Mortgage' },
          { id: 'cat-utilities', name: 'Utilities' },
        ],
      },
      { id: 'grp-transport', name: 'Transportation', categories: [{ id: CAR_CATEGORY, name: 'Car payment' }] },
      { id: 'grp-debt', name: 'Debt', categories: [{ id: STUDENT_CATEGORY, name: 'Student loan' }] },
    ];
  }

  async getTransactionsInCategory(categoryId: string, start: ISODate, end: ISODate) {
    return this.transactions
      .filter((t) => t.category === categoryId && t.date >= start && t.date <= end)
      .map(({ category: _c, ...t }) => t);
  }

  async getAccounts(): Promise<BudgetAccount[]> {
    if (this.down) throw new SourceUnavailable('Could not load the budget from Actual: network-failure');
    return this.accounts.map(({ entries: _e, ...a }) => a);
  }

  async getAccountBalance(accountId: string, asOf: ISODate) {
    if (this.down) throw new SourceUnavailable('Could not load the budget from Actual: network-failure');
    this.balanceReads++;
    const account = this.accounts.find((a) => a.id === accountId);
    return (account?.entries ?? []).filter((e) => e.date <= asOf).reduce((sum, e) => sum + e.amount, 0);
  }

  async getActivity(start: ISODate, end: ISODate): Promise<ActivityLine[]> {
    if (this.down) throw new SourceUnavailable('Could not load the budget from Actual: network-failure');
    return this.activity.filter((l) => l.date >= start && l.date <= end);
  }

  async getBudgetMonth(month: string): Promise<BudgetMonth> {
    const m = this.budgetMonths[month];
    if (!m) throw new Error(`No budget for ${month}`);
    return { month, ...m };
  }

  /** An account whose balance is the sum of `entries`. */
  addAccount(id: string, name: string, entries: { date: ISODate; amount: number }[], offBudget = true) {
    this.accounts.push({ id, name, offBudget, closed: false, entries });
  }

  add(id: string, date: ISODate, amount: number, category = MORTGAGE_CATEGORY) {
    this.transactions.push({ id, date, amount, category, payee: 'Sample Mortgage Servicer', account: 'Checking', notes: null, isSplitPart: false });
  }
}

/** A made-up custom report: this month's payments by category. */
export const sampleReport = (over: Partial<CustomReportDef> = {}): CustomReportDef => ({
  id: 'rep',
  name: 'Sample report',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  isDateStatic: false,
  dateRange: 'This month',
  mode: 'total',
  groupBy: 'Category',
  sortBy: 'desc',
  interval: 'Monthly',
  balanceType: 'Payment',
  showEmpty: false,
  showOffBudget: false,
  showHiddenCategories: false,
  showUncategorized: true,
  trimIntervals: false,
  includeCurrentInterval: true,
  conditions: [],
  conditionsOp: 'and',
  ...over,
});

/** A made-up summed row, as Actual's query returns it. */
export const sampleRow = (over: Partial<ReportRow> = {}): ReportRow => ({
  date: '2026-12',
  category: null,
  categoryHidden: false,
  categoryGroup: null,
  categoryGroupHidden: false,
  account: 'chk',
  accountOffBudget: false,
  payee: null,
  transferAccount: null,
  amount: 0,
  ...over,
});
