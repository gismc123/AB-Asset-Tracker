/**
 * When the email report goes out: chosen days of the week at one local time,
 * in the tracker's timezone (the TZ setting, which Node uses for local
 * dates). Kept to days and a time instead of a cron line, so the settings
 * screen can offer checkboxes.
 */

/** Wake at least this often to look again, so a clock or timezone change can't leave a timer far off. */
const MAX_SLEEP_MS = 60 * 60_000;
/** A send that comes due while the tracker was down still goes out if it starts again within this long. */
export const LATE_GRACE_MS = 15 * 60_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** `2026-12-10 09:00`, in local time. Identifies one scheduled send. */
export function slotKey(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** The first scheduled moment strictly after `after`, or null when no days are chosen. */
export function nextRun(days: readonly number[], time: string, after: Date): Date | null {
  if (!days.length) return null;
  const [h, m] = time.split(':').map(Number);
  for (let i = 0; i <= 7; i++) {
    const at = new Date(after.getFullYear(), after.getMonth(), after.getDate() + i, h, m, 0, 0);
    if (days.includes(at.getDay()) && at.getTime() > after.getTime()) return at;
  }
  return null;
}

/** The latest scheduled moment at or before `now`, within the grace period, or null. */
export function dueRun(days: readonly number[], time: string, now: Date): Date | null {
  const candidate = nextRun(days, time, new Date(now.getTime() - LATE_GRACE_MS - 1));
  return candidate && candidate.getTime() <= now.getTime() ? candidate : null;
}

export interface ScheduleSource {
  /** Days and time to send, or null when the schedule is off. */
  schedule(): { days: number[]; time: string } | null;
  /** Send the report for this slot. Never throws. */
  run(slot: string): Promise<void>;
}

/** Sends the report at each scheduled time. Call `refresh` after the settings change. */
export class Scheduler {
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  /**
   * Sends due before this moment are not made up. At start it is 0, so a
   * send missed during a short restart still goes out; after a settings
   * change it is the time of the change, so picking a time a few minutes ago
   * doesn't send at once.
   */
  private notBefore = 0;

  constructor(
    private readonly source: ScheduleSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  start() {
    this.stopped = false;
    this.notBefore = 0;
    this.tick();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  refresh() {
    if (this.stopped) return;
    this.notBefore = this.now().getTime();
    this.tick();
  }

  /** When the next send is due, for the settings screen. */
  next(): Date | null {
    const s = this.source.schedule();
    return s ? nextRun(s.days, s.time, this.now()) : null;
  }

  private tick() {
    clearTimeout(this.timer);
    const s = this.source.schedule();
    if (!s) return;
    const now = this.now();
    const due = dueRun(s.days, s.time, now);
    if (due && due.getTime() >= this.notBefore) void this.source.run(slotKey(due));
    const next = nextRun(s.days, s.time, now);
    if (!next) return;
    const wait = Math.min(Math.max(next.getTime() - now.getTime(), 1_000), MAX_SLEEP_MS);
    this.timer = setTimeout(() => this.tick(), wait);
    this.timer.unref?.();
  }
}
