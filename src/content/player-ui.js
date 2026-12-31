/**
 * Sleek, draggable Shadow DOM floating mini-player injected cleanly over any page.
 * Completely isolated from host site CSS, auto-adapts to dark/light mode.
 */

import { BUILD_INFO } from '../shared/constants.js';
import { PLAYER_CSS, ICONS, SPEED_OPTIONS } from './player-assets.js';

const HOST_ID = 'voxbridge-player-host';

export class FloatingPlayerUI {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.host = null;
    this.shadow = null;
    this.els = {};
    this.transcriptOpen = false;
    this.lastSentenceCount = 0;
    this.lastScrolledIndex = -1;
    this.userScrolledTranscript = false;
    this._lastProgrammaticScrollTop = null;
    this._boundResize = () => this.clampToViewport();
  }

  mount(corner = 'bottom-right', theme = 'auto') {
    if (this.host && document.contains(this.host)) {
      this.applyTheme(theme);
      this.clampToViewport();
      return;
    }

    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = HOST_ID;
    this.applyCornerPosition(host, corner);

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${PLAYER_CSS}</style>
      <div class="vb-shell" part="shell">
        <div class="vb-header" data-drag="true">
          <div class="vb-brand">
            <div class="vb-wave" id="vb-wave"><span></span><span></span><span></span></div>
            <div class="vb-title-group">
              <div class="vb-title-row">
                <div class="vb-title" id="vb-title">VoxBridge TTS</div>
                <span class="vb-build" id="vb-build"></span>
              </div>
              <div class="vb-sub" id="vb-sub">Ready</div>
            </div>
          </div>
          <div class="vb-header-actions">
            <button class="vb-icon-btn" id="vb-btn-list" title="Toggle transcript">${ICONS.list}</button>
            <button class="vb-icon-btn" id="vb-btn-settings" title="Providers & Presets">${ICONS.settings}</button>
            <button class="vb-icon-btn" id="vb-btn-close" title="Stop & close">${ICONS.close}</button>
          </div>
        </div>
        <div class="vb-body">
          <div class="vb-route-banner" id="vb-route-banner">
            <span id="vb-route-text">Page changed — click Refresh to read this page</span>
            <button class="vb-route-refresh" id="vb-btn-refresh" type="button">Refresh</button>
          </div>
          <div class="vb-notice" id="vb-notice"></div>
          <div class="vb-download" id="vb-download"></div>
          <div class="vb-section-bar" id="vb-section-bar">
            <div class="vb-section-active-row">
              <span>Section:</span>
              <span class="vb-section-active-label" id="vb-section-label">Main Content</span>
            </div>
            <div class="vb-section-chips" id="vb-section-chips"></div>
          </div>
          <div class="vb-sentence-box" id="vb-sentence">Preparing speech…</div>
          <div class="vb-transcript" id="vb-transcript"></div>
          <div class="vb-progress-wrap">
            <div class="vb-progress-track"><div class="vb-progress-fill" id="vb-progress"></div></div>
            <div class="vb-progress-meta">
              <span id="vb-status-label">Idle</span>
              <span id="vb-counter">0 / 0</span>
            </div>
          </div>
          <div class="vb-controls">
            <div class="vb-transport">
              <button class="vb-btn" id="vb-btn-prev" title="Previous sentence">${ICONS.prev}</button>
              <button class="vb-btn vb-btn-primary" id="vb-btn-play" title="Play / Pause">${ICONS.play}</button>
              <button class="vb-btn" id="vb-btn-stop" title="Stop playback (keep player open)">${ICONS.stop}</button>
              <button class="vb-btn" id="vb-btn-next" title="Next sentence">${ICONS.next}</button>
            </div>
            <select class="vb-select" id="vb-speed" title="Playback speed">
              ${SPEED_OPTIONS.map((s) => `<option value="${s}">${s}x</option>`).join('')}
            </select>
          </div>
          <div class="vb-preset-row">
            <select class="vb-select vb-preset-select" id="vb-preset" title="Switch TTS preset"></select>
            <select class="vb-select vb-chunk-select" id="vb-chunk-mode" title="Chunking flow (latency vs smooth narration)">
              <option value="sentence">Sentence</option>
              <option value="balanced">Balanced</option>
              <option value="paragraph">Paragraph</option>
              <option value="full">Whole text</option>
            </select>
          </div>
        </div>
      </div>
    `;

    document.documentElement.appendChild(host);
    this.host = host;
    this.shadow = shadow;
    this.els = {
      shell: shadow.querySelector('.vb-shell'),
      header: shadow.querySelector('.vb-header'),
      wave: shadow.getElementById('vb-wave'),
      title: shadow.getElementById('vb-title'),
      build: shadow.getElementById('vb-build'),
      sub: shadow.getElementById('vb-sub'),
      notice: shadow.getElementById('vb-notice'),
      download: shadow.getElementById('vb-download'),
      routeBanner: shadow.getElementById('vb-route-banner'),
      routeText: shadow.getElementById('vb-route-text'),
      btnRefresh: shadow.getElementById('vb-btn-refresh'),
      sectionBar: shadow.getElementById('vb-section-bar'),
      sectionLabel: shadow.getElementById('vb-section-label'),
      sectionChips: shadow.getElementById('vb-section-chips'),
      sentence: shadow.getElementById('vb-sentence'),
      transcript: shadow.getElementById('vb-transcript'),
      progress: shadow.getElementById('vb-progress'),
      statusLabel: shadow.getElementById('vb-status-label'),
      counter: shadow.getElementById('vb-counter'),
      btnPlay: shadow.getElementById('vb-btn-play'),
      btnStop: shadow.getElementById('vb-btn-stop'),
      btnPrev: shadow.getElementById('vb-btn-prev'),
      btnNext: shadow.getElementById('vb-btn-next'),
      btnList: shadow.getElementById('vb-btn-list'),
      btnSettings: shadow.getElementById('vb-btn-settings'),
      btnClose: shadow.getElementById('vb-btn-close'),
      speedSelect: shadow.getElementById('vb-speed'),
      presetSelect: shadow.getElementById('vb-preset'),
      chunkModeSelect: shadow.getElementById('vb-chunk-mode'),
    };

    const buildInfo = typeof BUILD_INFO === 'object' && BUILD_INFO ? BUILD_INFO : null;
    if (this.els.build) {
      if (buildInfo?.commit) {
        this.els.build.textContent = buildInfo.commit;
        this.els.build.title = buildInfo.commitDate
          ? `${buildInfo.label} · ${buildInfo.commitDate}`
          : (buildInfo.label || buildInfo.commit);
      } else {
        this.els.build.style.display = 'none';
      }
    }

    this.applyTheme(theme);
    this.bindEvents();
    this.enableDragging();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', this._boundResize);
    }
  }

  applyCornerPosition(host, corner) {
    host.style.top = 'auto';
    host.style.right = 'auto';
    host.style.bottom = 'auto';
    host.style.left = 'auto';

    const vMargin = typeof window !== 'undefined' && window.innerHeight <= 560 ? '8px' : '20px';

    if (typeof window !== 'undefined' && window.innerWidth <= 480) {
      host.style.left = '8px';
      if (corner === 'top-right') {
        host.style.top = '8px';
      } else {
        host.style.bottom = '8px';
      }
      return;
    }

    if (corner === 'bottom-left') {
      host.style.bottom = vMargin;
      host.style.left = '20px';
    } else if (corner === 'top-right') {
      host.style.top = vMargin;
      host.style.right = '20px';
    } else {
      host.style.bottom = vMargin;
      host.style.right = '20px';
    }
  }

  clampToViewport() {
    if (!this.host || typeof window === 'undefined') return;
    const rawLeft = this.host.style?.left;
    const rawTop = this.host.style?.top;
    if (!rawLeft || rawLeft === 'auto' || !rawTop || rawTop === 'auto') return;

    const currentLeft = parseFloat(rawLeft);
    const currentTop = parseFloat(rawTop);
    if (!Number.isFinite(currentLeft) || !Number.isFinite(currentTop)) return;

    const rect = this.host.getBoundingClientRect();
    const hostWidth = rect.width || 348;
    const hostHeight = rect.height || 160;
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - hostWidth - margin);
    const maxTop = Math.max(margin, window.innerHeight - Math.min(hostHeight, 60) - margin);
    const nextLeft = Math.max(margin, Math.min(maxLeft, currentLeft));
    const nextTop = Math.max(margin, Math.min(maxTop, currentTop));
    this.host.style.left = `${nextLeft}px`;
    this.host.style.top = `${nextTop}px`;
  }

  scrollTranscriptToItem(item) {
    const container = this.els.transcript;
    if (!container || !item) return;
    const viewTop = container.scrollTop || 0;
    const viewHeight = container.clientHeight || 0;
    if (viewHeight <= 0) return;

    const itemTop = item.offsetTop || 0;
    const itemHeight = item.offsetHeight || 0;
    const itemBottom = itemTop + itemHeight;
    let nextTop = viewTop;
    if (itemTop < viewTop) {
      nextTop = itemTop;
    } else if (itemBottom > viewTop + viewHeight) {
      nextTop = Math.max(0, itemBottom - viewHeight);
    }
    if (nextTop !== viewTop) {
      this._lastProgrammaticScrollTop = nextTop;
      container.scrollTop = nextTop;
    }
  }

  applyTheme(theme) {
    if (!this.els.shell) return;
    const preferLight =
      theme === 'light' ||
      (theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    this.els.shell.classList.toggle('vb-light', Boolean(preferLight));
  }

  bindEvents() {
    this.els.btnPlay.addEventListener('click', () => this.callbacks.onTogglePlay?.());
    this.els.btnStop.addEventListener('click', () => this.callbacks.onStopPlayback?.());
    this.els.btnPrev.addEventListener('click', () => this.callbacks.onPrev?.());
    this.els.btnNext.addEventListener('click', () => this.callbacks.onNext?.());
    this.els.btnRefresh.addEventListener('click', () => this.callbacks.onRefreshPage?.());
    this.els.btnSettings.addEventListener('click', () => this.callbacks.onOpenOptions?.());
    this.els.btnClose.addEventListener('click', () => {
      this.callbacks.onStop?.();
      this.unmount();
    });

    this.els.btnList.addEventListener('click', () => {
      this.transcriptOpen = !this.transcriptOpen;
      this.els.transcript.classList.toggle('open', this.transcriptOpen);
      this.els.btnList.classList.toggle('active', this.transcriptOpen);
      if (this.transcriptOpen) {
        this.userScrolledTranscript = false;
        this.lastScrolledIndex = -1;
        const currentEl = this.els.transcript.querySelector?.('.vb-transcript-item.current');
        if (currentEl) {
          this.scrollTranscriptToItem(currentEl);
        }
      }
    });

    this.els.transcript.addEventListener?.('scroll', () => {
      const container = this.els.transcript;
      if (
        this._lastProgrammaticScrollTop !== null &&
        Math.abs((container.scrollTop || 0) - this._lastProgrammaticScrollTop) <= 4
      ) {
        return;
      }
      this._lastProgrammaticScrollTop = null;
      const currentEl = container.querySelector?.('.vb-transcript-item.current');
      if (!currentEl) {
        this.userScrolledTranscript = false;
        return;
      }
      const viewTop = container.scrollTop || 0;
      const viewBottom = viewTop + (container.clientHeight || 0);
      const itemTop = currentEl.offsetTop || 0;
      const itemBottom = itemTop + (currentEl.offsetHeight || 0);
      const isCurrentVisible = itemBottom > viewTop && itemTop < viewBottom;
      this.userScrolledTranscript = !isCurrentVisible;
    });

    this.els.speedSelect.addEventListener('change', (e) => {
      this.callbacks.onSpeedChange?.(Number(e.target.value));
    });

    this.els.presetSelect.addEventListener('change', (e) => {
      this.callbacks.onPresetChange?.(e.target.value);
    });

    this.els.chunkModeSelect.addEventListener('change', (e) => {
      this.callbacks.onChunkModeChange?.(e.target.value);
    });
  }

  enableDragging() {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let dragWidth = 0;
    let dragHeight = 0;

    this.els.header.addEventListener('pointerdown', (e) => {
      if (e.target?.closest?.('button')) return;
      dragging = true;
      const rect = this.host.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      dragWidth = rect.width;
      dragHeight = rect.height;
      this.host.style.right = 'auto';
      this.host.style.bottom = 'auto';
      this.host.style.left = `${startLeft}px`;
      this.host.style.top = `${startTop}px`;
      try {
        this.els.header.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore capture errors on synthetic/unsupported pointers
      }
    });

    this.els.header.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const liveRect = this.host.getBoundingClientRect();
      const hostWidth = liveRect.width || dragWidth || 348;
      const hostHeight = liveRect.height || dragHeight || 160;
      const margin = 8;
      const maxLeft = Math.max(margin, window.innerWidth - hostWidth - margin);
      const maxTop = Math.max(margin, window.innerHeight - Math.min(hostHeight, 60) - margin);
      const nextLeft = Math.max(margin, Math.min(maxLeft, startLeft + (e.clientX - startX)));
      const nextTop = Math.max(margin, Math.min(maxTop, startTop + (e.clientY - startY)));
      this.host.style.left = `${nextLeft}px`;
      this.host.style.top = `${nextTop}px`;
    });

    const stopDrag = (e) => {
      dragging = false;
      try {
        if (e?.pointerId !== undefined) {
          this.els.header.releasePointerCapture?.(e.pointerId);
        }
      } catch {
        // Ignore
      }
    };
    this.els.header.addEventListener('pointerup', stopDrag);
    this.els.header.addEventListener('pointercancel', stopDrag);
  }

  update(state) {
    if (!this.host) return;

    this.els.title.textContent = state.presetName || 'VoxBridge TTS';
    this.els.sub.textContent = state.providerName || '';

    const isPlaying = state.status === 'playing';
    const isLoading = state.status === 'loading';
    this.els.wave.classList.toggle('active', isPlaying);
    this.els.btnPlay.innerHTML = isLoading ? ICONS.spinner : isPlaying ? ICONS.pause : ICONS.play;
    this.els.btnPlay.title = isLoading
      ? 'Pause (synthesizing…)'
      : isPlaying
        ? 'Pause'
        : 'Play';

    const statusLabels = {
      idle: 'Stopped',
      stale: 'Page changed',
      loading: 'Synthesizing…',
      playing: 'Speaking',
      paused: 'Paused',
      ended: 'Finished',
      error: 'Error',
      handoff: 'Sent to Voicebox',
    };
    this.els.statusLabel.textContent = statusLabels[state.status] || state.status;
    if (this.els.btnStop) {
      this.els.btnStop.disabled = state.status === 'idle' || state.status === 'stale';
    }

    const total = state.total || 0;
    const displayNum = total > 0 ? Math.min(total, state.currentIndex + 1) : 0;
    this.els.counter.textContent = `${displayNum} / ${total}`;
    const pct = total > 0 ? Math.round((displayNum / total) * 100) : 0;
    this.els.progress.style.width = `${state.status === 'ended' ? 100 : state.status === 'idle' || state.status === 'stale' ? 0 : pct}%`;

    this.els.sentence.textContent =
      state.status === 'ended'
        ? 'Finished reading.'
        : state.status === 'stale'
          ? 'Page navigated — click Refresh above to read the new page.'
          : state.status === 'idle'
            ? (total > 0 ? 'Stopped. Click Play to start from the beginning.' : 'Ready.')
            : state.currentSentence || 'Preparing speech…';

    // Sync speed selector
    const speedVal = Number(state.speed) || 1.0;
    let closest = SPEED_OPTIONS[0];
    for (const opt of SPEED_OPTIONS) {
      if (Math.abs(opt - speedVal) < Math.abs(closest - speedVal)) closest = opt;
    }
    this.els.speedSelect.value = String(closest);

    // Sync preset dropdown
    if (state.config?.presets) {
      const currentOptions = Array.from(this.els.presetSelect.options).map((o) => o.value).join(',');
      const desiredOptions = state.config.presets.map((p) => p.id).join(',');
      if (currentOptions !== desiredOptions) {
        this.els.presetSelect.innerHTML = '';
        for (const p of state.config.presets) {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = p.name;
          this.els.presetSelect.appendChild(opt);
        }
      }
      if (state.presetId) {
        this.els.presetSelect.value = state.presetId;
      }
    }

    if (state.chunkingMode && this.els.chunkModeSelect) {
      this.els.chunkModeSelect.value = state.chunkingMode;
    }

    // Sync clickable transcript list (re-render whenever chunking changes)
    const transcriptSignature = `${state.sentences?.length || 0}:${state.sentences?.[0]?.slice(0, 24) || ''}`;
    if (state.sentences && transcriptSignature !== this.lastSentenceCount) {
      this.lastSentenceCount = transcriptSignature;
      this.els.transcript.innerHTML = '';
      state.sentences.forEach((s, idx) => {
        const div = document.createElement('div');
        div.className = 'vb-transcript-item';
        div.dataset.index = String(idx);
        div.textContent = `${idx + 1}. ${s}`;
        div.addEventListener('click', () => {
          this.userScrolledTranscript = false;
          this.callbacks.onJumpTo?.(idx);
        });
        this.els.transcript.appendChild(div);
      });
    }

    const items = this.els.transcript.querySelectorAll('.vb-transcript-item');
    items.forEach((el, idx) => {
      const active = idx === state.currentIndex && state.status !== 'ended';
      el.classList.toggle('current', active);
      if (active && this.transcriptOpen && state.currentIndex !== this.lastScrolledIndex) {
        this.lastScrolledIndex = state.currentIndex;
        if (!this.userScrolledTranscript) {
          this.scrollTranscriptToItem(el);
        }
      }
    });
  }

  showRouteChanged(show, message = 'Page changed — click Refresh to read this page') {
    if (!this.els.routeBanner) return;
    this.els.routeBanner.classList.toggle('show', Boolean(show));
    if (this.els.routeText && message) {
      this.els.routeText.textContent = message;
    }
  }

  setSections(sections = [], activeId = null, activeLabel = '') {
    if (!this.els.sectionBar || !this.els.sectionChips) return;
    const list = Array.isArray(sections) ? sections : [];
    if (list.length === 0 && !activeLabel) {
      this.els.sectionBar.classList.remove('show');
      this.els.sectionChips.innerHTML = '';
      return;
    }

    this.els.sectionBar.classList.add('show');
    const activeSec = list.find((s) => s.id === activeId);
    if (this.els.sectionLabel) {
      this.els.sectionLabel.textContent = activeLabel || activeSec?.label || 'Main Content';
    }

    this.els.sectionChips.innerHTML = '';
    for (const sec of list) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `vb-section-chip${sec.id === activeId ? ' active' : ''}`;
      chip.dataset.sectionId = sec.id;
      chip.textContent = sec.label;
      chip.title = `Switch to ${sec.label}`;
      let lastPointerType = 'mouse';
      chip.addEventListener('pointerdown', (e) => {
        lastPointerType = e?.pointerType || 'mouse';
        if (lastPointerType === 'touch') {
          this.callbacks.onLeaveSection?.();
        }
      });
      chip.addEventListener('pointerenter', (e) => {
        lastPointerType = e?.pointerType || 'mouse';
        if (lastPointerType === 'touch') return;
        this.callbacks.onHoverSection?.(sec.id);
      });
      chip.addEventListener('pointerleave', () => this.callbacks.onLeaveSection?.());
      chip.addEventListener('pointercancel', () => this.callbacks.onLeaveSection?.());
      chip.addEventListener('focus', () => {
        if (lastPointerType === 'touch') return;
        this.callbacks.onHoverSection?.(sec.id);
      });
      chip.addEventListener('blur', () => this.callbacks.onLeaveSection?.());
      chip.addEventListener('click', () => {
        this.callbacks.onLeaveSection?.();
        if (lastPointerType === 'touch') {
          chip.blur?.();
        }
        this.callbacks.onSelectSection?.(sec.id);
      });
      this.els.sectionChips.appendChild(chip);
    }
  }

  showNotice(notice) {
    if (!this.els.notice) return;
    if (!notice || !notice.text) {
      this.els.notice.className = 'vb-notice';
      this.els.notice.textContent = '';
      return;
    }
    this.els.notice.className = `vb-notice show ${notice.type || 'info'}`;
    this.els.notice.textContent = notice.text;
  }

  showDownloadProgress(info) {
    if (!this.els.download) return;
    if (!info || info.progress >= 100) {
      this.els.download.className = 'vb-download';
      this.els.download.textContent = '';
      return;
    }
    const shortFile = info.file ? info.file.split('/').pop() : 'Kokoro-82M model';
    this.els.download.className = 'vb-download show';
    this.els.download.textContent = `Caching ${shortFile} (${info.device || 'local'}): ${info.progress}%`;
  }

  unmount() {
    this.callbacks.onLeaveSection?.();
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', this._boundResize);
    }
    if (this.host) {
      this.host.remove();
      this.host = null;
      this.shadow = null;
      this.els = {};
      this.lastSentenceCount = 0;
      this.lastScrolledIndex = -1;
      this.userScrolledTranscript = false;
      this._lastProgrammaticScrollTop = null;
    }
  }
}
