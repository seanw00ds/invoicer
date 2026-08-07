import { describe, it, expect } from 'vitest';
import {
  Client, Draft, defaultDays, applyCommands, lines, total,
  totalHours, weeksCovered, needsExtraConfirmation, summary,
} from '../src/invoice';
import { parseCorrection } from '../src/parser';
import { fromISO, toISO } from '../src/dates';

const ACME: Client = {
  id: 'acme-supplies',
  name: 'Acme Supplies',
  address: '12 Example Rd, Sampletown NSW 2000',
  email: 'office@example.com',
  contactName: 'Alex',
  rate: 50,
  defaultDays: [2, 4],
  defaultStart: 480,
  defaultEnd: 960,
};

const WEEK = fromISO('2026-08-03');

function draft(): Draft {
  return {
    number: 63,
    client: ACME,
    weekStart: WEEK,
    days: defaultDays(ACME, WEEK),
    adjustments: [],
  };
}

/** Convenience: run a chat message against a draft the way the bot does. */
function say(d: Draft, message: string): Draft {
  const parsed = parseCorrection(message, d.weekStart);
  expect(parsed.ok, parsed.errors.join('; ')).toBe(true);
  return applyCommands(d, parsed.commands);
}

describe('defaultDays', () => {
  it('produces Tuesday and Thursday at the usual hours', () => {
    const days = defaultDays(ACME, WEEK);
    expect(days.map((d) => toISO(d.date))).toEqual(['2026-08-04', '2026-08-06']);
    expect(days.every((d) => d.startMin === 480 && d.endMin === 960)).toBe(true);
  });
});

describe('a standard week', () => {
  it('bills 15 hours at $750', () => {
    const d = draft();
    expect(totalHours(d)).toBe(15);
    expect(total(d)).toBe(750);
    expect(lines(d)).toHaveLength(2);
  });

  it('describes the days exactly as prior invoices do', () => {
    expect(lines(draft())[0].description)
      .toBe('Acme Supplies Tuesday 4th Aug 8:00am - 16:00pm');
  });
});

describe('corrections', () => {
  it('handles the worked example', () => {
    const d = say(draft(), 'no thu, add mon 6:30-3 install, tue 8-2');
    expect(lines(d).map((l) => l.description)).toEqual([
      'Acme Supplies Monday 3rd Aug 6:30am - 15:00pm (Install)',
      'Acme Supplies Tuesday 4th Aug 8:00am - 14:00pm',
    ]);
    expect(totalHours(d)).toBe(14);
    expect(total(d)).toBe(700);
  });

  it('replaces rather than duplicates when a day is amended', () => {
    const d = say(draft(), 'tue 8-2');
    expect(d.days.filter((x) => toISO(x.date) === '2026-08-04')).toHaveLength(1);
  });

  it('keeps days sorted after adding an earlier one', () => {
    const d = say(draft(), 'add mon 8-4');
    expect(d.days.map((x) => toISO(x.date)))
      .toEqual(['2026-08-03', '2026-08-04', '2026-08-06']);
  });

  it('can empty the week', () => {
    const d = say(say(draft(), 'no tue'), 'no thu');
    expect(total(d)).toBe(0);
    expect(summary(d)).toContain('Nothing to bill');
  });
});

describe('rate integrity', () => {
  it('always takes the rate from the client record', () => {
    // The $33 on invoice #60 was possible only because the rate was hand-typed
    // per line. There is no code path here that accepts a per-line rate.
    const d = say(draft(), 'add mon 6:30-3 install');
    expect(lines(d).every((l) => l.rate === 50 || l.description.startsWith('Adjust')))
      .toBe(true);
  });
});

describe('adjustments', () => {
  it('carries the $15 correction from invoice #60', () => {
    const d = applyCommands(draft(), [{
      kind: 'adjustment',
      amount: 15,
      description: 'Adjustment - Invoice 60 rate correction (9 Jul)',
    }]);
    expect(total(d)).toBe(765);
    expect(lines(d)).toHaveLength(3);
    expect(lines(d)[2].amount).toBe(15);
  });

  it('does not count an adjustment as worked hours', () => {
    const d = applyCommands(draft(), [
      { kind: 'adjustment', amount: 15, description: 'x' },
    ]);
    expect(totalHours(d)).toBe(15);
  });
});

describe('weeksCovered', () => {
  it('counts one week for a normal invoice', () => {
    expect(weeksCovered(draft())).toBe(1);
  });

  it('counts two when a skipped week rolled forward', () => {
    const d = { ...draft(), days: [...draft().days, ...defaultDays(ACME, fromISO('2026-07-27'))] };
    expect(weeksCovered(d)).toBe(2);
  });

  it('counts none for an empty draft', () => {
    expect(weeksCovered({ ...draft(), days: [] })).toBe(0);
  });
});

describe('circuit breaker', () => {
  it('stays quiet at normal totals', () => {
    expect(needsExtraConfirmation(draft())).toBe(false);
  });

  it('trips when accumulated days exceed $2000', () => {
    let d = draft();
    for (const wk of ['2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27']) {
      d = { ...d, days: [...d.days, ...defaultDays(ACME, fromISO(wk))] };
    }
    expect(total(d)).toBeGreaterThan(2000);
    expect(needsExtraConfirmation(d)).toBe(true);
    expect(summary(d)).toContain('⚠');
  });
});

describe('summary', () => {
  it('reads like the confirmation message', () => {
    const s = summary(draft());
    expect(s).toContain('Invoice #63');
    expect(s).toContain('Tue 4th Aug');
    expect(s).toContain('Thu 6th Aug');
    expect(s).toContain('$750.00');
    expect(s).toContain('15h');
  });
});
