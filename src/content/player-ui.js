/**
 * Sleek, draggable Shadow DOM floating mini-player injected cleanly over any page.
 * Completely isolated from host site CSS, auto-adapts to dark/light mode.
 */

import { BUILD_INFO } from '../shared/constants.js';

const HOST_ID = 'voxbridge-player-host';

const PLAYER_CSS = `
  :host {
    all: initial;
    position: fixed;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    font-size: 13px;
    line-height: 1.45;
  }

  .vb-shell {
    --vb-bg: rgba(20, 22, 28, 0.92);
    --vb-surface: rgba(255, 255, 255, 0.06);
    --vb-surface-hover: rgba(255, 255, 255, 0.12);
    --vb-border: rgba(255, 255, 255, 0.12);
    --vb-text: #f3f4f6;
    --vb-muted: #9ca3af;
    --vb-accent: #6366f1;
    --vb-accent-hover: #818cf8;
    --vb-warn-bg: rgba(245, 158, 11, 0.16);
    --vb-warn-text: #fcd34d;
    --vb-err-bg: rgba(239, 68, 68, 0.18);
    --vb-err-text: #fca5a5;
    --vb-info-bg: rgba(99, 102, 241, 0.18);
    --vb-info-text: #c7d2fe;

    display: flex;
    flex-direction: column;
    width: 348px;
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 24px);
    max-height: calc(100dvh - 24px);
    background: var(--vb-bg);
    color: var(--vb-text);
    border: 1px solid var(--vb-border);
    border-radius: 16px;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.38), 0 2px 8px rgba(0, 0, 0, 0.24);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    overflow: hidden;
    user-select: none;
    transition: opacity 150ms ease, transform 150ms ease;
  }

  .vb-shell.vb-light {
    --vb-bg: rgba(255, 255, 255, 0.94);
    --vb-surface: rgba(15, 23, 42, 0.05);
    --vb-surface-hover: rgba(15, 23, 42, 0.1);
    --vb-border: rgba(15, 23, 42, 0.12);
    --vb-text: #111827;
    --vb-muted: #6b7280;
    --vb-accent: #4f46e5;
    --vb-accent-hover: #6366f1;
    --vb-warn-bg: rgba(245, 158, 11, 0.15);
    --vb-warn-text: #92400e;
    --vb-err-bg: rgba(239, 68, 68, 0.12);
    --vb-err-text: #b91c1c;
    --vb-info-bg: rgba(79, 70, 229, 0.1);
    --vb-info-text: #3730a3;
    box-shadow: 0 16px 40px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
  }

  .vb-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px 8px;
    cursor: grab;
    touch-action: none;
    border-bottom: 1px solid var(--vb-border);
    flex-shrink: 0;
  }
  .vb-header:active { cursor: grabbing; }

  .vb-brand {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .vb-wave {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 14px;
    width: 16px;
    justify-content: center;
    flex-shrink: 0;
  }
  .vb-wave span {
    display: block;
    width: 3px;
    height: 4px;
    border-radius: 2px;
    background: var(--vb-accent);
    transition: height 150ms ease;
  }
  .vb-wave.active span {
    animation: vb-eq 0.9s ease-in-out infinite;
  }
  .vb-wave.active span:nth-child(2) { animation-delay: 0.15s; }
  .vb-wave.active span:nth-child(3) { animation-delay: 0.3s; }
  @keyframes vb-eq {
    0%, 100% { height: 4px; }
    50% { height: 14px; }
  }

  .vb-title-group {
    min-width: 0;
  }
  .vb-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .vb-title {
    font-weight: 600;
    font-size: 12.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .vb-build {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10px;
    color: var(--vb-muted);
    background: var(--vb-surface);
    border: 1px solid var(--vb-border);
    border-radius: 5px;
    padding: 0 5px;
    line-height: 1.45;
    flex-shrink: 0;
    user-select: text;
    -webkit-user-select: text;
  }
  .vb-sub {
    font-size: 11px;
    color: var(--vb-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .vb-header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .vb-icon-btn {
    border: none;
    background: transparent;
    color: var(--vb-muted);
    width: 26px;
    height: 26px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
    transition: background 120ms ease, color 120ms ease;
  }
  .vb-icon-btn:hover {
    background: var(--vb-surface-hover);
    color: var(--vb-text);
  }
  .vb-icon-btn.active {
    background: var(--vb-surface-hover);
    color: var(--vb-accent-hover);
  }

  .vb-body {
    padding: 10px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
  }

  .vb-sentence-box {
    background: var(--vb-surface);
    border: 1px solid var(--vb-border);
    border-radius: 10px;
    padding: 8px 10px;
    font-size: 12.5px;
    color: var(--vb-text);
    max-height: 66px;
    overflow-y: auto;
    user-select: text;
    line-height: 1.45;
  }

  .vb-transcript {
    display: none;
    background: var(--vb-surface);
    border: 1px solid var(--vb-border);
    border-radius: 10px;
    max-height: min(180px, 32vh);
    min-height: 72px;
    overflow-y: auto;
    padding: 4px;
  }
  .vb-transcript.open {
    display: block;
  }
  .vb-transcript-item {
    padding: 6px 8px;
    border-radius: 7px;
    cursor: pointer;
    font-size: 12px;
    color: var(--vb-muted);
    transition: background 100ms ease, color 100ms ease;
  }
  .vb-transcript-item:hover {
    background: var(--vb-surface-hover);
    color: var(--vb-text);
  }
  .vb-transcript-item.current {
    background: rgba(99, 102, 241, 0.22);
    color: var(--vb-text);
    font-weight: 500;
  }

  .vb-progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .vb-progress-track {
    width: 100%;
    height: 4px;
    border-radius: 999px;
    background: var(--vb-surface-hover);
    overflow: hidden;
  }
  .vb-progress-fill {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, var(--vb-accent), var(--vb-accent-hover));
    border-radius: 999px;
    transition: width 220ms ease;
  }
  .vb-progress-meta {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--vb-muted);
  }

  .vb-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .vb-transport {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .vb-btn {
    border: 1px solid var(--vb-border);
    background: var(--vb-surface);
    color: var(--vb-text);
    height: 32px;
    min-width: 32px;
    padding: 0 8px;
    border-radius: 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 12px;
    font-weight: 500;
    transition: background 120ms ease, transform 80ms ease;
  }
  .vb-btn:hover { background: var(--vb-surface-hover); }
  .vb-btn:active { transform: scale(0.96); }

  .vb-btn-primary {
    background: var(--vb-accent);
    border-color: transparent;
    color: #fff;
    width: 38px;
    height: 34px;
    border-radius: 11px;
  }
  .vb-btn-primary:hover { background: var(--vb-accent-hover); }

  .vb-select {
    background: var(--vb-surface);
    color: var(--vb-text);
    border: 1px solid var(--vb-border);
    border-radius: 9px;
    height: 30px;
    padding: 0 8px;
    font-size: 12px;
    font-family: inherit;
    cursor: pointer;
    outline: none;
    max-width: 100%;
  }
  .vb-select:focus {
    border-color: var(--vb-accent);
  }
  .vb-select option {
    background: #181a20;
    color: #f3f4f6;
  }
  .vb-shell.vb-light .vb-select option {
    background: #ffffff;
    color: #111827;
  }

  .vb-preset-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .vb-preset-select {
    flex: 1;
    min-width: 0;
  }
  .vb-chunk-select {
    width: 112px;
    flex-shrink: 0;
  }

  .vb-notice {
    display: none;
    padding: 7px 9px;
    border-radius: 9px;
    font-size: 11.5px;
    line-height: 1.35;
    user-select: text;
    -webkit-user-select: text;
    cursor: text;
    overflow-wrap: anywhere;
    max-height: 96px;
    overflow-y: auto;
  }
  .vb-notice.show { display: block; }
  .vb-notice.warning { background: var(--vb-warn-bg); color: var(--vb-warn-text); }
  .vb-notice.error { background: var(--vb-err-bg); color: var(--vb-err-text); }
  .vb-notice.info { background: var(--vb-info-bg); color: var(--vb-info-text); }

  .vb-download {
    display: none;
    padding: 7px 9px;
    border-radius: 9px;
    background: var(--vb-info-bg);
    color: var(--vb-info-text);
    font-size: 11.5px;
    user-select: text;
    -webkit-user-select: text;
  }
  .vb-download.show { display: block; }

  .vb-route-banner {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 9px;
    border-radius: 9px;
    background: var(--vb-warn-bg);
    color: var(--vb-warn-text);
    font-size: 11.5px;
    line-height: 1.35;
    user-select: text;
    -webkit-user-select: text;
  }
  .vb-route-banner.show { display: flex; }
  .vb-route-refresh {
    border: 1px solid currentColor;
    background: transparent;
    color: inherit;
    border-radius: 7px;
    padding: 3px 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    font-family: inherit;
  }
  .vb-route-refresh:hover {
    background: rgba(255, 255, 255, 0.14);
  }

  .vb-section-bar {
    display: none;
    flex-direction: column;
    gap: 5px;
  }
  .vb-section-bar.show { display: flex; }
  .vb-section-active-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--vb-muted);
  }
  .vb-section-active-label {
    color: var(--vb-text);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .vb-section-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .vb-section-chip {
    border: 1px solid var(--vb-border);
    background: var(--vb-surface);
    color: var(--vb-muted);
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 500;
    font-family: inherit;
    cursor: pointer;
    max-width: 140px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
  }
  .vb-section-chip:hover {
    background: var(--vb-surface-hover);
    color: var(--vb-text);
    border-color: var(--vb-accent);
  }
  .vb-section-chip.active {
    background: rgba(99, 102, 241, 0.22);
    border-color: var(--vb-accent);
    color: var(--vb-text);
    font-weight: 600;
  }
  .vb-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  @media (max-width: 480px) {
    .vb-shell {
      width: calc(100vw - 16px);
      max-width: calc(100vw - 16px);
      border-radius: 14px;
    }
    .vb-header {
      padding: 9px 10px 7px;
    }
    .vb-body {
      padding: 8px 10px 10px;
      gap: 8px;
    }
    .vb-icon-btn {
      width: 34px;
      height: 34px;
    }
    .vb-controls {
      flex-wrap: wrap;
      gap: 6px;
    }
    .vb-btn {
      height: 38px;
      min-width: 38px;
      padding: 0 10px;
    }
    .vb-btn-primary {
      width: 44px;
      height: 40px;
    }
    .vb-select {
      height: 36px;
      font-size: 13px;
    }
    .vb-preset-row {
      flex-wrap: wrap;
    }
    .vb-preset-select {
      flex: 1 1 160px;
    }
    .vb-chunk-select {
      flex: 0 1 120px;
      width: auto;
      min-width: 100px;
    }
    .vb-section-chips {
      gap: 6px;
    }
    .vb-section-chip {
      padding: 5px 10px;
      font-size: 12px;
      max-width: calc(50% - 4px);
    }
    .vb-sentence-box {
      max-height: 58px;
      font-size: 12.5px;
    }
    .vb-transcript-item {
      padding: 9px 10px;
      font-size: 12.5px;
    }
  }
`;

const ICONS = {
  play: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>',
  pause: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
  stop: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  spinner: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="9" opacity="0.28"/><path d="M21 12a9 9 0 0 0-9-9" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite"/></path></svg>',
  prev: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>',
  next: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
  list: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  settings: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};

const SPEED_OPTIONS = [0.75, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];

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
