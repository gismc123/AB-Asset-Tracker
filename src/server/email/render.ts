import { formatCents, parseISODate, type Cents } from '../../engine/index.js';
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

const C = {
  text: '#111827',
  muted: '#6b7280',
  line: '#e5e7eb',
  good: '#166534',
  bad: '#b91c1c',
  accent: '#1e3a8a',
};
const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const td = `padding:8px 0;border-bottom:1px solid ${C.line};font-size:14px;color:${C.text};vertical-align:top;`;
const tdR = `${td}text-align:right;white-space:nowrap;`;
const th = `padding:6px 0;border-bottom:2px solid ${C.line};font-size:12px;color:${C.muted};text-transform:uppercase;letter-spacing:.04em;text-align:left;`;
const thR = `${th}text-align:right;`;
const totalTd = `padding:10px 0 0;font-size:15px;font-weight:700;color:${C.text};`;
const signed = (c: Cents) => `<span style="color:${c < 0 ? C.bad : C.text}">${money(c)}</span>`;

function section(title: string, body: string): string {
  return `<tr><td style="padding:24px 28px 4px;">
  <h2 style="margin:0 0 12px;font-size:16px;color:${C.accent};${font}">${e(title)}</h2>
  ${body}
</td></tr>`;
}

function table(head: string, rows: string, foot = ''): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;${font}">
<thead><tr>${head}</tr></thead><tbody>${rows}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ''}</table>`;
}

function accountsHtml(r: ReportData): string {
  if (!r.accounts.length) return '';
  const rows = r.accounts
    .map((a) => {
      const last = a.lastActivity
        ? `<div style="font-size:12px;color:${C.muted};">${a.lastActivity.payee ? `${e(a.lastActivity.payee)} · ` : ''}${shortDate(a.lastActivity.date)}</div>`
        : '';
      return `<tr><td style="${td}">${e(a.name)}${last}</td><td style="${tdR}">${signed(a.balance)}</td></tr>`;
    })
    .join('');
  return section(
    'Accounts',
    table(
      `<th style="${th}">Account</th><th style="${thR}">Balance</th>`,
      rows,
      `<tr><td style="${totalTd}">On budget</td><td style="${totalTd}text-align:right;">${signed(r.netWorth.onBudget)}</td></tr>`,
    ),
  );
}

function holdingsHtml(r: ReportData): string {
  const rows: string[] = [];
  for (const l of r.loans) {
    const next = l.nextPayment ? `Next payment ${money(l.nextPayment.total)} on ${shortDate(l.nextPayment.dueDate)}` : 'No payment due';
    const detail = l.error ? `<span style="color:${C.bad}">${e(l.error)}</span>` : next;
    rows.push(
      `<tr><td style="${td}">${e(l.nickname)}<div style="font-size:12px;color:${C.muted};">${detail}</div></td>` +
        `<td style="${tdR}">${l.error ? '' : `<span style="color:${C.bad}">-${money(l.owed)}</span>`}</td></tr>`,
    );
    if (l.asset && !l.error) {
      rows.push(
        `<tr><td style="${td}padding-left:14px;">${e(l.asset.name)}<div style="font-size:12px;color:${C.muted};">Equity ${signed(l.asset.equity)}</div></td>` +
          `<td style="${tdR}">${money(l.asset.value)}</td></tr>`,
      );
    }
  }
  for (const a of r.otherAssets) rows.push(`<tr><td style="${td}">${e(a.name)}</td><td style="${tdR}">${money(a.value)}</td></tr>`);
  for (const a of r.offBudget) {
    rows.push(`<tr><td style="${td}">${e(a.name)}<div style="font-size:12px;color:${C.muted};">Off-budget account in Actual</div></td><td style="${tdR}">${signed(a.balance)}</td></tr>`);
  }
  const nw = r.netWorth;
  const parts = [`On budget ${money(nw.onBudget)}`, `off budget ${money(nw.offBudget)}`];
  if (nw.trackerAssets) parts.push(`assets in the tracker ${money(nw.trackerAssets)}`);
  if (nw.trackerLoans) parts.push(`loans in the tracker -${money(nw.trackerLoans)}`);
  const foot =
    `<tr><td style="${totalTd}">Net worth</td><td style="${totalTd}text-align:right;">${signed(nw.total)}</td></tr>` +
    `<tr><td colspan="2" style="padding:4px 0 0;font-size:12px;color:${C.muted};">${parts.join(', ')}. A loan or asset linked to an Actual account is counted once.</td></tr>`;
  return section('Loans, assets and net worth', table(`<th style="${th}"></th><th style="${thR}">Value</th>`, rows.join(''), foot));
}

function budgetHtml(r: ReportData): string {
  const b = r.budget;
  if (!b) return '';
  const v = VERDICT[b.verdict];
  const width = Math.max(0, Math.min(100, b.percentSpent));
  const marker = Math.max(0, Math.min(100, b.percentOfMonth));
  const barColor = b.verdict === 'over' ? '#dc2626' : b.verdict === 'ahead' ? '#d97706' : '#16a34a';
  const body = `${table(
    '',
    `<tr><td style="${td}">Budgeted</td><td style="${tdR}">${money(b.budgeted)}</td></tr>
<tr><td style="${td}">Spent</td><td style="${tdR}">${money(b.spent)}</td></tr>
<tr><td style="${td}font-weight:700;">Left</td><td style="${tdR}font-weight:700;">${signed(b.remaining)}</td></tr>`,
  )}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;border-collapse:collapse;">
