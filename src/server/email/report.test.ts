import { describe, expect, it } from 'vitest';
import type { ActivityLine } from '../actual.js';
import { reportHtml, reportSubject, reportText } from './render.js';
import type { CustomReportData } from './custom-report.js';
import { budgetVerdict, buildReport, classify, reportMonths, type ReportInput } from './report.js';

// Made-up numbers throughout.
const line = (over: Partial<ActivityLine>): ActivityLine => ({
  accountId: 'chk',
  date: '2026-12-05',
  amount: -1_000,
  categoryId: 'cat-food',
  income: false,
  transfer: false,
  payee: 'Corner Market',
  ...over,
});

function input(over: Partial<ReportInput> = {}): ReportInput {
  return {
    today: '2026-12-10',
    generatedAt: new Date(2026, 11, 10, 9, 0),
    greetingName: 'Sam',
    budgetUrl: '',
    accounts: [
      { id: 'chk', name: 'Checking', offBudget: false, closed: false, balance: 500_000 },
      { id: 'ira', name: 'Retirement', offBudget: true, closed: false, balance: 1_000_000 },
      { id: 'loan-acct', name: 'Mortgage balance', offBudget: true, closed: false, balance: -20_000_000 },
      { id: 'old', name: 'Old checking', offBudget: false, closed: true, balance: 0 },
    ],
    activity: [],
    budget: { month: '2026-12', budgeted: 300_000, spent: 90_000 },
    holdings: { loans: [], assets: [] },
    watched: [],
    missingWatched: 0,
    ...over,
  };
}

