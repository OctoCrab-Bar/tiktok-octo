'use strict';

// Сериализуется в оба наблюдателя страницы. Один экземпляр SDK может сначала
// встретиться в списке без полного ID, а затем под полным ключом в Map.
function indexChatModels(items) {
  const fullId = /^\d+:\d+:\d+:\d+$/;
  const aliases = new Map();
  const candidates = [];
  const seen = new Set();
  for (const item of items) {
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    const raw = item.instance && typeof item.instance === 'object' ? item.instance : item;
    const ids = new Set();
    for (const obj of raw === item ? [raw] : [raw, item]) {
      for (const key of [
        'id',
        'conversationShortId',
        'conversation_short_id',
        'conversationId',
        'conversation_id',
        'convId',
        'conv_id',
      ]) {
        const value = String(obj[key] ?? '').trim();
        if (value) ids.add(value);
      }
    }
    if (!ids.size) continue;
    const full = [...ids].filter((id) => fullId.test(id));
    if (full.length > 1) continue;
    const id = full[0] || ids.values().next().value;
    if (full.length) {
      for (const key of ids) {
        if (key === id) continue;
        aliases.set(key, aliases.has(key) && aliases.get(key) !== id ? null : id);
      }
    }
    candidates.push({ item, raw, id });
  }

  const unique = new Map();
  const models = [];
  for (const { item, raw, id } of candidates) {
    if (aliases.get(id) === null) continue;
    const key = aliases.get(id) || id;
    const model =
      key === id
        ? item
        : raw === item
          ? { instance: raw, conversationId: key }
          : Object.create(item, { conversationId: { value: key, enumerable: true } });
    // Для выдачи и истории нужен один диалог, для статусов — все его версии.
    const score =
      Number(Boolean(raw.coreInfo || raw.settingInfo)) * 4 +
      Number(Boolean(raw.title || raw.name || raw.nickname)) * 4 +
      Number(Boolean(raw.lastMessage || raw.lastMsg || raw.lastShowMessage)) * 2 +
      Number(Boolean(raw.peerUid || item.peerUid || raw.unreadCount != null));
    const prev = unique.get(key);
    const nav = [
      raw.id,
      raw.conversationShortId,
      raw.conversation_short_id,
      item.id,
      item.conversationShortId,
      item.conversation_short_id,
    ]
      .map((v) => String(v ?? '').trim())
      .find((v) => v && !fullId.test(v) && aliases.get(v) !== null);
    if (!prev || score > prev.score) unique.set(key, { model, score, nav: nav || prev?.nav });
    else if (!prev.nav) prev.nav = nav;
    models.push(model);
  }
  const list = Array.from(unique, ([key, { model, nav }]) => {
    const raw = model.instance || model;
    const id = nav || key;
    if (id === raw.id && (model === raw || id === model.id)) return model;
    // Не меняем instance: геттеры SDK могут зависеть от самого объекта.
    if (raw === model) return { instance: raw, id, conversationId: key, navigationId: id };
    return Object.create(model, {
      id: { value: id, enumerable: true },
      navigationId: { value: id, enumerable: true },
      conversationId: { value: key, enumerable: true },
    });
  });
  return { list, models, aliases };
}

module.exports = { indexChatModels };