<tr><td style="background:#e5e7eb;border-radius:4px;height:10px;padding:0;">
<table role="presentation" width="${width}%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr><td style="background:${barColor};height:10px;border-radius:4px;padding:0;font-size:0;line-height:0;">&nbsp;</td></tr></table>
</td></tr></table>
<p style="margin:8px 0 0;font-size:13px;color:${C.muted};${font}">${b.percentSpent}% of the budget spent, ${marker}% of the month gone.</p>
<p style="margin:10px 0 0;${font}"><span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:13px;font-weight:600;color:${v.color};background:${v.bg};">${v.label}</span></p>`;
  return section(`Budget: ${monthName(b.month)}`, body);
}

function monthsHtml(r: ReportData): string {
  const rows = r.months
    .map(
      (m) =>
        `<tr><td style="${td}">${shortMonth(m.month)}${m.soFar ? ' <span style="color:#6b7280;font-size:12px;">(so far)</span>' : ''}</td>` +
        `<td style="${tdR}">${money(m.income)}</td><td style="${tdR}">${money(m.spent)}</td>` +
        `<td style="${tdR}"><span style="color:${m.saved < 0 ? C.bad : C.good};font-weight:600;">${money(m.saved)}</span></td></tr>`,
    )
    .join('');
  return section(
    'Income and spending',
    table(`<th style="${th}">Month</th><th style="${thR}">Income</th><th style="${thR}">Spent</th><th style="${thR}">Saved</th>`, rows) +
      `<p style="margin:8px 0 0;font-size:12px;color:${C.muted};${font}">On-budget accounts only. Transfers between them are left out.</p>`,
  );
}

function watchedHtml(r: ReportData): string {
  if (!r.watched.length) return '';
  const rows = r.watched
    .map((w) => {
      const up = w.thisMonth > w.average && w.average > 0;
      return (
        `<tr><td style="${td}">${e(w.name)}</td><td style="${tdR}">${money(w.thisMonth)}</td>` +
        `<td style="${tdR}color:${C.muted};">${money(w.average)}${up ? ` <span style="color:${C.bad}">&#9650;</span>` : ''}</td></tr>`
      );
    })
    .join('');
  const total = r.watched.reduce((s, w) => s + w.thisMonth, 0);
  return section(
    'Watched categories',
    table(
      `<th style="${th}">Category</th><th style="${thR}">This month</th><th style="${thR}">Monthly average</th>`,
      rows,
      `<tr><td style="${totalTd}">Total</td><td style="${totalTd}text-align:right;">${money(total)}</td><td></td></tr>`,
    ) + `<p style="margin:8px 0 0;font-size:12px;color:${C.muted};${font}">Average of the three whole months before this one.</p>`,
  );
}

export function reportHtml(r: ReportData): string {
  const link = r.budgetUrl
    ? `<p style="margin:16px 0 0;"><a href="${e(r.budgetUrl)}" style="display:inline-block;padding:9px 18px;border-radius:6px;background:#ffffff;color:${C.accent};font-weight:600;font-size:14px;text-decoration:none;">Open Actual</a></p>`
    : '';
  const notes = r.notes.length
    ? `<tr><td style="padding:16px 28px 0;"><div style="padding:10px 12px;border-radius:6px;background:#fef3c7;color:#92400e;font-size:13px;${font}">${r.notes.map(e).join('<br>')}</div></td></tr>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(reportSubject(r))}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:10px;overflow:hidden;${font}">
<tr><td style="padding:28px;background:${C.accent};color:#ffffff;">
  <div style="font-size:13px;opacity:.85;">${longDate(r.today)}</div>
  <h1 style="margin:6px 0 0;font-size:22px;">${e(greeting(r))}</h1>
  ${link}
</td></tr>
${notes}
${accountsHtml(r)}
${holdingsHtml(r)}
${budgetHtml(r)}
${monthsHtml(r)}
${watchedHtml(r)}
<tr><td style="padding:24px 28px;font-size:12px;color:${C.muted};">Sent by AB Asset Tracker from your own server. Amounts are read from Actual and the tracker; your lender's statements are the official record.</td></tr>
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
  out.push('Sent by AB Asset Tracker from your own server.');
  return out.join('\n');
}
