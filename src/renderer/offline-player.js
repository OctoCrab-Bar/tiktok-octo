'use strict';

(() => {
  const video = document.getElementById('offlineVideo');
  const titleEl = document.getElementById('offlineTitle');
  const authorEl = document.getElementById('offlineAuthor');
  const jumpBtn = document.getElementById('btnOfflineJump');
  const loopBtn = document.getElementById('btnOfflineLoop');
  const revealBtn = document.getElementById('btnOfflineReveal');
  const tagsEl = document.getElementById('offlineTags');
  const noteEl = document.getElementById('offlineNote');
  const speedButtons = Array.from(document.querySelectorAll('[data-speed]'));

  let targetTime = 0;

  function formatStamp(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function tagColorIndex(tag) {
    let hash = 0;
    const str = String(tag || '').toLowerCase();
    for (let i = 0; i < str.length; i += 1) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    return hash % 6;
  }

  function renderTags(list) {
    const tags = Array.isArray(list) ? list : [];
    tagsEl.hidden = tags.length === 0;
    tagsEl.replaceChildren(
      ...tags.map((tag) => {
        const chip = document.createElement('span');
        chip.className = `library-tag library-tag--c${tagColorIndex(tag)}`;
        chip.dataset.i18nSkip = '1';
        chip.textContent = `#${tag}`;
        return chip;
      }),
    );
  }

  function syncSpeedButtons(rate) {
    for (const btn of speedButtons) {
      const active = Math.abs(Number(btn.dataset.speed) - rate) < 0.01;
      btn.classList.toggle('is-on', active);
    }
  }

  for (const btn of speedButtons) {
    btn.addEventListener('click', () => {
      const rate = Number(btn.dataset.speed) || 1;
      video.playbackRate = rate;
      syncSpeedButtons(rate);
    });
  }

  loopBtn.addEventListener('click', () => {
    video.loop = !video.loop;
    loopBtn.classList.toggle('is-on', video.loop);
    loopBtn.setAttribute('aria-pressed', String(video.loop));
  });

  jumpBtn.addEventListener('click', () => {
    if (targetTime > 0) video.currentTime = targetTime;
  });

  revealBtn.addEventListener('click', () => {
    window.octoOffline?.reveal();
  });

  video.addEventListener('loadedmetadata', () => {
    if (targetTime > 0 && (!video.duration || targetTime < video.duration)) {
      video.currentTime = targetTime;
    }
  });

  window.octoOffline?.onVideo((payload) => {
    if (!payload) return;
    titleEl.textContent = payload.title || payload.fileName || '';
    authorEl.textContent = payload.author ? `@${payload.author}` : '';
    targetTime = Number(payload.time) || 0;
    if (targetTime > 0) {
      jumpBtn.hidden = false;
      const tr = window.octoI18n?.translate;
      const stamp = formatStamp(targetTime);
      jumpBtn.textContent = typeof tr === 'function' ? tr('К таймкоду {0}', stamp) : stamp;
    } else {
      jumpBtn.hidden = true;
    }
    noteEl.textContent = payload.note || '';
    noteEl.hidden = !payload.note;
    renderTags(payload.tags);
    video.src = payload.src || '';
  });
})();
