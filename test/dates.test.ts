import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ordinal, weekdayName, formatTime, hoursFor, todayInSydney,
  mondayOfWeek, dayMonth, issueDate, lineDescription, fromISO, addDays,
} from '../src/dates';

describe('ordinal', () => {
  it('handles the suffixes Sean has got wrong by hand', () => {
    // "30rd" on #60 and "21tst" on #62 were both hand-typed
    expect(ordinal(30)).toBe('30th');
    expect(ordinal(21)).toBe('21st');
  });

  it('handles the teens exception', () => {
    expect([11, 12, 13].map(ordinal)).toEqual(['11th', '12th', '13th']);
  });

  it('handles the rest', () => {
    expect([1, 2, 3, 4, 22, 23, 31].map(ordinal))
      .toEqual(['1st', '2nd', '3rd', '4th', '22nd', '23rd', '31st']);
  });
});

describe('weekdayName', () => {
  // Every one of these was mislabelled on a real invoice.
  it.each([
    ['2026-05-28', 'Thursday'],  // #57 called it Tuesday
    ['2026-06-04', 'Thursday'],  // #57 called it Tuesday
    ['2026-01-13', 'Tuesday'],   // #39 called it Monday
    ['2026-03-05', 'Thursday'],  // #45 called it Tuesday
    ['2025-09-08', 'Monday'],    // #31 called it Tuesday
    ['2026-08-04', 'Tuesday'],
    ['2026-08-06', 'Thursday'],
  ])('%s is a %s', (iso, expected) => {
    expect(weekdayName(fromISO(iso))).toBe(expected);
  });
});

describe('formatTime', () => {
  it('reproduces the existing invoice format, malformed pm included', () => {
    expect(formatTime(8 * 60)).toBe('8:00am');
    expect(formatTime(16 * 60)).toBe('16:00pm');
    expect(formatTime(6 * 60 + 30)).toBe('6:30am');
    expect(formatTime(12 * 60)).toBe('12:00pm');
    expect(formatTime(15 * 60 + 15)).toBe('15:15pm');
  });
});

describe('hoursFor', () => {
  it('deducts lunch only past 6.5 hours', () => {
    expect(hoursFor(8 * 60, 16 * 60)).toBe(7.5);         // 8h span
    expect(hoursFor(10 * 60, 16 * 60 + 30)).toBe(6.5);   // exactly 6.5, no deduction
    expect(hoursFor(8 * 60, 12 * 60 + 30)).toBe(4.5);    // short day
    expect(hoursFor(6 * 60 + 30, 15 * 60)).toBe(8);      // install start
  });

  it('matches every one of the 75 audited work days', () => {
    const csv = readFileSync(
      fileURLToPath(new URL('./fixtures/ledger.csv', import.meta.url)), 'utf8');
    const rows = csv.trim().split('\n').slice(1);
    const timeRe = /(\d{1,2}):(\d{2})(?:am|pm)?\s*-\s*(\d{1,2}):(\d{2})(?:am|pm)?/;

    let checked = 0;
    for (const row of rows) {
      const cols = row.split(',');
      const billed = Number(cols[4]);
      const description = cols.slice(7).join(',');
      const m = timeRe.exec(description);
      if (!m) continue;
      const start = Number(m[1]) * 60 + Number(m[2]);
      const end = Number(m[3]) * 60 + Number(m[4]);
      expect(hoursFor(start, end), description).toBe(billed);
      checked++;
    }
    expect(checked).toBe(75);
  });
});

describe('todayInSydney', () => {
  it('is a day ahead of UTC late in the UTC day', () => {
    // 23:30 UTC on 6 Aug is 09:30 on 7 Aug in Sydney (AEST, UTC+10)
    expect(todayInSydney(new Date('2026-08-06T23:30:00Z')))
      .toEqual({ y: 2026, m: 8, d: 7 });
  });

  it('agrees with UTC earlier in the UTC day', () => {
    expect(todayInSydney(new Date('2026-08-06T04:00:00Z')))
      .toEqual({ y: 2026, m: 8, d: 6 });
  });

  it('handles the AEDT offset in January', () => {
    // 13:30 UTC on 14 Jan is 00:30 on 15 Jan in Sydney (AEDT, UTC+11)
    expect(todayInSydney(new Date('2026-01-14T13:30:00Z')))
      .toEqual({ y: 2026, m: 1, d: 15 });
  });
});

describe('mondayOfWeek', () => {
  it('finds Monday from any weekday', () => {
    expect(mondayOfWeek(fromISO('2026-08-06'))).toEqual(fromISO('2026-08-03'));
    expect(mondayOfWeek(fromISO('2026-08-03'))).toEqual(fromISO('2026-08-03'));
  });

  it('treats Sunday as closing the week, not opening it', () => {
    expect(mondayOfWeek(fromISO('2026-08-09'))).toEqual(fromISO('2026-08-03'));
  });

  it('crosses a month boundary', () => {
    expect(mondayOfWeek(fromISO('2026-09-02'))).toEqual(fromISO('2026-08-31'));
  });
});

describe('formatting', () => {
  it('builds a line identical to the ones on invoice #62', () => {
    expect(lineDescription('Acme Supplies', fromISO('2026-07-21'), 8 * 60, 16 * 60))
      .toBe('Acme Supplies Tuesday 21st Jul 8:00am - 16:00pm');
  });

  it('appends a label when there is one', () => {
    expect(lineDescription('Acme Supplies', fromISO('2026-04-02'), 6 * 60 + 30, 15 * 60, 'Install'))
      .toBe('Acme Supplies Thursday 2nd Apr 6:30am - 15:00pm (Install)');
  });

  it('formats the issue date the way Invoice Generator does', () => {
    expect(issueDate(fromISO('2026-07-31'))).toBe('Jul 31, 2026');
  });

  it('formats day and month', () => {
    expect(dayMonth(fromISO('2026-08-04'))).toBe('4th Aug');
  });
});

describe('addDays', () => {
  it('rolls over a year boundary', () => {
    expect(addDays(fromISO('2025-12-31'), 1)).toEqual(fromISO('2026-01-01'));
  });
  it('goes backwards', () => {
    expect(addDays(fromISO('2026-03-01'), -1)).toEqual(fromISO('2026-02-28'));
  });
});
