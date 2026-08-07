# Acme Supplies Invoicer — Design

**Date:** 2026-08-04
**Status:** Approved

## Problem

Sean contracts to Acme Supplies on his own ABN, invoicing the client office.
Typical week is Tuesday and Thursday, 8:00am–4:00pm, 7.5 billable hours at an agreed hourly rate.
Invoices are currently built by hand on invoice-generator.com and emailed manually.

An audit of invoices #31–#61 (75 work days) found:

- **1 rate error** — invoice #60 billed one line at the wrong hourly rate.
- **14 date errors** across 7 invoices — wrong day names or wrong dates. Invoice #57 had to be reissued
  after the client spotted it.
- **Irregular cadence** — gaps between invoices ranged 4 to 20 days.

Arithmetic was correct on all 31 invoices. The failure mode is recall and transcription,
not maths.

## Goal

Reduce invoicing to a single confirmation tap in the median week, and make the four
observed error classes structurally impossible.

## Non-goals

- No web UI. Telegram is the entire interface.
- No payment tracking or reconciliation.
- No GST handling. Sean is under the $75k threshold and invoices at 0% tax.

## Flow

```
THU 16:30 AEST  ── cron ──►  build proposal:
                             accumulated skipped days + this week's Tue/Thu default
                             persist status=proposed
                             ──► Telegram message + inline keyboard

  tap ✓ Send      → render PDF → Gmail API send → status=sent → ledger export
  tap ⏭ Skip      → status=skipped; days roll into next week's proposal
  type correction → reparse → persist → re-show → await ✓
  no reply        → nothing happens, ever
```

**Confirmation is mandatory.** Silence never sends. This is a deliberate reversal of the
original design: an invoice for days not worked costs more than a late invoice.

Because sending is driven by the webhook rather than a timer, only **one** scheduled
trigger is required.

## Correction grammar

Deterministic parser. No LLM — the domain is ten shapes wide and must be predictable,
instant, and free.

| Input | Effect |
|---|---|
| `no thu` / `-thu` | remove that day |
| `add mon 6:30-3 install` | add a day, labelled `(Install)` |
| `tue 8-2` | amend an existing day's times |
| `skip` | roll all days into next week |
| `send` | send immediately |
| `add adjustment 15 <text>` | one-off flat line item |

Times accept `8-4`, `8:00-16:00`, `6:30-3`, `8am-4pm`. Unparseable input replies with the
grammar and **mutates nothing** — it never guesses at hours.

## Hours rule

Derived from all 75 audited days, zero exceptions:

```
billed = elapsed - (elapsed > 6.5 ? 0.5 : 0)
```

A 30-minute lunch is deducted only on shifts longer than 6.5 hours.

## Line format

`Acme Supplies {Weekday} {Day}{ordinal} {Mon} {start} - {end}`
e.g. `Acme Supplies Tuesday 4th Aug 8:00am - 16:00pm`

The `16:00pm` form is malformed but matches 60 prior invoices. Consistency with what the
client's office already reads beats correctness here. Weekday and ordinal are **computed
from the date**, never supplied.

## Correctness rails

Each targets an observed failure:

1. **Weekday and ordinal derived from the date** — kills the #57 reissue class.
2. **Rate read from the client record**, never per-line — kills the #60 $33 error.
3. **`Australia/Sydney` explicit throughout**, DST-aware. Workers run UTC; a naive date
   shifts every invoice 10–11 hours and can land days in the wrong week.
4. **Fail closed** — if Telegram send fails, no proposal is persisted as pending.
5. **$2,000 circuit breaker** — larger totals warn in the confirmation message, since that usually
   means days have wrongly accumulated.
6. **Idempotent on invoice number** — a retried cron cannot double-send.

## Architecture

| Concern | Choice | Rationale |
|---|---|---|
| Runtime | Cloudflare Workers | Free cron triggers; no commercial-use restriction. Vercel Hobby forbids commercial use and an invoicing tool would put Sean's other projects at risk. |
| State | Cloudflare D1 | Free SQL, same platform, trivial CSV export. |
| PDF | `pdf-lib` | Pure JS, Workers-compatible, built-in Helvetica — no font fetching. |
| Email | Gmail API + OAuth2 refresh token | Sends **as Sean**, lands in his Sent folder, replies reach him. Workers cannot reliably do SMTP. |
| Chat | Telegram Bot API webhook | Free, no approval process, phone-native, no always-on process. |

### Schema

```sql
clients(id, name, address, email, contact_name, rate,
        default_days, default_start, default_end, bcc)
invoices(id, number, client_id, status, issue_date, total, sent_at, message_id)
invoice_days(id, invoice_id, work_date, start_min, end_min, hours, rate, label)
adjustments(id, invoice_id, description, amount)
```

`status` ∈ `proposed | sent | skipped`. Next invoice number is `max(number) + 1`,
seeded at 63.

Multi-client from the start — a second client (`second-client`) already exists.

## Local ledger

Three layers, all free:

- **D1** is the source of truth.
- **BCC to Sean on every send** — Gmail becomes an automatic archive.
- **`~/Documents/acme-supplies/ledger.csv`** refreshed by `npm run ledger`, matching the
  format already generated by the audit.

## Testing

TDD, `vitest`.

- `dates` — ordinals, weekday derivation against a calendar table, the hours rule across
  all 75 audited rows, AEST/AEDT boundaries.
- `parser` — every grammar form, plus malformed input asserting no mutation.
- `invoice` — numbering, skip accumulation, totals, circuit breaker.
- `pdf` — golden test asserting extracted text matches invoice #62's layout.
- Telegram and Gmail mocked. `SEND_ENABLED=false` dry run before first live fire.

## First invoice

#63 carries the $15 correction from #60 as an adjustment line:

```
Adjustment - Invoice 60 rate correction
```

## Lifespan

Deliberately small. The engagement it was built for is expected to end within a
few months, so the client record is parameterised rather than hardcoded and the
system can serve a different client without code changes.
