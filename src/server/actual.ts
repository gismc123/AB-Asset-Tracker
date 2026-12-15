import fs from 'node:fs';
import path from 'node:path';
import type { Cents, ISODate } from '../engine/index.js';
import type { CustomReportDef, ReportLookups, ReportRow, ReportRows } from './email/custom-report.js';
import { SourceUnavailable } from './source-error.js';

/**
 * Everything the tracker reads from Actual. This interface is intentionally
 * read-only: there is no method here that could create, change, or delete
 * anything in a budget, and this file is the only place that talks to
 * @actual-app/api.
 */
export interface BudgetSource {
  getCategories(): Promise<CategoryGroup[]>;
  /** Transactions (and split children) in one category between two dates. */
  getTransactionsInCategory(categoryId: string, start: ISODate, end: ISODate): Promise<BudgetTransaction[]>;
  /** Every account in the budget, open and closed. */
  getAccounts(): Promise<BudgetAccount[]>;
  /** An account's balance in cents (Actual's sign: assets positive, debts negative), counting transactions dated up to `asOf`. */
  getAccountBalance(accountId: string, asOf: ISODate): Promise<Cents>;
  /** Every transaction line (split parts instead of their parent) in every account between two dates. For the email report. */
  getActivity(start: ISODate, end: ISODate): Promise<ActivityLine[]>;
  /** One month of the budget (`YYYY-MM`): what was budgeted and spent, in cents. For the email report. */
  getBudgetMonth(month: string): Promise<BudgetMonth>;
  /** The custom reports saved in Actual, by name: their definitions, not their numbers. */
  getCustomReports(): Promise<CustomReportDef[]>;
  /** Names, dates and settings used to work the custom reports out. */
  getReportLookups(): Promise<ReportLookups>;
  /** One custom report's transactions between two dates, summed by Actual, with the report's own filters applied. */
  getReportRows(report: CustomReportDef, start: string, end: string): Promise<ReportRows>;
  status(): SourceStatus;
  /**
   * When the last try to reach Actual failed, try again so `status()` says how
   * things are now, not how they were. Never throws.
   */
  checkConnection(): Promise<void>;
}

export interface BudgetAccount {
  id: string;
  name: string;
  offBudget: boolean;
  closed: boolean;
}

export interface CategoryGroup {
  id: string;
  name: string;
  categories: { id: string; name: string }[];
}

export interface BudgetTransaction {
  id: string;
  date: ISODate;
  /** Actual's signed amount in cents: payments are negative. */
  amount: Cents;
  payee: string | null;
  account: string | null;
  notes: string | null;
  /** True for one line of a split transaction. */
  isSplitPart: boolean;
}

/** One transaction line, as the email report needs it. */
export interface ActivityLine {
  accountId: string;
  date: ISODate;
  /** Actual's signed amount in cents: money out is negative. */
  amount: Cents;
  categoryId: string | null;
  /** The category is in an income group. */
  income: boolean;
  /** A transfer to or from another account in the budget. */
  transfer: boolean;
  payee: string | null;
}

export interface BudgetMonth {
  month: string;
  /** Budgeted across expense categories, in cents. */
  budgeted: Cents;
  /** Spent across expense categories, as a positive number of cents (refunds lower it). */
  spent: Cents;
}

export interface SourceStatus {
  connected: boolean;
  lastSync: string | null;
  error: string | null;
}

interface ActualConnection {
  serverURL: string;
  password: string;
  syncId: string;
  budgetPassword: string | undefined;
  dataDir: string;
}

// Minimal shapes of what we read back; the API's own types pull in its whole core.
interface RawTxn {
  id: string;
  date: string;
  amount: number;
  payee?: string | null;
  category?: string | null;
  notes?: string | null;
  account?: string | null;
  transfer_id?: string | null;
  tombstone?: boolean;
  subtransactions?: RawTxn[];
}

/** Start of every account's history, for balances. */
const EARLIEST = '1900-01-01';

/** Only re-sync with the server when data is older than this. */
const SYNC_INTERVAL_MS = 30_000;

/** How long `checkConnection` waits for its try before answering with the status as it is. */
const RECHECK_WAIT_MS = 4_000;

type ActualApi = typeof import('@actual-app/api');

/**
 * Actual's message channel, which `init` returns. It can change a budget, so
 * it is kept private to this file and used for one thing: turning a saved
 * report's filters into a query with Actual's own code.
 */
