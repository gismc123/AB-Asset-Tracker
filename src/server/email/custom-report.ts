import { addDays, addYears, type Cents, type ISODate } from '../../engine/index.js';

/**
 * Custom reports saved in Actual, worked out for the email.
 *
 * Actual stores only a report's definition; its web app does the math. This
 * file follows that math (desktop-client's custom-spreadsheet,
 * grouped-spreadsheet, reportCategoryLists, recalculate, filterHiddenItems,
 * sortData, trimIntervals and getLiveRange, checked against v26.12.0), so the totals match the Reports
 * page. Everything here is pure: the reads are in actual.ts.
 */

/** A saved report's definition, as Actual stores it. */
export interface CustomReportDef {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isDateStatic: boolean;
  dateRange: string;
  mode: string;
  groupBy: string;
  sortBy: string;
  interval: string;
  balanceType: string;
  showEmpty: boolean;
  showOffBudget: boolean;
  showHiddenCategories: boolean;
  showUncategorized: boolean;
  trimIntervals: boolean;
  includeCurrentInterval: boolean;
  /** Actual's own filter conditions, handed back to Actual to turn into a query. */
  conditions: { field?: string; op?: string; value?: unknown; customName?: string }[];
  conditionsOp: 'and' | 'or';
}

/** Amounts summed by Actual per date bucket, account, payee and category. */
export interface ReportRow {
  /** `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, depending on the interval. */
  date: string;
  category: string | null;
  categoryHidden: boolean | null;
  categoryGroup: string | null;
  categoryGroupHidden: boolean | null;
  account: string | null;
  accountOffBudget: boolean | null;
  payee: string | null;
  transferAccount: string | null;
  amount: Cents;
}

/** Money in and money out, summed separately, the way Actual queries them. */
export interface ReportRows {
  assets: ReportRow[];
  debts: ReportRow[];
}

/** The names and settings every report needs. */
export interface ReportLookups {
  /** In budget order, income groups last, hidden ones included. */
  groups: { id: string; name: string; hidden?: boolean; categories: { id: string; name: string; hidden?: boolean }[] }[];
  payees: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
  /** Dates of the first and last transaction; null in an empty budget. */
  earliest: ISODate | null;
  latest: ISODate | null;
  /** 0 = Sunday. */
  firstDayOfWeek: number;
}

export interface ReportLine {
  name: string;
  value: Cents;
  /** One value per entry of the report's `intervals`. */
  perInterval: Cents[];
  children?: ReportLine[];
}

export interface CustomReportData {
  id: string;
  name: string;
  balanceType: string;
  groupBy: string;
  interval: string;
  /** Actual's "time" mode: a column per interval instead of only totals. */
  overTime: boolean;
  /** Such as "Last 6 months"; null for fixed dates. */
  rangeName: string | null;
  start: ISODate;
  end: ISODate;
  filtered: boolean;
  /** The report has a date filter of its own, so an average over all its intervals would mislead. */
  dateFiltered: boolean;
  /** Payments are positive here (Actual shows them as negative numbers). */
  total: Cents;
  intervals: { label: string; value: Cents }[];
  lines: ReportLine[];
}

/** A picked report: its numbers, or why there are none. */
export type CustomReportResult = { ok: true; report: CustomReportData } | { ok: false; name: string; reason: string };

type Metric = 'totalDebts' | 'totalAssets' | 'totalTotals' | 'netDebts' | 'netAssets';

const METRICS: Record<string, Metric> = {
  Payment: 'totalDebts',
  Deposit: 'totalAssets',
  Net: 'totalTotals',
  'Net Payment': 'netDebts',
  'Net Deposit': 'netAssets',
};
const GROUPINGS = ['Category', 'Group', 'CategoryGroup', 'Payee', 'Account', 'Interval'];
const INTERVALS = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'];

