import type Database from 'better-sqlite3';

/**
 * Settings for the scheduled email report, kept in the tracker's database
 * and edited on the Settings screen, so nothing about email goes in .env.
 * The SMTP password lives in a table of its own that backups leave out, and
 * is never sent back to the browser.
 */

export type SmtpSecurity = 'tls' | 'starttls' | 'none';
export const SMTP_SECURITY: SmtpSecurity[] = ['tls', 'starttls', 'none'];

export interface EmailSettings {
  /** Send on the schedule. Test emails and "Send now" work either way. */
  enabled: boolean;
  smtp: {
    host: string;
    port: number;
    /** tls: encrypted from the start (usually port 465). starttls: upgraded after connecting (usually 587). none: plain, for a relay on the same network. */
    security: SmtpSecurity;
    user: string;
    /** Never the password itself: only whether one is saved. */
    passwordSet: boolean;
  };
  from: string;
  recipients: string[];
  /** Days of the week to send on, 0 = Sunday. */
  days: number[];
  /** Local time to send, HH:MM (24-hour), in the tracker's TZ. */
  time: string;
  /** Name in the greeting. Empty: no name. */
  greetingName: string;
  /** Link to Actual shown at the top of the email. Empty: no link. */
  budgetUrl: string;
  /** Actual category ids to list on their own, such as dining out or hobbies. */
  watchedCategories: string[];
  /** Ids of custom reports saved in Actual to include, in the order to show them. */
  customReports: string[];
}

export interface EmailRun {
  at: string;
  ok: boolean;
  message: string;
}

/** What the settings screen gets: the settings, the last run and the next scheduled one. */
export interface EmailStatus {
  settings: EmailSettings;
  lastRun: EmailRun | null;
  /** ISO time of the next scheduled send; null when the schedule is off or has no days. */
  nextRun: string | null;
  /** The timezone the schedule runs in. */
  timeZone: string;
}

export const DEFAULT_SETTINGS: EmailSettings = {
  enabled: false,
  smtp: { host: '', port: 465, security: 'tls', user: '', passwordSet: false },
  from: '',
  recipients: [],
  days: [2, 4, 6],
  time: '09:00',
  greetingName: '',
  budgetUrl: '',
  watchedCategories: [],
  customReports: [],
};

/** A problem with what was entered, in words for the settings screen. */
export class EmailSettingsError extends Error {}

const MAX_RECIPIENTS = 20;
const MAX_WATCHED = 50;
/** Keeps the email a sensible length; Gmail cuts off long ones. */
export const MAX_CUSTOM_REPORTS = 8;
/** Deliberately simple: one @, no spaces or brackets, a dot in the domain. The mail server has the last word. */
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$|^\[[0-9A-Fa-f:.]+\]$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isEmailAddress = (v: string) => v.length <= 254 && EMAIL.test(v);

function text(b: Record<string, unknown>, key: string, max: number, label: string): string {
  const v = b[key];
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new EmailSettingsError(`${label} must be text`);
  const t = v.trim();
  if (t.length > max) throw new EmailSettingsError(`${label} is too long (at most ${max} characters)`);
  if (/[\r\n]/.test(t)) throw new EmailSettingsError(`${label} must be on one line`);
  return t;
}

/** Recipients as a list, or as text separated by commas, semicolons or new lines. */
export function parseRecipients(v: unknown): string[] {
  const parts = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : v === undefined || v === null ? [] : null;
  if (!parts) throw new EmailSettingsError('Recipients must be a list of email addresses');
  const out: string[] = [];
  for (const p of parts) {
    if (typeof p !== 'string') throw new EmailSettingsError('Recipients must be a list of email addresses');
    const a = p.trim();
    if (!a) continue;
    if (!isEmailAddress(a)) throw new EmailSettingsError(`"${a}" is not an email address`);
    if (!out.some((o) => o.toLowerCase() === a.toLowerCase())) out.push(a);
  }
  if (out.length > MAX_RECIPIENTS) throw new EmailSettingsError(`At most ${MAX_RECIPIENTS} recipients`);
  return out;
}

export interface SettingsInput {
  settings: EmailSettings;
  /** undefined: keep the saved password. '': remove it. Anything else: the new password. */
  password: string | undefined;
}

/**
 * Check what the settings screen sent. Every field is required except the
 * password, which is kept when left out. Turning the schedule on needs a
 * complete setup, so a half-filled form can't start sending.
 */
