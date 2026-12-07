'use strict';

/**
 * Чистая логика разбора и нормализации диалогов/сообщений TikTok для
 * кастомного интерфейса чата без зависимостей от Electron/Node.
 *
 * `createChatBridgeCore(allowLocal)` можно вызывать и в main-процессе
 * (включая unit-тесты), и сериализовать в страницу чата через `.toString()`.
 */

const TIKTOK_MEDIA_HOSTS = [
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokcdn-eu.com',
  'tiktokeu-cdn.com',
  'tiktokcdn-in.com',
  'tiktokcdn-sg.com',
  'tiktokcdn-alisg.com',
  'tiktokcdn-row.com',
  'tiktokcdn-va.com',
  'tiktokcdn-jp.com',
  'tiktokcdn-kr.com',
  'tiktokcdn-ak.com',
  'ttwstatic.com',
  'tiktok.com',
  'tiktokv.com',
  'byteoversea.com',
  'ibytedtos.com',
  'muscdn.com',
  'byteimg.com',
  'ibyteimg.com',
  'bytecdn.cn',
];

function isPrivateOrLocalHost(host) {
  const clean = String(host || '')
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal')
  ) {
    return true;
  }
  if (
    clean === '::1' ||
    clean === '::' ||
    clean.startsWith('fe80:') ||
    clean.startsWith('fc') ||
    clean.startsWith('fd')
  ) {
    return true;
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  if (a === 10 || a === 127 || a === 0 || a >= 224) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isAllowedMediaUrl(rawUrl, allowLocal = false) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      allowLocal &&
      parsed.protocol === 'http:' &&
      (host === '127.0.0.1' || host === 'localhost')
    ) {
      return true;
    }
    if (parsed.protocol !== 'https:') return false;
    if (isPrivateOrLocalHost(host)) return false;
    return TIKTOK_MEDIA_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function createChatBridgeCore(allowLocal = false) {
  const ALLOWED_HOSTS = [
    'tiktokcdn.com',
    'tiktokcdn-us.com',
    'tiktokcdn-eu.com',
    'tiktokeu-cdn.com',
    'tiktokcdn-in.com',
    'tiktokcdn-sg.com',
    'tiktokcdn-alisg.com',
    'tiktokcdn-row.com',
    'tiktokcdn-va.com',
    'tiktokcdn-jp.com',
    'tiktokcdn-kr.com',
    'tiktokcdn-ak.com',
    'ttwstatic.com',
    'tiktok.com',
    'tiktokv.com',
    'byteoversea.com',
    'ibytedtos.com',
    'muscdn.com',
    'byteimg.com',
    'ibyteimg.com',
    'bytecdn.cn',
  ];

  const TIKTOK_EMOJI_MAP = {
    smile: '🙂',
    happy: '😊',
    angry: '😠',
    cry: '😢',
    embarrassed: '😳',
    surprised: '😮',
    wronged: '🥺',
    shout: '😫',
    flushed: '😳',
    yummy: '😋',
    complacent: '😏',
    drool: '🤤',
    scream: '😱',
    weep: '😭',
    speechless: '😶',
    funnyface: '😜',
    laughwithtears: '😂',
    wicked: '😈',
    facewithrollingeyes: '🙄',
    sulk: '😒',
    thinking: '🤔',
    lovely: '🥰',
    greedy: '🤑',
    wow: '😲',
    joyful: '😄',
    hehe: '🤭',
    slap: '🤦',
    tears: '😥',
    stun: '😵',
    cute: '🥰',
    blink: '😉',
    disdain: '😒',
    astonish: '😲',
    rage: '😡',
    cool: '😎',
    excited: '🤩',
    proud: '😌',
    smileface: '☺️',
    evil: '😈',
    angel: '😇',
    laugh: '😆',
    pride: '😏',
    nap: '😴',
    loveface: '😍',
    awkward: '😅',
    shock: '😱',
    'глаза-сердечки': '😍',
  };

  const replaceTikTokEmojiCodes = (text) => {
    if (typeof text !== 'string' || !text.includes('[')) return String(text || '');
    return text.replace(/\[([^\][\n\r]{1,32})\]/g, (full, code) => {
      const key = String(code || '')
        .trim()
        .toLowerCase();
      return Object.prototype.hasOwnProperty.call(TIKTOK_EMOJI_MAP, key)
        ? TIKTOK_EMOJI_MAP[key]
        : full;
    });
  };

  const isLocalHostOrPrivate = (host) => {
    const clean = String(host || '')
      .replace(/^\[|\]$/g, '')
      .toLowerCase();
    if (!clean) return true;
    if (
      clean === 'localhost' ||
      clean.endsWith('.localhost') ||
      clean.endsWith('.local') ||
      clean.endsWith('.internal')
    ) {
      return true;
    }
    if (
      clean === '::1' ||
      clean === '::' ||
      clean.startsWith('fe80:') ||
      clean.startsWith('fc') ||
      clean.startsWith('fd')
    ) {
      return true;
    }
    const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
    if (!v4) return false;
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || a >= 224) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  };

  const isValidUrl = (raw) => {
    if (typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) return false;
      const host = parsed.hostname.toLowerCase();
      if (
        allowLocal &&
        parsed.protocol === 'http:' &&
        (host === '127.0.0.1' || host === 'localhost')
      ) {
        return true;
      }
      if (parsed.protocol !== 'https:') return false;
      if (isLocalHostOrPrivate(host)) return false;
      return ALLOWED_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
    } catch {
      return false;
    }
  };

  const parseJsonSafe = (raw) => {
    if (raw && typeof raw === 'object') return raw;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  };

  const pickFirstUrl = (input, depth = 0) => {
    if (!input || depth > 4) return '';
    if (typeof input === 'string') {
      return isValidUrl(input) ? input.trim() : '';
    }
    if (Array.isArray(input)) {
      for (let i = 0; i < Math.min(input.length, 6); i += 1) {
        const hit = pickFirstUrl(input[i], depth + 1);
        if (hit) return hit;
      }
      return '';
    }
    if (typeof input !== 'object') return '';
    const priorityKeys = [
      'url_list',
      'urlList',
      'display_url',
      'displayUrl',
      'origin_url',
      'originUrl',
      'animate_url',
      'animateUrl',
      'static_url',
      'staticUrl',
      'sticker_url',
      'stickerUrl',
      'resource_url',
      'resourceUrl',
      'image_url',
      'imageUrl',
      'cover_url',
      'coverUrl',
      'cover',
      'thumbnail',
      'thumb',
      'avatar_thumb',
      'avatarThumb',
      'avatar_medium',
      'avatarMedium',
      'avatarLarger',
      'avatar_larger',
      'avatar',
      'sticker',
      'sticker_card',
      'url',
      'src',
    ];
    for (const key of priorityKeys) {
      let val;
      try {
        val = input[key];
      } catch {
        val = null;
      }
      if (!val) continue;
      const hit = pickFirstUrl(val, depth + 1);
      if (hit) return hit;
    }
    return '';
  };

  const normalizeTsMs = (raw) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
  };

  const extractPeerUidFromConvId = (convId, selfUid = '') => {
    const raw = String(convId || '').trim();
    if (!raw) return '';
    const parts = raw.split(':');
    if (parts.length < 4) return '';
    const self = String(selfUid || '').trim();
    const candidates = parts.slice(2).filter((p) => /^[1-9]\d*$/.test(p));
    if (!candidates.length) return '';
    if (self) {
      const other = candidates.find((p) => p !== self);
      if (other) return other;
    }
    return candidates[0] || '';
  };

  const readDictVal = (dict, keys) => {
    if (!dict || typeof dict !== 'object') return '';
    for (const key of keys) {
      let val;
      try {
        val = typeof dict.get === 'function' ? dict.get(key) : dict[key];
      } catch {
        val = undefined;
      }
      if (val !== undefined && val !== null && val !== '') return String(val);
    }
    return '';
  };

  const shortPreviewFromMessage = (msg) => {
    if (!msg || typeof msg !== 'object') return '';
    const raw = msg.instance && typeof msg.instance === 'object' ? msg.instance : msg;
    const isUnsupportedStub = (s) =>
      /message type isn['’]?t supported|тип сообщений не поддерживается/i.test(String(s || ''));
    const rawType = Number(raw.type);
    const rawText = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (rawText && !isUnsupportedStub(rawText)) {
      return replaceTikTokEmojiCodes(rawText);
    }
    const content = parseJsonSafe(raw.content);
    if (content) {
      const aweType = Number(content.aweType || content.awe_type);
      if (
        content.sticker_card ||
        content.sticker ||
        rawType === 5 ||
        rawType === 15 ||
        rawType === 1805 ||
        aweType === 501
      ) {
        return '__OCTO_PREVIEW_STICKER__';
      }
      const contentText = typeof content.text === 'string' ? content.text.trim() : '';
      if (contentText && !isUnsupportedStub(contentText)) {
        return replaceTikTokEmojiCodes(contentText);
      }
      if (
        typeof content.tips === 'string' &&
        content.tips.trim() &&
        !isUnsupportedStub(content.tips)
      ) {
        return content.tips.trim();
      }
      if (
        content.aweme_id ||
        content.itemId ||
        content.item_id ||
        content.video ||
        rawType === 8 ||
        aweType === 1800
      ) {
        return '__OCTO_PREVIEW_VIDEO__';
      }
      if (
        content.resource_url ||
        content.image_url ||
        rawType === 2 ||
        rawType === 1801 ||
        rawType === 1809
      ) {
        return '__OCTO_PREVIEW_PHOTO__';
      }
    }
    if (rawType === 5 || rawType === 15 || rawType === 1805) return '__OCTO_PREVIEW_STICKER__';
    if (rawType === 8) return '__OCTO_PREVIEW_VIDEO__';
    if (rawType === 2 || rawType === 1801 || rawType === 1809) return '__OCTO_PREVIEW_PHOTO__';
    if (
      typeof raw.content === 'string' &&
      raw.content.trim() &&
      !raw.content.trim().startsWith('{') &&
      !isUnsupportedStub(raw.content)
    ) {
      return replaceTikTokEmojiCodes(raw.content.trim());
    }
    return '';
  };

  const normalizeConversation = (input, selfUid = '', userLookup = null) => {
    if (!input || typeof input !== 'object') return null;
    const raw = input.instance && typeof input.instance === 'object' ? input.instance : input;
    const core = raw.coreInfo || {};
    const setting = raw.settingInfo || {};
    const id = String(raw.id || raw.conversationId || raw.conversation_id || '').trim();
    const peerUid = String(
      raw.peerUid || raw.toUserId || raw.otherUserId || extractPeerUidFromConvId(id, selfUid) || '',
    ).trim();
    const profile =
      peerUid && userLookup
        ? typeof userLookup.get === 'function'
          ? userLookup.get(peerUid)
          : userLookup[peerUid]
        : null;

    const isGenericName = (s) => {
      const t = String(s || '').trim();
      return !t || t === 'TikTok' || (peerUid && t === peerUid) || /^@?\d{5,}$/.test(t);
    };
    const embeddedUser =
      raw.peerUser || raw.toUser || raw.otherUser || raw.user || raw.profile || null;
    const titleCandidates = [
      raw.title,
      raw.name,
      raw.nickname,
      core.name,
      core.nickname,
      raw.peerName,
      embeddedUser?.nickname,
      embeddedUser?.nickName,
      embeddedUser?.name,
      profile?.nickname,
      profile?.name,
    ]
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    const title = String(titleCandidates.find((c) => !isGenericName(c)) || titleCandidates[0] || '')
      .trim()
      .slice(0, 120);
    const handle = String(
      raw.handle ||
        raw.uniqueId ||
        raw.secUidName ||
        core.uniqueId ||
        embeddedUser?.uniqueId ||
        embeddedUser?.unique_id ||
        profile?.uniqueId ||
        profile?.unique_id ||
        '',
    )
      .replace(/^@+/, '')
      .trim()
      .slice(0, 80);
    const avatarUrl =
      pickFirstUrl(raw.avatarUrl) ||
      pickFirstUrl(raw.avatar) ||
      pickFirstUrl(core.icon) ||
      pickFirstUrl(core.avatar) ||
      pickFirstUrl(raw.peerUser) ||
      pickFirstUrl(embeddedUser) ||
      pickFirstUrl(profile) ||
      '';
    const lastMsg = raw.lastMessage || raw.lastMsg || null;
    const lastText = replaceTikTokEmojiCodes(
      String(raw.lastText || raw.snippet || shortPreviewFromMessage(lastMsg) || '').trim(),
    ).slice(0, 240);
    const lastTime =
      normalizeTsMs(
        raw.lastTime ||
          raw.updatedAt ||
          core.lastMsgTime ||
          lastMsg?.createdAt ||
          lastMsg?.createTime ||
          0,
      ) || 0;
    const TIME_LABEL_RE =
      /^(?:\d{1,2}:\d{2}(?:\s*[AP]M)?|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|\d+\s*(?:с|м|мин|ч|д|нед|s|m|min|h|d|w)|вчера|сегодня|yesterday|today|今日|昨日|오늘|어제|пн|вт|ср|чт|пт|сб|вс|mon|tue|wed|thu|fri|sat|sun)$/i;
    const rawTimeLabel = String(raw.timeLabel || '')
      .trim()
      .slice(0, 40);
    const timeLabel =
      rawTimeLabel.length <= 24 && TIME_LABEL_RE.test(rawTimeLabel) ? rawTimeLabel : '';
    const unreadCount = Math.max(
      0,
      Math.round(Number(raw.unreadCount ?? raw.unread ?? core.unreadCount ?? 0) || 0),
    );
    const convType = Number(raw.type ?? raw.conversationType ?? core.conversationType ?? 0);
    const isGroup = Boolean(raw.isGroup || convType === 2);
    const isPinned = Boolean(
      raw.isPinned || setting.stickTop || setting.isStickTop || Number(setting.topTime) > 0,
    );
    const isMuted = Boolean(raw.isMuted || setting.mute || setting.isMuted);
    const isActive = Boolean(raw.isActive);
    const domIndex = Number.isInteger(raw.domIndex) ? raw.domIndex : -1;

    if (!id && !peerUid && !title && domIndex < 0) return null;

    return {
      id: id || (peerUid ? `peer:${peerUid}` : `dom:${domIndex}`),
      peerUid,
      title: title || (handle ? `@${handle}` : peerUid || 'TikTok'),
      handle,
      avatarUrl,
      lastText,
      lastTime,
      timeLabel,
      unreadCount,
      isActive,
      isPinned,
      isMuted,
      isGroup,
      domIndex,
    };
  };

  const extractReactions = (raw) => {
    const out = [];
    if (!raw || typeof raw !== 'object') return out;
    if (Array.isArray(raw.reactions)) {
      for (const item of raw.reactions.slice(0, 12)) {
        if (!item) continue;
        const emoji = String(item.emoji || item.key || item.name || '').trim();
        const count = Math.max(1, Math.round(Number(item.count) || 1));
        if (emoji) out.push({ emoji, count, mine: Boolean(item.mine) });
      }
      return out;
    }
    const propMap = raw.propertyItemListMap || raw.properties || raw.propertyMap;
    if (propMap && typeof propMap === 'object') {
      const entries =
        typeof propMap.entries === 'function'
          ? Array.from(propMap.entries())
          : Object.entries(propMap);
      for (const [key, val] of entries.slice(0, 12)) {
        const list = Array.isArray(val) ? val : Array.isArray(val?.itemList) ? val.itemList : [];
        if (!list.length) continue;
        const emoji = String(key || '')
          .replace(/^e:/, '')
          .trim();
        if (!emoji) continue;
        out.push({ emoji, count: list.length, mine: false });
      }
    }
    return out;
  };

  const extractReply = (raw, contentObj) => {
    const ref =
      raw.referenceInfo ||
      raw.refMsg ||
      raw.replyTo ||
      contentObj?.reference_info ||
      contentObj?.reply ||
      null;
    if (!ref || typeof ref !== 'object') return null;
    const refType = Math.round(
      Number(ref.ref_message_type ?? ref.message_type ?? ref.type ?? 0) || 0,
    );

    const extractReplyPreview = (val) => {
      const trimmed = String(val || '').trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('{')) {
        const outer = parseJsonSafe(trimmed);
        if (!outer || typeof outer !== 'object') return '';
        let inner = outer;
        for (let depth = 0; depth < 2; depth += 1) {
          if (typeof inner.content === 'string' && inner.content.trim().startsWith('{')) {
            const parsedInner = parseJsonSafe(inner.content);
            if (parsedInner && typeof parsedInner === 'object') {
              inner = parsedInner;
              continue;
            }
          } else if (inner.content && typeof inner.content === 'object') {
            inner = inner.content;
            continue;
          }
          break;
        }
        const preview = shortPreviewFromMessage({
          type: refType || Number(outer.type ?? outer.ref_message_type ?? 0) || 0,
          content: inner,
        });
        return preview || '';
      }
      return replaceTikTokEmojiCodes(trimmed);
    };

    const rawText =
      extractReplyPreview(ref.hint) ||
      extractReplyPreview(ref.text) ||
      extractReplyPreview(ref.content) ||
      (refType ? shortPreviewFromMessage({ type: refType }) : '');
    const text = String(rawText || '')
      .trim()
      .slice(0, 160);
    const sender = String(ref.senderName || ref.nickname || ref.sender || '')
      .trim()
      .slice(0, 80);
    if (!text && !sender) return null;
    return { sender, text };
  };

  const normalizeMessage = (input, selfUid = '') => {
    if (!input || typeof input !== 'object') return null;
    const raw = input.instance && typeof input.instance === 'object' ? input.instance : input;
    const id = String(
      raw.serverId || raw.id || raw.clientId || raw.msgId || raw.messageId || '',
    ).trim();
    const conversationId = String(
      raw.conversationId || raw.conversation_id || raw.convId || '',
    ).trim();
    const senderUid = String(
      raw.sender || raw.senderId || raw.senderUid || raw.fromUserId || '',
    ).trim();
    const isMine =
      typeof raw.isMine === 'boolean'
        ? raw.isMine
        : Boolean(
            raw.isFromMe || raw.isSelf || (selfUid && senderUid && String(selfUid) === senderUid),
          );
    const createdAt = normalizeTsMs(raw.createdAt || raw.createTime || raw.timestamp || 0);
    const orderIndex = Number(raw.orderInConversation ?? raw.indexInConversation ?? 0) || 0;
    const timeLabel = String(raw.timeLabel || '')
      .trim()
      .slice(0, 32);
    const rawType = Math.round(Number(raw.type ?? raw.messageType ?? raw.message_type ?? 0) || 0);
    const aweType = Math.round(Number(raw.aweType ?? 0) || 0);
    const ext = raw.ext || raw.contentPb?.ext || null;
    const contentObj = parseJsonSafe(raw.content) || raw.contentPb || null;
    const reactions = extractReactions(raw);
    const reply = extractReply(raw, contentObj);
    const status = String(raw.status || (raw.isSending ? 'sending' : '') || '').trim();

    const baseFields = {
      id,
      conversationId,
      senderUid,
      isMine,
      createdAt,
      orderIndex,
      timeLabel,
      reply,
      reactions,
      status,
      rawType,
    };

    // 1. Отозванное / удалённое сообщение
    const extRecalled = readDictVal(ext, ['s:is_recalled', 'is_recalled', 'recalled']);
    if (
      raw.isRecalled ||
      raw.recalled ||
      raw.kind === 'recalled' ||
      status === 'recalled' ||
      extRecalled === 'true' ||
      extRecalled === '1'
    ) {
      return {
        ...baseFields,
        kind: 'recalled',
        text: String(raw.text || '').trim(),
        mediaUrl: '',
        mediaWidth: 0,
        mediaHeight: 0,
        video: null,
        status: 'recalled',
      };
    }

    // 2. Системные и статус-сообщения (огоньки, уведомления)
    if (
      raw.kind === 'system' ||
      raw.isStatusMsg ||
      rawType === 100001 ||
      rawType === 1031 ||
      rawType === 1001 ||
      rawType === 1
    ) {
      const sysText = String(
        raw.text ||
          contentObj?.tips ||
          contentObj?.text ||
          contentObj?.notice ||
          (typeof raw.content === 'string' && !raw.content.trim().startsWith('{')
            ? raw.content
            : ''),
      )
        .trim()
        .slice(0, 400);
      return {
        ...baseFields,
        isMine: false,
        kind: 'system',
        text: sysText,
        mediaUrl: '',
        mediaWidth: 0,
        mediaHeight: 0,
        video: null,
        reply: null,
        reactions: [],
      };
    }

    // 3. Карточка видео TikTok
    const awemeObj =
      raw.video ||
      contentObj?.aweme_info ||
      contentObj?.aweme ||
      contentObj?.video_card ||
      contentObj?.video ||
      null;
    const awemeId = String(
      raw.video?.awemeId ||
        contentObj?.aweme_id ||
        contentObj?.itemId ||
        contentObj?.item_id ||
        awemeObj?.aweme_id ||
        awemeObj?.id ||
        '',
    ).trim();
    const rawTextCandidate = replaceTikTokEmojiCodes(
      String(
        raw.text ||
          contentObj?.text ||
          (typeof raw.content === 'string' && !raw.content.trim().startsWith('{')
            ? raw.content
            : ''),
      ).trim(),
    );
    const videoLinkMatch = rawTextCandidate.match(
      /https?:\/\/(?:www\.|vm\.|vt\.)?tiktok\.com\/(?:@[^/\s]+\/video\/(\d+)|[A-Za-z0-9_-]+)/i,
    );
    if (
      raw.kind === 'video' ||
      rawType === 8 ||
      awemeId ||
      (awemeObj && typeof awemeObj === 'object' && (awemeObj.cover || awemeObj.coverUrl))
    ) {
      const coverUrl =
        pickFirstUrl(raw.video?.coverUrl) ||
        pickFirstUrl(awemeObj?.cover) ||
        pickFirstUrl(awemeObj?.origin_cover) ||
        pickFirstUrl(contentObj?.cover_url) ||
        pickFirstUrl(contentObj?.cover) ||
        pickFirstUrl(contentObj?.thumbnail) ||
        pickFirstUrl(raw.mediaUrl) ||
        '';
      const handle = String(
        raw.video?.handle ||
          raw.video?.author ||
          awemeObj?.author?.unique_id ||
          awemeObj?.author?.nickname ||
          contentObj?.author_name ||
          contentObj?.user_name ||
          '',
      )
        .replace(/^@+/, '')
        .trim()
        .slice(0, 80);
      const author = String(
        raw.video?.author ||
          awemeObj?.author?.nickname ||
          awemeObj?.author?.unique_id ||
          handle ||
          '',
      )
        .trim()
        .slice(0, 80);
      const desc = String(
        raw.video?.desc || awemeObj?.desc || contentObj?.desc || contentObj?.title || '',
      )
        .trim()
        .slice(0, 200);
      const videoUrl = String(
        raw.video?.url ||
          contentObj?.url ||
          (videoLinkMatch ? videoLinkMatch[0] : '') ||
          (awemeId ? `https://www.tiktok.com/video/${awemeId}` : ''),
      ).trim();

      return {
        ...baseFields,
        kind: 'video',
        text: rawTextCandidate && !videoLinkMatch ? rawTextCandidate : desc,
        mediaUrl: coverUrl,
        mediaWidth: 0,
        mediaHeight: 0,
        video: {
          awemeId: awemeId || videoLinkMatch?.[1] || '',
          url: videoUrl,
          coverUrl,
          author,
          handle,
          desc,
        },
      };
    }

    // 4. Стикер (включая спасение неподдерживаемых сообщений по URL стикера)
    const stickerUrl =
      pickFirstUrl(raw.stickerUrl) ||
      pickFirstUrl(raw.sticker_card) ||
      pickFirstUrl(raw.sticker) ||
      pickFirstUrl(contentObj?.sticker_card) ||
      pickFirstUrl(contentObj?.sticker) ||
      (raw.kind === 'sticker' ||
      rawType === 5 ||
      rawType === 15 ||
      rawType === 1805 ||
      aweType === 501
        ? pickFirstUrl(contentObj?.url) ||
          pickFirstUrl(contentObj?.animate_url) ||
          pickFirstUrl(contentObj?.static_url) ||
          pickFirstUrl(raw.mediaUrl) ||
          pickFirstUrl(raw.url)
        : '');
    if (
      raw.kind === 'sticker' ||
      stickerUrl ||
      rawType === 5 ||
      rawType === 15 ||
      rawType === 1805
    ) {
      if (stickerUrl) {
        return {
          ...baseFields,
          kind: 'sticker',
          text: '',
          mediaUrl: stickerUrl,
          mediaWidth: Math.round(Number(raw.mediaWidth || contentObj?.width || 0) || 0),
          mediaHeight: Math.round(Number(raw.mediaHeight || contentObj?.height || 0) || 0),
          video: null,
        };
      }
    }

    // 5. Фото / изображение
    const imageUrl =
      (raw.kind === 'image' ? pickFirstUrl(raw.mediaUrl) : '') ||
      pickFirstUrl(raw.image) ||
      pickFirstUrl(contentObj?.resource_url) ||
      pickFirstUrl(contentObj?.image_url) ||
      pickFirstUrl(contentObj?.origin_url) ||
      pickFirstUrl(contentObj?.display_url) ||
      (rawType === 2 || rawType === 1801 || rawType === 1809
        ? pickFirstUrl(contentObj?.url) || pickFirstUrl(raw.url)
        : '');
    if (raw.kind === 'image' || imageUrl) {
      return {
        ...baseFields,
        kind: imageUrl ? 'image' : 'unsupported',
        text: rawTextCandidate,
        mediaUrl: imageUrl,
        mediaWidth: Math.round(Number(raw.mediaWidth || contentObj?.width || 0) || 0),
        mediaHeight: Math.round(Number(raw.mediaHeight || contentObj?.height || 0) || 0),
        video: null,
      };
    }

    // 6. Текстовое сообщение
    if (
      raw.kind === 'text' ||
      (rawTextCandidate &&
        !/message type isn['’]t supported|тип сообщений не поддерживается/i.test(rawTextCandidate))
    ) {
      if (rawTextCandidate) {
        return {
          ...baseFields,
          kind: 'text',
          text: rawTextCandidate,
          mediaUrl: '',
          mediaWidth: 0,
          mediaHeight: 0,
          video: null,
        };
      }
    }

    return {
      ...baseFields,
      kind: 'unsupported',
      text: rawTextCandidate,
      mediaUrl: '',
      mediaWidth: 0,
      mediaHeight: 0,
      video: null,
    };
  };

  const sortMessagesChronologically = (list = []) => {
    const byId = new Map();
    const anonymous = [];
    for (const msg of Array.isArray(list) ? list : []) {
      if (!msg || typeof msg !== 'object') continue;
      if (msg.kind === 'system' && !msg.text) continue;
      if (msg.id) {
        const prev = byId.get(msg.id);
        if (!prev) {
          byId.set(msg.id, msg);
        } else {
          byId.set(msg.id, {
            ...prev,
            ...msg,
            text: msg.text || prev.text,
            mediaUrl: msg.mediaUrl || prev.mediaUrl,
            video: msg.video || prev.video,
            reactions: msg.reactions?.length ? msg.reactions : prev.reactions,
            reply: msg.reply || prev.reply,
          });
        }
      } else {
        anonymous.push(msg);
      }
    }
    const merged = [...byId.values(), ...anonymous];
    merged.sort(
      (a, b) =>
        (a.createdAt || 0) - (b.createdAt || 0) || (a.orderIndex || 0) - (b.orderIndex || 0),
    );
    return merged;
  };

  const mergeConversations = (
    imList = [],
    domList = [],
    streakItems = [],
    selfUid = '',
    userLookup = null,
  ) => {
    const streakByConv = new Map();
    const streakByPeer = new Map();
    for (const item of Array.isArray(streakItems) ? streakItems : []) {
      if (!item || typeof item !== 'object') continue;
      const status = item.status || {};
      const active = Boolean(status.active ?? (item.active && item.counter > 0));
      const counter = Math.max(0, Math.round(Number(item.counter) || 0));
      const restorableBefore = Number(item.restorableBefore) || 0;
      const remainRestore = Math.max(0, Math.round(Number(item.remainRestore) || 0));
      if (!active && restorableBefore <= 0) continue;
      const summary = {
        counter,
        level: Math.max(1, Math.min(5, Math.round(Number(item.level) || 1))),
        active,
        atRisk: Boolean(status.atRisk),
        hoursLeft: Number(status.hoursLeft) || 0,
        restorableBefore,
        remainRestore,
      };
      if (item.conversationId) streakByConv.set(String(item.conversationId), summary);
      const pUid = String(
        item.peerUid || extractPeerUidFromConvId(item.conversationId, selfUid) || '',
      ).trim();
      if (pUid) streakByPeer.set(pUid, summary);
    }

    const normIm = [];
    for (const raw of Array.isArray(imList) ? imList : []) {
      const c = normalizeConversation(raw, selfUid, userLookup);
      if (c) normIm.push(c);
    }

    const normDom = [];
    for (const raw of Array.isArray(domList) ? domList : []) {
      const c = normalizeConversation(raw, selfUid, userLookup);
      if (c) normDom.push(c);
    }

    const byId = new Map();
    const byPeer = new Map();
    const byTitle = new Map();
    for (const c of normIm) {
      if (c.id) byId.set(c.id, c);
      if (c.peerUid) byPeer.set(c.peerUid, c);
      if (c.title) byTitle.set(c.title.toLowerCase(), c);
    }

    const isGenericTitle = (t, uid) => {
      const s = String(t || '').trim();
      return !s || s === 'TikTok' || (uid && s === String(uid)) || /^@?\d{5,}$/.test(s);
    };

    const mergeDomWithIm = (d, match) => {
      const uidHint = match.peerUid || d.peerUid;
      const resolvedTitle = !isGenericTitle(d.title, uidHint)
        ? d.title
        : !isGenericTitle(match.title, uidHint)
          ? match.title
          : d.title || match.title;
      return {
        ...match,
        title: resolvedTitle,
        handle: d.handle || match.handle,
        avatarUrl: d.avatarUrl || match.avatarUrl,
        lastText: d.lastText || match.lastText,
        timeLabel: d.timeLabel || match.timeLabel,
        unreadCount: Math.max(d.unreadCount, match.unreadCount),
        isActive: d.isActive || match.isActive,
        domIndex: d.domIndex >= 0 ? d.domIndex : match.domIndex,
      };
    };

    const merged = [];
    const consumedIm = new Set();
    const unmatchedDomIndices = [];

    for (const d of normDom) {
      let match =
        (d.id && !d.id.startsWith('dom:') && byId.get(d.id)) ||
        (d.peerUid && byPeer.get(d.peerUid)) ||
        (d.title && !isGenericTitle(d.title, d.peerUid) && byTitle.get(d.title.toLowerCase())) ||
        null;
      if (match && consumedIm.has(match)) match = null;
      if (match) {
        consumedIm.add(match);
        merged.push(mergeDomWithIm(d, match));
      } else {
        unmatchedDomIndices.push(merged.length);
        merged.push(d);
      }
    }

    const sortedIm = [...normIm].sort(
      (a, b) => Number(b.isPinned) - Number(a.isPinned) || (b.lastTime || 0) - (a.lastTime || 0),
    );

    if (unmatchedDomIndices.length && sortedIm.length) {
      let anchorMatches = 0;
      for (const idx of unmatchedDomIndices) {
        const d = merged[idx];
        if (!d || !d.id.startsWith('dom:')) continue;
        const rawSnip = String(d.lastText || '').trim();
        if (!rawSnip || rawSnip.startsWith('__OCTO_PREVIEW_') || rawSnip.length < 2) continue;
        const rawLower = rawSnip.toLowerCase();
        const trimmedPrefix = rawLower.replace(/(?:\.\.\.|…)+$/, '').trim();
        let bestCand = null;
        let bestDist = Infinity;
        for (let si = 0; si < sortedIm.length; si += 1) {
          const cand = sortedIm[si];
          if (consumedIm.has(cand) || !isGenericTitle(cand.title, cand.peerUid)) continue;
          const imText = String(cand.lastText || '')
            .trim()
            .toLowerCase();
          if (!imText) continue;
          const exact = imText === rawLower;
          const prefix = trimmedPrefix.length >= 3 && imText.startsWith(trimmedPrefix);
          if (exact || prefix) {
            const dist = d.domIndex >= 0 ? Math.abs(si - d.domIndex) : si;
            if (dist < bestDist) {
              bestDist = dist;
              bestCand = cand;
            }
          }
        }
        if (bestCand) {
          consumedIm.add(bestCand);
          merged[idx] = mergeDomWithIm(d, bestCand);
          anchorMatches += 1;
        }
      }

      const hasExplicitDomId = normDom.some((d) => d.id && !d.id.startsWith('dom:'));
      let timeAnchor = false;
      if (!hasExplicitDomId && anchorMatches === 0 && normDom.length <= sortedIm.length) {
        for (const d of normDom) {
          if (d.domIndex < 0 || d.domIndex >= sortedIm.length) continue;
          const cand = sortedIm[d.domIndex];
          if (cand && d.timeLabel && cand.lastTime) {
            const dt = new Date(cand.lastTime);
            const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
            if (d.timeLabel === hhmm) {
              timeAnchor = true;
              break;
            }
          }
        }
      }

      if (
        !hasExplicitDomId &&
        normDom.length <= sortedIm.length &&
        (anchorMatches > 0 || timeAnchor)
      ) {
        for (const idx of unmatchedDomIndices) {
          const d = merged[idx];
          if (!d || !d.id.startsWith('dom:')) continue;
          if (d.domIndex < 0 || d.domIndex >= sortedIm.length) continue;
          const cand = sortedIm[d.domIndex];
          if (!cand || consumedIm.has(cand) || !isGenericTitle(cand.title, cand.peerUid)) continue;
          consumedIm.add(cand);
          merged[idx] = mergeDomWithIm(d, cand);
        }
      }
    }

    const remainingIm = sortedIm.filter((c) => !consumedIm.has(c));

    const combined = merged.length ? [...merged, ...remainingIm] : remainingIm;

    return combined.map((conv) => {
      const streak =
        (conv.id && streakByConv.get(conv.id)) ||
        (conv.peerUid && streakByPeer.get(conv.peerUid)) ||
        null;
      return { ...conv, streak };
    });
  };

  return {
    isValidUrl,
    parseJsonSafe,
    pickFirstUrl,
    normalizeTsMs,
    extractPeerUidFromConvId,
    replaceTikTokEmojiCodes,
    normalizeConversation,
    normalizeMessage,
    sortMessagesChronologically,
    mergeConversations,
  };
}

module.exports = {
  TIKTOK_MEDIA_HOSTS,
  isAllowedMediaUrl,
  createChatBridgeCore,
};
