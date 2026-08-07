/**
 * Worker entry point.
 *
 * scheduled() proposes the week's invoice. fetch() handles Sean's replies and
 * serves the ledger. Nothing is ever emailed without an explicit confirmation.
 */

import { Env, senderFrom, paymentTermsFrom } from './config';
import { todayInSydney, mondayOfWeek, toISO } from './dates';
import { parseCorrection, GRAMMAR_HELP } from './parser';
import {
  Draft, defaultDays, applyCommands, summary, total, lines,
} from './invoice';
import { renderInvoice, invoiceFilename } from './pdf';
import { bodyText, subjectFor, sendInvoice } from './email';
import * as db from './db';
import {
  sendMessage, editMessage, answerCallback, confirmKeyboard,
} from './telegram';

const CLIENT_ID = 'acme-supplies';

const PROMPT = '\n\nTap ✓ to send, or tell me what changed.';

/** Build and post the week's proposal. */
async function propose(env: Env): Promise<string> {
  const client = await db.getClient(env.DB, CLIENT_ID);
  const weekStart = mondayOfWeek(todayInSydney());

  const existing = await db.findProposed(env.DB, CLIENT_ID, client);
  if (existing) {
    // Already waiting on Sean. Nudge rather than create a second proposal.
    await sendMessage(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID,
      `Still waiting on invoice #${existing.draft.number}.\n\n` +
      summary(existing.draft) + PROMPT,
      confirmKeyboard(existing.invoiceId));
    return 'nudged';
  }

  const carried = await db.carriedOver(env.DB, CLIENT_ID);
  const number = await db.nextInvoiceNumber(env.DB);

  // Carried days win over defaults if they collide.
  const carriedISO = new Set(carried.days.map((d) => toISO(d.date)));
  const days = [
    ...carried.days,
    ...defaultDays(client, weekStart).filter((d) => !carriedISO.has(toISO(d.date))),
  ].sort((a, b) => (toISO(a.date) < toISO(b.date) ? -1 : 1));

  const draft: Draft = {
    number, client, weekStart, days, adjustments: carried.adjustments,
  };

  await db.deleteInvoices(env.DB, carried.ids);
  const invoiceId = await db.createProposed(env.DB, draft);

  try {
    const messageId = await sendMessage(
      env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID,
      summary(draft) + PROMPT, confirmKeyboard(invoiceId));
    await db.rememberMessage(env.DB, invoiceId, env.TELEGRAM_CHAT_ID, messageId);
    return 'proposed';
  } catch (err) {
    // Fail closed: an unseen proposal must not sit waiting to be confirmed by
    // some later message. Roll it back entirely.
    await db.deleteInvoices(env.DB, [invoiceId]);
    throw err;
  }
}

async function handleSend(env: Env, invoiceId: number): Promise<string> {
  const client = await db.getClient(env.DB, CLIENT_ID);
  const found = await db.findProposed(env.DB, CLIENT_ID, client);
  if (!found || found.invoiceId !== invoiceId) return 'Nothing waiting to send.';

  const draft = found.draft;
  if (lines(draft).length === 0) {
    return 'Nothing to bill. Tell me what you worked, or say skip.';
  }

  const issued = todayInSydney();
  const amount = total(draft);

  // The dry-run check has to come BEFORE the claim. Claiming first would mark
  // the invoice sent and burn its number without an email ever going out, which
  // is exactly what happened to #63 during setup.
  if (env.SEND_ENABLED === 'false') {
    return `DRY RUN — invoice #${draft.number} for $${amount.toFixed(2)} not sent. ` +
           `Still open, nothing recorded.`;
  }

  // Claim it so a double tap cannot send twice.
  const claimed = await db.markSent(env.DB, invoiceId, issued, amount);
  if (!claimed) return 'That one has already been sent.';

  try {
    const sender = senderFrom(env);
    const pdf = await renderInvoice(draft, issued, sender, paymentTermsFrom(env));
    await sendInvoice({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      refreshToken: env.GOOGLE_REFRESH_TOKEN,
      sender,
      to: draft.client.email,
      subject: subjectFor(draft),
      body: bodyText(draft, issued, sender.name.split(' ')[0]),
      filename: invoiceFilename(draft),
      pdf,
    });
  } catch (err) {
    // Release the claim so the next tap can retry. Status is 'sent' at this
    // point, so this has to go straight to the row rather than through
    // markSkipped, which only moves invoices out of 'proposed'.
    await env.DB.prepare(
      `UPDATE invoices SET status = 'proposed', sent_at = NULL, issue_date = NULL
        WHERE id = ?1`).bind(invoiceId).run();
    return `Send failed, nothing went out: ${(err as Error).message}`;
  }

  return `Sent invoice #${draft.number} to ${draft.client.email} — ` +
         `$${amount.toFixed(2)}.`;
}

