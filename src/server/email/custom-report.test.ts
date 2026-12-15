import { describe, expect, it } from 'vitest';
import { sampleReport, sampleRow } from '../testing.js';
import { computeReport, reportIntervals, reportRange, unsupportedReason, type ReportLookups, type ReportRow } from './custom-report.js';
import { topLines } from './render.js';

// Made-up numbers. The rules come from Actual's own report code (v26.12.0).
const TODAY = '2026-12-14'; // a Monday
const look: ReportLookups = {
  groups: [
    { id: 'g-food', name: 'Food', categories: [{ id: 'c-groc', name: 'Groceries' }, { id: 'c-dine', name: 'Dining out' }] },
    { id: 'g-home', name: 'Home', categories: [{ id: 'c-rent', name: 'Rent' }] },
    { id: 'g-inc', name: 'Income', categories: [{ id: 'c-pay', name: 'Pay' }] },
  ],
  payees: [{ id: 'p-mkt', name: 'Corner Market' }, { id: 'p-cafe', name: 'Cafe' }],
  accounts: [{ id: 'chk', name: 'Checking' }, { id: 'ira', name: 'Retirement' }],
  earliest: '2026-02-10',
  latest: '2026-12-20',
  firstDayOfWeek: 0,
};
const groc = (o: Partial<ReportRow>) => sampleRow({ category: 'c-groc', categoryGroup: 'g-food', payee: 'p-mkt', ...o });
const dine = (o: Partial<ReportRow>) => sampleRow({ category: 'c-dine', categoryGroup: 'g-food', payee: 'p-cafe', ...o });
const lines = (r: ReturnType<typeof computeReport>) => r.lines.map((l) => [l.name, l.value]);

