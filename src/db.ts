/**
 * D1 access. Everything that touches storage lives here so the invoice model
 * stays pure and testable.
 */

import { Client, Draft, WorkDay, Adjustment, total } from './invoice';
import { CivilDate, fromISO, toISO, hoursFor } from './dates';

export interface StoredDraft {
  invoiceId: number;
  draft: Draft;
}

export async function getClient(db: D1Database, id: string): Promise<Client> {
  const row = await db.prepare(
    `SELECT * FROM clients WHERE id = ?1 AND active = 1`).bind(id).first<any>();
  if (!row) throw new Error(`No such client: ${id}`);
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    email: row.email,
    contactName: row.contact_name,
    rate: row.rate,
    defaultDays: String(row.default_days).split(',').map(Number),
    defaultStart: row.default_start,
    defaultEnd: row.default_end,
  };
}

/**
 * The next number Acme Supplies will see. Counted over *sent* invoices only, so a
 * skipped week does not burn a number and leave a gap in their records.
 */
export async function nextInvoiceNumber(db: D1Database): Promise<number> {
  const row = await db.prepare(
    `SELECT COALESCE(MAX(number), 62) AS n FROM invoices WHERE status = 'sent'`)
    .first<{ n: number }>();
  return (row?.n ?? 62) + 1;
}

async function loadDays(db: D1Database, invoiceId: number): Promise<WorkDay[]> {
  const { results } = await db.prepare(
    `SELECT work_date, start_min, end_min, label FROM invoice_days
      WHERE invoice_id = ?1 ORDER BY work_date`).bind(invoiceId).all<any>();
  return results.map((r) => ({
    date: fromISO(r.work_date),
    startMin: r.start_min,
    endMin: r.end_min,
    label: r.label,
  }));
}

async function loadAdjustments(db: D1Database, invoiceId: number): Promise<Adjustment[]> {
  const { results } = await db.prepare(
    `SELECT description, amount, note FROM adjustments WHERE invoice_id = ?1`)
    .bind(invoiceId).all<any>();
  return results.map((r) => ({
    description: r.description, amount: r.amount, note: r.note,
  }));
}

/** The open proposal for a client, if there is one. */
export async function findProposed(
  db: D1Database, clientId: string, client: Client,
): Promise<(StoredDraft & { chatId: string | null; messageId: number | null }) | null> {
  const row = await db.prepare(
    `SELECT * FROM invoices WHERE client_id = ?1 AND status = 'proposed'
      ORDER BY id DESC LIMIT 1`).bind(clientId).first<any>();
  if (!row) return null;
  return {
    invoiceId: row.id,
    chatId: row.chat_id,
    messageId: row.message_id,
    draft: {
      number: row.number,
      client,
      weekStart: fromISO(row.week_start),
      days: await loadDays(db, row.id),
      adjustments: await loadAdjustments(db, row.id),
    },
  };
}

/**
 * Days carried over from weeks that were skipped, and the invoice rows holding
 * them. The rows are deleted by the caller once the days have been absorbed, so
 * a skipped week rolls forward rather than being lost.
 */
export async function carriedOver(
  db: D1Database, clientId: string,
): Promise<{ days: WorkDay[]; adjustments: Adjustment[]; ids: number[] }> {
  const { results } = await db.prepare(
    `SELECT id FROM invoices WHERE client_id = ?1 AND status = 'skipped'`)
    .bind(clientId).all<any>();
  const ids = results.map((r) => r.id as number);
  const days: WorkDay[] = [];
  const adjustments: Adjustment[] = [];
  for (const id of ids) {
    days.push(...await loadDays(db, id));
    adjustments.push(...await loadAdjustments(db, id));
  }
  return { days, adjustments, ids };
}

export async function deleteInvoices(db: D1Database, ids: number[]): Promise<void> {
  for (const id of ids) {
    await db.prepare(`DELETE FROM invoice_days WHERE invoice_id = ?1`).bind(id).run();
    await db.prepare(`DELETE FROM adjustments WHERE invoice_id = ?1`).bind(id).run();
    await db.prepare(`DELETE FROM invoices WHERE id = ?1`).bind(id).run();
  }
}

export async function createProposed(db: D1Database, draft: Draft): Promise<number> {
  const res = await db.prepare(
    `INSERT INTO invoices (number, client_id, status, week_start, total)
     VALUES (?1, ?2, 'proposed', ?3, ?4)`)
    .bind(draft.number, draft.client.id, toISO(draft.weekStart), total(draft)).run();
  const id = res.meta.last_row_id as number;
  await writeDraft(db, id, draft);
  return id;
}

/** Replace the stored days and adjustments for an invoice. */
export async function writeDraft(
  db: D1Database, invoiceId: number, draft: Draft,
): Promise<void> {
  await db.prepare(`DELETE FROM invoice_days WHERE invoice_id = ?1`).bind(invoiceId).run();
  await db.prepare(`DELETE FROM adjustments WHERE invoice_id = ?1`).bind(invoiceId).run();

  for (const d of draft.days) {
    await db.prepare(
      `INSERT INTO invoice_days
         (invoice_id, work_date, start_min, end_min, hours, rate, label)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
      .bind(invoiceId, toISO(d.date), d.startMin, d.endMin,
            hoursFor(d.startMin, d.endMin), draft.client.rate, d.label).run();
  }
  for (const a of draft.adjustments) {
    await db.prepare(
      `INSERT INTO adjustments (invoice_id, description, amount, note)
       VALUES (?1, ?2, ?3, ?4)`)
      .bind(invoiceId, a.description, a.amount, a.note ?? null).run();
  }
  await db.prepare(`UPDATE invoices SET total = ?2 WHERE id = ?1`)
    .bind(invoiceId, total(draft)).run();
}

export async function rememberMessage(
  db: D1Database, invoiceId: number, chatId: string, messageId: number,
): Promise<void> {
  await db.prepare(`UPDATE invoices SET chat_id = ?2, message_id = ?3 WHERE id = ?1`)
    .bind(invoiceId, chatId, messageId).run();
}

/**
 * Mark an invoice sent. Guarded on status so a retried webhook cannot send the
 * same invoice twice; the caller checks `meta.changes` before emailing.
 */
export async function markSent(
  db: D1Database, invoiceId: number, issued: CivilDate, amount: number,
): Promise<boolean> {
  const res = await db.prepare(
    `UPDATE invoices SET status = 'sent', issue_date = ?2, total = ?3,
            sent_at = datetime('now')
      WHERE id = ?1 AND status = 'proposed'`)
    .bind(invoiceId, toISO(issued), amount).run();
  return (res.meta.changes ?? 0) > 0;
}

export async function markSkipped(db: D1Database, invoiceId: number): Promise<void> {
  await db.prepare(
    `UPDATE invoices SET status = 'skipped' WHERE id = ?1 AND status = 'proposed'`)
    .bind(invoiceId).run();
}

export async function ledger(db: D1Database): Promise<string> {
  const { results } = await db.prepare(
    `SELECT i.number, i.issue_date, i.sent_at, d.work_date, d.hours, d.rate,
            (d.hours * d.rate) AS amount, d.label
       FROM invoices i JOIN invoice_days d ON d.invoice_id = i.id
      WHERE i.status = 'sent'
      ORDER BY d.work_date`).all<any>();

  const header = 'invoice_no,issue_date,sent_at,work_date,hours,rate,amount,label';
  const rows = results.map((r) => [
    r.number, r.issue_date, r.sent_at, r.work_date,
    r.hours, r.rate, Number(r.amount).toFixed(2), r.label ?? '',
  ].join(','));
  return [header, ...rows].join('\n');
}
