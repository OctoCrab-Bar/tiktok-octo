'use strict';

let agentPendingImages = [];
let agentEditingMsgId = '';
let agentSheetTab = 'threads';
let agentSlashMatches = [];
let agentSlashIdx = 0;

const AGENT_SLASH_COMMANDS = [
  { cmd: '/shot', desc: 'Прикрепить кадр экрана и спросить Окти' },
  { cmd: '/video', desc: 'Разобрать текущее видео и комментарии' },
  { cmd: '/stats', desc: 'Показать статистику просмотров' },
  { cmd: '/plugin', desc: 'Написать новый UI-плагин' },
  { cmd: '/memory', desc: 'Показать, что Окти помнит обо мне' },
  { cmd: '/new', desc: 'Начать новый диалог' },
  { cmd: '/clear', desc: 'Очистить текущий диалог' },
];

function renderAgentAttachStrip() {
  if (!el.agentAttachStrip) return;
  el.agentAttachStrip.hidden = agentPendingImages.length === 0;
  el.agentAttachStrip.replaceChildren(
    ...agentPendingImages.map((img, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'agent-attach-item';
      const preview = document.createElement('img');
      preview.src = img.dataUrl;
      preview.alt = '';
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'agent-attach-remove';
      rm.dataset.agentRemoveAttach = String(idx);
      rm.title = tr('Убрать');
      rm.setAttribute('aria-label', tr('Убрать'));
      rm.textContent = '×';
      wrap.append(preview, rm);
      return wrap;
    }),
  );
}

function setAgentEditState(msgId, text = '') {
  agentEditingMsgId = msgId || '';
  if (el.agentEditBanner) el.agentEditBanner.hidden = !agentEditingMsgId;
  if (agentEditingMsgId && el.agentInput) {
    el.agentInput.value = text;
    el.agentInput.style.height = 'auto';
    el.agentInput.style.height = `${Math.min(112, el.agentInput.scrollHeight)}px`;
    el.agentInput.focus();
  }
}

function addAgentImageDataUrl(dataUrl, mimeType = 'image/jpeg') {
  if (!dataUrl || typeof dataUrl !== 'string') return;
  if (agentPendingImages.length >= 3) {
    agentPendingImages.shift();
  }
  agentPendingImages.push({ dataUrl, mimeType });
  renderAgentAttachStrip();
}

