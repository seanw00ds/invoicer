/**
 * Sending via the Gmail API.
 *
 * Chosen over SMTP because Workers cannot reliably open an SMTP connection, and
 * because sending through Sean's own account means the invoice lands in his Sent
 * folder and Alex's replies reach him -- exactly as before, just automatic.
 */

import { Sender } from './config';
import { Draft, weeksCovered } from './invoice';
import { CivilDate, toISO, mondayOfWeek } from './dates';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL =
  'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

export async function accessToken(
  clientId: string, clientSecret: string, refreshToken: string,
): Promise<string> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) throw new Error(`Token refresh failed: ${await res.text()}`);
  const json = await res.json<{ access_token: string }>();
  return json.access_token;
}

function base64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(s);
}

const base64url = (s: string) =>
  btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Which stretch of time the invoice covers, phrased the way Sean phrases it.
 *
 * The distinction matters: sending on a Friday for days worked that same week
 * is "this week", and calling it "last week" would be plainly wrong to whoever
 * reads it against their own records.
 */
function periodPhrase(draft: Draft, today: CivilDate): string {
  if (weeksCovered(draft) > 1) return 'the last couple of weeks of work';
  return toISO(draft.weekStart) === toISO(mondayOfWeek(today))
    ? "this week's work"
    : "last week's work";
}

/** Matches the wording Sean has used on every invoice email. */
export function bodyText(
  draft: Draft, today: CivilDate, signOff = 'Sean',
): string {
  const greeting = draft.client.contactName
    ? `Hey ${draft.client.contactName},`
    : 'Hey,';

  const paragraphs = [
    greeting,
    `Attached is the invoice for ${periodPhrase(draft, today)}.`,
  ];

  // Any adjustment carrying a note gets explained, so a one-off line never
  // turns up unexplained and prompt a query back.
  for (const a of draft.adjustments) {
    if (a.note) paragraphs.push(a.note);
  }

  paragraphs.push(`Thanks,\n${signOff}`);
  return paragraphs.join('\n\n') + '\n';
}

export function subjectFor(draft: Draft): string {
  return `Invoice ${draft.number}`;
}

function mime(
  sender: Sender, to: string, bcc: string, subject: string, body: string,
  filename: string, pdf: Uint8Array,
): string {
  const boundary = `b${Date.now().toString(36)}`;
  return [
    `From: ${sender.name} <${sender.email}>`,
    `To: ${to}`,
    `Bcc: ${bcc}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
    `--${boundary}`,
    `Content-Type: application/pdf; name="${filename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${filename}"`,
    '',
    base64(pdf).replace(/(.{76})/g, '$1\n'),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

export async function sendInvoice(opts: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  sender: Sender;
  to: string;
  subject: string;
  body: string;
  filename: string;
  pdf: Uint8Array;
}): Promise<string> {
  const token = await accessToken(opts.clientId, opts.clientSecret, opts.refreshToken);
  const raw = base64url(
    mime(opts.sender, opts.to, opts.sender.email, opts.subject, opts.body,
         opts.filename, opts.pdf));

  const res = await fetch(SEND_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });
  if (!res.ok) throw new Error(`Gmail send failed: ${await res.text()}`);
  const json = await res.json<{ id: string }>();
  return json.id;
}
