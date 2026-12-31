/**
 * Static assets for the floating Shadow DOM mini-player (FloatingPlayerUI):
 * isolated stylesheet, inline SVG icons, and playback speed options.
 * Kept separate from player-ui.js so behaviour changes stay reviewable.
 */

export const PLAYER_CSS = `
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

export const ICONS = {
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

export const SPEED_OPTIONS = [0.75, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];