function readBlobAsCompressedImage(file) {
  return new Promise((resolve) => {
    if (!file || !/^image\/(png|jpeg|jpg|webp)$/i.test(file.type || '')) {
      resolve(null);
      return;
    }
    const ReaderCtor = window.FileReader;
    const ImageCtor = window.Image;
    if (typeof ReaderCtor !== 'function') {
      resolve(null);
      return;
    }
    const reader = new ReaderCtor();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      if (!rawUrl.startsWith('data:image/')) {
        resolve(null);
        return;
      }
      if (typeof ImageCtor !== 'function') {
        resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
        return;
      }
      const img = new ImageCtor();
      img.onerror = () => resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
      img.onload = () => {
        try {
          const maxSide = 1280;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxSide || h > maxSide) {
            const ratio = Math.min(maxSide / w, maxSide / h);
            w = Math.max(1, Math.round(w * ratio));
            h = Math.max(1, Math.round(h * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx2d = canvas.getContext('2d');
          if (!ctx2d) {
            resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
            return;
          }
          ctx2d.drawImage(img, 0, 0, w, h);
          const outUrl = canvas.toDataURL('image/jpeg', 0.82);
          resolve({ dataUrl: outUrl, mimeType: 'image/jpeg' });
        } catch {
          resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

async function attachAgentFiles(fileList) {
  const files = [...(fileList || [])].filter((f) =>
    /^image\/(png|jpeg|jpg|webp)$/i.test(f?.type || ''),
  );
  for (const file of files.slice(0, 3)) {
    const encoded = await readBlobAsCompressedImage(file);
    if (encoded) addAgentImageDataUrl(encoded.dataUrl, encoded.mimeType);
  }
}

function hideAgentSlashMenu() {
  agentSlashMatches = [];
  agentSlashIdx = 0;
  if (el.agentSlashMenu) el.agentSlashMenu.hidden = true;
}

function updateAgentSlashMenu() {
  if (!el.agentSlashMenu || !el.agentInput) return;
  const val = el.agentInput.value || '';
  if (!val.startsWith('/') || /\s/.test(val)) {
    hideAgentSlashMenu();
    return;
  }
  const needle = val.toLowerCase();
  agentSlashMatches = AGENT_SLASH_COMMANDS.filter((item) => item.cmd.startsWith(needle));
  if (!agentSlashMatches.length) {
    hideAgentSlashMenu();
    return;
  }
  agentSlashIdx = Math.max(0, Math.min(agentSlashIdx, agentSlashMatches.length - 1));
  el.agentSlashMenu.hidden = false;
  el.agentSlashMenu.replaceChildren(
    ...agentSlashMatches.map((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agent-slash-item';
      if (idx === agentSlashIdx) btn.classList.add('is-selected');
      btn.dataset.agentSlashCmd = item.cmd;
      btn.setAttribute('role', 'option');
      const cmdSpan = document.createElement('span');
      cmdSpan.className = 'agent-slash-cmd';
      cmdSpan.dataset.i18nSkip = '1';
      cmdSpan.textContent = item.cmd;
      const descSpan = document.createElement('span');
      descSpan.className = 'agent-slash-desc';
      descSpan.textContent = tr(item.desc);
      btn.append(cmdSpan, descSpan);
      return btn;
    }),
  );
}

function applySlashSelection(cmd) {
  if (!el.agentInput || !cmd) return;
  hideAgentSlashMenu();
  if (
    cmd === '/new' ||
    cmd === '/clear' ||
    cmd === '/stats' ||
    cmd === '/video' ||
    cmd === '/memory'
  ) {
    el.agentInput.value = cmd;
    sendAgentPromptFromInput();
    return;
  }
  el.agentInput.value = `${cmd} `;
  el.agentInput.focus();
}

function setAgentDropdownState(which) {
  const showModel = which === 'model';
  const showSheet = which === 'sheet';
  if (el.agentModelDropdown) el.agentModelDropdown.hidden = !showModel;
  if (el.btnAgentModelQuick) el.btnAgentModelQuick.setAttribute('aria-expanded', String(showModel));
  if (el.agentDrawerSheet) el.agentDrawerSheet.hidden = !showSheet;
  if (el.btnAgentThreads) el.btnAgentThreads.setAttribute('aria-expanded', String(showSheet));
}

function switchAgentSheetTab(tab) {
  agentSheetTab = tab === 'memory' ? 'memory' : 'threads';
  el.agentTabThreads?.classList.toggle('is-active', agentSheetTab === 'threads');
  el.agentTabThreads?.setAttribute('aria-selected', String(agentSheetTab === 'threads'));
  el.agentTabMemory?.classList.toggle('is-active', agentSheetTab === 'memory');
  el.agentTabMemory?.setAttribute('aria-selected', String(agentSheetTab === 'memory'));
  if (el.agentSheetThreadsPane) el.agentSheetThreadsPane.hidden = agentSheetTab !== 'threads';
  if (el.agentSheetMemoryPane) el.agentSheetMemoryPane.hidden = agentSheetTab !== 'memory';
}

async function sendAgentPromptFromInput() {
  const raw = (el.agentInput?.value || '').trim();
  hideAgentSlashMenu();
  setAgentDropdownState(null);

  if (agentEditingMsgId) {
    if (!raw) return;
    const editId = agentEditingMsgId;
    setAgentEditState('');
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    api.aiAgent?.action('editMessage', { id: editId, text: raw });
    return;
  }

  if (raw === '/new') {
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    api.aiAgent?.action('newThread');
    return;
  }
  if (raw === '/clear') {
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    api.aiAgent?.action('clearChat');
    return;
  }

  let text = raw;
  const images = agentPendingImages.map((img) => ({
    mimeType: img.mimeType,
    dataUrl: img.dataUrl,
  }));

  if (/^\/shot(?:\s|$)/i.test(raw)) {
    const rest = raw.replace(/^\/shot\s*/i, '').trim();
    text = rest || tr('Посмотри на этот экран и опиши, что на нём');
    const shot = await api.aiAgent?.action('captureFrame', { mode: 'viewport' });
    if (shot?.ok && shot.dataUrl) {
      images.push({ mimeType: shot.mimeType || 'image/jpeg', dataUrl: shot.dataUrl });
    }
  } else if (/^\/video(?:\s|$)/i.test(raw)) {
    const rest = raw.replace(/^\/video\s*/i, '').trim();
    text = rest || tr('Разбери текущее видео: автор, описание, музыка и главные комментарии');
  } else if (/^\/stats(?:\s|$)/i.test(raw)) {
    text = tr('Покажи мою статистику просмотров за сегодня и за неделю');
  } else if (/^\/memory(?:\s|$)/i.test(raw)) {
    text = tr('Покажи, что ты помнишь обо мне в своей памяти');
  } else if (/^\/plugin(?:\s|$)/i.test(raw)) {
    const rest = raw.replace(/^\/plugin\s*/i, '').trim();
    text = rest
      ? `${tr('Напиши и запусти UI-плагин')}: ${rest}`
      : tr('Помоги придумать и создать полезный UI-плагин для TikTok Octo');
  }

  if (!text && !images.length) return;
  el.agentInput.value = '';
  el.agentInput.style.height = '';
  agentPendingImages = [];
  renderAgentAttachStrip();
  api.aiAgent?.action('send', images.length ? { text, images } : { text });
}

el.btnAgentPopoverClose?.addEventListener('click', () => {
  setAgentDropdownState(null);
  api.cmd('aiAgentDrawer');
});
el.btnAgentSettings?.addEventListener('click', () => api.cmd('aiAgentPanel'));
el.btnAgentQuickSetup?.addEventListener('click', () => api.cmd('aiAgentPanel'));
el.btnAgentClear?.addEventListener('click', () => {
  setAgentEditState('');
  api.aiAgent?.action('clearChat');
});
el.btnAgentNew?.addEventListener('click', () => {
  setAgentEditState('');
  setAgentDropdownState(null);
  api.aiAgent?.action('newThread');
});
el.btnAgentExpand?.addEventListener('click', () => {
  api.aiAgent?.action('config', { wideDrawer: !state.aiAgent?.wideDrawer });
});
el.btnAgentModelQuick?.addEventListener('click', () => {
  const isOpen = el.agentModelDropdown && !el.agentModelDropdown.hidden;
  setAgentDropdownState(isOpen ? null : 'model');
});
el.btnAgentQuickRefreshModels?.addEventListener('click', () => {
  api.aiAgent?.action('fetchModels');
});
el.agentModelDropdownList?.addEventListener('click', (event) => {
  const opt = event.target.closest('[data-agent-quick-model]');
  if (!opt) return;
  api.aiAgent?.action('config', { model: opt.dataset.agentQuickModel });
  setAgentDropdownState(null);
});
el.btnAgentThreads?.addEventListener('click', () => {
  const isOpen = el.agentDrawerSheet && !el.agentDrawerSheet.hidden;
  setAgentDropdownState(isOpen ? null : 'sheet');
});
el.agentTabThreads?.addEventListener('click', () => switchAgentSheetTab('threads'));
el.agentTabMemory?.addEventListener('click', () => switchAgentSheetTab('memory'));
el.agentThreadsList?.addEventListener('click', (event) => {
  const delBtn = event.target.closest('[data-agent-delete-thread]');
  if (delBtn) {
    api.aiAgent?.action('deleteThread', { id: delBtn.dataset.agentDeleteThread });
    return;
  }
  const pickBtn = event.target.closest('[data-agent-switch-thread]');
  if (pickBtn) {
    setAgentEditState('');
    api.aiAgent?.action('switchThread', { id: pickBtn.dataset.agentSwitchThread });
    setAgentDropdownState(null);
  }
});
function submitAgentManualMemory() {
  const val = (el.agentMemoryInput?.value || '').trim();
  if (!val) return;
  el.agentMemoryInput.value = '';
  api.aiAgent?.action('saveMemory', { text: val, category: 'general' });
}
el.btnAgentMemoryAdd?.addEventListener('click', submitAgentManualMemory);
el.agentMemoryInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    submitAgentManualMemory();
  }
});
el.agentMemoriesList?.addEventListener('click', (event) => {
  const delBtn = event.target.closest('[data-agent-delete-memory]');
  if (delBtn) {
    api.aiAgent?.action('deleteMemory', { id: delBtn.dataset.agentDeleteMemory });
  }
});
el.btnAgentEditCancel?.addEventListener('click', () => {
  setAgentEditState('');
  if (el.agentInput) {
    el.agentInput.value = '';
    el.agentInput.style.height = '';
  }
});
el.btnAgentAttachFrame?.addEventListener('click', async () => {
  if (state.aiAgent?.busy) return;
  const shot = await api.aiAgent?.action('captureFrame', { mode: 'viewport' });
  if (shot?.ok && shot.dataUrl) {
    addAgentImageDataUrl(shot.dataUrl, shot.mimeType || 'image/jpeg');
    el.agentInput?.focus();
  }
});
el.btnAgentAttachImage?.addEventListener('click', () => {
  if (state.aiAgent?.busy) return;
  el.agentImageFile?.click();
});
el.agentImageFile?.addEventListener('change', async () => {
  if (el.agentImageFile?.files?.length) {
    await attachAgentFiles(el.agentImageFile.files);
    el.agentImageFile.value = '';
  }
});
el.agentAttachStrip?.addEventListener('click', (event) => {
  const rm = event.target.closest('[data-agent-remove-attach]');
  if (!rm) return;
  const idx = Number(rm.dataset.agentRemoveAttach);
  if (Number.isInteger(idx) && idx >= 0 && idx < agentPendingImages.length) {
    agentPendingImages.splice(idx, 1);
    renderAgentAttachStrip();
  }
});
el.agentInput?.addEventListener('paste', (event) => {
  const items = [...(event.clipboardData?.items || [])];
  const imgFiles = items
    .filter((it) => it.kind === 'file' && /^image\//i.test(it.type || ''))
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (imgFiles.length) {
    event.preventDefault();
    attachAgentFiles(imgFiles);
  }
});
el.agentPopover?.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types?.includes('Files')) {
    event.preventDefault();
    el.agentPopover.classList.add('is-drop-target');
  }
});
el.agentPopover?.addEventListener('dragleave', (event) => {
  if (event.target === el.agentPopover) {
    el.agentPopover.classList.remove('is-drop-target');
  }
});
el.agentPopover?.addEventListener('drop', (event) => {
  el.agentPopover.classList.remove('is-drop-target');
  const files = event.dataTransfer?.files;
  if (files?.length) {
    event.preventDefault();
    attachAgentFiles(files);
  }
});
el.agentSlashMenu?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-agent-slash-cmd]');
  if (btn) applySlashSelection(btn.dataset.agentSlashCmd);
});
el.btnAgentOpenFromSettings?.addEventListener('click', () => api.cmd('aiAgentDrawer'));