async function handleSkip(env: Env, invoiceId: number): Promise<string> {
  await db.markSkipped(env.DB, invoiceId);
  return 'Skipped. These days roll into next week\'s invoice.';
}

async function handleText(env: Env, text: string): Promise<string> {
  const client = await db.getClient(env.DB, CLIENT_ID);
  const found = await db.findProposed(env.DB, CLIENT_ID, client);
  if (!found) return 'No invoice open right now. I will check in on Thursday.';

  const parsed = parseCorrection(text, found.draft.weekStart);
  if (!parsed.ok) return `${parsed.errors.join('\n')}\n\n${GRAMMAR_HELP}`;

  if (parsed.commands.some((c) => c.kind === 'send')) {
    return handleSend(env, found.invoiceId);
  }
  if (parsed.commands.some((c) => c.kind === 'skip')) {
    return handleSkip(env, found.invoiceId);
  }

  const updated = applyCommands(found.draft, parsed.commands);
  await db.writeDraft(env.DB, found.invoiceId, updated);

  if (found.chatId && found.messageId) {
    await editMessage(env.TELEGRAM_BOT_TOKEN, found.chatId, found.messageId,
      summary(updated) + PROMPT, confirmKeyboard(found.invoiceId));
    return '';
  }
  await sendMessage(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID,
    summary(updated) + PROMPT, confirmKeyboard(found.invoiceId));
  return '';
}

export default {
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await propose(env);
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return new Response('ok');
    }

    if (url.pathname === '/ledger') {
      if (url.searchParams.get('token') !== env.LEDGER_TOKEN) {
        return new Response('forbidden', { status: 403 });
      }
      return new Response(await db.ledger(env.DB), {
        headers: {
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="ledger.csv"',
        },
      });
    }

    // Manual trigger: useful for testing, and for invoicing off-cycle without
    // waiting for Thursday. Same token as the ledger.
    if (url.pathname === '/propose') {
      if (url.searchParams.get('token') !== env.LEDGER_TOKEN) {
        return new Response('forbidden', { status: 403 });
      }
      try {
        return new Response(await propose(env));
      } catch (err) {
        return new Response(`failed: ${(err as Error).message}`, { status: 500 });
      }
    }

    if (url.pathname === '/telegram' && request.method === 'POST') {
      if (request.headers.get('x-telegram-bot-api-secret-token')
          !== env.TELEGRAM_WEBHOOK_SECRET) {
        return new Response('forbidden', { status: 403 });
      }

      const update = await request.json<any>();

      try {
        if (update.callback_query) {
          const cq = update.callback_query;
          const [action, rawId] = String(cq.data).split(':');
          const invoiceId = Number(rawId);
          const reply = action === 'send'
            ? await handleSend(env, invoiceId)
            : await handleSkip(env, invoiceId);
          await answerCallback(env.TELEGRAM_BOT_TOKEN, cq.id);
          await sendMessage(env.TELEGRAM_BOT_TOKEN, String(cq.message.chat.id), reply);
          return new Response('ok');
        }

        if (update.message?.text) {
          const chatId = String(update.message.chat.id);
          if (chatId !== env.TELEGRAM_CHAT_ID) {
            return new Response('ok'); // ignore anyone else
          }
          const reply = await handleText(env, update.message.text.trim());
          if (reply) await sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, reply);
          return new Response('ok');
        }
      } catch (err) {
        await sendMessage(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID,
          `Something went wrong: ${(err as Error).message}`);
        return new Response('ok');
      }

      return new Response('ok');
    }

    return new Response('not found', { status: 404 });
  },
};
