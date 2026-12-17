const parseJsonDict = (raw) => {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

const pickStickerUrlFromObj = (obj) => {
  if (!obj || typeof obj !== 'object') return '';
  const parsedContent = parseJsonDict(obj.content);
  const candidates = [
    obj.sticker_card?.sticker?.url_list?.[0],
    obj.sticker_card?.url?.url_list?.[0],
    obj.contentPb?.sticker_card?.sticker?.url_list?.[0],
    obj.contentPb?.sticker_card?.url?.url_list?.[0],
    parsedContent?.sticker_card?.sticker?.url_list?.[0],
    parsedContent?.sticker?.url_list?.[0],
    obj.sticker?.url_list?.[0],
  ];
  const msgType = Number(obj.type ?? obj.message_type ?? obj.messageType);
  if (msgType === 5 || msgType === 15 || msgType === 1805 || msgType === 10002) {
    candidates.push(
      parsedContent?.url?.url_list?.[0],
      obj.url?.url_list?.[0],
      obj.contentPb?.url?.url_list?.[0],
    );
  }
  for (const u of candidates) {
    if (isValidMediaUrl(u)) return u;
  }
  return '';
};

const extractStickerUrlFromMessage = (el) => {
  for (const node of findReactNodes(el, 5)) {
    for (const entry of getFiberEntries(node)) {
      if (entry.kind === 'props') {
        const hit = walkObjectGraph(entry.val, pickStickerUrlFromObj, 80, 5);
        if (hit) return hit;
      } else {
        let fiber = entry.val;
        for (let step = 0; step < 18 && fiber; step += 1) {
          const hit =
            walkObjectGraph(fiber.memoizedProps, pickStickerUrlFromObj, 60, 4) ||
            walkObjectGraph(fiber.memoizedState, pickStickerUrlFromObj, 40, 3);
          if (hit) return hit;
          fiber = fiber.return;
        }
      }
    }
  }
  return '';
};

const recoverUnsupportedStickers = (force = false) => {
  const now = Date.now();
  if (!force && state.lastStickerScanAt && now - state.lastStickerScanAt < 500) return;
  state.lastStickerScanAt = now;
  const msgScope = deepAll(
    '[data-e2e="dm-new-message-list"], [class*="DivMessageList" i], [class*="MessageList" i], [class*="ChatDetail" i], [class*="ChatMain" i], [class*="ChatArea" i], [class*="ChatBox" i]',
  )[0];
  const scope = msgScope || document.body;
  if (!scope) return;
  const selector =
    msgScope || scope.childElementCount <= 80
      ? '[data-e2e="dm-new-chat-item"], [class*="Unavailable" i], [class*="NotSupport" i], p, span, div'
      : '[data-e2e="dm-new-chat-item"], [class*="Unavailable" i], [class*="NotSupport" i]';
  const candidates = scope.querySelectorAll(selector);
  for (const el of candidates) {
    if (el.dataset.octoStickerChecked || el.closest('.octo-dm-sticker-fallback')) continue;
    if (el.childElementCount > 3 || !el.firstChild) continue;
    if (
      el.closest(
        'input, textarea, [contenteditable], [role="textbox"], [data-e2e="dm-new-conversation-list"], [class*="ConversationList" i], [class*="SessionList" i], [class*="DivSideNavContainer"], nav',
      )
    ) {
      continue;
    }
    const text = (el.textContent || '').trim();
    if (!text || text.length > 220 || !UNSUPPORTED_RE.test(text)) continue;

    // Если внутри есть дочерний элемент с тем же текстом — обрабатываем самый внутренний.
    const deeper = Array.from(el.children).some((c) => UNSUPPORTED_RE.test(c.textContent || ''));
    if (deeper) continue;

    el.dataset.octoStickerChecked = '1';
    const url = extractStickerUrlFromMessage(el);
    if (!url) continue;

    const snapshot = el.textContent;
    const box = document.createElement('div');
    box.className = 'octo-dm-sticker-fallback';
    const img = document.createElement('img');
    img.src = url;
    img.alt = 'sticker';
    img.draggable = false;
    img.addEventListener(
      'error',
      () => {
        if (box.isConnected) {
          el.textContent = snapshot;
        }
      },
      { once: true },
    );
    box.appendChild(img);
    el.replaceChildren(box);
  }
};