el.btnAgentSend?.addEventListener('click', () => {
  if (state.aiAgent?.busy) api.aiAgent?.action('stop');
  else sendAgentPromptFromInput();
});

el.agentInput?.addEventListener('input', () => {
  el.agentInput.style.height = 'auto';
  el.agentInput.style.height = `${Math.min(112, el.agentInput.scrollHeight)}px`;
  updateAgentSlashMenu();
});

el.agentInput?.addEventListener('keydown', (event) => {
  if (agentSlashMatches.length && el.agentSlashMenu && !el.agentSlashMenu.hidden) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      agentSlashIdx = (agentSlashIdx + 1) % agentSlashMatches.length;
      updateAgentSlashMenu();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      agentSlashIdx = (agentSlashIdx - 1 + agentSlashMatches.length) % agentSlashMatches.length;
      updateAgentSlashMenu();
      return;
    }
    if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
      event.preventDefault();
      applySlashSelection(agentSlashMatches[agentSlashIdx]?.cmd);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      hideAgentSlashMenu();
      return;
    }
  }
  if (event.key === 'Escape' && agentEditingMsgId) {
    event.preventDefault();
    setAgentEditState('');
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    if (!state.aiAgent?.busy) sendAgentPromptFromInput();
  }
});

el.agentPromptChips?.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-agent-prompt]');
  if (!chip || state.aiAgent?.busy) return;
  const promptText =
    state.language && state.language !== 'ru' ? chip.textContent.trim() : chip.dataset.agentPrompt;
  api.aiAgent?.action('send', { text: promptText });
});

el.agentMessages?.addEventListener('click', (event) => {
  const confirmBtn = event.target.closest('[data-agent-confirm]');
  if (confirmBtn) {
    api.aiAgent?.action('confirm', { id: confirmBtn.dataset.agentConfirm });
    return;
  }
  const rejectBtn = event.target.closest('[data-agent-reject]');
  if (rejectBtn) {
    api.aiAgent?.action('reject', { id: rejectBtn.dataset.agentReject });
    return;
  }
  const fixBtn = event.target.closest('[data-agent-fix-plugin]');
  if (fixBtn && !state.aiAgent?.busy) {
    api.aiAgent?.action('fixPlugin', {
      id: fixBtn.dataset.agentFixPlugin,
      error: fixBtn.dataset.agentFixError || '',
    });
    return;
  }
  const copyCodeBtn = event.target.closest('[data-agent-copy-code]');
  if (copyCodeBtn) {
    const pre = copyCodeBtn.closest('.agent-code-wrap')?.querySelector('code');
    if (pre && window.navigator?.clipboard?.writeText) {
      window.navigator.clipboard.writeText(pre.textContent || '').catch(() => {});
      const prev = copyCodeBtn.textContent;
      copyCodeBtn.textContent = tr('Скопировано');
      setTimeout(() => {
        copyCodeBtn.textContent = prev;
      }, 1200);
    }
    return;
  }
  const copyMsgBtn = event.target.closest('[data-agent-copy-msg]');
  if (copyMsgBtn) {
    const id = copyMsgBtn.dataset.agentCopyMsg;
    const msg = (state.aiAgent?.messages || []).find((m) => m.id === id);
    if (msg?.text && window.navigator?.clipboard?.writeText) {
      window.navigator.clipboard.writeText(msg.text).catch(() => {});
      const prev = copyMsgBtn.textContent;
      copyMsgBtn.textContent = tr('Скопировано');
      setTimeout(() => {
        copyMsgBtn.textContent = prev;
      }, 1200);
    }
    return;
  }
  const regenBtn = event.target.closest('[data-agent-regen-msg]');
  if (regenBtn && !state.aiAgent?.busy) {
    api.aiAgent?.action('regenerate', { id: regenBtn.dataset.agentRegenMsg });
    return;
  }
  const editBtn = event.target.closest('[data-agent-edit-msg]');
  if (editBtn && !state.aiAgent?.busy) {
    const id = editBtn.dataset.agentEditMsg;
    const msg = (state.aiAgent?.messages || []).find((m) => m.id === id);
    if (msg) setAgentEditState(id, msg.text || '');
    return;
  }
  const codeToggle = event.target.closest('[data-agent-toggle-code]');
  if (codeToggle) {
    const card = codeToggle.closest('.agent-confirm-card');
    const pre = card?.querySelector('.agent-confirm-code');
    if (pre) {
      const nextHidden = !pre.hidden;
      pre.hidden = nextHidden;
      codeToggle.textContent = nextHidden ? tr('Показать код плагина') : tr('Скрыть код');
    }
  }
});