/** Why this report can't be in the email, or null when it can. */
export function unsupportedReason(def: CustomReportDef): string | null {
  if (def.balanceType === 'Budgeted') return 'it shows budgeted amounts, which the email can’t work out yet';
  if (def.groupBy === 'Tag') return 'it is split by tag, which the email can’t work out yet';
  if (!GROUPINGS.includes(def.groupBy)) return `it is split by “${def.groupBy}”, which the email doesn’t know`;
  if (!INTERVALS.includes(def.interval)) return `its interval is “${def.interval}”, which the email doesn’t know`;
  if (def.isDateStatic && !(isDay(def.startDate) && isDay(def.endDate))) return 'its saved dates can’t be read';
  return null;
}

// --- dates ------------------------------------------------------------------------------

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}(-\d{2})?$/.test(v);
const monthOf = (d: string) => d.slice(0, 7);

function addMonths(month: string, n: number): string {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
}
/** A quarter is named by its first month. */
const quarterOf = (d: string) => addMonths(monthOf(d), -((Number(d.slice(5, 7)) - 1) % 3));
const firstDay = (month: string): ISODate => `${month}-01`;
const lastDay = (month: string): ISODate => addDays(firstDay(addMonths(month, 1)), -1);
const fullDay = (d: string): ISODate => (d.length === 7 ? `${d}-01` : d);

export function weekStart(date: ISODate, firstDayOfWeek: number): ISODate {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((weekday - firstDayOfWeek + 7) % 7));
}

/** The dates a report covers today: its saved ones, or its live range worked out as Actual does. */
export function reportRange(def: CustomReportDef, look: ReportLookups, today: ISODate): [string, string] {
  if (def.isDateStatic) return [def.startDate, def.endDate];
  const earliest = look.earliest ?? today;
  const latest = look.latest ?? today;
  const month = monthOf(today);
  const year = today.slice(0, 4);
  const lastYear = String(Number(year) - 1);
  const notBefore = (start: string, end: string): [string, string] => [start < earliest ? earliest : start, end];
  // "Last 3 months" with the current one included is this month and the three before it.
  const back = (n: number, unit: 'month' | 'week'): [string, string] => {
    const isThis = def.dateRange === 'This month' || def.dateRange === 'This week';
    const forward = isThis ? n : n - (def.includeCurrentInterval ? 0 : 1);
    if (unit === 'month') {
      const start = addMonths(month, -n);
      return [firstDay(start), lastDay(addMonths(start, forward))];
    }
    const start = addDays(weekStart(today, look.firstDayOfWeek), -7 * n);
    return [start, addDays(start, 7 * forward + 6)];
  };
  switch (def.dateRange) {
    case 'This week':
      return back(0, 'week');
    case 'Last week':
      return back(1, 'week');
    case 'This month':
      return back(0, 'month');
    case 'Last month':
      return back(1, 'month');
    case 'Last 3 months':
      return back(3, 'month');
    case 'Last 6 months':
      return back(6, 'month');
    case 'Last 12 months':
      return back(12, 'month');
    case 'Last 30 days':
      return notBefore(addDays(today, -29), today);
    case 'Current quarter':
      return notBefore(firstDay(quarterOf(month)), lastDay(addMonths(quarterOf(month), 2)));
    case 'Previous quarter': {
      const q = quarterOf(addMonths(month, -3));
      return notBefore(firstDay(q), lastDay(addMonths(q, 2)));
    }
    case 'Year to date':
      return notBefore(`${year}-01-01`, today);
    case 'Last year':
      return notBefore(`${lastYear}-01-01`, `${lastYear}-12-31`);
    case 'Prior year to date':
      return notBefore(`${lastYear}-01-01`, addYears(today, -1));
    default: // All time
      return [earliest, latest];
  }
}

