import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dueRun, LATE_GRACE_MS, nextRun, Scheduler, slotKey } from './schedule.js';

// Local dates: the schedule runs in the tracker's TZ, which Node uses for local time.
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

describe('email schedule', () => {
  // 2026-12-10 is a Thursday (4).
  it('finds the next chosen weekday at the chosen time', () => {
    expect(nextRun([2, 4, 6], '09:00', at(2026, 12, 10, 8, 0))).toEqual(at(2026, 12, 10, 9, 0));
    expect(nextRun([2, 4, 6], '09:00', at(2026, 12, 10, 9, 0))).toEqual(at(2026, 12, 12, 9, 0));
    expect(nextRun([2], '09:00', at(2026, 12, 10, 12, 0))).toEqual(at(2026, 12, 15, 9, 0));
    expect(nextRun([4], '09:00', at(2026, 12, 10, 9, 1))).toEqual(at(2026, 12, 17, 9, 0));
    expect(nextRun([], '09:00', at(2026, 12, 10))).toBeNull();
  });

  it('crosses month and year ends', () => {
    expect(nextRun([5], '07:30', at(2026, 12, 31, 8, 0))).toEqual(at(2027, 1, 1, 7, 30));
  });

  it('treats a send as due only within the grace period', () => {
    expect(dueRun([4], '09:00', at(2026, 12, 10, 9, 0))).toEqual(at(2026, 12, 10, 9, 0));
    expect(dueRun([4], '09:00', at(2026, 12, 10, 9, 10))).toEqual(at(2026, 12, 10, 9, 0));
    expect(dueRun([4], '09:00', new Date(at(2026, 12, 10, 9, 0).getTime() + LATE_GRACE_MS + 60_000))).toBeNull();
    expect(dueRun([4], '09:00', at(2026, 12, 10, 8, 59))).toBeNull();
  });

  it('names each send by its local date and time', () => {
    expect(slotKey(at(2026, 3, 7, 9, 5))).toBe('2026-03-07 09:05');
  });
});

describe('Scheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function make(schedule: { days: number[]; time: string } | null) {
    const runs: string[] = [];
    const scheduler = new Scheduler({ schedule: () => schedule, run: async (slot) => void runs.push(slot) }, () => new Date());
    return { scheduler, runs };
  }

  it('sends at the time and again on the next chosen day', async () => {
    vi.setSystemTime(at(2026, 12, 10, 8, 0));
    const { scheduler, runs } = make({ days: [4, 6], time: '09:00' });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(59 * 60_000);
    expect(runs).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000 + 1_000);
    expect(runs).toEqual(['2026-12-10 09:00']);
    await vi.advanceTimersByTimeAsync(2 * 24 * 60 * 60_000);
    expect(runs.at(-1)).toBe('2026-12-12 09:00');
    scheduler.stop();
  });

  it('makes up a send missed during a short restart', () => {
    vi.setSystemTime(at(2026, 12, 10, 9, 5));
    const { scheduler, runs } = make({ days: [4], time: '09:00' });
    scheduler.start();
    expect(runs).toEqual(['2026-12-10 09:00']);
    scheduler.stop();
  });

  it("doesn't send at once when the time picked in Settings has just passed", () => {
    vi.setSystemTime(at(2026, 12, 10, 8, 0));
    const { scheduler, runs } = make({ days: [4], time: '09:00' });
    scheduler.start();
    vi.setSystemTime(at(2026, 12, 10, 9, 5));
    scheduler.refresh();
    expect(runs).toEqual([]);
    scheduler.stop();
  });

  it('does nothing while the schedule is off', async () => {
    vi.setSystemTime(at(2026, 12, 10, 8, 0));
    const { scheduler, runs } = make(null);
    scheduler.start();
    expect(scheduler.next()).toBeNull();
    await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60_000);
    expect(runs).toEqual([]);
  });
});