el.btnAgentInstructionsSave?.addEventListener('click', () => {
  api.aiAgent?.action('config', {
    customInstructions: (el.agentCustomInstructions?.value || '').trim(),
  });
});
el.btnAgentMemoryClearSettings?.addEventListener('click', () => {
  api.aiAgent?.action('clearMemories');
});

el.agentProviderSelect?.addEventListener('change', () => {
  api.aiAgent?.action('config', { provider: el.agentProviderSelect.value });
});
el.agentProtocolSelect?.addEventListener('change', () => {
  api.aiAgent?.action('config', { protocol: el.agentProtocolSelect.value });
});
el.agentBaseUrlInput?.addEventListener('change', () => {
  api.aiAgent?.action('config', { baseUrl: el.agentBaseUrlInput.value.trim() });
});
el.agentBaseUrlInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  api.aiAgent?.action('config', { baseUrl: el.agentBaseUrlInput.value.trim() });
});

function saveAgentApiKeyFromInput() {
  const val = (el.agentApiKeyInput?.value || '').trim();
  if (!val) return;
  api.aiAgent?.action('setApiKey', { apiKey: val });
  el.agentApiKeyInput.value = '';
}

el.btnAgentKeySave?.addEventListener('click', saveAgentApiKeyFromInput);
el.agentApiKeyInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  saveAgentApiKeyFromInput();
});
el.btnAgentKeyClear?.addEventListener('click', () => api.aiAgent?.action('clearApiKey'));

function applyAgentModelFromInput() {
  const model = (el.agentModelInput?.value || '').trim();
  if (!model) return;
  api.aiAgent?.action('config', { model });
}

el.btnAgentModelApply?.addEventListener('click', applyAgentModelFromInput);
el.agentModelInput?.addEventListener('change', applyAgentModelFromInput);
el.agentModelInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  applyAgentModelFromInput();
});
el.agentModelChips?.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-agent-model]');
  if (!chip) return;
  api.aiAgent?.action('config', { model: chip.dataset.agentModel });
});
el.btnAgentFetchModels?.addEventListener('click', () => api.aiAgent?.action('fetchModels'));
el.btnAgentTest?.addEventListener('click', () => api.aiAgent?.action('testConnection'));

const AGENT_MOOD_SPRITES = {
  normal: 'assets/octi-normal.png',
  writing: 'assets/octi-writing.png',
  error: 'assets/octi-error.png',
};

let agentProviderSig = '';
let agentModelsSig = '';
let agentQuickModelsSig = '';
let agentThreadsSig = '';
let agentMemoriesSig = '';
let agentMessagesSig = '';
let agentLastMoodSprite = '';
let agentStreamCache = { threadId: '', messageId: '', text: '' };

function agentSpriteFor(mood) {
  return AGENT_MOOD_SPRITES[mood] || AGENT_MOOD_SPRITES.normal;
}

function formatAgentTelemetry(msg) {
  const parts = [];
  if (msg.durationMs > 0) {
    const secs = msg.durationMs / 1000;
    const fmt = secs < 0.1 ? '<0.1' : secs < 10 ? secs.toFixed(1) : String(Math.round(secs));
    parts.push(`${fmt} ${tr('с')}`);
  }
  const tokens = Number(msg.usage?.totalTokens || 0);
  if (tokens > 0) {
    parts.push(`${tokens} ${tr('ток.')}`);
  }
  return parts.join(' · ');
}

api.aiAgent?.onStream?.((ev) => {
  if (!ev || !ev.messageId) return;
  agentStreamCache = ev.streaming
    ? {
        threadId: ev.threadId || '',
        messageId: ev.messageId,
        text: ev.text || '',
      }
    : { threadId: '', messageId: '', text: '' };
  if (
    state.aiAgent?.activeThreadId &&
    ev.threadId &&
    ev.threadId !== state.aiAgent.activeThreadId
  ) {
    return;
  }
  let msgEl = null;
  if (el.agentMessages) {
    for (const child of el.agentMessages.children) {
      if (child.dataset?.agentMsgId === ev.messageId) {
        msgEl = child;
        break;
      }
    }
  }
  const bubble = msgEl?.querySelector('.agent-msg-bubble');
  if (!bubble) return;
  const body = el.agentBody;
  const nearBottom = body ? body.scrollHeight - body.scrollTop - body.clientHeight < 72 : false;
  if (ev.text) {
    bubble.dataset.i18nSkip = '1';
    renderAgentMarkdown(bubble, ev.text);
  } else {
    bubble.textContent = tr('Думает…');
  }
  if (body && nearBottom) {
    body.scrollTop = body.scrollHeight;
  }
});