export function parseSettings(body: unknown, current: EmailSettings): SettingsInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new EmailSettingsError('Expected a JSON object');
  const b = body as Record<string, unknown>;
  const smtp = (b.smtp && typeof b.smtp === 'object' && !Array.isArray(b.smtp) ? b.smtp : {}) as Record<string, unknown>;

  const host = text(smtp, 'host', 253, 'SMTP server');
  if (host && !HOST.test(host)) throw new EmailSettingsError('SMTP server must be a host name such as smtp.example.com, without http:// or a port');
  const port = smtp.port === undefined || smtp.port === null || smtp.port === '' ? 465 : Number(smtp.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new EmailSettingsError('SMTP port must be a whole number from 1 to 65535');
  const security = smtp.security ?? 'tls';
  if (!SMTP_SECURITY.includes(security as SmtpSecurity)) throw new EmailSettingsError('Encryption must be tls, starttls or none');
  const user = text(smtp, 'user', 254, 'SMTP user name');

  let password: string | undefined;
  if (smtp.password !== undefined && smtp.password !== null) {
    if (typeof smtp.password !== 'string') throw new EmailSettingsError('SMTP password must be text');
    if (smtp.password.length > 1024) throw new EmailSettingsError('SMTP password is too long');
    if (/[\r\n]/.test(smtp.password)) throw new EmailSettingsError('SMTP password must be on one line');
    password = smtp.password;
  }

  const from = text(b, 'from', 254, 'From address');
  if (from && !isEmailAddress(from)) throw new EmailSettingsError('From must be an email address, such as reports@example.com');
  const recipients = parseRecipients(b.recipients);

  const daysIn = b.days ?? [];
  if (!Array.isArray(daysIn) || daysIn.some((d) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) {
    throw new EmailSettingsError('Days must be a list of weekday numbers, 0 (Sunday) to 6 (Saturday)');
  }
  const days = [...new Set(daysIn as number[])].sort((x, y) => x - y);
  const time = b.time === undefined ? '09:00' : b.time;
  if (typeof time !== 'string' || !TIME.test(time)) throw new EmailSettingsError('Time must be like 09:00 (24-hour)');

  const greetingName = text(b, 'greetingName', 80, 'Greeting name');
  const budgetUrl = text(b, 'budgetUrl', 500, 'Link to Actual');
  if (budgetUrl && !/^https?:\/\/[^\s"'<>]+$/.test(budgetUrl)) throw new EmailSettingsError('Link to Actual must start with https:// or http://');

  const watchedIn = b.watchedCategories ?? [];
  if (!Array.isArray(watchedIn) || watchedIn.some((c) => typeof c !== 'string' || !c || c.length > 200)) {
    throw new EmailSettingsError('Watched categories must be a list of category ids');
  }
  if (watchedIn.length > MAX_WATCHED) throw new EmailSettingsError(`At most ${MAX_WATCHED} watched categories`);

  const reportsIn = b.customReports ?? [];
  if (!Array.isArray(reportsIn) || reportsIn.some((c) => typeof c !== 'string' || !c || c.length > 200)) {
    throw new EmailSettingsError('Reports from Actual must be a list of report ids');
  }
  const customReports = [...new Set(reportsIn as string[])];
  if (customReports.length > MAX_CUSTOM_REPORTS) throw new EmailSettingsError(`At most ${MAX_CUSTOM_REPORTS} reports from Actual`);

  if (b.enabled !== undefined && typeof b.enabled !== 'boolean') throw new EmailSettingsError('enabled must be true or false');
  const enabled = b.enabled === true;

  const passwordSet = password === undefined ? current.smtp.passwordSet : password !== '';
  const settings: EmailSettings = {
    enabled,
    smtp: { host, port, security: security as SmtpSecurity, user, passwordSet },
    from,
    recipients,
    days,
    time,
    greetingName,
    budgetUrl,
    watchedCategories: [...new Set(watchedIn as string[])],
    customReports,
  };
  if (enabled) {
    const missing = missingForSending(settings);
    if (missing.length) throw new EmailSettingsError(`To turn on the schedule, fill in: ${missing.join(', ')}`);
    if (!days.length) throw new EmailSettingsError('To turn on the schedule, pick at least one day');
  }
  return { settings, password };
}

/** What still has to be filled in before an email can go out. */
export function missingForSending(s: EmailSettings): string[] {
  const missing: string[] = [];
  if (!s.smtp.host) missing.push('SMTP server');
  if (!s.from) missing.push('From address');
  if (!s.recipients.length) missing.push('Recipients');
  if (s.smtp.user && !s.smtp.passwordSet) missing.push('SMTP password');
  return missing;
}

interface Row {
  enabled: number;
  smtp_host: string;
  smtp_port: number;
  smtp_security: SmtpSecurity;
  smtp_user: string;
  from_address: string;
  recipients: string;
  days: string;
  send_time: string;
  greeting_name: string;
  budget_url: string;
  watched_categories: string;
  custom_reports: string;
  last_run_at: string | null;
  last_run_ok: number | null;
  last_run_message: string | null;
  last_slot: string | null;
}

const jsonList = <T>(v: string, fallback: T[]): T[] => {
  try {
    const parsed = JSON.parse(v) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
};

/** The email report's rows in the tracker database. */
export class EmailStore {
  constructor(private readonly db: Database.Database) {}

  private row(): Row | undefined {
    return this.db.prepare(`SELECT * FROM email_report WHERE id = 1`).get() as Row | undefined;
  }

  get(): EmailSettings {
    const r = this.row();
    const passwordSet = !!this.password();
    if (!r) return { ...DEFAULT_SETTINGS, smtp: { ...DEFAULT_SETTINGS.smtp, passwordSet } };
    return {
      enabled: r.enabled === 1,
      smtp: { host: r.smtp_host, port: r.smtp_port, security: r.smtp_security, user: r.smtp_user, passwordSet },
      from: r.from_address,
      recipients: jsonList<string>(r.recipients, []),
      days: jsonList<number>(r.days, []),
      time: r.send_time,
      greetingName: r.greeting_name,
      budgetUrl: r.budget_url,
      watchedCategories: jsonList<string>(r.watched_categories, []),
      customReports: jsonList<string>(r.custom_reports, []),
    };
  }

  /** Save the settings, and the password when `password` isn't undefined ('' removes it). */
  save(s: EmailSettings, password: string | undefined) {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO email_report (id, enabled, smtp_host, smtp_port, smtp_security, smtp_user, from_address, recipients, days,
                                     send_time, greeting_name, budget_url, watched_categories, custom_reports, updated_at)
           VALUES (1, @enabled, @host, @port, @security, @user, @from, @recipients, @days, @time, @greetingName, @budgetUrl, @watched, @reports, @now)
           ON CONFLICT (id) DO UPDATE SET enabled = excluded.enabled, smtp_host = excluded.smtp_host, smtp_port = excluded.smtp_port,
             smtp_security = excluded.smtp_security, smtp_user = excluded.smtp_user, from_address = excluded.from_address,
             recipients = excluded.recipients, days = excluded.days, send_time = excluded.send_time,
             greeting_name = excluded.greeting_name, budget_url = excluded.budget_url,
             watched_categories = excluded.watched_categories, custom_reports = excluded.custom_reports, updated_at = excluded.updated_at`,
        )
        .run({
          enabled: s.enabled ? 1 : 0,
          host: s.smtp.host,
          port: s.smtp.port,
          security: s.smtp.security,
          user: s.smtp.user,
          from: s.from,
          recipients: JSON.stringify(s.recipients),
          days: JSON.stringify(s.days),
          time: s.time,
          greetingName: s.greetingName,
          budgetUrl: s.budgetUrl,
          watched: JSON.stringify(s.watchedCategories),
          reports: JSON.stringify(s.customReports),
          now: new Date().toISOString(),
        });
      if (password === '') this.db.prepare(`DELETE FROM email_secret WHERE id = 1`).run();
      else if (password !== undefined) {
        this.db
          .prepare(`INSERT INTO email_secret (id, smtp_password) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET smtp_password = excluded.smtp_password`)
          .run(password);
      }
    })();
  }

  /** The saved SMTP password, for sending only. */
  password(): string | null {
    const r = this.db.prepare(`SELECT smtp_password FROM email_secret WHERE id = 1`).get() as { smtp_password: string } | undefined;
    return r?.smtp_password ?? null;
  }

  lastRun(): EmailRun | null {
    const r = this.row();
    if (!r?.last_run_at) return null;
    return { at: r.last_run_at, ok: r.last_run_ok === 1, message: r.last_run_message ?? '' };
  }

  /** The scheduled send last claimed, so a restart in the same minute doesn't send twice. */
  lastSlot(): string | null {
    return this.row()?.last_slot ?? null;
  }

  /**
   * Claim a scheduled send. False when it was already claimed (by an
   * earlier run, before a restart).
   */
  claimSlot(slot: string): boolean {
    if (!this.row()) this.save(DEFAULT_SETTINGS, undefined);
    return (
      this.db.prepare(`UPDATE email_report SET last_slot = ? WHERE id = 1 AND (last_slot IS NULL OR last_slot <> ?)`).run(slot, slot).changes > 0
    );
  }

  recordRun(run: EmailRun) {
    if (!this.row()) this.save(DEFAULT_SETTINGS, undefined);
    this.db
      .prepare(`UPDATE email_report SET last_run_at = ?, last_run_ok = ?, last_run_message = ? WHERE id = 1`)
      .run(run.at, run.ok ? 1 : 0, run.message.slice(0, 1000));
  }
}
