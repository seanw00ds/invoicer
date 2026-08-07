#!/usr/bin/env node
/**
 * Pull the invoice ledger down to the laptop.
 *
 *   WORKER_URL=... LEDGER_TOKEN=... npm run ledger
 *
 * Writes ~/Documents/acme-supplies/ledger.csv -- every day invoiced, ready for
 * the tax return.
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const { WORKER_URL, LEDGER_TOKEN } = process.env;
if (!WORKER_URL || !LEDGER_TOKEN) {
  console.error('Need WORKER_URL and LEDGER_TOKEN.');
  process.exit(1);
}

const res = await fetch(
  `${WORKER_URL.replace(/\/$/, '')}/ledger?token=${encodeURIComponent(LEDGER_TOKEN)}`);

if (!res.ok) {
  console.error(`Failed: ${res.status} ${await res.text()}`);
  process.exit(1);
}

const dir = join(homedir(), 'Documents', 'acme-supplies');
mkdirSync(dir, { recursive: true });
const path = join(dir, 'ledger.csv');
const csv = await res.text();
writeFileSync(path, csv);

console.log(`${csv.trim().split('\n').length - 1} rows -> ${path}`);