function buildAgentConfirmCard(card, busy = false) {
  const box = document.createElement('div');
  box.className = 'agent-confirm-card';

  const title = document.createElement('div');
  title.className = 'agent-confirm-title';
  title.textContent = card.title || 'Подтвердите действие';
  box.append(title);

  if (card.summary) {
    const sum = document.createElement('div');
    sum.className = 'agent-confirm-summary';
    sum.dataset.i18nSkip = '1';
    sum.textContent = card.summary;
    box.append(sum);
  }

  if (card.detail) {
    const det = document.createElement('div');
    det.className = 'agent-confirm-detail';
    det.dataset.i18nSkip = '1';
    det.textContent = card.detail;
    box.append(det);
  }

  if (Array.isArray(card.permissions) && card.permissions.length) {
    const perms = document.createElement('div');
    perms.className = 'agent-confirm-perms';
    for (const perm of card.permissions) {
      const chip = document.createElement('span');
      chip.className = 'agent-confirm-perm';
      chip.dataset.i18nSkip = '1';
      chip.textContent = perm.label || perm.id || String(perm);
      perms.append(chip);
    }
    box.append(perms);
  }

  if (Array.isArray(card.files) && card.files.length) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'agent-confirm-code-toggle';
    toggle.dataset.agentToggleCode = '1';
    toggle.textContent = 'Показать код плагина';

    const pre = document.createElement('pre');
    pre.className = 'agent-confirm-code';
    pre.dataset.i18nSkip = '1';
    pre.hidden = true;
    pre.textContent = card.files.map((f) => `// === ${f.path} ===\n${f.content}`).join('\n\n');
    box.append(toggle, pre);
  }

  if (card.status === 'pending') {
    const actionsRow = document.createElement('div');
    actionsRow.className = 'agent-confirm-actions';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'agent-confirm-btn agent-confirm-btn--primary';
    okBtn.dataset.agentConfirm = card.id;
    okBtn.textContent = 'Подтвердить';
    okBtn.disabled = Boolean(busy);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'agent-confirm-btn agent-confirm-btn--secondary';
    cancelBtn.dataset.agentReject = card.id;
    cancelBtn.textContent = 'Отменить';
    cancelBtn.disabled = Boolean(busy);

    actionsRow.append(okBtn, cancelBtn);
    box.append(actionsRow);
  } else {
    const status = document.createElement('div');
    status.className = 'agent-confirm-status';
    if (card.status === 'error') {
      status.classList.add('is-error');
      status.dataset.i18nSkip = '1';
      status.textContent = card.error || 'Ошибка';
    } else if (card.status === 'rejected') {
      status.classList.add('is-muted');
      status.textContent = tr('Отменено');
    } else if (card.status === 'expired') {
      status.classList.add('is-muted');
      status.textContent = tr('Устарело после перезапуска');
    } else if (card.status === 'running') {
      status.textContent = tr('Применяю…');
    } else {
      status.textContent = tr('Выполнено');
    }
    box.append(status);
    if (card.status === 'error' && card.fixPluginId) {
      const fixRow = document.createElement('div');
      fixRow.className = 'agent-confirm-actions';
      const fixBtn = document.createElement('button');
      fixBtn.type = 'button';
      fixBtn.className = 'agent-confirm-btn agent-confirm-btn--primary';
      fixBtn.dataset.agentFixPlugin = card.fixPluginId;
      fixBtn.dataset.agentFixError = card.error || '';
      fixBtn.textContent = 'Починить через Окти';
      fixBtn.disabled = Boolean(busy);
      fixRow.append(fixBtn);
      box.append(fixRow);
    }
  }

  return box;
}

function appendFormattedInline(parent, text) {
  const src = String(text || '');
  let plain = '';
  const flushPlain = () => {
    if (!plain) return;
    parent.appendChild(document.createTextNode(plain));
    plain = '';
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '`') {
      const closeIdx = src.indexOf('`', i + 1);
      if (closeIdx > i + 1) {
        flushPlain();
        const code = document.createElement('code');
        code.className = 'agent-inline-code';
        code.textContent = src.slice(i + 1, closeIdx);
        parent.appendChild(code);
        i = closeIdx + 1;
        continue;
      }
    }

    if (ch === '[') {
      const rest = src.slice(i);
      const linkMatch = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(rest);
      if (linkMatch) {
        flushPlain();
        const label = linkMatch[1].trim();
        const url = linkMatch[2].trim();
        plain += label === url ? url : `${label} (${url})`;
        i += linkMatch[0].length;
        continue;
      }
    }

    if (src.startsWith('**', i) || src.startsWith('__', i)) {
      const marker = src.slice(i, i + 2);
      const closeIdx = src.indexOf(marker, i + 2);
      if (closeIdx > i + 2 && src[i + 2] !== ' ') {
        flushPlain();
        const strong = document.createElement('strong');
        appendFormattedInline(strong, src.slice(i + 2, closeIdx));
        parent.appendChild(strong);
        i = closeIdx + 2;
        continue;
      }
    }

    if (ch === '*' && src[i + 1] && src[i + 1] !== '*' && !/\s/.test(src[i + 1])) {
      const prevChar = i > 0 ? src[i - 1] : '';
      if (!prevChar || !/[0-9a-zA-Zа-яА-ЯёЁ]/.test(prevChar)) {
        const closeIdx = src.indexOf('*', i + 1);
        if (closeIdx > i + 1 && !/\s/.test(src[closeIdx - 1])) {
          flushPlain();
          const em = document.createElement('em');
          appendFormattedInline(em, src.slice(i + 1, closeIdx));
          parent.appendChild(em);
          i = closeIdx + 1;
          continue;
        }
      }
    }

    plain += ch;
    i += 1;
  }
  flushPlain();
}

function stripUnsafeControlChars(value) {
  let out = '';
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 32 || code === 9 || code === 10) {
      out += text[i];
    }
  }
  return out;
}

