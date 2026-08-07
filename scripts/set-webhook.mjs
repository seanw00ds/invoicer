#!/usr/bin/env node
/**
 * Point the Telegram bot at the deployed Worker.
 *
 *   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... \
 *   WORKER_URL=https://acme-supplies-invoicer.<subdomain>.workers.dev \
 *   npm run hook:set
 */

const { TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, WORKER_URL } = process.env;

if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_WEBHOOK_SECRET || !WORKER_URL) {
  console.error('Need TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and WORKER_URL.');
  process.exit(1);
}

const res = await fetch(
  `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      url: `${WORKER_URL.replace(/\/$/, '')}/telegram`,
      secret_token: TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ['message', 'callback_query'],
    }),
  });

const json = await res.json();
console.log(json.ok ? 'Webhook set.' : `Failed: ${json.description}`);
process.exit(json.ok ? 0 : 1);
