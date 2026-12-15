import { useEffect, useMemo, useState } from 'react';
import type { CategoryGroup, EmailSettingsInput, EmailStatus, RenderedReport, ReportChoice, SmtpSecurity, TrackerClient } from '../api.js';

interface Props {
  client: TrackerClient;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SECURITY: { id: SmtpSecurity; label: string; port: number }[] = [
  { id: 'tls', label: 'SSL/TLS (usually port 465)', port: 465 },
  { id: 'starttls', label: 'STARTTLS (usually port 587)', port: 587 },
  { id: 'none', label: 'None (a relay on your own network, usually port 25)', port: 25 },
];

interface Form {
  enabled: boolean;
  host: string;
  port: string;
  security: SmtpSecurity;
  user: string;
  /** What's typed. Empty with `passwordSet` keeps the saved one. */
  password: string;
  removePassword: boolean;
  from: string;
  recipients: string;
  days: number[];
  time: string;
  greetingName: string;
  budgetUrl: string;
  watchedCategories: string[];
  customReports: string[];
}

function toForm(s: EmailStatus['settings']): Form {
  return {
    enabled: s.enabled,
    host: s.smtp.host,
    port: String(s.smtp.port),
    security: s.smtp.security,
    user: s.smtp.user,
    password: '',
    removePassword: false,
    from: s.from,
    recipients: s.recipients.join('\n'),
    days: s.days,
    time: s.time,
    greetingName: s.greetingName,
    budgetUrl: s.budgetUrl,
    watchedCategories: s.watchedCategories,
    customReports: s.customReports,
  };
}

function toInput(f: Form, enabled = f.enabled): EmailSettingsInput {
  return {
    enabled,
    smtp: {
      host: f.host.trim(),
      port: Number(f.port),
      security: f.security,
      user: f.user.trim(),
      ...(f.removePassword ? { password: '' } : f.password ? { password: f.password } : {}),
    },
    from: f.from.trim(),
    recipients: f.recipients
      .split(/[,;\n]/)
      .map((r) => r.trim())
      .filter(Boolean),
    days: f.days,
    time: f.time,
    greetingName: f.greetingName.trim(),
    budgetUrl: f.budgetUrl.trim(),
    watchedCategories: f.watchedCategories,
    customReports: f.customReports,
  };
}

/** The server's limit (MAX_CUSTOM_REPORTS). */
const MAX_REPORTS = 8;
/** Gmail hides the end of an email bigger than this. */
const GMAIL_LIMIT = 102 * 1024;

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Shows the greeting as the scheduled email will have it (same hours as the server's greeting()). */
function greetingHint(f: Form): string {
  const hour = Number(f.time.slice(0, 2));
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = f.greetingName.trim();
  const example = f.time ? ` Your ${f.time} email will start with: “${part}${name ? `, ${name}` : ''}”.` : '';
  return `Type only a name, such as Sam, or leave it empty. “Good morning”, “Good afternoon” or “Good evening” is added for you, depending on when the email is sent.${example}`;
}

/** Settings for the scheduled email report: mail server, who gets it, when, and what's in it. */
export function EmailReportView({ client }: Props) {
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [groups, setGroups] = useState<CategoryGroup[] | null>(null);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [reports, setReports] = useState<ReportChoice[] | null>(null);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [preview, setPreview] = useState<RenderedReport | null>(null);

  useEffect(() => {
    client.email().then(
      (s) => {
        setStatus(s);
        setForm(toForm(s.settings));
      },
      (e: Error) => setError(e.message),
    );
    client.emailReports().then(setReports, (e: Error) => setReportsError(e.message));
    client.categories().then(setGroups, (e: Error) => setGroupsError(e.message));
  }, [client]);

  const saved = useMemo(() => (status ? JSON.stringify(toInput(toForm(status.settings))) : ''), [status]);
  const dirty = !!form && JSON.stringify(toInput(form)) !== saved;

  if (!form || !status) {
    return error ? <div className="mt-note bad">{error}</div> : <div className="mt-empty">Loading…</div>;
  }

  const set = <K extends keyof Form>(key: K) => (value: Form[K]) => {
    setForm({ ...form, [key]: value });
    setDone(null);
  };

  const act = async (label: string, fn: () => Promise<string | void>) => {
    setBusy(label);
    setError(null);
    setDone(null);
    try {
      const message = await fn();
      if (message) setDone(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = (enabled = form.enabled) =>
    act('save', async () => {
      const next = await client.saveEmail(toInput(form, enabled));
      setStatus(next);
      setForm(toForm(next.settings));
      return enabled !== status.settings.enabled ? (enabled ? 'Schedule turned on.' : 'Schedule turned off.') : 'Saved.';
    });
  const refreshStatus = async () => setStatus(await client.email());

  const pickSecurity = (security: SmtpSecurity) => {
    const known = SECURITY.map((s) => String(s.port));
    const port = known.includes(form.port) || !form.port ? String(SECURITY.find((s) => s.id === security)!.port) : form.port;
    setForm({ ...form, security, port });
  };
  const toggleDay = (d: number) => set('days')(form.days.includes(d) ? form.days.filter((x) => x !== d) : [...form.days, d].sort());
  const toggleCategory = (id: string) =>
    set('watchedCategories')(form.watchedCategories.includes(id) ? form.watchedCategories.filter((x) => x !== id) : [...form.watchedCategories, id]);

  const toggleReport = (id: string) =>
    set('customReports')(form.customReports.includes(id) ? form.customReports.filter((x) => x !== id) : [...form.customReports, id]);
  const goneReports = reports ? form.customReports.filter((id) => !reports.some((r) => r.id === id)) : [];
  const previewSize = preview ? new Blob([preview.html]).size : 0;

  const last = status.lastRun;
  const saveFirst = dirty ? 'Save your changes first.' : undefined;

  return (
    <>
      <div className="mt-card">
        <h3>Schedule</h3>
        <p className="mt-sub" style={{ marginTop: 0 }}>
          A summary of your accounts, loans, assets, net worth, this month's budget and recent spending, plus any reports and categories you
          pick below. While the schedule is on, it's emailed on the days and at the time you choose. It only reads from Actual.
        </p>
        <p className="mt-sub">
          To set it up: fill in the mail server and recipients, <strong>Save</strong>, press <strong>Send test email</strong> at the bottom, then
          come back here to turn the schedule on.
        </p>
        <div className="mt-row" style={{ marginTop: 10 }}>
          <span className={`mt-pill ${status.settings.enabled ? 'paid' : ''}`}>{status.settings.enabled ? 'Schedule on' : 'Schedule off'}</span>
          {status.settings.enabled && status.nextRun && <span>Next email {when(status.nextRun)}</span>}
          <span className="mt-spacer" />
          <button
            type="button"
            className={`mt-btn ${status.settings.enabled ? '' : 'primary'}`}
            disabled={!!busy}
            onClick={() => void save(!status.settings.enabled)}
          >
            {status.settings.enabled ? (dirty ? 'Save and turn off' : 'Turn off') : 'Save and turn on'}
          </button>
        </div>
        {last && (
          <div className={`mt-note ${last.ok ? 'good' : 'bad'}`} style={{ marginTop: 10 }}>
            Last report {when(last.at)}: {last.message}
          </div>
        )}
      </div>

      <div className="mt-card">
        <h3>Mail server</h3>
        <p className="mt-sub" style={{ marginTop: 0 }}>
          The outgoing (SMTP) server of your email provider; its help pages list these settings. For Gmail, use <code>smtp.gmail.com</code> with
          SSL/TLS on port 465. For iCloud, use <code>smtp.mail.me.com</code> with STARTTLS on port 587. Both need an app password, which you
          create in your Google or Apple account, not your normal password.
        </p>
        <div className="mt-form-section">
          <Field id="email-host" label="SMTP server" hint="Only the server's name, such as smtp.example.com. No https:// and no port.">
            <input id="mt-email-host" className="mt-input" value={form.host} autoComplete="off" onChange={(e) => set('host')(e.target.value)} />
          </Field>
          <Field id="email-security" label="Encryption">
            <select id="mt-email-security" className="mt-select" style={{ width: '100%' }} value={form.security} onChange={(e) => pickSecurity(e.target.value as SmtpSecurity)}>
              {SECURITY.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
          <Field id="email-port" label="Port">
            <input id="mt-email-port" className="mt-input" inputMode="numeric" value={form.port} onChange={(e) => set('port')(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field id="email-user" label="User name" hint="Usually your email address. Leave empty if the server needs no login.">
            <input id="mt-email-user" className="mt-input" value={form.user} autoComplete="off" onChange={(e) => set('user')(e.target.value)} />
          </Field>
          <Field
            id="email-password"
            label="Password"
            hint={status.settings.smtp.passwordSet && !form.removePassword ? 'A password is saved. Type a new one to replace it.' : 'Saved on your server only. It is never shown again and is left out of backups.'}
          >
            <input
              id="mt-email-password"
              className="mt-input"
              type="password"
              autoComplete="new-password"
              placeholder={status.settings.smtp.passwordSet && !form.removePassword ? '••••••••' : ''}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value, removePassword: false })}
            />
            {status.settings.smtp.passwordSet && (
              <label className="hint" style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
                <input type="checkbox" checked={form.removePassword} onChange={(e) => setForm({ ...form, removePassword: e.target.checked, password: '' })} />
                Remove the saved password
              </label>
            )}
          </Field>
          <Field id="email-from" label="From address" hint="The address the report is sent from. Most providers only accept the address you log in with.">
            <input id="mt-email-from" className="mt-input" type="email" value={form.from} onChange={(e) => set('from')(e.target.value)} />
          </Field>
        </div>
      </div>

      <div className="mt-card">
        <h3>Who gets it, and when</h3>
        <div className="mt-form-section">
          <Field id="email-recipients" label="Recipients" hint="One address per line, or separated by commas. Up to 20. Everyone gets the same email and can see the other addresses.">
            <textarea id="mt-email-recipients" className="mt-input" rows={3} value={form.recipients} onChange={(e) => set('recipients')(e.target.value)} />
          </Field>
          <div className="mt-field">
            <label>Days</label>
            <div className="mt-row" role="group" aria-label="Days to send">
              {DAYS.map((label, d) => (
                <label key={d} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontWeight: 400 }}>
                  <input type="checkbox" checked={form.days.includes(d)} onChange={() => toggleDay(d)} />
                  {label}
                </label>
              ))}
            </div>
            <div className="hint">The report goes out once on each day you tick.</div>
          </div>
          <Field id="email-time" label="Time" hint={`In the ${status.timeZone} time zone. To change the zone, set TZ in .env, then run docker compose up -d.`}>
            <input id="mt-email-time" type="time" className="mt-input" value={form.time} onChange={(e) => set('time')(e.target.value)} />
          </Field>
        </div>
      </div>

      <div className="mt-card">
        <h3>What's in it</h3>
        <div className="mt-form-section">
          <Field id="email-greeting" label="Name in the greeting" hint={greetingHint(form)}>
            <input id="mt-email-greeting" className="mt-input" maxLength={80} value={form.greetingName} onChange={(e) => set('greetingName')(e.target.value)} />
          </Field>
          <Field id="email-url" label="Link to Actual" hint="Optional. The full address you open Actual at, starting with https:// or http://. It adds an Open Actual button to the email.">
            <input id="mt-email-url" className="mt-input" placeholder="https://budget.example.com" value={form.budgetUrl} onChange={(e) => set('budgetUrl')(e.target.value)} />
          </Field>
        </div>
        <div className="mt-field" style={{ marginTop: 14 }}>
          <label>Reports from Actual</label>
          <div className="hint" style={{ marginTop: 0, marginBottom: 8 }}>
            Custom reports you made and saved on Actual's Reports page. Actual's built-in cards, such as Net Worth and Cash Flow, aren't listed. Pick
            up to {MAX_REPORTS}; they appear in the email in the order you tick them, shown by the number after each name. If you change a report in
            Actual and save it, the next email uses the new version.
          </div>
          {reportsError && <div className="mt-note warn">Couldn't load the reports from Actual: {reportsError}</div>}
          {!reports && !reportsError && <div className="mt-empty">Loading reports…</div>}
          {reports && !reports.length && <div className="mt-empty">No custom reports are saved in Actual yet.</div>}
          {goneReports.length > 0 && (
            <div className="mt-note warn" style={{ marginBottom: 8 }}>
              {goneReports.length === 1 ? 'A report you picked is' : `${goneReports.length} reports you picked are`} no longer in Actual.{' '}
              <button type="button" className="mt-btn small" onClick={() => set('customReports')(form.customReports.filter((id) => !goneReports.includes(id)))}>
                Remove
              </button>
            </div>
          )}
          {reports?.map((r) => {
            const place = form.customReports.indexOf(r.id);
            const full = place < 0 && form.customReports.length >= MAX_REPORTS;
            return (
              <label key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontWeight: 400, padding: '4px 0' }}>
                <input type="checkbox" checked={place >= 0} disabled={place < 0 && (full || !!r.unsupported)} onChange={() => toggleReport(r.id)} />
                <span>
                  {r.name}
                  {place >= 0 && form.customReports.length > 1 ? ` (${place + 1})` : ''}
                  <span className="hint" style={{ display: 'block', marginTop: 0 }}>
                    {r.unsupported ? `Can't be emailed: ${r.unsupported}.` : r.summary}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="mt-field" style={{ marginTop: 14 }}>
          <label>Watched categories</label>
          <div className="hint" style={{ marginTop: 0, marginBottom: 8 }}>
            Optional. Spending categories to keep an eye on. The email compares what you've spent in each so far this month with its monthly average
            over the three months before.
          </div>
          {groupsError && <div className="mt-note warn">Couldn't load the categories from Actual: {groupsError}</div>}
          {!groups && !groupsError && <div className="mt-empty">Loading categories…</div>}
          {groups && (
            <div className="mt-form-section">
              {groups
                .filter((g) => g.categories.length)
                .map((g) => (
                  <fieldset key={g.id} style={{ border: 0, padding: 0, margin: 0 }}>
                    <legend style={{ fontWeight: 600, marginBottom: 4 }}>{g.name}</legend>
                    {g.categories.map((c) => (
                      <label key={c.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400, padding: '2px 0' }}>
                        <input type="checkbox" checked={form.watchedCategories.includes(c.id)} onChange={() => toggleCategory(c.id)} />
                        {c.name}
                      </label>
                    ))}
                  </fieldset>
                ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-card">
        <div className="mt-row">
          <button type="button" className="mt-btn primary" disabled={!!busy || !dirty} onClick={() => void save()}>
            {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="mt-btn"
            disabled={!!busy}
            onClick={() =>
              void act('preview', async () => {
                setPreview(await client.previewEmail());
              })
            }
          >
            {busy === 'preview' ? 'Reading the budget…' : 'Preview'}
          </button>
          <button
            type="button"
            className="mt-btn"
            disabled={!!busy || dirty}
            title={saveFirst}
            onClick={() => void act('test', async () => `Test email sent to ${(await client.testEmail()).to.join(', ')}.`)}
          >
            {busy === 'test' ? 'Sending…' : 'Send test email'}
          </button>
          <button
            type="button"
            className="mt-btn"
            disabled={!!busy || dirty}
            title={saveFirst}
            onClick={() =>
              void act('send', async () => {
                const { to } = await client.sendEmail().finally(() => void refreshStatus().catch(() => undefined));
                return `Report sent to ${to.join(', ')}.`;
              })
            }
          >
            {busy === 'send' ? 'Sending…' : 'Send report now'}
          </button>
          {dirty && <span className="mt-kpi-note">You have unsaved changes. Save them before sending. Preview shows the saved settings, without these changes.</span>}
        </div>
        <p className="mt-sub" style={{ marginBottom: 0 }}>
          <strong>Preview</strong> shows the report here and sends nothing. <strong>Send test email</strong> sends a short message, without any
          budget figures, to check the mail server. <strong>Send report now</strong> sends the full report. Both go to all saved recipients, even
          when the schedule is off.
        </p>
        {error && (
          <div className="mt-note bad" style={{ marginTop: 10 }} role="alert">
            {error}
          </div>
        )}
        {done && (
          <div className="mt-note good" style={{ marginTop: 10 }} role="status">
            {done}
          </div>
        )}
      </div>

      {preview && (
        <div className="mt-card">
          <div className="mt-row">
            <h3 style={{ margin: 0 }}>Preview: {preview.subject}</h3>
            <span className="mt-spacer" />
            <button type="button" className="mt-btn small" onClick={() => setPreview(null)}>
              Close
            </button>
          </div>
          <p className="mt-sub">This is the email as it would go out now, with the saved settings. Nothing was sent.</p>
          {previewSize > GMAIL_LIMIT && (
            <div className="mt-note warn" style={{ marginBottom: 10 }}>
              This email is {Math.round(previewSize / 1024)} KB. Gmail hides the end of emails over 102 KB behind a link, so consider picking fewer reports.
            </div>
          )}
          {/* sandbox with no permissions: the email's HTML can't run scripts or reach the page. */}
          <iframe title="Email preview" sandbox="" srcDoc={preview.html} style={{ width: '100%', height: 900, border: '1px solid var(--border)', borderRadius: 8, background: '#fff' }} />
        </div>
      )}
    </>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="mt-field">
      <label htmlFor={`mt-${id}`}>{label}</label>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}