function splitMdTableCells(row) {
  return String(row || '')
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isMdTableSep(line) {
  const clean = String(line || '').trim();
  if (!clean.includes('|')) return false;
  const cells = splitMdTableCells(clean);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderAgentMarkdown(container, rawText) {
  const clean = stripUnsafeControlChars(String(rawText || '').replace(/\r\n?/g, '\n')).trim();
  container.textContent = '';
  if (!clean) return;
  container.classList.add('is-rich');

  const lines = clean.split('\n');
  let inCode = false;
  let codeLang = '';
  let codeLines = [];
  let paraLines = [];
  let quoteLines = [];
  let listEl = null;
  let listTag = '';

  const flushPara = () => {
    if (!paraLines.length) return;
    const p = document.createElement('p');
    p.className = 'agent-msg-p';
    paraLines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      appendFormattedInline(p, line);
    });
    container.appendChild(p);
    paraLines = [];
  };

  const flushQuote = () => {
    if (!quoteLines.length) return;
    const bq = document.createElement('blockquote');
    bq.className = 'agent-msg-quote';
    quoteLines.forEach((line, idx) => {
      if (idx > 0) bq.appendChild(document.createElement('br'));
      appendFormattedInline(bq, line);
    });
    container.appendChild(bq);
    quoteLines = [];
  };

  const flushList = () => {
    if (!listEl) return;
    container.appendChild(listEl);
    listEl = null;
    listTag = '';
  };

  const flushCode = () => {
    if (!codeLines.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'agent-code-wrap';

    const head = document.createElement('div');
    head.className = 'agent-code-head';
    const langEl = document.createElement('span');
    langEl.className = 'agent-code-lang';
    langEl.dataset.i18nSkip = '1';
    langEl.textContent = codeLang || 'code';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'agent-code-copy';
    copyBtn.dataset.agentCopyCode = '1';
    copyBtn.textContent = tr('Копировать');
    head.append(langEl, copyBtn);

    const pre = document.createElement('pre');
    pre.className = 'agent-msg-code';
    const code = document.createElement('code');
    code.textContent = codeLines.join('\n');
    pre.appendChild(code);

    wrap.append(head, pre);
    container.appendChild(wrap);
    codeLines = [];
    codeLang = '';
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (!inCode) {
        flushPara();
        flushQuote();
        flushList();
        inCode = true;
        codeLang = trimmed.slice(3).trim().slice(0, 24);
        codeLines = [];
      } else {
        flushCode();
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!trimmed) {
      flushPara();
      flushQuote();
      flushList();
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      flushPara();
      flushQuote();
      flushList();
      continue;
    }

    // Markdown-таблица: заголовок + строка разделителей | --- | --- |
    if (trimmed.includes('|') && i + 1 < lines.length && isMdTableSep(lines[i + 1])) {
      flushPara();
      flushQuote();
      flushList();
      const headers = splitMdTableCells(trimmed);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().includes('|')) {
        rows.push(splitMdTableCells(lines[j]));
        j += 1;
      }
      const wrap = document.createElement('div');
      wrap.className = 'agent-msg-table-wrap';
      const table = document.createElement('table');
      table.className = 'agent-msg-table';
      const thead = document.createElement('thead');
      const htr = document.createElement('tr');
      for (const h of headers) {
        const th = document.createElement('th');
        appendFormattedInline(th, h);
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      for (const r of rows) {
        const trEl = document.createElement('tr');
        for (let c = 0; c < headers.length; c += 1) {
          const td = document.createElement('td');
          appendFormattedInline(td, r[c] || '');
          trEl.appendChild(td);
        }
        tbody.appendChild(trEl);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      container.appendChild(wrap);
      i = j - 1;
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      flushPara();
      flushList();
      quoteLines.push(quoteMatch[1]);
      continue;
    }
    flushQuote();

    const heading = /^#{1,4}\s+(.+)$/.exec(trimmed);
    if (heading) {
      flushPara();
      flushList();
      const p = document.createElement('p');
      p.className = 'agent-msg-p agent-msg-heading';
      const strong = document.createElement('strong');
      appendFormattedInline(strong, heading[1]);
      p.appendChild(strong);
      container.appendChild(p);
      continue;
    }

    const ulMatch = /^\s*[-*•]\s+(.+)$/.exec(line);
    if (ulMatch) {
      flushPara();
      if (listTag !== 'ul') {
        flushList();
        listEl = document.createElement('ul');
        listEl.className = 'agent-msg-list';
        listTag = 'ul';
      }
      const li = document.createElement('li');
      appendFormattedInline(li, ulMatch[1]);
      listEl.appendChild(li);
      continue;
    }

    const olMatch = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (olMatch) {
      flushPara();
      if (listTag !== 'ol') {
        flushList();
        listEl = document.createElement('ol');
        listEl.className = 'agent-msg-list';
        listTag = 'ol';
      }
      const li = document.createElement('li');
      appendFormattedInline(li, olMatch[1]);
      listEl.appendChild(li);
      continue;
    }

    flushList();
    paraLines.push(line);
  }

  if (inCode) flushCode();
  flushPara();
  flushQuote();
  flushList();

  if (!container.childNodes.length) {
    container.textContent = clean;
  }
}

function renderAiAgent() {
  const agent = state.aiAgent || {};
  const enabled = Boolean(agent.enabled);
  if (el.btnAgent) el.btnAgent.hidden = !enabled;

  const mood =
    agent.mood === 'writing' || agent.busy
      ? 'writing'
      : agent.mood === 'error'
        ? 'error'
        : 'normal';
  const sprite = agentSpriteFor(mood);
  if (sprite !== agentLastMoodSprite) {
    agentLastMoodSprite = sprite;
    if (el.btnAgentAvatar) el.btnAgentAvatar.src = sprite;
    if (el.agentHeadAvatar) el.agentHeadAvatar.src = sprite;
  }
  if (el.btnAgent) el.btnAgent.dataset.mood = mood;
  if (el.agentHeadAvatarWrap) el.agentHeadAvatarWrap.dataset.mood = mood;
  if (el.agentHeadStatus) {
    el.agentHeadStatus.dataset.mood = mood;
    el.agentHeadStatus.textContent =
      mood === 'writing' ? tr('Пишет…') : mood === 'error' ? tr('Ошибка') : tr('Готова помочь');
  }

  if (el.btnAgentExpand) {
    const wide = Boolean(agent.wideDrawer);
    el.btnAgentExpand.classList.toggle('is-on', wide);
    el.btnAgentExpand.setAttribute('aria-pressed', String(wide));
  }

  const presetObj = Array.isArray(agent.presets)
    ? agent.presets.find((p) => p.id === agent.provider)
    : null;
  if (el.agentHeadModel) {
    const pName = presetObj
      ? presetObj.id === 'custom'
        ? tr(presetObj.label)
        : presetObj.label
      : agent.provider || '';
    el.agentHeadModel.textContent = [pName, agent.model].filter(Boolean).join(' · ');
  }

  // Выпадающий список быстрого выбора модели в шапке Окти.
  const models = Array.isArray(agent.models) ? agent.models : [];
  const quickModelsSig = `${models.join('|')}#${agent.model || ''}`;
  if (el.agentModelDropdownList && quickModelsSig !== agentQuickModelsSig) {
    agentQuickModelsSig = quickModelsSig;
    const allModels =
      agent.model && !models.includes(agent.model) ? [agent.model, ...models] : models;
    if (allModels.length) {
      el.agentModelDropdownList.replaceChildren(
        ...allModels.slice(0, 40).map((id) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'agent-model-opt';
          if (id === agent.model) btn.classList.add('is-active');
          btn.dataset.agentQuickModel = id;
          btn.dataset.i18nSkip = '1';
          btn.textContent = id;
          return btn;
        }),
      );
    } else {
      const empty = document.createElement('div');
      empty.className = 'agent-sheet-empty';
      empty.textContent = tr('Нажмите «Обновить», чтобы загрузить модели');
      el.agentModelDropdownList.replaceChildren(empty);
    }
  }

  // Список сохранённых диалогов в шторке.
  const threads = Array.isArray(agent.threads) ? agent.threads : [];
  const tSig = threads
    .map((t) => `${t.id}:${t.title}:${t.messageCount}:${t.active ? 1 : 0}`)
    .join('|');
  if (el.agentThreadsList && tSig !== agentThreadsSig) {
    agentThreadsSig = tSig;
    el.agentThreadsList.replaceChildren(
      ...threads.map((t) => {
        const row = document.createElement('div');
        row.className = 'agent-thread-row';
        if (t.active) row.classList.add('is-active');

        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'agent-thread-pick';
        pick.dataset.agentSwitchThread = t.id;

        const titleSpan = document.createElement('span');
        titleSpan.className = 'agent-thread-title';
        if (t.title !== 'Новый диалог') titleSpan.dataset.i18nSkip = '1';
        titleSpan.textContent = t.title === 'Новый диалог' ? tr('Новый диалог') : t.title;

        const metaSpan = document.createElement('span');
        metaSpan.className = 'agent-thread-meta';
        metaSpan.dataset.i18nSkip = '1';
        metaSpan.textContent = String(t.messageCount || 0);

        pick.append(titleSpan, metaSpan);
        row.append(pick);

        if (threads.length > 1 || t.messageCount > 0) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'agent-row-del';
          del.dataset.agentDeleteThread = t.id;
          del.title = tr('Удалить');
          del.setAttribute('aria-label', tr('Удалить'));
          del.textContent = '×';
          row.append(del);
        }
        return row;
      }),
    );
  }

  // Список долговременной памяти в шторке.
  const memories = Array.isArray(agent.memories) ? agent.memories : [];
  const memSig = memories.map((m) => `${m.id}:${m.text}`).join('|');
  if (el.agentMemoriesList && memSig !== agentMemoriesSig) {
    agentMemoriesSig = memSig;
    if (memories.length) {
      el.agentMemoriesList.replaceChildren(
        ...memories.map((m) => {
          const row = document.createElement('div');
          row.className = 'agent-memory-row';
          const textEl = document.createElement('span');
          textEl.className = 'agent-memory-text';
          textEl.dataset.i18nSkip = '1';
          textEl.textContent = m.text;
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'agent-row-del';
          del.dataset.agentDeleteMemory = m.id;
          del.title = tr('Удалить');
          del.setAttribute('aria-label', tr('Удалить'));
          del.textContent = '×';
          row.append(textEl, del);
          return row;
        }),
      );
    } else {
      const empty = document.createElement('div');
      empty.className = 'agent-sheet-empty';
      empty.textContent = tr(
        'Память пока пуста. Попросите Окти что-нибудь запомнить или добавьте заметку выше.',
      );
      el.agentMemoriesList.replaceChildren(empty);
    }
  }

  if (el.agentSetupBanner) {
    el.agentSetupBanner.hidden = !(agent.requiresKey && !agent.hasApiKey);
  }

  if (el.btnAgentSend) {
    const busy = Boolean(agent.busy);
    el.btnAgentSend.classList.toggle('is-busy', busy);
    const label = busy ? tr('Остановить') : tr('Отправить');
    el.btnAgentSend.title = label;
    el.btnAgentSend.setAttribute('aria-label', label);
  }

  const list = Array.isArray(agent.messages) ? agent.messages : [];
  if (el.agentEmpty && el.agentMessages) {
    el.agentEmpty.hidden = list.length > 0;
    el.agentMessages.hidden = list.length === 0;

    const sig = `${agent.activeThreadId || ''}#${list
      .map((m) => {
        const stepSig = (m.steps || [])
          .map((s) => (typeof s === 'string' ? s : `${s.label}:${s.status}:${s.durationMs || 0}`))
          .join(',');
        return `${m.id}:${(m.text || '').length}:${stepSig}:${m.error || ''}:${m.durationMs || 0}:${
          m.usage?.totalTokens || 0
        }:${(m.images || []).length}:${
          m.confirmation
            ? `${m.confirmation.status}:${m.confirmation.summary || ''}:${m.confirmation.error || ''}:${m.confirmation.fixPluginId || ''}`
            : ''
        }:${agent.busy ? 1 : 0}`;
      })
      .join('|')}`;
    if (sig !== agentMessagesSig) {
      agentMessagesSig = sig;
      el.agentMessages.replaceChildren(
        ...list.map((msg, idx) => {
          const item = document.createElement('div');
          item.className = `agent-msg agent-msg--${msg.role === 'user' ? 'user' : 'assistant'}`;
          item.dataset.agentMsgId = msg.id || '';
          if (msg.error) item.classList.add('agent-msg--error');

          if (msg.role === 'user') {
            const bubble = document.createElement('div');
            bubble.className = 'agent-msg-bubble';
            bubble.dataset.i18nSkip = '1';
            if (Array.isArray(msg.images) && msg.images.length) {
              const imgRow = document.createElement('div');
              imgRow.className = 'agent-msg-images';
              for (const img of msg.images) {
                if (!img?.dataUrl) continue;
                const im = document.createElement('img');
                im.className = 'agent-msg-thumb';
                im.src = img.dataUrl;
                im.alt = '';
                imgRow.append(im);
              }
              bubble.append(imgRow);
            }
            const txt = document.createElement('span');
            txt.textContent = msg.text || '';
            bubble.append(txt);
            item.append(bubble);

            if (!agent.busy && msg.id) {
              const foot = document.createElement('div');
              foot.className = 'agent-msg-foot';
              const editBtn = document.createElement('button');
              editBtn.type = 'button';
              editBtn.className = 'agent-msg-act';
              editBtn.dataset.agentEditMsg = msg.id;
              editBtn.textContent = tr('Изменить');
              foot.append(editBtn);
              item.append(foot);
            }
            return item;
          }

          if (Array.isArray(msg.steps) && msg.steps.length) {
            const stepsRow = document.createElement('div');
            stepsRow.className = 'agent-msg-steps';
            for (const stepItem of msg.steps) {
              const labelText = typeof stepItem === 'string' ? stepItem : stepItem?.label || '';
              if (!labelText) continue;
              const status = typeof stepItem === 'string' ? 'done' : stepItem?.status || 'done';
              const chip = document.createElement('span');
              chip.className = `agent-step-chip is-${status}`;
              chip.dataset.i18nSkip = '1';
              chip.textContent = labelText;
              const tipParts = [];
              if (stepItem?.detail) tipParts.push(stepItem.detail);
              if (stepItem?.durationMs > 0) tipParts.push(`${stepItem.durationMs} ms`);
              if (tipParts.length) chip.title = tipParts.join(' · ');
              stepsRow.append(chip);
            }
            item.append(stepsRow);
          }

          const isLast = idx === list.length - 1;
          const row = document.createElement('div');
          row.className = 'agent-msg-assistant-row';

          const avatar = document.createElement('img');
          avatar.className = 'agent-msg-avatar';
          avatar.alt = '';
          const msgMood = msg.error ? 'error' : isLast && agent.busy ? 'writing' : 'normal';
          avatar.src = agentSpriteFor(msgMood);

          const bubble = document.createElement('div');
          bubble.className = 'agent-msg-bubble';
          const effectiveText =
            msg.text ||
            (isLast && agent.busy && agentStreamCache.messageId === msg.id && agentStreamCache.text
              ? agentStreamCache.text
              : '');
          if (effectiveText) {
            bubble.dataset.i18nSkip = '1';
            renderAgentMarkdown(bubble, effectiveText);
          } else {
            bubble.textContent = tr('Думает…');
          }
          row.append(avatar, bubble);
          item.append(row);

          if (msg.confirmation) {
            item.append(buildAgentConfirmCard(msg.confirmation, Boolean(agent.busy)));
          }

          if (!(isLast && agent.busy) && msg.text) {
            const foot = document.createElement('div');
            foot.className = 'agent-msg-foot';

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'agent-msg-act';
            copyBtn.dataset.agentCopyMsg = msg.id || '';
            copyBtn.textContent = tr('Копировать');
            foot.append(copyBtn);

            if (!agent.busy && msg.id) {
              const regenBtn = document.createElement('button');
              regenBtn.type = 'button';
              regenBtn.className = 'agent-msg-act';
              regenBtn.dataset.agentRegenMsg = msg.id;
              regenBtn.textContent = tr('Повторить');
              foot.append(regenBtn);
            }

            const telemetry = formatAgentTelemetry(msg);
            if (telemetry) {
              const meta = document.createElement('span');
              meta.className = 'agent-msg-telemetry';
              meta.dataset.i18nSkip = '1';
              meta.textContent = telemetry;
              foot.append(meta);
            }
            item.append(foot);
          }
          return item;
        }),
      );
      if (el.agentBody) {
        el.agentBody.scrollTop = el.agentBody.scrollHeight;
      }
    }
  }
}