describe('report dates', () => {
  const range = (dateRange: string, includeCurrentInterval = true, today = TODAY, over = look) => reportRange(sampleReport({ dateRange, includeCurrentInterval }), over, today);

  it('follows Actual’s live ranges', () => {
    expect(range('This month')).toEqual(['2026-12-01', '2026-12-31']);
    expect(range('Last month')).toEqual(['2026-11-01', '2026-12-31']);
    expect(range('Last month', false)).toEqual(['2026-11-01', '2026-11-30']);
    expect(range('Last 3 months')).toEqual(['2026-09-01', '2026-12-31']);
    expect(range('Last 12 months', false)).toEqual(['2025-12-01', '2026-11-30']);
    expect(range('This week')).toEqual(['2026-12-13', '2026-12-19']);
    expect(range('Last week', false)).toEqual(['2026-12-06', '2026-12-12']);
    expect(range('This week', true, TODAY, { ...look, firstDayOfWeek: 1 })).toEqual(['2026-12-14', '2026-12-20']);
    expect(range('Last 30 days')).toEqual(['2026-11-15', '2026-12-14']);
    expect(range('Current quarter')).toEqual(['2026-10-01', '2026-12-31']);
    expect(range('Previous quarter', true, '2027-01-05')).toEqual(['2026-10-01', '2026-12-31']);
    expect(range('All time')).toEqual(['2026-02-10', '2026-12-20']);
  });

  it('starts no earlier than the first transaction where Actual does', () => {
    expect(range('Year to date')).toEqual(['2026-02-10', '2026-12-14']);
    expect(range('Prior year to date', true, '2028-02-29')).toEqual(['2027-01-01', '2027-02-28']);
    expect(range('Last year', true, '2028-02-29')).toEqual(['2027-01-01', '2027-12-31']);
  });

  it('keeps fixed dates, and copes with an empty budget', () => {
    expect(reportRange(sampleReport({ isDateStatic: true, startDate: '2026-03-10', endDate: '2026-04-05' }), look, TODAY)).toEqual(['2026-03-10', '2026-04-05']);
    expect(range('All time', true, TODAY, { ...look, earliest: null, latest: null })).toEqual([TODAY, TODAY]);
  });

  it('lists every interval', () => {
    expect(reportIntervals('Monthly', '2025-11-20', '2026-02-01', 0)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(reportIntervals('Weekly', '2026-12-01', '2026-12-14', 0)).toEqual(['2026-11-29', '2026-12-06', '2026-12-13']);
    expect(reportIntervals('Daily', '2026-12-30', '2027-01-01', 0)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
    expect(reportIntervals('Yearly', '2025-11-20', '2026-02-01', 0)).toEqual(['2025', '2026']);
    expect(reportIntervals('Quarterly', '2025-11-20', '2026-04-01', 0)).toEqual(['2025-10', '2026-01', '2026-04']);
  });
});

describe('report numbers', () => {
  it('adds payments up by category, biggest first, as positive amounts', () => {
    const r = computeReport(
      sampleReport({ dateRange: 'Last month' }),
      { assets: [groc({ amount: 500 })], debts: [groc({ date: '2026-11', amount: -3_000 }), groc({ amount: -1_000 }), dine({ amount: -6_000 })] },
      look,
      TODAY,
    );
    expect(lines(r)).toEqual([['Dining out', 6_000], ['Groceries', 4_000]]); // the refund isn't a payment
    expect(r.total).toBe(10_000);
    expect(r.intervals).toEqual([{ label: 'Nov ’26', value: 3_000 }, { label: 'Dec ’26', value: 7_000 }]);
    expect(r.lines[1]!.perInterval).toEqual([3_000, 1_000]);
  });

  it('nets money in and out', () => {
    const rows = { assets: [groc({ amount: 1_000 }), dine({ amount: 9_000 })], debts: [groc({ amount: -1_000 }), dine({ amount: -2_000 })] };
    expect(lines(computeReport(sampleReport({ balanceType: 'Net' }), rows, look, TODAY))).toEqual([['Dining out', 7_000], ['Groceries', 0]]);
    expect(lines(computeReport(sampleReport({ balanceType: 'Net Deposit' }), rows, look, TODAY))).toEqual([['Dining out', 7_000]]);
    const payment = computeReport(sampleReport({ balanceType: 'Net Payment' }), rows, look, TODAY);
    expect([payment.lines, payment.total]).toEqual([[], 0]);
  });

  it('puts uncategorized, transfers and off-budget amounts on their own lines, when shown', () => {
    const debts = [
      groc({ amount: -100 }),
      sampleRow({ amount: -200 }),
      sampleRow({ amount: -300, transferAccount: 'sav' }),
      groc({ amount: -400, account: 'ira', accountOffBudget: true }),
      groc({ amount: -500, categoryHidden: true }),
    ];
    const run = (o: object) => lines(computeReport(sampleReport(o), { assets: [], debts }, look, TODAY));
    expect(run({})).toEqual([['Transfers', 300], ['Uncategorized', 200], ['Groceries', 100]]);
    expect(run({ showUncategorized: false })).toEqual([['Groceries', 100]]);
    expect(run({ showOffBudget: true, showHiddenCategories: true })).toEqual([['Groceries', 600], ['Off budget', 400], ['Transfers', 300], ['Uncategorized', 200]]);
    expect(run({ groupBy: 'Group', showOffBudget: true })).toEqual([['Uncategorized & Off budget', 900], ['Food', 100]]);
  });

  it('splits by payee, account, group with categories, and interval', () => {
    const debts = [groc({ amount: -100 }), dine({ amount: -300 }), sampleRow({ amount: -50 })];
    const run = (groupBy: string) => computeReport(sampleReport({ groupBy }), { assets: [], debts }, look, TODAY);
    // No payee: Actual leaves it out of the total as well.
    expect([lines(run('Payee')), run('Payee').total]).toEqual([[['Cafe', 300], ['Corner Market', 100]], 400]);
    expect(lines(run('Account'))).toEqual([['Checking', 450]]);
    expect(run('CategoryGroup').lines[0]).toMatchObject({ name: 'Food', value: 400, children: [{ name: 'Dining out', value: 300 }, { name: 'Groceries', value: 100 }] });
    expect(lines(run('Interval'))).toEqual([['Dec ’26', 450]]);
  });

  it('puts days in weeks, and trims empty intervals only when asked', () => {
    const debts = [groc({ date: '2026-11-18', amount: -100 }), groc({ date: '2026-11-21', amount: -50 })];
    const run = (trimIntervals: boolean) => computeReport(sampleReport({ interval: 'Weekly', dateRange: 'Last 30 days', trimIntervals }), { assets: [], debts }, look, TODAY);
    expect(run(false).intervals).toHaveLength(5);
    expect(run(true).intervals).toEqual([{ label: 'Nov 15', value: 150 }]);
    expect(run(true).lines[0]!.perInterval).toEqual([150]);
  });

  it('keeps empty lines and other sort orders when the report does', () => {
    const debts = [dine({ amount: -300 }), groc({ amount: -100 })];
    const run = (o: object) => lines(computeReport(sampleReport({ groupBy: 'Payee', ...o }), { assets: [], debts }, { ...look, payees: [...look.payees, { id: 'p-x', name: 'Aardvark' }] }, TODAY));
    expect(run({ showEmpty: true, sortBy: 'name' })).toEqual([['Aardvark', 0], ['Cafe', 300], ['Corner Market', 100]]);
    expect(run({ sortBy: 'asc' })).toEqual([['Corner Market', 100], ['Cafe', 300]]);
  });

  it('adds months up into quarters', () => {
    const debts = [groc({ date: '2026-10', amount: -100 }), groc({ date: '2026-11', amount: -50 }), groc({ date: '2026-09', amount: -7 })];
    const r = computeReport(sampleReport({ interval: 'Quarterly', dateRange: 'Last 3 months' }), { assets: [], debts }, look, TODAY);
    expect(r.intervals).toEqual([{ label: 'Q3 ’26', value: 7 }, { label: 'Q4 ’26', value: 150 }]);
  });

  it('shows empty categories only when the filters allow them', () => {
    const run = (conditions: object[], o: object = {}) => lines(computeReport(sampleReport({ showEmpty: true, conditions, ...o }), { assets: [], debts: [] }, look, TODAY)).map(([n]) => n);
    expect(run([{ field: 'category', op: 'oneOf', value: ['c-groc', 'c-rent'] }])).toEqual(['Groceries', 'Rent']);
    expect(run([{ field: 'category_group', op: 'is', value: 'g-food' }], { groupBy: 'Group' })).toEqual(['Food']);
    expect(run([{ field: 'category', op: 'contains', value: 'DÍN' }])).toEqual(['Dining out']);
    // With "or", the payee filter can match any category.
    expect(run([{ field: 'category', op: 'is', value: 'c-groc' }, { field: 'payee', op: 'is', value: 'p-cafe' }], { conditionsOp: 'or' })).toHaveLength(6);
    expect(run([], { showUncategorized: false })).toEqual(['Groceries', 'Dining out', 'Rent', 'Pay']);
  });

  it('refuses what it can’t work out', () => {
    expect(unsupportedReason(sampleReport())).toBeNull();
    for (const over of [{ balanceType: 'Budgeted' }, { groupBy: 'Tag' }, { interval: 'Hourly' }, { isDateStatic: true, startDate: '' }]) expect(unsupportedReason(sampleReport(over))).not.toBeNull();
  });
});

describe('top lines', () => {
  it('keeps the biggest in the report’s order and adds up the rest', () => {
    const l = (name: string, value: number) => ({ name, value, perInterval: [value, 1] });
    const { top, rest } = topLines([l('a', 1), l('b', 50), l('c', 2), l('d', -90)], 3);
    expect(top.map((t) => t.name)).toEqual(['b', 'd']);
    expect(rest).toEqual({ count: 2, value: 3, perInterval: [3, 2] });
    expect(topLines([l('a', 1)], 3).rest).toBeNull();
  });
});
