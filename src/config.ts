/**
 * Configuration.
 *
 * Personal and banking details are deliberately NOT in this file. They live in
 * Cloudflare secrets and are read at runtime, so this repository can be public
 * without publishing an address or a bank account.
 */

export interface Sender {
  name: string;
  address: string;
  phone: string;
  abn: string;
  email: string;
}

export interface Env {
  DB: D1Database;

  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHAT_ID: string;
  TELEGRAM_WEBHOOK_SECRET: string;

  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REFRESH_TOKEN: string;

  LEDGER_TOKEN: string;

  /** Whose details appear at the top of the invoice. */
  SENDER_NAME: string;
  SENDER_ADDRESS: string;
  SENDER_PHONE: string;
  SENDER_ABN: string;
  SENDER_EMAIL: string;

  /** Payment block printed under Terms, one line per newline. */
  PAYMENT_TERMS: string;

  /** "false" disables real sending. */
  SEND_ENABLED?: string;
}

export function senderFrom(env: Env): Sender {
  return {
    name: env.SENDER_NAME,
    address: env.SENDER_ADDRESS,
    phone: env.SENDER_PHONE,
    abn: env.SENDER_ABN,
    email: env.SENDER_EMAIL,
  };
}

export function paymentTermsFrom(env: Env): string[] {
  return (env.PAYMENT_TERMS ?? '').split('\n').filter((l) => l.trim().length > 0);
}