interface ActualChannel {
  send(name: 'make-filters-from-conditions', args: { conditions: unknown[] }): Promise<{ filters: unknown[] }>;
}

interface RawReport {
  id: string;
  name: string | null;
  start_date: string | null;
  end_date: string | null;
  date_static: number | null;
  date_range: string | null;
  mode: string | null;
  group_by: string | null;
  sort_by: string | null;
  interval: string | null;
  balance_type: string | null;
  show_empty: number | null;
  show_offbudget: number | null;
  show_hidden: number | null;
  show_uncategorized: number | null;
  trim_intervals: number | null;
  include_current: number | null;
  conditions: CustomReportDef['conditions'] | null;
  conditions_op: string | null;
}

export class ActualApiSource implements BudgetSource {
  private api: ActualApi | null = null;
  private channel: ActualChannel | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private lastSyncAt = 0;
  /** A `checkConnection` try in progress, shared by requests that arrive meanwhile. */
  private recheck: Promise<void> | null = null;
  private state: SourceStatus = { connected: false, lastSync: null, error: null };

  constructor(
    private readonly conn: ActualConnection,
    /** Replaced in tests. */
    private readonly loadApi: () => Promise<ActualApi> = () => import('@actual-app/api'),
  ) {}

  status(): SourceStatus {
    return { ...this.state };
  }

