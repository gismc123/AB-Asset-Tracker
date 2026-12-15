import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { exportBackup, restoreBackup } from '../backup.js';
import { Store } from '../db.js';
import { TrackerService } from '../service.js';
import { FakeSource, SAMPLE_SETUP, sampleReport, sampleRow } from '../testing.js';
import type { Mailer, OutgoingEmail, SmtpConfig } from './mailer.js';
import type { CustomReportDef } from './custom-report.js';
import { gatherReport } from './report.js';
import { EmailService } from './service.js';
import { DEFAULT_SETTINGS, EmailSettingsError, EmailStore, parseSettings } from './settings.js';

const GOOD = 'good-token';
const API = '/asset-tracker-api';

// Made-up mail settings; nothing is sent anywhere.
const FORM = {
  enabled: false,
  smtp: { host: 'smtp.example.com', port: 465, security: 'tls', user: 'me@example.com', password: 'not-a-real-password' },
  from: 'me@example.com',
  recipients: ['one@example.com', 'two@example.com'],
  days: [2, 4, 6],
  time: '09:00',
  greetingName: 'Sam',
  budgetUrl: 'https://budget.example.com',
  watchedCategories: ['cat-utilities'],
  customReports: [] as string[],
};

class FakeMailer implements Mailer {
  sent: { smtp: SmtpConfig; message: OutgoingEmail }[] = [];
  fail: Error | null = null;
  async send(smtp: SmtpConfig, message: OutgoingEmail) {
    if (this.fail) throw this.fail;
    this.sent.push({ smtp, message });
  }
}

