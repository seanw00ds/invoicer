/**
 * The correction grammar.
 *
 * Deliberately deterministic rather than LLM-backed: the domain is about ten
 * shapes wide, replies need to be instant and free, and above all it must never
 * invent hours. Anything it cannot parse is rejected wholesale -- a partially
 * applied correction is worse than none.
 */

import { CivilDate, addDays, mondayOfWeek, toISO } from './dates';

export type Command =
  | { kind: 'send' }
  | { kind: 'skip' }
  | { kind: 'clear' }
  | { kind: 'remove'; date: CivilDate }
  | { kind: 'upsert'; date: CivilDate; startMin: number; endMin: number; label: string | null }
  | { kind: 'adjustment'; amount: number; description: string };

export interface ParseResult {
  ok: boolean;
  commands: Command[];
  errors: string[];
}

const DAY_TOKENS: Record<string, number> = {
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
  sun: 0, sunday: 0,
};

/** Resolve a weekday token to a concrete date within the invoice's week. */
function dateForDay(dayIdx: number, weekStart: CivilDate): CivilDate {
  // weekStart is a Monday; Sunday closes the week.
  const offset = dayIdx === 0 ? 6 : dayIdx - 1;
  return addDays(weekStart, offset);
}

const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm)?`;
const RANGE_RE = new RegExp(`${TIME}\\s*(?:-|to|–)\\s*${TIME}`, 'i');

interface Times { startMin: number; endMin: number; }

/**
 * Parse a time range with the loose forms people actually type:
 * "8-4", "8:00-16:00", "6:30-3", "8am-4pm".
 *
 * Starts are assumed morning (his earliest is 6:30am, latest 10:00am).
 * Ends below 8 are assumed afternoon. Any residual ambiguity is resolved by
 * pushing the end past the start, which cannot produce a negative shift.
 */
export function parseTimeRange(text: string): Times | null {
  const m = RANGE_RE.exec(text);
  if (!m) return null;

  const [, h1, m1, ap1, h2, m2, ap2] = m;

  let startH = Number(h1);
  const startM = Number(m1 ?? 0);
  const a1 = ap1?.toLowerCase();
  if (a1 === 'pm' && startH < 12) startH += 12;
  else if (a1 === 'am' && startH === 12) startH = 0;
  else if (!a1 && startH < 6) startH += 12; // "5-9" would be nonsense as a start

  let endH = Number(h2);
  const endM = Number(m2 ?? 0);
  const a2 = ap2?.toLowerCase();
  if (a2 === 'pm' && endH < 12) endH += 12;
  else if (a2 === 'am' && endH === 12) endH = 0;
  else if (!a2 && endH <= 7) endH += 12; // "8-4" means 4pm

  let startMin = startH * 60 + startM;
  let endMin = endH * 60 + endM;
  if (endMin <= startMin) endMin += 12 * 60;
  if (endMin <= startMin) return null;
  if (endMin - startMin > 16 * 60) return null;

  return { startMin, endMin };
}

const LABEL_WORDS = /\b(install|delivery|deliveries|warehouse|nursery|install team)\b/i;

function extractLabel(text: string): string | null {
  const m = LABEL_WORDS.exec(text);
  if (!m) return null;
  const w = m[1].toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/**
 * Parse a whole message into commands.
 *
 * `weekStart` anchors bare weekday tokens ("thu") to real dates. Returns
 * ok:false with every problem listed rather than applying a partial edit.
 */
export function parseCorrection(input: string, weekStart: CivilDate): ParseResult {
  const commands: Command[] = [];
  const errors: string[] = [];

  const clauses = input
    .split(/[,\n;]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (clauses.length === 0) {
    return { ok: false, commands: [], errors: ['Empty message.'] };
  }

  for (const clause of clauses) {
    const c = clause.toLowerCase().trim();

    if (/^(send|yes|ok|okay|confirm|go)$/.test(c)) {
      commands.push({ kind: 'send' });
      continue;
    }
    if (/^(skip|skip week|none|nothing|no work|didn'?t work)$/.test(c)) {
      commands.push({ kind: 'skip' });
      continue;
    }
    if (/^(clear|reset|start over)$/.test(c)) {
      commands.push({ kind: 'clear' });
      continue;
    }

    // add adjustment 15 invoice 60 rate correction
    const adj = /^(?:add\s+)?adjust(?:ment)?\s+\$?(-?\d+(?:\.\d{1,2})?)\s*(.*)$/.exec(c);
    if (adj) {
      const amount = Number(adj[1]);
      const description = clause.slice(clause.toLowerCase().indexOf(adj[2])).trim();
      commands.push({
        kind: 'adjustment',
        amount,
        description: description || 'Adjustment',
      });
      continue;
    }

    // no thu / -thu / remove thursday / drop thu
    const rm = /^(?:no|-|remove|drop|delete)\s*([a-z]+)$/.exec(c);
    if (rm && DAY_TOKENS[rm[1]] !== undefined) {
      commands.push({ kind: 'remove', date: dateForDay(DAY_TOKENS[rm[1]], weekStart) });
      continue;
    }

    // [add] <day> <range> [label] -- the day token may sit anywhere in the clause
    const dayWord = (c.match(/[a-z]+/g) ?? [])
      .find((w) => DAY_TOKENS[w] !== undefined) ?? '';
    if (DAY_TOKENS[dayWord] !== undefined) {
      const times = parseTimeRange(c);
      if (!times) {
        errors.push(`Could not read the hours in "${clause}".`);
        continue;
      }
      commands.push({
        kind: 'upsert',
        date: dateForDay(DAY_TOKENS[dayWord], weekStart),
        startMin: times.startMin,
        endMin: times.endMin,
        label: extractLabel(clause),
      });
      continue;
    }

    errors.push(`Did not understand "${clause}".`);
  }

  return { ok: errors.length === 0, commands, errors };
}

export const GRAMMAR_HELP = [
  'I did not understand that. Things I know:',
  '',
  '  no thu                     drop a day',
  '  add mon 6:30-3 install     add a day',
  '  tue 8-2                    change a day\'s hours',
  '  skip                       no invoice, roll into next week',
  '  send                       send it',
  '  adjustment 15 <reason>     one-off line',
  '',
  'Times can be 8-4, 8:00-16:00, 6:30-3 or 8am-4pm.',
].join('\n');
