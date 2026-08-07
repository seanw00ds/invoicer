import { describe, it, expect } from 'vitest';
import { bodyText, subjectFor } from '../src/email';
import { Client, Draft, defaultDays, applyCommands } from '../src/invoice';
import { fromISO } from '../src/dates';

const CLIENT: Client = {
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

const draft: Draft = {
  number: 63,
  client: CLIENT,
  weekStart: WEEK,
  days: defaultDays(CLIENT, WEEK),
  adjustments: [],
};

describe('subjectFor', () => {
  it('matches the subject line Sean has always used', () => {
    expect(subjectFor(draft)).toBe('Invoice 63');
  });
});

describe('bodyText', () => {
  it('greets Alex by name, spelled correctly', () => {
    // Sean addressed her as "Christina" on invoices 57 and 59.
    const body = bodyText(draft, fromISO('2026-08-07'));
    expect(body).toContain('Hey Alex,');
    expect(body).not.toContain('Christina');
  });

  it('says "this week" when the days are in the current week', () => {
    expect(bodyText(draft, fromISO('2026-08-07')))
      .toContain("invoice for this week's work");
  });

  it('says "last week" once the week has rolled over', () => {
    expect(bodyText(draft, fromISO('2026-08-11')))
      .toContain("invoice for last week's work");
  });

  it('says "the last couple of weeks" when days span two weeks', () => {
    const twoWeeks = {
      ...draft,
      days: [...draft.days, ...defaultDays(CLIENT, fromISO('2026-07-27'))],
    };
    expect(bodyText(twoWeeks, fromISO('2026-08-07')))
      .toContain('the last couple of weeks of work');
  });

  it('explains an adjustment that carries a note', () => {
    const withNote = applyCommands(draft, [{
      kind: 'adjustment',
      amount: 15,
      description: 'Adjustment - Invoice 60 rate correction (9 Jul)',
    }]);
    withNote.adjustments[0].note =
      'I also noticed I put the wrong rate on one of the days on invoice 60.';

    const body = bodyText(withNote, fromISO('2026-08-07'));
    expect(body).toContain('wrong rate');
    // The note sits between the opening line and the sign off.
    expect(body.indexOf('wrong rate')).toBeGreaterThan(body.indexOf('Attached is'));
    expect(body.indexOf('wrong rate')).toBeLessThan(body.indexOf('Thanks,'));
  });

  it('says nothing extra when an adjustment has no note', () => {
    const bare = applyCommands(draft, [
      { kind: 'adjustment', amount: 15, description: 'Adjustment' },
    ]);
    expect(bodyText(bare, fromISO('2026-08-07')))
      .toBe(bodyText(draft, fromISO('2026-08-07')));
  });

  it('contains no dashes, which Sean does not use', () => {
    const body = bodyText(draft, fromISO('2026-08-07'));
    expect(body).not.toMatch(/[—–]|--/);
  });
});
