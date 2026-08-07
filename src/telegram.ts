/** Telegram Bot API. Only the four calls this bot actually makes. */

const API = 'https://api.telegram.org/bot';

export interface Keyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

async function call(token: string, method: string, body: unknown): Promise<any> {
  const res = await fetch(`${API}${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json<any>();
  if (!json.ok) throw new Error(`Telegram ${method} failed: ${json.description}`);
  return json.result;
}

export function confirmKeyboard(invoiceId: number): Keyboard {
  return {
    inline_keyboard: [[
      { text: '✓ Send', callback_data: `send:${invoiceId}` },
      { text: '⏭ Skip week', callback_data: `skip:${invoiceId}` },
    ]],
  };
}

export async function sendMessage(
  token: string, chatId: string, text: string, keyboard?: Keyboard,
): Promise<number> {
  const msg = await call(token, 'sendMessage', {
    chat_id: chatId,
    text,
    reply_markup: keyboard,
  });
  return msg.message_id;
}

/** Update the proposal in place so the chat does not fill with stale versions. */
export async function editMessage(
  token: string, chatId: string, messageId: number,
  text: string, keyboard?: Keyboard,
): Promise<void> {
  try {
    await call(token, 'editMessageText', {
      chat_id: chatId, message_id: messageId, text, reply_markup: keyboard,
    });
  } catch {
    // Editing fails if the text is unchanged, which is harmless.
  }
}

export async function answerCallback(
  token: string, callbackId: string, text?: string,
): Promise<void> {
  await call(token, 'answerCallbackQuery', { callback_query_id: callbackId, text });
}
