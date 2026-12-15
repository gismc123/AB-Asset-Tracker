import { HttpError } from '../service.js';
import { unsupportedReason, type CustomReportDef } from './custom-report.js';
import { describeSmtpError, type Mailer, type OutgoingEmail } from './mailer.js';
import { reportHtml, reportSubject, reportText } from './render.js';
import type { ReportData } from './report.js';
import { Scheduler } from './schedule.js';
import { EmailSettingsError, EmailStore, missingForSending, parseSettings, type EmailSettings, type EmailStatus } from './settings.js';

export interface RenderedReport {
  subject: string;
  html: string;
  text: string;
}

/** A custom report saved in Actual, for the picker. */
export interface ReportChoice {
  id: string;
  name: string;
  /** What it shows, such as "Payment by Category, Last 6 months". */
  summary: string;
  /** Why it can't be in the email; null when it can. */
  unsupported: string | null;
}

export interface EmailServiceDeps {
  store: EmailStore;
  mailer: Mailer;
  /** Read the report's numbers for these settings. */
  gather(settings: EmailSettings): Promise<ReportData>;
  /** The custom reports saved in Actual. */
  customReports(): Promise<CustomReportDef[]>;
  timeZone: string;
  now?: () => Date;
  log?: (message: string) => void;
}

/** Shortest gap between two emails sent from the settings screen. */
const MANUAL_COOLDOWN_MS = 10_000;

/**
 * The email report: its settings, a preview, a test email, sending now, and
 * the schedule. One email goes out at a time.
 */
export class EmailService {
  readonly scheduler: Scheduler;
  private sending: Promise<unknown> | null = null;
  private lastManual = 0;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;

  constructor(private readonly deps: EmailServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.log(`[asset-tracker] ${m}`));
    this.scheduler = new Scheduler(
      {
        schedule: () => {
          const s = this.deps.store.get();
          return s.enabled ? { days: s.days, time: s.time } : null;
        },
        run: (slot) => this.runScheduled(slot),
      },
      this.now,
    );
  }

  status(): EmailStatus {
    const next = this.scheduler.next();
    return {
      settings: this.deps.store.get(),
      lastRun: this.deps.store.lastRun(),
      nextRun: next ? next.toISOString() : null,
      timeZone: this.deps.timeZone,
    };
  }

  save(body: unknown): EmailStatus {
    try {
      const { settings, password } = parseSettings(body, this.deps.store.get());
      this.deps.store.save(settings, password);
    } catch (e) {
      if (e instanceof EmailSettingsError) throw new HttpError(400, e.message);
      throw e;
    }
    this.scheduler.refresh();
    return this.status();
  }

  async reportChoices(): Promise<ReportChoice[]> {
    return (await this.deps.customReports()).map((r) => ({
      id: r.id,
      name: r.name,
      summary: `${r.balanceType} by ${r.groupBy === 'CategoryGroup' ? 'Category and group' : r.groupBy}, ${r.isDateStatic ? `${r.startDate} to ${r.endDate}` : r.dateRange}`,
      unsupported: unsupportedReason(r),
    }));
  }

  async preview(): Promise<RenderedReport> {
    return this.render(await this.deps.gather(this.deps.store.get()));
  }

  /** A short email that checks the mail settings without reading the budget. */
  async sendTest(): Promise<{ to: string[] }> {
    const s = this.ready();
    return this.manual(async () => {
      await this.send(s, {
        subject: 'AB Asset Tracker: test email',
        text: 'This is a test from AB Asset Tracker. Your email settings work, so scheduled reports can be sent to this address.',
        html: '<p style="font-family:sans-serif;">This is a test from AB Asset Tracker. Your email settings work, so scheduled reports can be sent to this address.</p>',
      });
      return { to: s.recipients };
    });
  }

  /** The full report, now, to the saved recipients. */
  async sendNow(): Promise<{ to: string[] }> {
    const s = this.ready();
    return this.manual(async () => {
      await this.sendReport(s);
      return { to: s.recipients };
    });
  }

  private ready(): EmailSettings {
    const s = this.deps.store.get();
    const missing = missingForSending(s);
    if (missing.length) throw new HttpError(400, `Fill in and save first: ${missing.join(', ')}`);
    return s;
  }

  private async manual<T>(fn: () => Promise<T>): Promise<T> {
    if (this.sending) throw new HttpError(409, 'An email is being sent already. Try again in a moment.');
    const wait = this.lastManual + MANUAL_COOLDOWN_MS - this.now().getTime();
    if (wait > 0) throw new HttpError(429, `Wait ${Math.ceil(wait / 1000)} seconds before sending another email.`);
    this.lastManual = this.now().getTime();
    const run = fn();
    this.sending = run;
    try {
      return await run;
    } finally {
      this.sending = null;
    }
  }

  private render(data: ReportData): RenderedReport {
    return { subject: reportSubject(data), html: reportHtml(data), text: reportText(data) };
  }

  private async sendReport(s: EmailSettings) {
    let data: ReportData;
    try {
      data = await this.deps.gather(s);
    } catch (e) {
      const message = `Could not read the budget for the report: ${(e as Error).message}`;
      this.deps.store.recordRun({ at: this.now().toISOString(), ok: false, message });
      throw new HttpError(503, message);
    }
    const { subject, html, text } = this.render(data);
    await this.send(s, { subject, html, text }, true);
  }

  /** Send, and record the result as the last run when `record`. Failures become a 502 with a readable message. */
  private async send(s: EmailSettings, content: Omit<OutgoingEmail, 'from' | 'to'>, record = false) {
    const smtp = { ...s.smtp, password: this.deps.store.password() };
    try {
      await this.deps.mailer.send(smtp, { from: s.from, to: s.recipients, ...content });
      if (record) this.deps.store.recordRun({ at: this.now().toISOString(), ok: true, message: `Sent to ${s.recipients.join(', ')}` });
    } catch (e) {
      const message = describeSmtpError(e);
      if (record) this.deps.store.recordRun({ at: this.now().toISOString(), ok: false, message });
      throw new HttpError(502, message);
    }
  }

  /** A scheduled send. Never throws; the result is the last run shown in Settings. */
  async runScheduled(slot: string): Promise<void> {
    const s = this.deps.store.get();
    if (!s.enabled || missingForSending(s).length) return;
    if (!this.deps.store.claimSlot(slot)) return;
    while (this.sending) await this.sending.catch(() => undefined);
    const run = this.sendReport(s);
    this.sending = run;
    try {
      await run;
      this.log(`emailed the report to ${s.recipients.length} recipient(s) (${slot})`);
    } catch (e) {
      this.log(`the scheduled email report failed (${slot}): ${(e as Error).message}`);
    } finally {
      if (this.sending === run) this.sending = null;
    }
  }
}
