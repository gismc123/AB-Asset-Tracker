import { formatCents, parseISODate, type Cents } from '../../engine/index.js';
import type { CustomReportData, CustomReportResult, ReportLine } from './custom-report.js';
import type { BudgetVerdict, ReportData } from './report.js';

/**
 * The report as an email: HTML built from tables with inline styles (what
 * mail apps render reliably) plus a plain-text copy. Every name from Actual
 * or the tracker (accounts, payees, categories, loans) is escaped, since
 * payee names come from bank imports.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function escapeHtml(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const e = escapeHtml;
const monthOf = (m: number) => MONTHS[m - 1]!;
const weekday = (y: number, m: number, d: number) => DAYS[new Date(y, m - 1, d).getDay()]!;

const money = (c: Cents) => formatCents(c);
const monthName = (key: string) => {
  const { y, m } = parseISODate(`${key}-01`);
  return `${monthOf(m)} ${y}`;
};
const shortMonth = (key: string) => monthName(key).replace(/^(\w{3})\w*/, '$1');
const shortDate = (iso: string) => {
  const { y, m, d } = parseISODate(iso);
  return `${monthOf(m).slice(0, 3)} ${d}, ${y}`;
};
const longDate = (iso: string) => {
  const { y, m, d } = parseISODate(iso);
  return `${weekday(y, m, d)}, ${monthOf(m)} ${d}, ${y}`;
};

function greeting(r: ReportData): string {
  const hour = new Date(r.generatedAt).getHours();
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return r.greetingName ? `${part}, ${r.greetingName}` : part;
}

export function reportSubject(r: ReportData): string {
  const { y, m, d } = parseISODate(r.today);
  return `Budget report: ${weekday(y, m, d).slice(0, 3)}, ${monthOf(m).slice(0, 3)} ${d}`;
}

const VERDICT: Record<BudgetVerdict, { label: string; color: string; bg: string }> = {
  onTrack: { label: 'On track', color: '#166534', bg: '#dcfce7' },
  ahead: { label: 'Spending ahead of pace', color: '#92400e', bg: '#fef3c7' },
  over: { label: 'Over budget', color: '#991b1b', bg: '#fee2e2' },
  noBudget: { label: 'Nothing budgeted this month', color: '#374151', bg: '#f3f4f6' },
};

// --- HTML ---------------------------------------------------------------------------

/*
 * Charts are drawn with table cells and fixed-height blocks: mail apps drop
 * SVG and scripts, and block images until asked. Styles are inline, since
 * some apps drop <style>; that block only adds the phone layout.
 */

const C = {
  page: '#eef1f9',
  card: '#ffffff',
  text: '#1b1f3b',
  muted: '#626a85',
  line: '#e6e9f4',
  track: '#e9ecf6',
  good: '#0b7a3b',
  bad: '#c22f35',
  blue: '#257de0',
  orange: '#f47230',
  violet: '#6a4ce2',
};
/** Fixed order, checked for color-blind separation between neighbors. "Everything else" is gray. */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const REST = '#a9b0c6';
/** One per Actual report card, so cards are easy to tell apart. */
const ACCENTS = ['#257de0', '#6a4ce2', '#00876d', '#c2500f', '#b83a78', '#008a17'];
const TINTS = ['#e3effc', '#ece8fd', '#dcf5ef', '#fdeadf', '#fce6ef', '#e0f3e3'];

const font = "font-family:'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Helvetica,Arial,sans-serif;";
const signed = (c: Cents) => (c < 0 ? `<span style="color:${C.bad}">${money(c)}</span>` : money(c));
const small = `font-size:12px;line-height:17px;color:${C.muted};`;

/** Whole dollars, for tight columns. */
const dollars = (c: Cents) => {
  const whole = Math.round(c / 100);
  return `${whole < 0 ? '-' : ''}$${Math.abs(whole).toLocaleString('en-US')}`;
};
/** `$1.2k`, for chart labels. */
const compact = (c: Cents) => {
  const v = Math.abs(c) / 100;
  const t = v >= 999_500 ? `${(v / 1e6).toFixed(1)}M` : v >= 9_950 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v));
  return `${c < 0 ? '-' : ''}$${t}`;
};
const clampPct = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

