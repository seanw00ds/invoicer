import { describe, it, expect } from 'vitest';
import { parseCorrection, parseTimeRange } from '../src/parser';
import { fromISO, toISO } from '../src/dates';

const WEEK = fromISO('2026-08-03'); // the Monday

describe('parseTimeRange', () => {
  it.each([
    ['8-4', 480, 960],
    ['8:00-16:00', 480, 960],
    ['6:30-3', 390, 900],
    ['8am-4pm', 480, 960],
    ['8:00am - 16:00pm', 480, 960],
    ['9:15-15:00', 555, 900],
    ['8 to 2', 480, 840],
  ])('reads %s', (input, start, end) => {
    expect(parseTimeRange(input)).toEqual({ startMin: start, endMin: end });
  });

  it('rejects a range with no times in it', () => {
    expect(parseTimeRange('sometime tuesday')).toBeNull();
  });
});

describe('parseCorrection', () => {
  it('drops a day', () => {
    const r = parseCorrection('no thu', WEEK);
    expect(r.ok).toBe(true);
    expect(r.commands).toHaveLength(1);
    expect(r.commands[0]).toMatchObject({ kind: 'remove' });
    expect(toISO((r.commands[0] as any).date)).toBe('2026-08-06');
  });

  it('adds a labelled day', () => {
    const r = parseCorrection('add mon 6:30-3 install', WEEK);
    expect(r.ok).toBe(true);
    expect(r.commands[0]).toMatchObject({
      kind: 'upsert', startMin: 390, endMin: 900, label: 'Install',
    });
    expect(toISO((r.commands[0] as any).date)).toBe('2026-08-03');
  });

  it('amends an existing day', () => {
    const r = parseCorrection('tue 8-2', WEEK);
    expect(r.ok).toBe(true);
    expect(r.commands[0]).toMatchObject({ kind: 'upsert', startMin: 480, endMin: 840 });
  });

  it('handles the worked example end to end', () => {
    const r = parseCorrection('no thu, add mon 6:30-3 install, tue 8-2', WEEK);
    expect(r.ok).toBe(true);
    expect(r.commands.map((c) => c.kind)).toEqual(['remove', 'upsert', 'upsert']);
  });

  it.each(['send', 'ok', 'yes', 'confirm'])('treats %s as send', (word) => {
    expect(parseCorrection(word, WEEK).commands[0]).toEqual({ kind: 'send' });
  });

  it.each(['skip', 'none', 'nothing'])('treats %s as skip', (word) => {
    expect(parseCorrection(word, WEEK).commands[0]).toEqual({ kind: 'skip' });
  });

  it('reads an adjustment line', () => {
    const r = parseCorrection('adjustment 15 invoice 60 rate correction', WEEK);
    expect(r.ok).toBe(true);
    expect(r.commands[0]).toMatchObject({ kind: 'adjustment', amount: 15 });
  });

  it('finds the day token even when it is not the first word', () => {
    const r = parseCorrection('install mon 8-4', WEEK);
    expect(r.ok).toBe(true);
    expect(r.commands[0]).toMatchObject({ kind: 'upsert', label: 'Install' });
  });

  describe('refuses to guess', () => {
    it('rejects a day with unreadable hours rather than assuming the default', () => {
      const r = parseCorrection('tue sometime in the morning', WEEK);
      expect(r.ok).toBe(false);
      expect(r.commands).toHaveLength(0);
    });

    it('fails the whole message when one clause is bad', () => {
      const r = parseCorrection('no thu, blah blah', WEEK);
      expect(r.ok).toBe(false);
      expect(r.errors).toHaveLength(1);
    });

    it('rejects an empty message', () => {
      expect(parseCorrection('   ', WEEK).ok).toBe(false);
    });
  });
});
