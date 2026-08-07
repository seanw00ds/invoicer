/**
 * All date handling for the invoicer.
 *
 * Workers run in UTC. Every date that matters here is a *civil* date in Sydney,
 * so dates are represented as plain {y,m,d} rather than Date objects. That makes
 * the whole module DST-proof by construction: there is no instant to shift.
 */

export const TZ = 'Australia/Sydney';

export interface CivilDate {
  y: number;
  m: number; // 1-12
  d: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday',
                  'Thursday', 'Friday', 'Saturday'];

/** Today's civil date in Sydney, whatever the host clock is set to. */
export function todayInSydney(now: Date = new Date()): CivilDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const [y, m, d] = parts.split('-').map(Number);
  return { y, m, d };
}

/**
 * Day of week, 0=Sunday. Uses a UTC instant purely as an arithmetic device --
 * UTC has no DST, so this can never be off by one.
 */
export function weekdayIndex(cd: CivilDate): number {
  return new Date(Date.UTC(cd.y, cd.m - 1, cd.d)).getUTCDay();
}

export function weekdayName(cd: CivilDate): string {
  return WEEKDAYS[weekdayIndex(cd)];
}

export function addDays(cd: CivilDate, n: number): CivilDate {
  const t = new Date(Date.UTC(cd.y, cd.m - 1, cd.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Monday of the week containing `cd`. */
export function mondayOfWeek(cd: CivilDate): CivilDate {
  const wd = weekdayIndex(cd);          // 0=Sun
  const back = wd === 0 ? 6 : wd - 1;   // Sunday belongs to the week that just ended
  return addDays(cd, -back);
}

export function toISO(cd: CivilDate): string {
  return `${cd.y}-${String(cd.m).padStart(2, '0')}-${String(cd.d).padStart(2, '0')}`;
}

export function fromISO(s: string): CivilDate {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

export function compare(a: CivilDate, b: CivilDate): number {
  return toISO(a) < toISO(b) ? -1 : toISO(a) > toISO(b) ? 1 : 0;
}

/** 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th ... 21st, 22nd, 23rd. */
export function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/** "4th Aug" */
export function dayMonth(cd: CivilDate): string {
  return `${ordinal(cd.d)} ${MONTHS[cd.m - 1]}`;
}

/** "Aug 6, 2026" -- the format Invoice Generator uses for the issue date. */
export function issueDate(cd: CivilDate): string {
  return `${MONTHS[cd.m - 1]} ${cd.d}, ${cd.y}`;
}

/**
 * "8:00am", "16:00pm", "6:30am".
 *
 * The pm-past-noon form is technically malformed, but it matches sixty prior
 * invoices that Acme Supplies's office already reads without trouble. Consistency
 * beats correctness here; changing it would make the new invoices look unfamiliar.
 */
export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h < 12 ? 'am' : 'pm';
  return `${h}:${String(m).padStart(2, '0')}${suffix}`;
}

/**
 * Billable hours for a shift.
 *
 * Derived from all 75 audited work days with zero exceptions: a 30 minute lunch
 * is deducted only when the shift runs longer than 6.5 hours. Short days are
 * billed at their full span.
 */
export function hoursFor(startMin: number, endMin: number): number {
  const elapsed = (endMin - startMin) / 60;
  const billed = elapsed > 6.5 ? elapsed - 0.5 : elapsed;
  return Math.round(billed * 100) / 100;
}

/** "Acme Supplies Tuesday 4th Aug 8:00am - 16:00pm" */
export function lineDescription(
  clientName: string,
  cd: CivilDate,
  startMin: number,
  endMin: number,
  label?: string | null,
): string {
  const base = `${clientName} ${weekdayName(cd)} ${dayMonth(cd)} ` +
               `${formatTime(startMin)} - ${formatTime(endMin)}`;
  return label ? `${base} (${label})` : base;
}
