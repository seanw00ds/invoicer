/**
 * End-to-end send test that goes to Sean instead of the client.
 *
 * Exercises the real path -- token refresh, PDF render, MIME assembly,
 * Gmail API -- so the only thing left untested on the first live invoice is
 * the recipient address.
 *
 *   eval "$(sed 's/^/export /' .dev.vars)" && npx vite-node scripts/test-send.ts
 */

import { renderInvoice, invoiceFilename } from '../src/pdf';
import { Client, Draft, defaultDays, applyCommands, total, summary } from '../src/invoice';
import { bodyText, subjectFor, sendInvoice } from '../src/email';
import { todayInSydney, mondayOfWeek } from '../src/dates';
// Load .dev.vars directly rather than through the shell: values contain spaces
// and parentheses that shell word-splitting mangles.
import { readFileSync } from 'node:fs';
for (const line of readFileSync(
  new URL('../.dev.vars', import.meta.url), 'utf8').split('\n')) {
  const eq = line.indexOf('=');
  if (eq > 0 && !line.startsWith('#')) {
    process.env[line.slice(0, eq).trim()] =
      line.slice(eq + 1).replace(/\\n/g, '\n');
  }
}

const SENDER = {
  name: process.env.SENDER_NAME!,
  address: process.env.SENDER_ADDRESS!,
  phone: process.env.SENDER_PHONE!,
  abn: process.env.SENDER_ABN!,
  email: process.env.SENDER_EMAIL!,
};
const TERMS = (process.env.PAYMENT_TERMS ?? '').split('\n').filter(Boolean);

const CLIENT: Client = {
  id: 'acme-supplies',
  name: 'Acme Supplies',
  address: '12 Example Rd, Sampletown NSW 2000',
  email: 'office@example.com',
  contactName: 'Alex',
  rate: 35,
  defaultDays: [2, 4],
  defaultStart: 480,
  defaultEnd: 960,
};

const today = todayInSydney();
const weekStart = mondayOfWeek(today);

let draft: Draft = {
  number: 63,
  client: CLIENT,
  weekStart,
  days: defaultDays(CLIENT, weekStart),
  adjustments: [],
};

draft = applyCommands(draft, [{
  kind: 'adjustment',
  amount: 15,
  description: 'Adjustment - Invoice 60 rate correction (9 Jul)',
}]);

console.log(summary(draft));
console.log('\n--- email ---');
console.log(`Subject: ${subjectFor(draft)}`);
console.log(bodyText(draft, today));

const pdf = await renderInvoice(draft, today, SENDER, TERMS);
console.log(`PDF: ${invoiceFilename(draft)}, ${pdf.length} bytes`);

const id = await sendInvoice({
  clientId: process.env.GOOGLE_CLIENT_ID!,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
  refreshToken: process.env.GOOGLE_REFRESH_TOKEN!,
  sender: SENDER,
  to: SENDER.email,               // <-- Sean, not the client
  subject: `[TEST] ${subjectFor(draft)}`,
  body: bodyText(draft, today),
  filename: invoiceFilename(draft),
  pdf,
});

console.log(`\nSent to ${SENDER.email} — message id ${id}`);
console.log(`Total on this invoice: $${total(draft).toFixed(2)}`);
