import { describe, it, expect } from 'vitest';
import { renderInvoice, invoiceFilename } from '../src/pdf';
import { Client, Draft, defaultDays, applyCommands } from '../src/invoice';
import { fromISO } from '../src/dates';
import { Sender } from '../src/config';

const SENDER: Sender = {
  name: 'Test Person',
  address: '1 Example St, Suburb',
  phone: '0400 000 000',
  abn: 'ABN: 00 000 000 000',
  email: 'test@example.com',
};
const TERMS = ['Payment Information', 'BSB: 000000', 'Account Number: 00000000'];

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

describe('renderInvoice', () => {
  it('produces a valid PDF', async () => {
    const bytes = await renderInvoice(draft, fromISO('2026-08-06'), SENDER, TERMS);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it('grows when there are more line items', async () => {
    const many = applyCommands(draft, [
      { kind: 'upsert', date: fromISO('2026-08-03'), startMin: 390, endMin: 900, label: 'Install' },
      { kind: 'adjustment', amount: 15, description: 'Adjustment - Invoice 60 rate correction' },
    ]);
    const small = await renderInvoice(draft, fromISO('2026-08-06'), SENDER, TERMS);
    const big = await renderInvoice(many, fromISO('2026-08-06'), SENDER, TERMS);
    expect(big.length).toBeGreaterThan(small.length);
  });

  it('handles an empty draft without throwing', async () => {
    const empty = { ...draft, days: [] };
    await expect(renderInvoice(empty, fromISO('2026-08-06'), SENDER, TERMS)).resolves.toBeDefined();
  });

  it('names the file the way Sean does', () => {
    expect(invoiceFilename(draft)).toBe('Invoice 63.pdf');
  });
});
