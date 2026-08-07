# Invoicer

Weekly contractor invoicing reduced to one tap.

A Cloudflare Worker proposes the week's invoice over Telegram every Thursday.
Most weeks you tap a button and it emails the client with a PDF attached. When
the week was unusual, you type what changed and it rebuilds the invoice.

**Nothing is ever emailed without an explicit confirmation.**

## Why it is built this way

Before writing any code I audited 31 real invoices covering 75 work days. That
audit found:

- **A rate typo worth $15** — one line billed at the wrong hourly rate.
- **14 wrong dates across 7 invoices** — weekdays that did not match their
  dates. One invoice had to be reissued after the client noticed.
- **Correct arithmetic on all 31 invoices.** The failure mode was never maths.
  It was transcription and recall.

So the design targets those failures directly rather than just automating the
happy path:

| Observed failure | How it is made unrepresentable |
|---|---|
| Wrong hourly rate typed on a line | Rate lives on the client record. No code path accepts a per-line rate. |
| Weekday does not match the date | Weekday and ordinal are computed from the date. Neither can be supplied. |
| Ordinal typos (`30rd`, `21tst`) | Generated. |
| Timezone drift | Dates are civil `{y,m,d}` values, never timestamps. There is no instant to shift. |

The billing rule itself was **recovered from the data** rather than assumed:

```
billed = elapsed - (elapsed > 6.5 ? 0.5 : 0)
```

A 30 minute break is deducted only on shifts longer than 6.5 hours. That rule
holds across all 75 audited days with zero exceptions, and the test suite
verifies it row by row against the real ledger rather than against invented
fixtures.

## Correcting a week

Reply any time, not just Thursday. Knock off early on Tuesday, text `tue 8-2`
straight away, and Thursday's proposal already has it right.

| Type | Effect |
|---|---|
| `no thu` | drop a day |
| `add mon 6:30-3 install` | add a day, labelled `(Install)` |
| `tue 8-2` | change a day's hours |
| `skip` | no invoice; days roll into next week |
| `send` | send it |
| `adjustment 15 <reason>` | one-off line |

Times can be `8-4`, `8:00-16:00`, `6:30-3` or `8am-4pm`. Anything it cannot read
is rejected outright with the list above — it never guesses at your hours.

## Setup

One-time, about twenty minutes.

### 1. Telegram bot

Install Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot`,
follow the prompts. Keep the token.

Then message your new bot once (say anything) and visit
`https://api.telegram.org/bot<TOKEN>/getUpdates` to find your chat id.

### 2. Cloudflare

```bash
npx wrangler login
npx wrangler d1 create invoicer
```

Put the returned `database_id` into `wrangler.toml`, then create the schema:

```bash
npm run db:remote
```

### 3. Gmail

In [Google Cloud Console](https://console.cloud.google.com): new project, enable
the **Gmail API**, create an **OAuth client ID** of type *Web application* with
redirect URI `http://localhost:8765/callback`.

```bash
GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... npm run auth:gmail
```

Approve in the browser; it prints a refresh token.

### 4. Secrets

```bash
for s in TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID TELEGRAM_WEBHOOK_SECRET \
         GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GOOGLE_REFRESH_TOKEN LEDGER_TOKEN; do
  npx wrangler secret put "$s"
done
```

`TELEGRAM_WEBHOOK_SECRET` and `LEDGER_TOKEN` are yours to invent — any long
random string.

### 5. Deploy

```bash
npm run deploy
TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... \
  WORKER_URL=https://acme-supplies-invoicer.<subdomain>.workers.dev \
  npm run hook:set
```

### 6. Dry run first

Set `SEND_ENABLED = "false"` in `wrangler.toml`, deploy, and trigger a proposal:

```bash
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=30+6+*+*+4"
```

Confirm the Telegram message looks right and tapping ✓ reports a dry run. Then
set it back to `"true"` and deploy again.

## The ledger

Every sent invoice is recorded. You are BCC'd on every email, so Gmail is an
automatic archive, and you can pull a CSV down whenever you want:

```bash
WORKER_URL=... LEDGER_TOKEN=... npm run ledger
# -> ~/Documents/acme-supplies/ledger.csv
```

## Notes

- **Rate lives in the database**, never on a line item. Change it in one place
  after the casual conversion:
  `npx wrangler d1 execute invoicer --remote --command "UPDATE clients SET rate = 38 WHERE id = 'acme-supplies'"`
- **Invoice numbers** count sent invoices only, so a skipped week does not leave
  a gap in Acme Supplies's records.
- **Daylight saving**: the cron is fixed to 06:30 UTC, which is 16:30 Sydney in
  winter and 17:30 in summer.
- **Circuit breaker**: totals over $2,000 carry a warning in the confirmation.

## Tests

```bash
npm test
```

The hours rule is verified against all 75 real work days from invoices #31–#61.