  async checkConnection(): Promise<void> {
    if (this.state.connected) return;
    this.recheck ??= this.serialized(() => this.connected())
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.recheck = null;
      });
    // Don't hold up the page for long; the try carries on in the background.
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, RECHECK_WAIT_MS)));
    await Promise.race([this.recheck, waited]);
    clearTimeout(timer);
  }

  /** @actual-app/api is a singleton, so every call goes through one queue. */
  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async connected() {
    if (this.api) {
      if (Date.now() - this.lastSyncAt > SYNC_INTERVAL_MS) {
        // Pull the latest changes. We never make local changes, so nothing is pushed.
        // A failed sync (Actual restarting, say) is retried on the next request.
        try {
          await this.api.sync();
        } catch (err) {
          throw this.unavailable(`Could not sync the budget with Actual: ${describe(err)}`, err);
        }
        this.markSynced();
      }
      return this.api;
    }
    const cacheDir = path.join(this.conn.dataDir, 'actual-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    try {
      const api = await this.loadApi();
      const channel = (await api.init({ dataDir: cacheDir, serverURL: this.conn.serverURL, password: this.conn.password })) as unknown as ActualChannel;
      await api.downloadBudget(this.conn.syncId, this.conn.budgetPassword ? { password: this.conn.budgetPassword } : {});
      this.api = api;
      this.channel = channel;
      this.markSynced();
      return api;
    } catch (err) {
      throw this.unavailable(`Could not load the budget from Actual: ${describe(err)}`, err);
    }
  }

  private unavailable(message: string, err: unknown): SourceUnavailable {
    this.state = { ...this.state, connected: false, error: describe(err) };
    return new SourceUnavailable(message);
  }

  private markSynced() {
    this.lastSyncAt = Date.now();
    this.state = { connected: true, lastSync: new Date().toISOString(), error: null };
  }

  getCategories(): Promise<CategoryGroup[]> {
    return this.serialized(async () => {
      const api = await this.connected();
      const groups = (await api.getCategoryGroups()) as unknown as {
        id: string;
        name: string;
        is_income?: boolean;
        hidden?: boolean;
        categories?: { id: string; name: string; hidden?: boolean }[];
      }[];
      return groups
        .filter((g) => !g.is_income)
        .map((g) => ({
          id: g.id,
          name: g.name,
          categories: (g.categories ?? []).map((c) => ({ id: c.id, name: c.name })),
        }));
    });
  }

  getTransactionsInCategory(categoryId: string, start: ISODate, end: ISODate): Promise<BudgetTransaction[]> {
    return this.serialized(async () => {
      const api = await this.connected();
      const [accounts, payees] = await Promise.all([api.getAccounts(), api.getPayees()]);
      const payeeName = new Map(payees.map((p) => [p.id, p.name]));
      const out: BudgetTransaction[] = [];

      for (const account of accounts) {
        const txns = (await api.getTransactions(account.id, start, end)) as unknown as RawTxn[];
        for (const t of txns) {
          if (t.tombstone) continue;
          const parts = t.subtransactions?.length ? t.subtransactions : null;
          const lines = parts ? parts.map((p) => ({ line: p, split: true })) : [{ line: t, split: false }];
          for (const { line, split } of lines) {
            if (line.tombstone || line.category !== categoryId) continue;
            out.push({
              id: line.id,
              date: t.date,
              amount: line.amount,
              payee: payeeName.get(line.payee ?? t.payee ?? '') ?? null,
              account: account.name,
              notes: line.notes ?? t.notes ?? null,
              isSplitPart: split,
            });
          }
        }
      }
      return out.sort((a, b) => a.date.localeCompare(b.date));
    });
  }

  getAccounts(): Promise<BudgetAccount[]> {
    return this.serialized(async () => {
      const api = await this.connected();
      const accounts = (await api.getAccounts()) as unknown as { id: string; name: string; offbudget?: boolean; closed?: boolean }[];
      return accounts.map((a) => ({ id: a.id, name: a.name, offBudget: !!a.offbudget, closed: !!a.closed }));
    });
  }

  getAccountBalance(accountId: string, asOf: ISODate): Promise<Cents> {
    return this.serialized(async () => {
      const api = await this.connected();
      // Summed from the same read the reconcile screen uses, rather than
      // getAccountBalance, which Actual runs inside its change-tracking
      // wrapper. A split's parent carries the total of its lines.
      const txns = (await api.getTransactions(accountId, EARLIEST, asOf)) as unknown as RawTxn[];
      return txns.reduce((sum, t) => (t.tombstone ? sum : sum + t.amount), 0);
    });
  }

  getActivity(start: ISODate, end: ISODate): Promise<ActivityLine[]> {
    return this.serialized(async () => {
      const api = await this.connected();
      const [accounts, payees, groups] = await Promise.all([
        api.getAccounts(),
        api.getPayees(),
        api.getCategoryGroups() as unknown as Promise<{ is_income?: boolean; categories?: { id: string }[] }[]>,
      ]);
      const payeeName = new Map(payees.map((p) => [p.id, p.name]));
      const incomeIds = new Set(groups.filter((g) => g.is_income).flatMap((g) => (g.categories ?? []).map((c) => c.id)));
      const out: ActivityLine[] = [];
      for (const account of accounts) {
        const txns = (await api.getTransactions(account.id, start, end)) as unknown as RawTxn[];
        for (const t of txns) {
          if (t.tombstone) continue;
          const lines = t.subtransactions?.length ? t.subtransactions : [t];
          for (const line of lines) {
            if (line.tombstone) continue;
            const categoryId = line.category ?? null;
            out.push({
              accountId: account.id,
              date: t.date,
              amount: line.amount,
              categoryId,
              income: categoryId !== null && incomeIds.has(categoryId),
              transfer: !!(line.transfer_id ?? t.transfer_id),
              payee: payeeName.get(line.payee ?? t.payee ?? '') ?? null,
            });
          }
        }
      }
      return out.sort((a, b) => a.date.localeCompare(b.date));
    });
  }

  getBudgetMonth(month: string): Promise<BudgetMonth> {
    return this.serialized(async () => {
      const api = await this.connected();
      const m = await api.getBudgetMonth(month);
      // Actual reports spending as a negative number.
      return { month, budgeted: m.totalBudgeted ?? 0, spent: -(m.totalSpent ?? 0) };
    });
  }

  getCustomReports(): Promise<CustomReportDef[]> {
    return this.serialized(async () => {
      const api = await this.connected();
      const raw = await rows<RawReport>(api, api.q('custom_reports').select('*'));
      return raw
        .map((r) => ({
          id: r.id,
          name: r.name?.trim() || 'Untitled report',
          startDate: r.start_date ?? '',
          endDate: r.end_date ?? '',
          isDateStatic: r.date_static === 1,
          dateRange: r.date_range ?? '',
          mode: r.mode ?? 'total',
          groupBy: r.group_by ?? 'Category',
          sortBy: r.sort_by ?? 'desc',
          interval: r.interval ?? 'Monthly',
          balanceType: r.balance_type ?? 'Payment',
          showEmpty: r.show_empty === 1,
          showOffBudget: r.show_offbudget === 1,
          showHiddenCategories: r.show_hidden === 1,
          showUncategorized: r.show_uncategorized === 1,
          trimIntervals: r.trim_intervals === 1,
          includeCurrentInterval: r.include_current === 1,
          conditions: Array.isArray(r.conditions) ? r.conditions : [],
          conditionsOp: r.conditions_op === 'or' ? ('or' as const) : ('and' as const),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  getReportLookups(): Promise<ReportLookups> {
    return this.serialized(async () => {
      const api = await this.connected();
      // Queried rather than read with getCategoryGroups, for the sort order and hidden ones.
      const groups = await rows<{ id: string; name: string; is_income: boolean; hidden: boolean; sort_order: number | null }>(
        api,
        api.q('category_groups').select(['id', 'name', 'is_income', 'hidden', 'sort_order']),
      );
      const categories = await rows<{ id: string; name: string; group: string; hidden: boolean; sort_order: number | null }>(
        api,
        api.q('categories').select(['id', 'name', 'group', 'hidden', 'sort_order']),
      );
      const byOrder = (a: { id: string; sort_order: number | null }, b: { id: string; sort_order: number | null }) =>
        (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id.localeCompare(b.id);
      const payees = await api.getPayees();
      const accounts = await api.getAccounts();
      const edge = async (order: 'asc' | 'desc') => {
        const query = api.q('transactions').options({ splits: 'none' }).orderBy({ date: order }).select(['date']).limit(1);
        return (await rows<{ date: string }>(api, query))[0]?.date ?? null;
      };
      const pref = await rows<{ value: string | null }>(api, api.q('preferences').filter({ id: 'firstDayOfWeekIdx' }).select(['value']));
      const weekday = Number.parseInt(pref[0]?.value ?? '0', 10);
      return {
        groups: groups
          .sort((a, b) => Number(a.is_income) - Number(b.is_income) || byOrder(a, b))
          .map((g) => ({
            id: g.id,
            name: g.name,
            hidden: g.hidden,
            categories: categories.filter((c) => c.group === g.id).sort(byOrder).map((c) => ({ id: c.id, name: c.name, hidden: c.hidden })),
          })),
        payees: payees.map((p) => ({ id: p.id, name: p.name })),
        accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
        earliest: await edge('asc'),
        latest: await edge('desc'),
        firstDayOfWeek: weekday >= 0 && weekday <= 6 ? weekday : 0,
      };
    });
  }

  getReportRows(report: CustomReportDef, start: string, end: string): Promise<ReportRows> {
    return this.serialized(async () => {
      const api = await this.connected();
      const conditions = report.conditions.filter((c) => !c.customName);
      const { filters } = await this.channel!.send('make-filters-from-conditions', { conditions });
      // The same query as Actual's Reports page (makeQuery.ts).
      const unit = report.interval === 'Monthly' || report.interval === 'Quarterly' ? '$month' : report.interval === 'Yearly' ? '$year' : '$day';
      const bucket = { [unit]: '$date' };
      const read = (amount: object) =>
        rows<ReportRow>(
          api,
          api
            .q('transactions')
            .filter({ [report.conditionsOp === 'or' ? '$or' : '$and']: filters })
            .filter({ $and: [{ date: { $transform: unit, $gte: start } }, { date: { $transform: unit, $lte: end } }] })
            .filter({ amount })
            .groupBy([bucket, { $id: '$account' }, { $id: '$payee' }, { $id: '$category' }, { $id: '$payee.transfer_acct.id' }])
            .select([
              { date: bucket },
              { category: { $id: '$category.id' } },
              { categoryHidden: { $id: '$category.hidden' } },
              { categoryGroup: { $id: '$category.group.id' } },
              { categoryGroupHidden: { $id: '$category.group.hidden' } },
              { account: { $id: '$account.id' } },
              { accountOffBudget: { $id: '$account.offbudget' } },
              { payee: { $id: '$payee.id' } },
              { transferAccount: { $id: '$payee.transfer_acct.id' } },
              { amount: { $sum: '$amount' } },
            ]),
        );
      return { assets: await read({ $gt: 0 }), debts: await read({ $lt: 0 }) };
    });
  }

  async close() {
    if (this.api) await this.serialized(() => this.api!.shutdown());
  }
}

export { SourceUnavailable };

/** Run a read-only query. */
async function rows<T>(api: ActualApi, query: Parameters<ActualApi['aqlQuery']>[0]): Promise<T[]> {
  return ((await api.aqlQuery(query)) as { data: T[] }).data;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
