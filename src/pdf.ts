/**
 * PDF rendering, laid out to match the invoice-generator.com template that
 * Acme Supplies's office has been reading for sixty invoices.
 *
 * pdf-lib is used rather than a headless browser because Workers cannot run
 * one, and because Helvetica is a standard PDF font -- no font file to fetch.
 */

import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from 'pdf-lib';
import { Draft, lines, total } from './invoice';
import { issueDate, CivilDate } from './dates';
import { Sender } from './config';

const PAGE_W = 612;   // US Letter, matching the existing invoices
const PAGE_H = 792;
const LEFT = 48;
const RIGHT = 564;

const DARK = rgb(0.227, 0.227, 0.227);
const GREY = rgb(0.45, 0.45, 0.45);
const BOX = rgb(0.941, 0.941, 0.941);
const WHITE = rgb(1, 1, 1);
const BLACK = rgb(0, 0, 0);

const money = (n: number) => `$${n.toFixed(2)}`;

/** Column right edges for the line-item table. */
const COL_QTY = 420;
const COL_RATE = 492;
const COL_AMT = RIGHT - 8;

interface Ctx {
  page: PDFPage;
  regular: PDFFont;
  bold: PDFFont;
}

/** y measured from the top of the page, which is how the layout is described. */
const top = (y: number) => PAGE_H - y;

function text(ctx: Ctx, s: string, x: number, y: number,
              size: number, bold = false, color = BLACK) {
  ctx.page.drawText(s, {
    x, y: top(y), size, font: bold ? ctx.bold : ctx.regular, color,
  });
}

function textRight(ctx: Ctx, s: string, right: number, y: number,
                   size: number, bold = false, color = BLACK) {
  const font = bold ? ctx.bold : ctx.regular;
  text(ctx, s, right - font.widthOfTextAtSize(s, size), y, size, bold, color);
}

export async function renderInvoice(
  draft: Draft, issued: CivilDate, sender: Sender, paymentTerms: string[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([PAGE_W, PAGE_H]);
  const ctx: Ctx = {
    page,
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };

  // --- sender block ---
  text(ctx, sender.name, LEFT, 60, 9, true);
  text(ctx, sender.address, LEFT, 73, 8.5);
  text(ctx, sender.phone, LEFT, 85, 8.5);
  text(ctx, sender.abn, LEFT, 97, 8.5);

  // --- title ---
  textRight(ctx, 'INVOICE', RIGHT, 68, 30, false, DARK);
  textRight(ctx, `# ${draft.number}`, RIGHT, 86, 11, false, GREY);

  // --- date ---
  textRight(ctx, 'Date:', 470, 132, 8.5, false, GREY);
  textRight(ctx, issueDate(issued), RIGHT, 132, 8.5);

  // --- bill to ---
  text(ctx, 'Bill To:', LEFT, 152, 8, false, GREY);
  text(ctx, `${draft.client.name}, ${draft.client.address}`, LEFT, 166, 9, true);

  // --- balance due box ---
  page.drawRectangle({
    x: 330, y: top(174), width: RIGHT - 330, height: 26, color: BOX,
  });
  textRight(ctx, 'Balance Due:', 470, 166, 9.5, true);
  textRight(ctx, money(total(draft)), COL_AMT, 166, 9.5, true);

  // --- table header ---
  const headY = 222;
  page.drawRectangle({
    x: LEFT, y: top(headY + 6), width: RIGHT - LEFT, height: 20, color: DARK,
  });
  text(ctx, 'Item', LEFT + 8, headY, 8.5, false, WHITE);
  textRight(ctx, 'Quantity', COL_QTY, headY, 8.5, false, WHITE);
  textRight(ctx, 'Rate', COL_RATE, headY, 8.5, false, WHITE);
  textRight(ctx, 'Amount', COL_AMT, headY, 8.5, false, WHITE);

  // --- line items ---
  let y = headY + 30;
  for (const line of lines(draft)) {
    text(ctx, line.description, LEFT + 8, y, 8.5, true);
    textRight(ctx, String(line.quantity), COL_QTY, y, 8.5, true);
    textRight(ctx, money(line.rate), COL_RATE, y, 8.5, true);
    textRight(ctx, money(line.amount), COL_AMT, y, 8.5, true);
    y += 17;
  }

  // --- totals ---
  const sum = total(draft);
  let ty = Math.max(y + 30, 400);
  textRight(ctx, 'Subtotal:', 470, ty, 8.5, false, GREY);
  textRight(ctx, money(sum), COL_AMT, ty, 8.5);
  ty += 18;
  textRight(ctx, 'Tax (0%):', 470, ty, 8.5, false, GREY);
  textRight(ctx, '$0.00', COL_AMT, ty, 8.5);
  ty += 18;
  textRight(ctx, 'Total:', 470, ty, 8.5, false, GREY);
  textRight(ctx, money(sum), COL_AMT, ty, 8.5);

  // --- terms ---
  let py = Math.max(ty + 50, 530);
  text(ctx, 'Terms:', LEFT, py, 8.5, false, GREY);
  py += 15;
  for (const line of paymentTerms) {
    text(ctx, line, LEFT, py, 8.5);
    py += 12;
  }

  return doc.save();
}

export function invoiceFilename(draft: Draft): string {
  return `Invoice ${draft.number}.pdf`;
}