describe('report months', () => {
  it('lists the three whole months before this one, then this one', () => {
    expect(reportMonths('2026-12-10')).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    expect(reportMonths('2027-02-01')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
});

describe('classify', () => {
  it('counts lines the way the budget does', () => {
    expect(classify(line({ amount: -2_500 }))).toEqual({ income: 0, spent: 2_500 });
    expect(classify(line({ amount: 800 }))).toEqual({ income: 0, spent: -800 }); // a refund lowers spending
    expect(classify(line({ amount: 400_000, income: true, categoryId: 'cat-pay' }))).toEqual({ income: 400_000, spent: 0 });
    // Between two on-budget accounts: no category, neither.
    expect(classify(line({ transfer: true, categoryId: null, amount: -50_000 }))).toEqual({ income: 0, spent: 0 });
    // To an off-budget loan account, with a category: spending.
    expect(classify(line({ transfer: true, categoryId: 'cat-mortgage', amount: -150_000 }))).toEqual({ income: 0, spent: 150_000 });
    // Uncategorized: by direction.
    expect(classify(line({ categoryId: null, amount: -700 }))).toEqual({ income: 0, spent: 700 });
    expect(classify(line({ categoryId: null, amount: 700 }))).toEqual({ income: 700, spent: 0 });
  });
});

describe('budget verdict', () => {
  it('compares spending with how much of the month is gone', () => {
    expect(budgetVerdict(30, 33, 100)).toBe('onTrack');
    expect(budgetVerdict(43, 33, 100)).toBe('onTrack');
    expect(budgetVerdict(44, 33, 100)).toBe('ahead');
    expect(budgetVerdict(101, 90, 100)).toBe('over');
    expect(budgetVerdict(0, 50, 0)).toBe('noBudget');
  });
});

describe('buildReport', () => {
  it('adds income and spending per month from on-budget accounts only', () => {
    const r = buildReport(
      input({
        activity: [
          line({ date: '2026-11-01', amount: 400_000, income: true, categoryId: 'cat-pay' }),
          line({ date: '2026-11-03', amount: -120_000 }),
          line({ date: '2026-12-02', amount: -30_000 }),
          line({ date: '2026-12-03', accountId: 'ira', amount: -99_999 }), // off budget: left out
          line({ date: '2026-12-04', accountId: 'old', amount: -5_000 }), // closed but on budget: counts
          line({ date: '2026-08-31', amount: -77_777 }), // before the window
        ],
      }),
    );
    expect(r.months).toEqual([
      { month: '2026-09', income: 0, spent: 0, saved: 0, soFar: false },
      { month: '2026-10', income: 0, spent: 0, saved: 0, soFar: false },
      { month: '2026-11', income: 400_000, spent: 120_000, saved: 280_000, soFar: false },
      { month: '2026-12', income: 0, spent: 35_000, saved: -35_000, soFar: true },
    ]);
    expect(r.accounts.map((a) => a.name)).toEqual(['Checking']);
    expect(r.accounts[0]!.lastActivity).toEqual({ date: '2026-12-02', payee: 'Corner Market' });
  });

  it('counts a loan or asset linked to an open Actual account only once in net worth', () => {
    const r = buildReport(
      input({
        holdings: {
          loans: [
            // Balance kept in Actual's "Mortgage balance" account: not subtracted again. Home value only in the tracker: added.
            { nickname: 'Mortgage', type: 'mortgage', owed: 20_000_000, nextPayment: null, balanceAccountId: 'loan-acct', asset: { name: 'House', value: 30_000_000, equity: 10_000_000, accountId: null }, error: null },
            // Only in the tracker: owed subtracted. Its car is valued from Retirement (pretend), already counted.
            { nickname: 'Car', type: 'auto', owed: 1_500_000, nextPayment: null, balanceAccountId: null, asset: { name: 'Car', value: 2_000_000, equity: 500_000, accountId: 'ira' }, error: null },
            // Linked to a closed account: Actual no longer counts it, so the tracker does.
            { nickname: 'Old loan', type: 'personal', owed: 100_000, nextPayment: null, balanceAccountId: 'old', asset: null, error: null },
            { nickname: 'Broken', type: 'personal', owed: 0, nextPayment: null, balanceAccountId: null, asset: null, error: 'bad setup' },
          ],
          assets: [{ name: 'Boat', value: 800_000, accountId: null }],
        },
      }),
    );
    expect(r.netWorth).toEqual({
      onBudget: 500_000,
      offBudget: 1_000_000 - 20_000_000,
      trackerAssets: 30_000_000 + 800_000,
      trackerLoans: 1_500_000 + 100_000,
      total: 500_000 + 1_000_000 - 20_000_000 + 30_800_000 - 1_600_000,
    });
    expect(r.notes.join(' ')).toMatch(/One loan has a problem/);
  });

  it("compares watched categories with the three months before, and says when one is gone", () => {
    const r = buildReport(
      input({
        watched: [{ id: 'cat-food', name: 'Dining out' }],
        missingWatched: 1,
        activity: [
          line({ date: '2026-09-10', amount: -3_000 }),
          line({ date: '2026-10-10', amount: -6_000 }),
          line({ date: '2026-12-01', amount: -4_000 }),
          line({ date: '2026-12-02', amount: 1_000 }), // refund
        ],
      }),
    );
    expect(r.watched).toEqual([{ name: 'Dining out', thisMonth: 3_000, average: 3_000 }]);
    expect(r.notes.join(' ')).toMatch(/watched category is no longer in the budget/);
  });

  it("works out the budget's pace for the month", () => {
    const r = buildReport(input());
    expect(r.budget).toEqual({ month: '2026-12', budgeted: 300_000, spent: 90_000, remaining: 210_000, percentSpent: 30, percentOfMonth: 32, verdict: 'onTrack' });
    expect(buildReport(input({ budget: null })).notes.join(' ')).toMatch(/budget couldn't be read/);
  });
});

describe('rendering', () => {
  it('escapes names from Actual and the tracker', () => {
    const r = buildReport(
      input({
        greetingName: 'Sam <b>',
        accounts: [{ id: 'chk', name: 'Checking <script>alert(1)</script>', offBudget: false, closed: false, balance: 100 }],
        activity: [line({ payee: 'Bob & "Sons" <img src=x>' })],
        watched: [{ id: 'cat-food', name: "Kids' <i>stuff</i>" }],
        holdings: { loans: [], assets: [{ name: '<b>Boat</b>', value: 1, accountId: null }] },
        budgetUrl: 'https://budget.example.com/?a=1&b="2"',
      }),
    );
    const html = reportHtml(r);
    expect(html).not.toMatch(/<script>|<img|<b>|<i>/);
    expect(html).toContain('Checking &lt;script&gt;');
    expect(html).toContain('Bob &amp; &quot;Sons&quot; &lt;img src=x&gt;');
    expect(html).toContain('Kids&#39; &lt;i&gt;stuff&lt;/i&gt;');
    expect(html).toContain('href="https://budget.example.com/?a=1&amp;b=&quot;2&quot;"');
    expect(html).toContain('Good morning, Sam &lt;b&gt;');
  });

  it('stays under the size where Gmail cuts an email off, with the most reports allowed', () => {
    const intervals = Array.from({ length: 36 }, (_, i) => ({ label: `Jan ’${i}`, value: 1_234_567 }));
    const report: CustomReportData = {
      id: 'r', name: 'A custom report with a long name', balanceType: 'Payment', groupBy: 'Category', interval: 'Monthly', overTime: true,
      rangeName: 'All time', start: '2024-01-01', end: '2026-12-31', filtered: true, dateFiltered: false, total: 44_444_412, intervals,
      lines: Array.from({ length: 30 }, (_, i) => ({ name: `Category number ${i}`, value: 1_481_480, perInterval: intervals.map(() => 41_152) })),
    };
    const html = reportHtml(buildReport(input({ customReports: Array.from({ length: 8 }, () => ({ ok: true as const, report })) })));
    expect(Buffer.byteLength(html)).toBeLessThan(102 * 1024);
    expect(html).toContain('23 more');
    expect(html).toContain('the latest 24 of 36 months');
  });

  it('has a dated subject and a plain-text copy', () => {
    const r = buildReport(input());
    expect(reportSubject(r)).toBe('Budget report: Thu, Dec 10');
    const text = reportText(r);
    expect(text).toContain('Checking: $5,000.00');
    expect(text).toContain('Net worth:');
    expect(text).toContain('30% spent, 32% of the month gone: On track');
  });
});