/** Every bucket from `start` to `end`, named like Actual's query names them. Never empty. */
export function reportIntervals(interval: string, start: string, end: string, firstDayOfWeek: number): string[] {
  const walk = (from: string, to: string, next: (v: string) => string) => {
    const out = [from];
    for (let v = from; v < to; ) out.push((v = next(v)));
    return out;
  };
  switch (interval) {
    case 'Daily':
      return walk(fullDay(start), fullDay(end), (v) => addDays(v, 1));
    case 'Weekly':
      return walk(weekStart(fullDay(start), firstDayOfWeek), weekStart(fullDay(end), firstDayOfWeek), (v) => addDays(v, 7));
    case 'Quarterly':
      return walk(quarterOf(start), quarterOf(end), (v) => addMonths(v, 3));
    case 'Yearly':
      return walk(start.slice(0, 4), end.slice(0, 4), (v) => String(Number(v) + 1));
    default:
      return walk(monthOf(start), monthOf(end), (v) => addMonths(v, 1));
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function intervalLabel(interval: string, key: string): string {
  if (interval === 'Yearly') return key;
  if (interval === 'Quarterly') return `Q${Math.ceil(Number(key.slice(5, 7)) / 3)} ’${key.slice(2, 4)}`;
  const month = MONTHS[Number(key.slice(5, 7)) - 1]!;
  return interval === 'Monthly' ? `${month} ’${key.slice(2, 4)}` : `${month} ${Number(key.slice(8, 10))}`;
}

// --- the math ---------------------------------------------------------------------------

/** Money in and out per interval, for one line of the report. */
class Tally {
  readonly assets: Cents[];
  readonly debts: Cents[];
  constructor(
    readonly name: string,
    size: number,
  ) {
    this.assets = new Array<Cents>(size).fill(0);
    this.debts = new Array<Cents>(size).fill(0);
  }
  at(metric: Metric, i: number): Cents {
    return measure(metric, this.assets[i]!, this.debts[i]!);
  }
  total(metric: Metric): Cents {
    return measure(metric, sum(this.assets), sum(this.debts));
  }
  isEmpty(metric: Metric): boolean {
    // "Net" keeps a line whose money in and out cancel to zero.
    if (metric === 'totalTotals') return sum(this.assets) === 0 && sum(this.debts) === 0;
    return this.total(metric) === 0;
  }
}

const sum = (v: Cents[]) => v.reduce((a, b) => a + b, 0);

/** Debts come out positive, so "payments" reads as an amount paid. */
function measure(metric: Metric, assets: Cents, debts: Cents): Cents {
  const net = assets + debts;
  switch (metric) {
    case 'totalAssets':
      return assets;
    case 'totalDebts':
      return Math.abs(debts);
    case 'netAssets':
      return Math.max(0, net);
    case 'netDebts':
      return Math.max(0, -net);
    case 'totalTotals':
      return net;
  }
}

/** A row without a budget category, sorted into the line Actual shows it on. */
const uncategorizedKind = (r: ReportRow) => (r.accountOffBudget ? 'off' : r.transferAccount ? 'transfer' : 'other');

type Condition = CustomReportDef['conditions'][number];

/** Lowercase without accents, as Actual compares names. */
const plain = (v: string) => v.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

/** Whether a category (or, with nulls, no category) passes the report's category filters. */
function categoryFilter(conditions: Condition[], op: 'and' | 'or') {
  const isId = (v: unknown) => v === null || typeof v === 'string';
  const supported = (c: Condition) =>
    c.op === 'is' || c.op === 'isNot'
      ? isId(c.value)
      : c.op === 'oneOf' || c.op === 'notOneOf'
        ? Array.isArray(c.value) && c.value.every(isId)
        : ['contains', 'doesNotContain', 'matches'].includes(c.op ?? '') && typeof c.value === 'string';
  const used = conditions.filter((c) => c.field === 'category' || c.field === 'category_group');
  // Like Actual: with a filter it can't judge by category alone, every category may show.
  if (!used.length || !used.every(supported)) return () => true;
  return (cat: { id: string | null; name: string | null }, group: { id: string | null; name: string | null }): boolean => {
    const test = ({ field, op: how, value }: Condition): boolean => {
      const { id, name } = field === 'category' ? cat : group;
      switch (how) {
        case 'is':
          return id === value;
        case 'isNot':
          return id !== value;
        case 'oneOf':
          return (value as unknown[]).includes(id);
        case 'notOneOf':
          return (value as unknown[]).length > 0 && !(value as unknown[]).includes(id);
        case 'contains':
          return name !== null && plain(name).includes(plain(value as string));
        case 'doesNotContain':
          return name === null || !plain(name).includes(plain(value as string));
        default:
          if ((value as string).length > 256) return true;
          try {
            return new RegExp(value as string).test(name ?? '');
          } catch {
            return false;
          }
      }
    };
    return op === 'or' ? used.some(test) : used.every(test);
  };
}

/** The category lines a report may show, empty ones included (Actual's reportCategoryLists). */
function eligibleCategories(def: CustomReportDef, look: ReportLookups): Set<string> {
  const conditions = def.conditions.filter((c) => !c.customName);
  const other = conditions.some((c) => c.field !== 'category' && c.field !== 'category_group');
  // With "or", a filter on something else can match any category.
  const used = def.conditionsOp === 'or' && other ? [] : conditions;
  const passes = categoryFilter(used, def.conditionsOp);
  const ids = new Set<string>();
  for (const g of look.groups) {
    for (const c of g.categories) if ((def.showHiddenCategories || (!c.hidden && !g.hidden)) && passes(c, g)) ids.add(c.id);
  }
  const none = { id: null, name: null };
  const uncategorized = passes(none, none);
  // "Category is empty" leaves transfers out.
  const transfers = categoryFilter(
    used.map((c) => (c.field === 'category' && c.op === 'is' && c.value === null ? { field: 'category', op: 'oneOf', value: [] } : c)),
    def.conditionsOp,
  )(none, none);
  const offBudget = def.showOffBudget && (ids.size > 0 || uncategorized);
  if (def.showUncategorized && uncategorized) ids.add(OTHER);
  if (def.showUncategorized && transfers) ids.add(TRANSFER);
  if (offBudget) ids.add(OFF);
  return ids;
}

/** Keys that can't collide with an id from Actual. */
const OTHER = '\0other';
const OFF = '\0off';
const TRANSFER = '\0transfer';
const UNCATEGORIZED_GROUP = '\0group';

export function computeReport(def: CustomReportDef, rows: ReportRows, look: ReportLookups, today: ISODate): CustomReportData {
  const metric = METRICS[def.balanceType] ?? 'totalDebts'; // Actual's fallback too
  const [start, end] = reportRange(def, look, today);
  const keys = reportIntervals(def.interval, start, end, look.firstDayOfWeek);
  const indexOf = new Map(keys.map((k, i) => [k, i]));
  const tally = (name: string) => new Tally(name, keys.length);

  const eligible = eligibleCategories(def, look);
  const categories = new Map<string, Tally>();
  for (const g of look.groups) for (const c of g.categories) categories.set(c.id, tally(c.name));
  categories.set(OTHER, tally('Uncategorized')).set(OFF, tally('Off budget')).set(TRANSFER, tally('Transfers'));
  for (const id of categories.keys()) if (!eligible.has(id)) categories.delete(id);

  const byCategory = !['Payee', 'Account', 'Group', 'CategoryGroup'].includes(def.groupBy);
  const byGroup = def.groupBy === 'Group' || def.groupBy === 'CategoryGroup';
  const lines = new Map<string, Tally>();
  if (byCategory) for (const [id, t] of categories) lines.set(id, t);
  else if (byGroup) {
    for (const g of look.groups) if (g.categories.some((c) => eligible.has(c.id))) lines.set(g.id, tally(g.name));
    if ([OTHER, OFF, TRANSFER].some((k) => eligible.has(k))) lines.set(UNCATEGORIZED_GROUP, tally('Uncategorized & Off budget'));
  } else for (const p of def.groupBy === 'Payee' ? look.payees : look.accounts) lines.set(p.id, tally(p.name));

  const overall = tally('Total');
  const add = (side: 'assets' | 'debts') => {
    for (const r of rows[side]) {
      if (!def.showHiddenCategories && !(r.categoryHidden === false && r.categoryGroupHidden === false)) continue;
      if (!def.showOffBudget && r.accountOffBudget !== false) continue;
      if (!def.showUncategorized && r.category === null && r.accountOffBudget !== true) continue;
      const bucket = def.interval === 'Weekly' ? weekStart(r.date, look.firstDayOfWeek) : def.interval === 'Quarterly' ? quarterOf(r.date) : r.date;
      const i = indexOf.get(bucket);
      if (i === undefined) continue;

      const budgeted = !!r.category && !r.accountOffBudget;
      const categoryKey = budgeted ? r.category! : { off: OFF, transfer: TRANSFER, other: OTHER }[uncategorizedKind(r)];
      let key: string | null;
      if (byCategory) key = categoryKey;
      else if (byGroup) key = budgeted ? r.categoryGroup : UNCATEGORIZED_GROUP;
      else key = def.groupBy === 'Payee' ? r.payee : r.account;

      if (byGroup) {
        const child = categories.get(categoryKey);
        if (child) child[side][i]! += r.amount;
      }
      const line = key === null ? undefined : lines.get(key);
      // Like Actual, an amount with no line to go on (no payee, say) isn't in the total either.
      if (!line) continue;
      line[side][i]! += r.amount;
      overall[side][i]! += r.amount;
    }
  };
  add('assets');
  add('debts');

  const visible = (t: Tally) => def.showEmpty || !t.isEmpty(metric);
  const order = sorter(def.sortBy, metric);
  const shown = [...lines].filter(([, t]) => visible(t)).sort((a, b) => order(a[1], b[1]));
  const childrenOf = (groupId: string): Tally[] => {
    const ids = groupId === UNCATEGORIZED_GROUP ? [OTHER, TRANSFER, OFF] : (look.groups.find((g) => g.id === groupId)?.categories.map((c) => c.id) ?? []);
    return ids
      .flatMap((id) => categories.get(id) ?? [])
      .filter(visible)
      .sort(order);
  };

  // Leading and trailing intervals where nothing shows anything.
  let from = 0;
  let to = keys.length - 1;
  if (def.trimIntervals) {
    const used = (i: number) => overall.at(metric, i) !== 0 || shown.some(([, t]) => t.at(metric, i) !== 0);
    while (from <= to && !used(from)) from++;
    while (to >= from && !used(to)) to--;
  }
  const kept = keys.map((_, i) => i).slice(from, to + 1);
  const toLine = (t: Tally): ReportLine => ({ name: t.name, value: t.total(metric), perInterval: kept.map((i) => t.at(metric, i)) });
  const intervals = kept.map((i) => ({ label: intervalLabel(def.interval, keys[i]!), value: overall.at(metric, i) }));

  // Actual adds the net types up interval by interval; the others are plain sums.
  const net = metric === 'netAssets' || metric === 'netDebts';
  const total = net ? sum(keys.map((_, i) => overall.at(metric, i))) : overall.total(metric);

  return {
    id: def.id,
    name: def.name,
    balanceType: def.balanceType in METRICS ? def.balanceType : 'Payment',
    groupBy: def.groupBy,
    interval: def.interval,
    overTime: def.mode === 'time',
    rangeName: def.isDateStatic ? null : def.dateRange,
    start: fullDay(start),
    end: end.length === 7 ? lastDay(end) : end,
    filtered: def.conditions.some((c) => !c.customName),
    dateFiltered: def.conditions.some((c) => !c.customName && c.field === 'date'),
    total,
    intervals,
    lines:
      def.groupBy === 'Interval'
        ? intervals.map((i) => ({ name: i.label, value: i.value, perInterval: [] }))
        : shown.map(([id, t]) => (def.groupBy === 'CategoryGroup' ? { ...toLine(t), children: childrenOf(id).map(toLine) } : toLine(t))),
  };
}

function sorter(sortBy: string, metric: Metric): (a: Tally, b: Tally) => number {
  if (sortBy === 'asc') return (a, b) => a.total(metric) - b.total(metric);
  if (sortBy === 'name') return (a, b) => a.name.localeCompare(b.name);
  if (sortBy === 'budget') return () => 0;
  return (a, b) => b.total(metric) - a.total(metric);
}
