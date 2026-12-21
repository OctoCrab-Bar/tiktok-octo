const API_BASE = 'https://api.telegram.org';

/**
 * Вызов метода Telegram Bot API.
 */
export async function callTelegram(token, method, payload = {}) {
  const res = await fetch(`${API_BASE}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    const desc = data?.description || `HTTP ${res.status}`;
    if (
      (method === 'editMessageText' ||
        method === 'editMessageCaption' ||
        method === 'editMessageReplyMarkup') &&
      desc.includes('message is not modified')
    ) {
      return null;
    }
    throw new Error(`Telegram API ${method}: ${desc}`);
  }
  return data.result;
}

export function sendMessage(token, chatId, text, extra = {}) {
  return callTelegram(token, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...extra,
  });
}

export function sendRichMessage(token, chatId, richMessage, extra = {}) {
  return callTelegram(token, 'sendRichMessage', {
    chat_id: chatId,
    rich_message: richMessage,
    link_preview_options: { is_disabled: true },
    ...extra,
  });
}

export function editMessageText(token, chatId, messageId, text, extra = {}) {
  return callTelegram(token, 'editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...extra,
  });
}

export function editRichMessage(token, chatId, messageId, richMessage, extra = {}) {
  return callTelegram(token, 'editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    rich_message: richMessage,
    link_preview_options: { is_disabled: true },
    ...extra,
  });
}

export function editMessageCaption(token, chatId, messageId, caption, extra = {}) {
  return callTelegram(token, 'editMessageCaption', {
    chat_id: chatId,
    message_id: messageId,
    caption,
    parse_mode: 'HTML',
    ...extra,
  });
}

export function editMessageReplyMarkup(token, chatId, messageId, replyMarkup) {
  return callTelegram(token, 'editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: replyMarkup,
  });
}

export function answerCallbackQuery(token, callbackQueryId, extra = {}) {
  return callTelegram(token, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...extra,
  });
}

export function copyMessage(token, chatId, fromChatId, messageId, extra = {}) {
  return callTelegram(token, 'copyMessage', {
    chat_id: chatId,
    from_chat_id: fromChatId,
    message_id: messageId,
    ...extra,
  });
}

export async function sendDocument(token, chatId, filename, content, caption = '') {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('document', new Blob([content], { type: 'text/markdown;charset=utf-8' }), filename);
  if (caption) {
    form.append('caption', caption);
  }

  const res = await fetch(`${API_BASE}/bot${token}/sendDocument`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    throw new Error(`Telegram API sendDocument: ${data?.description || `HTTP ${res.status}`}`);
  }
  return data.result;
}

export function deleteMessage(token, chatId, messageId) {
  return callTelegram(token, 'deleteMessage', {
    chat_id: chatId,
    message_id: messageId,
  });
}

export function sendPhoto(token, chatId, photo, extra = {}) {
  return callTelegram(token, 'sendPhoto', {
    chat_id: chatId,
    photo,
    parse_mode: 'HTML',
    ...extra,
  });
}

export function sendDocumentById(token, chatId, documentFileId, extra = {}) {
  return callTelegram(token, 'sendDocument', {
    chat_id: chatId,
    document: documentFileId,
    parse_mode: 'HTML',
    ...extra,
  });
}

export function sendInvoice(
  token,
  chatId,
  { title, description, payload, currency = 'XTR', prices, provider_token = '', ...extra },
) {
  return callTelegram(token, 'sendInvoice', {
    chat_id: chatId,
    title,
    description,
    payload,
    provider_token,
    currency,
    prices,
    ...extra,
  });
}

export function answerPreCheckoutQuery(token, preCheckoutQueryId, { ok, error_message = '' }) {
  return callTelegram(token, 'answerPreCheckoutQuery', {
    pre_checkout_query_id: preCheckoutQueryId,
    ok: Boolean(ok),
    ...(!ok && error_message ? { error_message } : {}),
  });
}

export function refundStarPayment(token, userId, telegramPaymentChargeId) {
  return callTelegram(token, 'refundStarPayment', {
    user_id: Number(userId) || userId,
    telegram_payment_charge_id: telegramPaymentChargeId,
  });
}

export function getFile(token, fileId) {
  return callTelegram(token, 'getFile', { file_id: fileId });
}

function detectImageType(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return { mime: 'image/gif', ext: 'gif' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export async function downloadTelegramBinaryFile(token, fileId, maxBytes = 2 * 1024 * 1024) {
  const info = await getFile(token, fileId);
  if (!info?.file_path) {
    return { ok: false, reason: 'Telegram не вернул путь к файлу.' };
  }
  if (Number(info.file_size) > maxBytes) {
    return { ok: false, reason: `Файл превышает лимит ${Math.round(maxBytes / 1024)} КБ.` };
  }
  const res = await fetch(`${API_BASE}/file/bot${token}/${info.file_path}`);
  if (!res.ok) {
    return { ok: false, reason: `Не удалось скачать файл из Telegram (HTTP ${res.status}).` };
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > maxBytes) {
    return { ok: false, reason: `Размер файла превышает лимит ${Math.round(maxBytes / 1024)} КБ.` };
  }
  return { ok: true, bytes, filePath: info.file_path };
}

export async function downloadTelegramFile(token, fileId, maxBytes = 256 * 1024) {
  const info = await getFile(token, fileId);
  if (!info?.file_path) {
    return { ok: false, reason: 'Telegram не вернул путь к файлу.' };
  }
  if (Number(info.file_size) > maxBytes) {
    return { ok: false, reason: `Файл превышает лимит ${Math.round(maxBytes / 1024)} КБ.` };
  }
  const res = await fetch(`${API_BASE}/file/bot${token}/${info.file_path}`);
  if (!res.ok) {
    return { ok: false, reason: `Не удалось скачать файл из Telegram (HTTP ${res.status}).` };
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > maxBytes) {
    return { ok: false, reason: `Размер файла превышает лимит ${Math.round(maxBytes / 1024)} КБ.` };
  }
  const detected = detectImageType(bytes);
  if (!detected) {
    return { ok: false, reason: 'Поддерживаются только изображения PNG, JPEG, WebP или GIF.' };
  }
  return { ok: true, bytes, mime: detected.mime, ext: detected.ext };
}

export function setMyCommands(token, commands, scope = null) {
  const payload = scope ? { commands, scope } : { commands };
  return callTelegram(token, 'setMyCommands', payload);
}

export function deleteMyCommands(token, scope = null) {
  const payload = scope ? { scope } : {};
  return callTelegram(token, 'deleteMyCommands', payload);
}

export function getMe(token) {
  return callTelegram(token, 'getMe', {});
}

export function getChat(token, chatId) {
  return callTelegram(token, 'getChat', {
    chat_id: chatId,
  });
}

export function leaveChat(token, chatId) {
  return callTelegram(token, 'leaveChat', {
    chat_id: chatId,
  });
}

export function getChatMember(token, chatId, userId) {
  return callTelegram(token, 'getChatMember', {
    chat_id: chatId,
    user_id: Number(userId) || userId,
  });
}

export function getChatAdministrators(token, chatId) {
  return callTelegram(token, 'getChatAdministrators', {
    chat_id: chatId,
  });
}

export function banChatMember(token, chatId, userId, extra = {}) {
  return callTelegram(token, 'banChatMember', {
    chat_id: chatId,
    user_id: Number(userId) || userId,
    ...extra,
  });
}

export function unbanChatMember(token, chatId, userId, extra = {}) {
  return callTelegram(token, 'unbanChatMember', {
    chat_id: chatId,
    user_id: Number(userId) || userId,
    ...extra,
  });
}

export function restrictChatMember(token, chatId, userId, permissions, extra = {}) {
  return callTelegram(token, 'restrictChatMember', {
    chat_id: chatId,
    user_id: Number(userId) || userId,
    permissions,
    ...extra,
  });
}

export function pinChatMessage(token, chatId, messageId, extra = {}) {
  return callTelegram(token, 'pinChatMessage', {
    chat_id: chatId,
    message_id: messageId,
    ...extra,
  });
}

export function unpinChatMessage(token, chatId, messageId = null) {
  const payload = { chat_id: chatId };
  if (messageId) payload.message_id = messageId;
  return callTelegram(token, 'unpinChatMessage', payload);
}

export function sendChatAction(token, chatId, action = 'typing') {
  return callTelegram(token, 'sendChatAction', {
    chat_id: chatId,
    action,
  });
}

export function getWebhookInfo(token) {
  return callTelegram(token, 'getWebhookInfo', {});
}

export function setWebhook(token, url, extra = {}) {
  return callTelegram(token, 'setWebhook', {
    url,
    ...extra,
  });
}