function renderAiAgentSettings() {
  const agent = state.aiAgent || {};
  const enabled = Boolean(agent.enabled);
  setSwitch(el.rowAiAgent, enabled);
  if (el.agentSettingsBox) el.agentSettingsBox.hidden = !enabled;

  const presets = Array.isArray(agent.presets) ? agent.presets : [];
  const pSig = `${presets.map((p) => p.id).join('|')}#${agent.provider || 'openai'}`;
  if (el.agentProviderSelect && pSig !== agentProviderSig) {
    agentProviderSig = pSig;
    el.agentProviderSelect.replaceChildren(
      ...presets.map((preset) => {
        const opt = document.createElement('option');
        opt.value = preset.id;
        opt.textContent = preset.id === 'custom' ? tr(preset.label) : preset.label;
        if (preset.id !== 'custom') opt.dataset.i18nSkip = '1';
        opt.selected = preset.id === agent.provider;
        return opt;
      }),
    );
    el.agentProviderSelect.value = agent.provider || 'openai';
  }

  if (el.agentProtocolBox) el.agentProtocolBox.hidden = agent.provider !== 'custom';
  if (el.agentProtocolSelect && document.activeElement !== el.agentProtocolSelect) {
    el.agentProtocolSelect.value = agent.protocol || 'openai';
  }

  if (
    el.agentBaseUrlInput &&
    document.activeElement !== el.agentBaseUrlInput &&
    el.agentBaseUrlInput.value !== (agent.baseUrl || '')
  ) {
    el.agentBaseUrlInput.value = agent.baseUrl || '';
  }

  if (el.agentKeyBadge) {
    el.agentKeyBadge.textContent = agent.hasApiKey ? agent.apiKeyMask || '••••' : tr('Не задан');
  }

  if (
    el.agentModelInput &&
    document.activeElement !== el.agentModelInput &&
    el.agentModelInput.value !== (agent.model || '')
  ) {
    el.agentModelInput.value = agent.model || '';
  }

  const models = Array.isArray(agent.models) ? agent.models : [];
  const mSig = `${models.join('|')}#${agent.model || ''}`;
  if (mSig !== agentModelsSig) {
    agentModelsSig = mSig;
    if (el.agentModelList) {
      el.agentModelList.replaceChildren(
        ...models.map((id) => {
          const opt = document.createElement('option');
          opt.value = id;
          return opt;
        }),
      );
    }
    if (el.agentModelChips) {
      el.agentModelChips.replaceChildren(
        ...models.slice(0, 6).map((id) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'rainbow-preset-chip';
          btn.dataset.agentModel = id;
          btn.dataset.i18nSkip = '1';
          btn.classList.toggle('is-active', id === agent.model);
          btn.textContent = id;
          return btn;
        }),
      );
    }
  }

  if (el.agentModelsStatus) {
    const ms = agent.modelsStatus || { state: 'idle', text: '' };
    el.agentModelsStatus.textContent = ms.text || '';
    el.agentModelsStatus.classList.toggle('is-error', ms.state === 'error');
  }

  setSwitch(el.rowAiConfirm, agent.confirmActions !== false);
  setSwitch(el.rowAiAutoFix, agent.autoFixPlugins !== false);
  setSwitch(el.rowAiProxy, Boolean(agent.useAppProxy));

  if (
    el.agentCustomInstructions &&
    document.activeElement !== el.agentCustomInstructions &&
    el.agentCustomInstructions.value !== (agent.customInstructions || '')
  ) {
    el.agentCustomInstructions.value = agent.customInstructions || '';
  }
  if (el.agentMemoryCount) {
    el.agentMemoryCount.textContent = String((agent.memories || []).length);
  }

  if (el.agentTestStatus) {
    const ts = agent.testStatus || { state: 'idle', text: '' };
    const show = ts.state !== 'idle' && Boolean(ts.text);
    el.agentTestStatus.hidden = !show;
    el.agentTestStatus.textContent = show ? ts.text : '';
    el.agentTestStatus.classList.toggle('is-error', ts.state === 'error');
  }
}