const tableOpen = (style = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;${style}">`;

function pill(label: string, color: string, bg: string): string {
  return `<span style="display:inline-block;padding:4px 11px;border-radius:999px;font-size:12px;line-height:16px;font-weight:600;color:${color};background:${bg};white-space:nowrap;">${label}</span>`;
}

/** A white card with a title, an optional line under it, and something on the right. */
function card(title: string, body: string, opts: { sub?: string; right?: string; accent?: string } = {}): string {
  return `<tr><td style="padding:0 0 14px;">${tableOpen(`border-collapse:separate;background:${C.card};border:1px solid ${C.line};border-radius:16px;`)}
<tr><td class="px" style="padding:22px 26px 24px;">
${tableOpen('margin-bottom:16px;')}<tr><td style="vertical-align:top;"><h2 style="margin:0;font-size:17px;line-height:23px;font-weight:700;color:${opts.accent ?? C.text};">${title}</h2>${opts.sub ? `<div style="${small}">${opts.sub}</div>` : ''}</td>${opts.right ? `<td align="right" style="vertical-align:top;padding-left:12px;">${opts.right}</td>` : ''}</tr></table>
${body}
</td></tr></table></td></tr>`;
}

/** A horizontal bar, `pct` of the track. */
function bar(pct: number, color: string, height = 8): string {
  const w = pct > 0 ? Math.max(1, clampPct(pct)) : 0;
  const r = `${height / 2}px`;
  const cell = (width: number, bg: string, radius: string) => `<td width="${width}%" height="${height}" style="background:${bg};border-radius:${radius}"></td>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:0;line-height:0"><tr>${w ? cell(w, color, w === 100 ? r : `${r} 0 0 ${r}`) : ''}${w < 100 ? cell(100 - w, C.track, w ? `0 ${r} ${r} 0` : r) : ''}</tr></table>`;
}

/** Parts of a whole as one segmented strip. */
function strip(parts: { value: number; color: string }[]): string {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const cells = parts
    .filter((p) => total > 0 && p.value / total >= 0.005)
    .map((p, i, shown) => {
      const w = Math.max(1, Math.round((p.value / total) * 100));
      return `<td width="${w}%" style="width:${w}%;height:14px;background:${p.color};${i < shown.length - 1 ? `border-right:2px solid ${C.card};` : ''}font-size:0;line-height:0;">&nbsp;</td>`;
    });
  return `<div style="border-radius:7px;overflow:hidden;">${tableOpen()}<tr>${cells.join('')}</tr></table></div>`;
}

const swatch = (color: string) => `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${color};vertical-align:middle"></span>`;

/**
 * Columns over time, one or two bars per entry. `label` is the text under an
 * entry and `top` the one above it; both may be empty.
 */
function columns(entries: { label: string; top?: string; bars: { value: number; color: string }[] }[], height: number, barWidth: number): string {
  const values = entries.flatMap((x) => x.bars.map((b) => b.value));
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const scale = height / (max - min || 1);
  const up = Math.round(max * scale);
  const down = Math.round(-min * scale);
  // Email size matters (Gmail cuts off at 102 KB), so what cells share sits on the row.
  const block = (v: number, color: string, radius: string) => {
    const h = v === 0 ? 0 : Math.max(2, Math.round(Math.abs(v) * scale));
    return `<div style="width:${barWidth}px;max-width:${two ? 44 : 70}%;height:${h}px;background:${color};border-radius:${radius};${two ? 'display:inline-block;margin:0 1px' : 'margin:0 auto'}"></div>`;
  };
  const two = entries.some((x) => x.bars.length > 1);
  const bars = (x: (typeof entries)[number], side: (v: number) => number, radius: string) => x.bars.map((b) => (two || side(b.value) ? block(side(b.value), b.color, radius) : '')).join('');
  const row = (cells: string[], valign: string, style: string) => `<tr align="center" valign="${valign}" style="${style}">${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  const top = (t?: string) => (t ? `<div style="font-size:11px;line-height:16px">${t}</div>` : '');
  return `${tableOpen(`table-layout:fixed;color:${C.muted};white-space:nowrap;`)}
${row(entries.map((x) => `${top(x.top)}${bars(x, (v) => Math.max(0, v), '4px 4px 0 0')}`), 'bottom', `height:${up + 18}px;font-size:0;line-height:0`)}
<tr><td colspan="${entries.length}" height="1" style="background:${REST};font-size:0;line-height:0"></td></tr>
${down ? row(entries.map((x) => bars(x, (v) => Math.min(0, v), '0 0 4px 4px')), 'top', `height:${down}px;font-size:0;line-height:0`) : ''}
${row(entries.map((x) => x.label), 'top', 'font-size:11px;line-height:24px')}</table>`;
}

// --- the sections ---------------------------------------------------------------------

function heroHtml(r: ReportData): string {
  const link = r.budgetUrl
    ? `<div style="margin-top:20px;"><a href="${e(r.budgetUrl)}" style="display:inline-block;padding:10px 20px;border-radius:999px;background:#ffffff;color:#33269c;font-weight:700;font-size:14px;line-height:18px;text-decoration:none;">Open Actual</a></div>`
    : '';
  const now = r.months.at(-1);
  const tile = (label: string, value: string, note: string, ink: string, bg: string) =>
    `<td class="tile" style="vertical-align:top;">${tableOpen(`border-collapse:separate;background:${bg};border-radius:14px;`)}<tr><td style="padding:14px 16px;">
<div style="font-size:12px;line-height:16px;font-weight:600;color:${ink};">${label}</div><div style="margin:3px 0 1px;font-size:19px;line-height:26px;font-weight:700;color:${C.text};white-space:nowrap;">${value}</div><div style="${small}">${note}</div></td></tr></table></td>`;
  const tiles = [tile('Cash on budget', signed(r.netWorth.onBudget), `${r.accounts.length} account${r.accounts.length === 1 ? '' : 's'}`, '#1757ac', TINTS[0]!)];
  if (now) tiles.push(tile(now.saved < 0 ? 'Overspent this month' : 'Saved this month', signed(now.saved), `of ${money(now.income)} income`, now.saved < 0 ? C.bad : C.good, now.saved < 0 ? '#fde7e7' : TINTS[5]!));
  if (r.budget) tiles.push(tile('Left in the budget', signed(r.budget.remaining), `of ${money(r.budget.budgeted)}`, '#5136c4', TINTS[1]!));
  return `<tr><td style="padding:0 0 14px;">${tableOpen('border-collapse:separate;background:#3b2db5;background-image:linear-gradient(125deg,#2a1f8f 0%,#5a3fe0 58%,#1b8fd6 100%);border-radius:20px;')}
<tr><td class="px" style="padding:30px 30px 32px;color:#ffffff;">
<div style="font-size:13px;line-height:18px;color:#d9d5ff;">${longDate(r.today)}</div>
<h1 style="margin:2px 0 22px;font-size:22px;line-height:29px;font-weight:700;color:#ffffff;">${e(greeting(r))}</h1>
<div style="font-size:13px;line-height:18px;color:#d9d5ff;">Net worth</div>
<div class="big" style="font-size:40px;line-height:48px;font-weight:700;letter-spacing:-.5px;color:#ffffff;">${money(r.netWorth.total)}</div>
${link}</td></tr></table></td></tr>
<tr><td style="padding:0 0 14px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;table-layout:fixed;"><tr>${tiles.join('<td class="mh" width="12" style="width:12px;font-size:0;">&nbsp;</td>')}</tr></table></td></tr>`;
}

function notesHtml(r: ReportData): string {
  if (!r.notes.length) return '';
  return `<tr><td style="padding:0 0 14px;"><div style="padding:12px 18px;border-radius:14px;background:#fff3d6;color:#7a4a00;font-size:13px;line-height:19px;">${r.notes.map(e).join('<br>')}</div></td></tr>`;
}

function budgetHtml(r: ReportData): string {
  const b = r.budget;
  if (!b) return '';
  const v = VERDICT[b.verdict];
  const color = b.verdict === 'over' ? '#dc3c3d' : b.verdict === 'ahead' ? '#e08a00' : '#0a9a3c';
  const meter = (label: string, pct: number, fill: string) =>
    `${tableOpen('margin-top:14px;')}<tr><td style="font-size:13px;line-height:18px;color:${C.muted};padding-bottom:5px;">${label}</td><td align="right" style="font-size:13px;line-height:18px;font-weight:600;color:${C.text};padding-bottom:5px;">${pct}%</td></tr></table>${bar(pct, fill, 10)}`;
  const body = `<div style="font-size:28px;line-height:34px;font-weight:700;color:${C.text};">${money(b.spent)} <span style="font-size:14px;font-weight:400;color:${C.muted};">spent of ${money(b.budgeted)}</span></div>
${meter('Budget spent', b.percentSpent, color)}${meter('Month gone', b.percentOfMonth, REST)}`;
  return card(`${monthName(b.month)} budget`, body, { right: pill(v.label, v.color, v.bg) });
}

function monthsHtml(r: ReportData): string {
  const chart = columns(
    r.months.map((m) => ({
      label: shortMonth(m.month),
      bars: [
        { value: m.income, color: C.blue },
        { value: m.spent, color: C.orange },
      ],
    })),
    130,
    30,
  );
  const legend = `<span style="${small}white-space:nowrap;">${swatch(C.blue)} Income &nbsp; ${swatch(C.orange)} Spent</span>`;
  const th = `padding:0 0 6px;font-size:12px;line-height:16px;font-weight:600;color:${C.muted};`;
  const td = `padding:8px 0;border-top:1px solid ${C.line};font-size:13px;line-height:18px;color:${C.text};white-space:nowrap;`;
  const rows = r.months
    .map(
      (m) =>
        `<tr><td style="${td}">${shortMonth(m.month)}${m.soFar ? ` <span style="color:${C.muted};">so far</span>` : ''}</td><td align="right" style="${td}">${dollars(m.income)}</td><td align="right" style="${td}">${dollars(m.spent)}</td><td align="right" style="${td}font-weight:700;color:${m.saved < 0 ? C.bad : C.good};">${m.saved > 0 ? '+' : ''}${dollars(m.saved)}</td></tr>`,
    )
    .join('');
  return card(
    'Income and spending',
    `${chart}${tableOpen('margin-top:20px;')}<tr><th align="left" style="${th}">Month</th><th align="right" style="${th}">Income</th><th align="right" style="${th}">Spent</th><th align="right" style="${th}">Saved</th></tr>${rows}</table>`,
    { right: legend, sub: 'On-budget accounts. Transfers between them are left out.' },
  );
}

function watchedHtml(r: ReportData): string {
  if (!r.watched.length) return '';
  const max = Math.max(1, ...r.watched.flatMap((w) => [w.thisMonth, w.average]));
  const rows = r.watched
    .map((w, i) => {
      const over = w.thisMonth - w.average;
      const note = Math.abs(over) < 50 ? pill('Same as average', C.muted, C.track) : over > 0 ? pill(`${dollars(over)} above average`, '#8a3a00', '#fdeadf') : pill(`${dollars(-over)} below average`, C.good, TINTS[5]!);
      return `<div style="${i ? `margin-top:16px;padding-top:16px;border-top:1px solid ${C.line};` : ''}">${tableOpen('margin-bottom:8px;')}<tr><td style="font-size:14px;line-height:20px;font-weight:600;color:${C.text};">${e(w.name)}</td><td align="right">${note}</td></tr></table>
${bar((w.thisMonth / max) * 100, over > 0 ? C.orange : '#00b894', 10)}<div style="height:4px;font-size:0;line-height:0;">&nbsp;</div>${bar((w.average / max) * 100, REST, 5)}
<div style="margin-top:5px;${small}"><span style="color:${C.text};font-weight:600;">${money(w.thisMonth)}</span> this month, ${money(w.average)} on average</div></div>`;
    })
    .join('');
  return card('Watched categories', rows, { sub: 'Thin gray bar: the average of the three whole months before this one.' });
}

/** A round badge with the name's first letter. */
function badge(name: string, i: number): string {
  const n = i % TINTS.length;
  const letter = [...name.trim()][0]?.toUpperCase() ?? '?';
  return `<div style="width:36px;height:36px;border-radius:12px;background:${TINTS[n]};color:${ACCENTS_ON_TINT[n]};font-size:15px;line-height:36px;font-weight:700;text-align:center;">${e(letter)}</div>`;
}
const ACCENTS_ON_TINT = ['#1757ac', '#5136c4', '#006b56', '#a03f08', '#9c2a62', '#006c10'];

function listRow(left: string, title: string, sub: string, value: string, first: boolean): string {
  const b = first ? '' : `border-top:1px solid ${C.line};`;
  return `<tr><td width="48" style="${b}padding:11px 0;vertical-align:middle;">${left}</td><td style="${b}padding:11px 8px 11px 0;font-size:14px;line-height:20px;font-weight:600;color:${C.text};">${title}${sub ? `<div style="${small}font-weight:400;">${sub}</div>` : ''}</td><td align="right" style="${b}padding:11px 0;font-size:15px;line-height:20px;font-weight:700;color:${C.text};white-space:nowrap;">${value}</td></tr>`;
}

function accountsHtml(r: ReportData): string {
  if (!r.accounts.length) return '';
  const rows = r.accounts.map((a, i) => {
    const last = a.lastActivity ? `${a.lastActivity.payee ? `${e(a.lastActivity.payee)} · ` : ''}${shortDate(a.lastActivity.date)}` : '';
    return listRow(badge(a.name, i), e(a.name), last, signed(a.balance), i === 0);
  });
  return card('Accounts', `${tableOpen()}${rows.join('')}</table>`, {
    right: `<span style="font-size:17px;line-height:23px;font-weight:700;color:${C.text};">${signed(r.netWorth.onBudget)}</span>`,
    sub: 'With the latest transaction in each',
  });
}

function holdingsHtml(r: ReportData): string {
  const blocks = r.loans.map((l, i) => {
    const top = i ? `margin-top:18px;padding-top:18px;border-top:1px solid ${C.line};` : '';
    if (l.error) return `<div style="${top}font-size:14px;line-height:20px;color:${C.text};font-weight:600;">${e(l.nickname)}<div style="font-size:13px;font-weight:400;color:${C.bad};">${e(l.error)}</div></div>`;
    const next = l.nextPayment ? pill(`${money(l.nextPayment.total)} due ${shortDate(l.nextPayment.dueDate)}`, '#5136c4', TINTS[1]!) : pill('No payment due', C.muted, C.track);
    let equity = '';
    if (l.asset) {
      const owned = l.asset.value > 0 ? clampPct((l.asset.equity / l.asset.value) * 100) : 0;
      equity = `<div style="margin-top:12px;">${bar(owned, '#00b894', 12)}</div>${tableOpen('margin-top:6px;')}<tr><td style="${small}">You own ${owned}%: ${signed(l.asset.equity)}</td><td align="right" style="${small}">${e(l.asset.name)} worth ${money(l.asset.value)}</td></tr></table>`;
    }
    return `<div style="${top}">${tableOpen()}<tr><td style="font-size:14px;line-height:20px;font-weight:600;color:${C.text};">${e(l.nickname)}<div style="font-size:20px;line-height:27px;font-weight:700;">${money(l.owed)} <span style="font-size:13px;font-weight:400;color:${C.muted};">owed</span></div></td><td align="right" style="vertical-align:top;">${next}</td></tr></table>${equity}</div>`;
  });
  const others = [...r.otherAssets.map((a) => ({ name: a.name, sub: 'Asset in the tracker', value: a.value })), ...r.offBudget.map((a) => ({ name: a.name, sub: 'Off-budget account', value: a.balance }))];
  const list = others.length
    ? `<div style="${blocks.length ? `margin-top:18px;padding-top:7px;border-top:1px solid ${C.line};` : ''}">${tableOpen()}${others.map((o, i) => listRow(badge(o.name, i + 2), e(o.name), o.sub, signed(o.value), i === 0)).join('')}</table></div>`
    : '';
  const nw = r.netWorth;
  const parts: [string, Cents][] = [
    ['On budget', nw.onBudget],
    ['Off budget', nw.offBudget],
  ];
  if (nw.trackerAssets) parts.push(['Assets in the tracker', nw.trackerAssets]);
  if (nw.trackerLoans) parts.push(['Loans in the tracker', -nw.trackerLoans]);
  const sum = `${tableOpen(`border-collapse:separate;background:#f5f6fc;border-radius:12px;${blocks.length || list ? 'margin-top:18px;' : ''}`)}<tr><td style="padding:12px 16px;">${tableOpen()}${parts
    .map(([label, v]) => `<tr><td style="padding:3px 0;font-size:13px;line-height:18px;color:${C.muted};">${label}</td><td align="right" style="padding:3px 0;font-size:13px;line-height:18px;color:${C.text};">${signed(v)}</td></tr>`)
    .join('')}<tr><td style="padding:8px 0 2px;font-size:14px;line-height:20px;font-weight:700;color:${C.text};">Net worth</td><td align="right" style="padding:8px 0 2px;font-size:15px;line-height:20px;font-weight:700;color:${C.text};">${signed(nw.total)}</td></tr></table></td></tr></table>`;
  return card('Loans, assets and net worth', `${blocks.join('')}${list}${sum}`, { sub: 'A loan or asset linked to an Actual account is counted once.' });
}

// --- custom reports from Actual -----------------------------------------------------------

const MAX_LINES = 8;
const MAX_COLUMNS = 24;
const MAX_TABLE_INTERVALS = 6;

/** The biggest lines in the report's own order, and the rest added up. */
export function topLines(lines: ReportLine[], max = MAX_LINES): { top: ReportLine[]; rest: { count: number; value: Cents; perInterval: Cents[] } | null } {
  if (lines.length <= max) return { top: lines, rest: null };
  const keep = new Set([...lines].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, max - 1));
  const others = lines.filter((l) => !keep.has(l));
  return {
    top: lines.filter((l) => keep.has(l)),
    rest: {
      count: others.length,
      value: others.reduce((s, l) => s + l.value, 0),
      perInterval: others.reduce<Cents[]>((acc, l) => l.perInterval.map((v, i) => (acc[i] ?? 0) + v), []),
    },
  };
}

const TYPE_LABEL: Record<string, string> = { Payment: 'Payments', Deposit: 'Deposits', Net: 'Net', 'Net Payment': 'Net payments', 'Net Deposit': 'Net deposits' };
const UNIT: Record<string, string> = { Daily: 'days', Weekly: 'weeks', Monthly: 'months', Quarterly: 'quarters', Yearly: 'years' };

function customReportHtml(result: CustomReportResult, index: number): string {
  const accent = ACCENTS[index % ACCENTS.length]!;
  const tint = TINTS[index % TINTS.length]!;
  if (!result.ok) {
    return card(e(result.name), `<div style="font-size:14px;line-height:20px;color:${C.muted};">This report isn’t shown because ${e(result.reason)}. Open it in Actual instead.</div>`, { accent });
  }
  const r = result.report;
  const dates = `${shortDate(r.start)} to ${shortDate(r.end)}`;
  const sub = `${r.rangeName ? `${e(r.rangeName)} · ` : ''}${dates}${r.filtered ? ' · filtered' : ''}`;
  const right = pill(TYPE_LABEL[r.balanceType] ?? e(r.balanceType), ACCENTS_ON_TINT[index % TINTS.length]!, tint);
  const n = r.intervals.length;
  const average = n > 1 && !r.dateFiltered ? `<div style="font-size:13px;line-height:18px;font-weight:400;color:${C.muted};">${money(Math.round(r.total / n))} on average over ${n} ${UNIT[r.interval] ?? 'periods'}</div>` : '';
  const hero = `<div style="font-size:28px;line-height:36px;font-weight:700;color:${C.text};">${signed(r.total)}${average}</div>`;
  if (!r.lines.length) return card(e(r.name), `<div style="font-size:14px;line-height:20px;color:${C.muted};">Nothing to show for these dates.</div>`, { accent, sub, right });

  const parts = [hero];
  if (n > 1) {
    const shown = r.intervals.slice(-MAX_COLUMNS);
    // Every label when they fit, else evenly spaced ones ending at the latest.
    const step = shown.length <= 8 ? 1 : Math.ceil(shown.length / 6);
    const last = shown.length - 1;
    const chart = columns(
      shown.map((x, i) => ({
        label: (last - i) % step === 0 ? x.label : '',
        top: shown.length <= 8 && x.value ? compact(x.value) : '',
        bars: [{ value: x.value, color: x.value < 0 ? '#dc3c3d' : accent }],
      })),
      96,
      shown.length > 14 ? 14 : 30,
    );
    parts.push(`<div style="margin-top:14px;">${chart}</div>`);
    if (n > shown.length) parts.push(`<div style="margin-top:6px;${small}">Chart: the latest ${shown.length} of ${n} ${UNIT[r.interval] ?? 'periods'}.</div>`);
  }
  if (r.groupBy !== 'Interval') parts.push(linesHtml(r, accent));
  else if (n > 1) {
    const recent = r.lines.slice(-12);
    parts.push(
      `${tableOpen('margin-top:18px;')}${recent
        .map((l) => `<tr><td style="padding:7px 0;border-top:1px solid ${C.line};font-size:13px;line-height:18px;color:${C.text};">${e(l.name)}</td><td align="right" style="padding:7px 0;border-top:1px solid ${C.line};font-size:13px;line-height:18px;font-weight:600;color:${C.text};">${signed(l.value)}</td></tr>`)
        .join('')}</table>`,
    );
  }
  return card(e(r.name), parts.join(''), { accent, sub, right });
}

function linesHtml(r: CustomReportData, accent: string): string {
  const { top, rest } = topLines(r.lines);
  const size = r.lines.reduce((s, l) => s + Math.abs(l.value), 0);
  const largest = Math.max(1, ...top.map((l) => Math.abs(l.value)), Math.abs(rest?.value ?? 0));
  // Shares only make sense when everything points the same way.
  const oneWay = r.lines.every((l) => l.value >= 0);
  // Colors go to the biggest six, so the strip and the list agree.
  const colored = [...top].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, SERIES.length);
  const colorOf = (l: ReportLine) => (oneWay ? (SERIES[colored.indexOf(l)] ?? REST) : l.value < 0 ? '#dc3c3d' : accent);
  const share = (v: Cents) => (oneWay && size ? `${Math.round((v / size) * 100)}%` : '');
  const out: string[] = [];

  if (oneWay && size && r.lines.length > 1) {
    const gray = r.lines.filter((l) => !colored.includes(l)).reduce((s, l) => s + l.value, 0);
    out.push(`<div style="margin-top:18px;">${strip([...colored.map((l) => ({ value: l.value, color: colorOf(l) })), { value: gray, color: REST }])}</div>`);
  }
  const restName = rest ? `${rest.count} more` : '';

  if (r.overTime && r.intervals.length > 1) {
    const from = Math.max(0, r.intervals.length - MAX_TABLE_INTERVALS);
    const heads = r.intervals.slice(from);
    // Phones get the latest three columns and the total (class mh hides the rest).
    // Padding and lines come from class c, with cellpadding for apps that drop <style>.
    const cls = (i: number) => (i < heads.length - 3 ? 'c mh' : 'c');
    const line = (name: string, dot: string, values: Cents[], total: Cents) =>
      `<tr align="right"><td class="c" align="left" style="white-space:normal">${dot ? `${swatch(dot)}&nbsp; ` : ''}${name}</td>${values
        .slice(from)
        .map((v, i) => `<td class="${cls(i)}">${v ? dollarsHtml(v) : '–'}</td>`)
        .join('')}<td class="c"><strong>${dollarsHtml(total)}</strong></td></tr>`;
    out.push(`<table role="presentation" width="100%" cellpadding="5" cellspacing="0" style="margin-top:12px;border-collapse:collapse;font-size:12px;line-height:17px;color:${C.text};white-space:nowrap">
<tr align="right" style="font-size:11px;color:${C.muted}"><td class="h" align="left">${e(GROUP_LABEL[r.groupBy] ?? r.groupBy)}</td>${heads.map((h, i) => `<td class="h${i < heads.length - 3 ? ' mh' : ''}">${h.label}</td>`).join('')}<td class="h">Total</td></tr>
${top.map((l) => line(e(l.name), colorOf(l), l.perInterval, l.value)).join('')}${rest ? line(restName, REST, rest.perInterval, rest.value) : ''}${line('<strong>Total</strong>', '', r.intervals.map((i) => i.value), r.total)}</table>`);
    if (from) out.push(`<div style="margin-top:8px;${small}">Columns: the latest ${heads.length} ${UNIT[r.interval] ?? 'periods'}. Totals cover all ${r.intervals.length}.</div>`);
    return out.join('');
  }

  const row = (name: string, color: string, v: Cents, sub = '') =>
    `<div style="margin-top:16px">${tableOpen('margin-bottom:5px')}<tr><td>${swatch(color)}&nbsp; ${name}</td><td align="right" style="white-space:nowrap;padding-left:8px"><strong>${signed(v)}</strong>${share(v) ? ` <span style="display:inline-block;width:38px;font-size:12px;color:${C.muted}">${share(v)}</span>` : ''}</td></tr></table>${bar((Math.abs(v) / largest) * 100, color, 6)}${sub}</div>`;
  const kids = (l: ReportLine) => {
    if (!l.children?.length) return '';
    const k = topLines(l.children, 4);
    const text = k.top.map((c) => `${e(c.name)} ${money(c.value)}`);
    if (k.rest) text.push(`${k.rest.count} more ${money(k.rest.value)}`);
    return `<div style="margin-top:5px;${small}">${text.join(' · ')}</div>`;
  };
  out.push(`<div style="font-size:14px;line-height:19px;color:${C.text}">${top.map((l) => row(e(l.name), colorOf(l), l.value, kids(l))).join('')}${rest ? row(restName, REST, rest.value) : ''}</div>`);
  return out.join('');
}

const GROUP_LABEL: Record<string, string> = { CategoryGroup: 'Group' };
const dollarsHtml = (c: Cents) => (c < 0 ? `<span style="color:${C.bad}">${dollars(c)}</span>` : dollars(c));

export function reportHtml(r: ReportData): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(reportSubject(r))}</title>
<style>table,td,th,div,h1,h2,a{${font}}.c{padding:8px 0 8px 8px;border-top:1px solid ${C.line}}.h{padding:0 0 6px 8px;font-weight:600}.c:first-child,.h:first-child{padding-left:0}@media(max-width:560px){.px{padding:20px 18px!important}.tile{display:block!important;width:auto!important;padding:0 0 8px!important}.big{font-size:32px!important;line-height:40px!important}.mh{display:none!important}}</style></head>
<body style="margin:0;padding:0;background:${C.page};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};${font}"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:660px;text-align:left;color:${C.text};${font}">
${heroHtml(r)}
${notesHtml(r)}
${budgetHtml(r)}
${monthsHtml(r)}
${r.customReports.map(customReportHtml).join('\n')}
${watchedHtml(r)}
${accountsHtml(r)}
${holdingsHtml(r)}
<tr><td align="center" style="padding:8px 20px 12px;${small}">Sent by AB Asset Tracker from your own server. Amounts are read from Actual and the tracker; your lender's statements are the official record.</td></tr>
</table></td></tr></table>
</body></html>`;
}

// --- plain text -------------------------------------------------------------------------

export function reportText(r: ReportData): string {
  const out: string[] = [greeting(r), longDate(r.today), ''];
  if (r.notes.length) out.push(...r.notes.map((n) => `Note: ${n}`), '');
  if (r.accounts.length) {
    out.push('ACCOUNTS');
    for (const a of r.accounts) out.push(`  ${a.name}: ${money(a.balance)}`);
    out.push(`  On budget: ${money(r.netWorth.onBudget)}`, '');
  }
  out.push('LOANS, ASSETS AND NET WORTH');
  for (const l of r.loans) {
    if (l.error) out.push(`  ${l.nickname}: ${l.error}`);
    else {
      out.push(`  ${l.nickname}: owe ${money(l.owed)}${l.nextPayment ? `, next payment ${money(l.nextPayment.total)} on ${shortDate(l.nextPayment.dueDate)}` : ''}`);
      if (l.asset) out.push(`    ${l.asset.name}: worth ${money(l.asset.value)}, equity ${money(l.asset.equity)}`);
    }
  }
  for (const a of r.otherAssets) out.push(`  ${a.name}: ${money(a.value)}`);
  for (const a of r.offBudget) out.push(`  ${a.name} (off budget): ${money(a.balance)}`);
  out.push(`  Net worth: ${money(r.netWorth.total)}`, '');
  if (r.budget) {
    const b = r.budget;
    out.push(`BUDGET: ${monthName(b.month).toUpperCase()}`);
    out.push(`  Budgeted: ${money(b.budgeted)}`, `  Spent: ${money(b.spent)}`, `  Left: ${money(b.remaining)}`);
    out.push(`  ${b.percentSpent}% spent, ${b.percentOfMonth}% of the month gone: ${VERDICT[b.verdict].label}`, '');
  }
  out.push('INCOME AND SPENDING');
  for (const m of r.months) {
    out.push(`  ${shortMonth(m.month)}${m.soFar ? ' (so far)' : ''}: income ${money(m.income)}, spent ${money(m.spent)}, saved ${money(m.saved)}`);
  }
  out.push('');
  if (r.watched.length) {
    out.push('WATCHED CATEGORIES (this month / monthly average)');
    for (const w of r.watched) out.push(`  ${w.name}: ${money(w.thisMonth)} / ${money(w.average)}`);
    out.push('');
  }
  for (const result of r.customReports) {
    if (!result.ok) {
      out.push(result.name.toUpperCase(), `  Not shown because ${result.reason}.`, '');
      continue;
    }
    const c = result.report;
    out.push(c.name.toUpperCase(), `  ${c.rangeName ? `${c.rangeName}, ` : ''}${shortDate(c.start)} to ${shortDate(c.end)}`);
    out.push(`  ${TYPE_LABEL[c.balanceType] ?? c.balanceType}: ${money(c.total)}`);
    const { top, rest } = c.groupBy === 'Interval' ? { top: c.lines.slice(-12), rest: null } : topLines(c.lines);
    for (const l of top) out.push(`    ${l.name}: ${money(l.value)}`);
    if (rest) out.push(`    ${rest.count} more: ${money(rest.value)}`);
    out.push('');
  }
  out.push('Sent by AB Asset Tracker from your own server.');
  return out.join('\n');
}