describe('email settings', () => {
  const parse = (over: Record<string, unknown>) => parseSettings({ ...FORM, ...over }, DEFAULT_SETTINGS);

  it('accepts a complete form and keeps the password apart', () => {
    const { settings, password } = parse({ recipients: 'one@example.com; Two@example.com\none@example.com' });
    expect(password).toBe('not-a-real-password');
    expect(settings.smtp).toEqual({ host: 'smtp.example.com', port: 465, security: 'tls', user: 'me@example.com', passwordSet: true });
    expect(settings.recipients).toEqual(['one@example.com', 'Two@example.com']);
  });

  it('refuses what would break sending', () => {
    const bad: Record<string, unknown>[] = [
      { smtp: { ...FORM.smtp, host: 'https://smtp.example.com' } },
      { smtp: { ...FORM.smtp, port: 70000 } },
      { smtp: { ...FORM.smtp, security: 'ssl3' } },
      { from: 'not an address' },
      { recipients: ['ok@example.com', 'nope'] },
      { recipients: Array.from({ length: 21 }, (_, i) => `r${i}@example.com`) },
      { days: [7] },
      { time: '9am' },
      { budgetUrl: 'javascript:alert(1)' },
      { customReports: [1] },
      { customReports: Array.from({ length: 9 }, (_, i) => `r${i}`) },
      { greetingName: 'Sam\r\nBcc: someone@example.com' },
      { enabled: true, recipients: [] },
      { enabled: true, days: [] },
    ];
    for (const b of bad) expect(() => parse(b), JSON.stringify(b)).toThrow(EmailSettingsError);
  });

  it('keeps the saved password when none is typed, and removes it when asked', () => {
    const store = new EmailStore(new Store(':memory:').db);
    store.save(parse({}).settings, 'secret-1');
    const keep = parseSettings({ ...FORM, smtp: { ...FORM.smtp, password: undefined } }, store.get());
    expect(keep.password).toBeUndefined();
    expect(keep.settings.smtp.passwordSet).toBe(true);
    store.save(keep.settings, keep.password);
    expect(store.password()).toBe('secret-1');
    const remove = parseSettings({ ...FORM, smtp: { ...FORM.smtp, password: '' } }, store.get());
    store.save(remove.settings, remove.password);
    expect(store.password()).toBeNull();
    expect(store.get().smtp.passwordSet).toBe(false);
  });

  it('claims each scheduled send once', () => {
    const store = new EmailStore(new Store(':memory:').db);
    expect(store.claimSlot('2026-12-10 09:00')).toBe(true);
    expect(store.claimSlot('2026-12-10 09:00')).toBe(false);
    expect(store.claimSlot('2026-12-12 09:00')).toBe(true);
  });

  it('leaves the password out of backups and keeps it through a restore', () => {
    const store = new Store(':memory:');
    const email = new EmailStore(store.db);
    email.save(parseSettings(FORM, DEFAULT_SETTINGS).settings, 'secret-1');
    const backup = exportBackup(store.db);
    expect(JSON.stringify(backup)).not.toContain('secret-1');
    expect(backup.tables.email_secret).toBeUndefined();
    expect(backup.tables.email_report).toHaveLength(1);

    const other = new Store(':memory:');
    const otherEmail = new EmailStore(other.db);
    otherEmail.save(DEFAULT_SETTINGS, 'secret-2');
    restoreBackup(other, backup);
    expect(otherEmail.get().recipients).toEqual(FORM.recipients);
    expect(otherEmail.password()).toBe('secret-2');
    expect(() => restoreBackup(other, { ...backup, tables: { ...backup.tables, email_secret: [{ id: 1, smtp_password: 'x' }] } })).toThrow(/doesn't know/);
  });
});

describe('email over HTTP', () => {
  let app: ReturnType<typeof createApp>;
  let mailer: FakeMailer;
  let source: FakeSource;
  let service: TrackerService;
  let emailService: EmailService;
  const authed = (r: request.Test) => r.set('x-actual-token', GOOD);

  beforeEach(() => {
    source = new FakeSource();
    source.addAccount('chk', 'Checking', [{ date: '2026-01-01', amount: 250_000 }], false);
    source.budgetMonths['2026-12'] = { budgeted: 200_000, spent: 50_000 };
    source.activity = [
      { accountId: 'chk', date: '2026-12-03', amount: -4_200, categoryId: 'cat-utilities', income: false, transfer: false, payee: 'Power Co' },
    ];
    const store = new Store(':memory:');
    service = new TrackerService(store, source, () => '2026-12-10');
    mailer = new FakeMailer();
    let now = new Date(2026, 11, 10, 9, 0).getTime();
    const email = new EmailService({
      store: new EmailStore(store.db),
      mailer,
      gather: (s) =>
        gatherReport({ source, holdings: () => service.holdings(), today: '2026-12-10', greetingName: s.greetingName, budgetUrl: s.budgetUrl, watchedCategories: s.watchedCategories, customReports: s.customReports }),
      customReports: () => source.getCustomReports(),
      timeZone: 'Etc/UTC',
      now: () => new Date((now += 60_000)),
      log: () => undefined,
    });
    emailService = email;
    app = createApp({ service, validateToken: async (t) => t === GOOD, uiDir: '/nonexistent', summaryToken: undefined, email });
  });

  it('sends each scheduled report once, and only while the schedule is on', async () => {
    await authed(request(app).put(`${API}/email`).send(FORM));
    await emailService.runScheduled('2026-12-10 09:00');
    expect(mailer.sent).toHaveLength(0); // schedule off
    await authed(request(app).put(`${API}/email`).send({ ...FORM, enabled: true }));
    await emailService.runScheduled('2026-12-10 09:00');
    await emailService.runScheduled('2026-12-10 09:00');
    expect(mailer.sent).toHaveLength(1);
    mailer.fail = new Error('boom');
    await expect(emailService.runScheduled('2026-12-12 09:00')).resolves.toBeUndefined();
    const status = await authed(request(app).get(`${API}/email`));
    expect(status.body.lastRun).toMatchObject({ ok: false, message: 'Sending failed: boom' });
  });

  it('needs a login for every email route', async () => {
    expect((await request(app).get(`${API}/email`)).status).toBe(401);
    expect((await request(app).put(`${API}/email`).send(FORM)).status).toBe(401);
    expect((await request(app).get(`${API}/email/preview`)).status).toBe(401);
    expect((await request(app).get(`${API}/email/reports`)).status).toBe(401);
    expect((await request(app).post(`${API}/email/test`)).status).toBe(401);
    expect((await request(app).post(`${API}/email/send`)).status).toBe(401);
  });

  it('saves the settings and never sends the password back', async () => {
    const saved = await authed(request(app).put(`${API}/email`).send(FORM));
    expect(saved.status).toBe(200);
    const got = await authed(request(app).get(`${API}/email`));
    expect(got.body.settings).toMatchObject({ recipients: FORM.recipients, smtp: { host: 'smtp.example.com', passwordSet: true } });
    expect(JSON.stringify(got.body)).not.toContain('not-a-real-password');
    expect(got.body.nextRun).toBeNull(); // schedule off
    const bad = await authed(request(app).put(`${API}/email`).send({ ...FORM, from: 'nope' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/From must be an email address/);
  });

  it('turns the schedule on only when the setup is complete', async () => {
    const res = await authed(request(app).put(`${API}/email`).send({ ...FORM, enabled: true, smtp: { ...FORM.smtp, password: undefined } }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/SMTP password/);
    const on = await authed(request(app).put(`${API}/email`).send({ ...FORM, enabled: true }));
    expect(on.status).toBe(200);
    expect(on.body.nextRun).not.toBeNull();
  });

  it('previews, tests and sends the report through the saved mail server', async () => {
    const loan = await authed(request(app).post(`${API}/loans`).send({ nickname: 'Mortgage', type: 'mortgage', setup: SAMPLE_SETUP }));
    expect(loan.status).toBe(201);
    expect((await authed(request(app).post(`${API}/email/test`))).status).toBe(400); // nothing saved yet
    await authed(request(app).put(`${API}/email`).send(FORM));

    const preview = await authed(request(app).get(`${API}/email/preview`));
    expect(preview.status).toBe(200);
    expect(preview.body.subject).toBe('Budget report: Thu, Dec 10');
    expect(preview.body.html).toContain('Checking');
    expect(preview.body.html).toContain('Mortgage');
    expect(preview.body.html).toContain('Utilities');
    expect(mailer.sent).toHaveLength(0);

    const test = await authed(request(app).post(`${API}/email/test`));
    expect(test.status).toBe(200);
    expect(mailer.sent[0]!.smtp).toEqual({ host: 'smtp.example.com', port: 465, security: 'tls', user: 'me@example.com', passwordSet: true, password: 'not-a-real-password' });
    expect(mailer.sent[0]!.message.subject).toMatch(/test email/);

    const sent = await authed(request(app).post(`${API}/email/send`));
    expect(sent.status).toBe(200);
    expect(sent.body.to).toEqual(FORM.recipients);
    expect(mailer.sent[1]!.message).toMatchObject({ from: 'me@example.com', to: FORM.recipients, subject: 'Budget report: Thu, Dec 10' });
    expect(mailer.sent[1]!.message.text).toContain('Utilities: $42.00');
    const status = await authed(request(app).get(`${API}/email`));
    expect(status.body.lastRun).toMatchObject({ ok: true, message: 'Sent to one@example.com, two@example.com' });
  });

  it('lists the custom reports in Actual and puts the picked ones in the email, in order', async () => {
    const def = (id: string, name: string, over: Partial<CustomReportDef> = {}) => sampleReport({ id, name, ...over });
    source.customReports = [def('a', 'Alpha'), def('b', 'Beta <b>'), def('c', 'Budgeted one', { balanceType: 'Budgeted' }), def('d', 'Broken')];
    const rows = { assets: [], debts: [sampleRow({ date: '2026-12', category: 'cat-utilities', amount: -4_200 })] };
    source.reportRows = { a: rows, b: rows };

    const list = await authed(request(app).get(`${API}/email/reports`));
    expect(list.body[0]).toEqual({ id: 'a', name: 'Alpha', summary: 'Payment by Category, This month', unsupported: null });
    expect(list.body[2].unsupported).toMatch(/budgeted amounts/);

    const saved = await authed(request(app).put(`${API}/email`).send({ ...FORM, customReports: ['b', 'a', 'c', 'd', 'deleted'] }));
    expect(saved.body.settings.customReports).toEqual(['b', 'a', 'c', 'd', 'deleted']);
    const { html, text } = (await authed(request(app).get(`${API}/email/preview`))).body;
    expect(html.indexOf('Beta &lt;b&gt;')).toBeGreaterThan(0);
    expect(html.indexOf('Beta &lt;b&gt;')).toBeLessThan(html.indexOf('Alpha'));
    expect(text).toContain('ALPHA\n  This month, Dec 1, 2026 to Dec 31, 2026\n  Payments: $42.00\n    Utilities: $42.00');
    // One that can't be worked out says so and doesn't stop the rest.
    expect(text).toContain('BUDGETED ONE\n  Not shown because it shows budgeted amounts');
    expect(text).toMatch(/BROKEN\n {2}Not shown because/);
    expect(html).toContain('A report you picked is no longer in Actual');
  });

  it('says why sending failed and records it', async () => {
    await authed(request(app).put(`${API}/email`).send(FORM));
    mailer.fail = Object.assign(new Error('Invalid login: 535 not accepted'), { code: 'EAUTH' });
    const res = await authed(request(app).post(`${API}/email/send`));
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('The mail server refused the user name or password.');
    const status = await authed(request(app).get(`${API}/email`));
    expect(status.body.lastRun).toMatchObject({ ok: false });
  });

  it("doesn't send when the budget can't be read", async () => {
    await authed(request(app).put(`${API}/email`).send(FORM));
    source.down = true;
    const res = await authed(request(app).post(`${API}/email/send`));
    expect(res.status).toBe(503);
    expect(mailer.sent).toHaveLength(0);
  });
});
