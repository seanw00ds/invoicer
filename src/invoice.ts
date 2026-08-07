/**
 * The invoice model.
 *
 * Everything here is pure: a draft goes in, a new draft comes out. Storage and
 * I/O live elsewhere, so the whole of the invoice's behaviour is testable
 * without a database or a network.
 */

import {
  CivilDate, addDays, compare, hoursFor, lineDescription,
  toISO, weekdayIndex, formatTime, dayMonth, weekdayName,
} from './dates';
import { Command } from './parser';

/**
 * Totals above this warn before sending. A figure well above a normal
 * invoice usually means skipped days have wrongly accumulated.
 */
export const CIRCUIT_BREAKER = 2000;

export interface Client {
  id: string;
  name: string;
  address: string;
  email: string;
  contactName: string | null;
  rate: number;
  defaultDays: number[];   // weekday indices, 0=Sun
  defaultStart: number;    // minutes
  defaultEnd: number;
}

export interface WorkDay {
  date: CivilDate;
  startMin: number;
  endMin: number;
  label: string | null;
}

export interface Adjustment {
  description: string;
  amount: number;
  /** Optional sentence explaining the adjustment, included in the email body. */
  note?: string | null;
}

export interface Draft {
  number: number;
  client: Client;
  weekStart: CivilDate;
  days: WorkDay[];
  adjustments: Adjustment[];
}

export interface Line {
  description: string;
  quantity: number;
  rate: number;
  amount: number;
}

/** The default week: whatever days the client record says, at the usual hours. */
export function defaultDays(client: Client, weekStart: CivilDate): WorkDay[] {
  return client.defaultDays.map((wd) => {
    const offset = wd === 0 ? 6 : wd - 1;
    return {
      date: addDays(weekStart, offset),
      startMin: client.defaultStart,
      endMin: client.defaultEnd,
      label: null,
    };
  });
}

function sortDays(days: WorkDay[]): WorkDay[] {
  return [...days].sort((a, b) => compare(a.date, b.date));
}

/**
 * Apply parsed commands to a draft.
 *
 * `send` and `skip` are control signals handled by the caller, not mutations,
 * so they pass through untouched.
 */
export function applyCommands(draft: Draft, commands: Command[]): Draft {
  let days = [...draft.days];
  let adjustments = [...draft.adjustments];

  for (const cmd of commands) {
    switch (cmd.kind) {
      case 'remove':
        days = days.filter((d) => toISO(d.date) !== toISO(cmd.date));
        break;

      case 'upsert': {
        const iso = toISO(cmd.date);
        days = days.filter((d) => toISO(d.date) !== iso);
        days.push({
          date: cmd.date,
          startMin: cmd.startMin,
          endMin: cmd.endMin,
          label: cmd.label,
        });
        break;
      }

      case 'adjustment':
        adjustments.push({ description: cmd.description, amount: cmd.amount });
        break;

      case 'clear':
        days = [];
        adjustments = [];
        break;

      case 'send':
      case 'skip':
        break;
    }
  }

  return { ...draft, days: sortDays(days), adjustments };
}

/** Render the draft to invoice lines, rate always taken from the client record. */
export function lines(draft: Draft): Line[] {
  const dayLines: Line[] = sortDays(draft.days).map((d) => {
    const quantity = hoursFor(d.startMin, d.endMin);
    return {
      description: lineDescription(draft.client.name, d.date, d.startMin, d.endMin, d.label),
      quantity,
      rate: draft.client.rate,
      amount: Math.round(quantity * draft.client.rate * 100) / 100,
    };
  });

  const adjLines: Line[] = draft.adjustments.map((a) => ({
    description: a.description,
    quantity: 1,
    rate: a.amount,
    amount: a.amount,
  }));

  return [...dayLines, ...adjLines];
}

export function total(draft: Draft): number {
  return Math.round(lines(draft).reduce((s, l) => s + l.amount, 0) * 100) / 100;
}

export function totalHours(draft: Draft): number {
  return Math.round(
    draft.days.reduce((s, d) => s + hoursFor(d.startMin, d.endMin), 0) * 100) / 100;
}

export function needsExtraConfirmation(draft: Draft): boolean {
  return total(draft) > CIRCUIT_BREAKER;
}

/** How many distinct calendar weeks the draft covers -- drives the email wording. */
export function weeksCovered(draft: Draft): number {
  if (draft.days.length === 0) return 0;
  const weeks = new Set(
    draft.days.map((d) => {
      const wd = weekdayIndex(d.date);
      const back = wd === 0 ? 6 : wd - 1;
      return toISO(addDays(d.date, -back));
    }),
  );
  return weeks.size;
}

const money = (n: number) => `$${n.toFixed(2)}`;

/** The Telegram confirmation message. */
export function summary(draft: Draft): string {
  const ls = lines(draft);
  if (ls.length === 0) {
    return `Invoice #${draft.number}\n\nNothing to bill this week.\n\n` +
           `Tell me what you worked, or say skip.`;
  }

  const rows = sortDays(draft.days).map((d) => {
    const h = hoursFor(d.startMin, d.endMin);
    const label = d.label ? ` (${d.label})` : '';
    return `  ${weekdayName(d.date).slice(0, 3)} ${dayMonth(d.date)}   ` +
           `${formatTime(d.startMin)} - ${formatTime(d.endMin)}${label}   ` +
           `${h}h   ${money(h * draft.client.rate)}`;
  });

  const adjRows = draft.adjustments.map(
    (a) => `  ${a.description}   ${money(a.amount)}`);

  const parts = [
    `Invoice #${draft.number} — ${draft.client.name}`,
    '',
    ...rows,
    ...(adjRows.length ? ['', ...adjRows] : []),
    '',
    `  Total   ${totalHours(draft)}h   ${money(total(draft))}`,
  ];

  if (needsExtraConfirmation(draft)) {
    parts.push('', `⚠ Over ${money(CIRCUIT_BREAKER)} — check the days before sending.`);
  }

  return parts.join('\n');
}
