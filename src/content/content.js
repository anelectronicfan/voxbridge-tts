import { ext, sendRuntimeMessage } from '../shared/browser-api.js';
import { MSG } from '../shared/constants.js';
import { splitIntoChunks, formatTextForSpeech } from '../shared/text-processing.js';
import {
  extractReadablePageText,
  extractReadableFromRoot,
  resolveSectionFromTarget,
  detectPageSections,
} from './readability.js';
import { PageHighlighter } from './highlighter.js';
import { AudioQueue } from './audio-queue.js';
import { SpaRouteWatcher } from './route-watcher.js';
import { resolveEffectiveChunking } from './playback-config.js';
import { FloatingPlayerUI } from './player-ui.js';

const prevInstance = window.__VOXBRIDGE_INSTANCE__ || null;
const sameLiveRuntime = Boolean(
  prevInstance &&
  typeof prevInstance.isSameLiveRuntime === 'function' &&
  prevInstance.isSameLiveRuntime(ext?.runtime)
);

if (!sameLiveRuntime) {
  if (prevInstance && typeof prevInstance.teardown === 'function') {
    try {
      prevInstance.teardown();
    } catch {
      // Ignore errors tearing down an invalidated extension context
    }
  }
  window.__VOXBRIDGE_INITIALIZED__ = true;
  const capturedRuntime = ext?.runtime || null;
  const hadInitialRuntimeId = Boolean(capturedRuntime && capturedRuntime.id);

  // Warm up browser voice list early so fallback picks a natural voice on first use
  try {
    window.speechSynthesis?.getVoices?.();
  } catch {
    // Ignore
  }

  const OVERLAY_ID = 'voxbridge-section-overlay';
  const highlighter = new PageHighlighter();
  let lastHighlightedIndex = -1;
  let lastConfig = null;
  let lastContextTarget = null;
  let pageSections = [];
  let activeSectionId = null;
  let sectionOverlayEl = null;

  // Track right-clicked DOM target (penetrating open Shadow DOM) for "Read This Section" (US-12)
  const onContextMenu = (e) => {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
    const candidate = (path && path[0]) || e.target || null;
    if (candidate && candidate.nodeType === 1) {
      if (candidate.id !== 'voxbridge-player-host' && candidate.id !== OVERLAY_ID) {
        lastContextTarget = candidate;
      }
    } else if (candidate && candidate.nodeType === 3 && candidate.parentElement) {
      lastContextTarget = candidate.parentElement;
    }
  };
  document.addEventListener('contextmenu', onContextMenu, true);

  function hideSectionOverlay() {
    if (sectionOverlayEl) {
      sectionOverlayEl.remove();
      sectionOverlayEl = null;
    }
  }

  function showSectionOverlay(section) {
    hideSectionOverlay();
    if (!section?.element || typeof section.element.getBoundingClientRect !== 'function') return;
    const rect = section.element.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;

    const overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.style.cssText = [
      'position:fixed',
      `left:${Math.max(0, Math.round(rect.left))}px`,
      `top:${Math.max(0, Math.round(rect.top))}px`,
      `width:${Math.min(window.innerWidth, Math.round(rect.width))}px`,
      `height:${Math.min(window.innerHeight, Math.round(rect.height))}px`,
      'border:2px solid #6366f1',
      'background:rgba(99, 102, 241, 0.12)',
      'border-radius:10px',
      'pointer-events:none',
      'z-index:2147483646',
      'box-sizing:border-box',
      'transition:all 100ms ease',
    ].join(';');

    const pill = document.createElement('div');
    pill.textContent = section.label;
    pill.style.cssText = [
      'position:absolute',
      'top:6px',
      'left:8px',
      'background:#4f46e5',
      'color:#ffffff',
      'font:600 11px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
      'padding:3px 8px',
      'border-radius:999px',
      'box-shadow:0 2px 8px rgba(0,0,0,0.3)',
    ].join(';');
    overlay.appendChild(pill);
    document.documentElement.appendChild(overlay);
    sectionOverlayEl = overlay;
  }

  function refreshDetectedSections(activeElement, activeLabel, settings) {
    const detected = detectPageSections(new WeakMap(), settings || {});
    let activeSec = detected.find((s) => s.element === activeElement) || null;
    if (!activeSec && activeElement && activeElement !== document.body) {
      activeSec = {
        id: 'sec-active',
        label: activeLabel || 'Section',
        element: activeElement,
        kind: 'section',
      };
      detected.unshift(activeSec);
    }
    pageSections = detected;
    activeSectionId = activeSec ? activeSec.id : null;
    player.setSections(pageSections, activeSectionId, activeLabel || activeSec?.label || '');
  }

  const routeWatcher = new SpaRouteWatcher({
    onRouteChange: () => {
      if (!player.host) return;
      hideSectionOverlay();
      queue.invalidateForRouteChange();
      lastHighlightedIndex = -1;
      highlighter.destroy();
      pageSections = [];
      activeSectionId = null;
      player.setSections([], null, '');
      player.showRouteChanged(true, 'Page changed — click Refresh to read this page');
    },
  });

  const player = new FloatingPlayerUI({
    onTogglePlay: () => {
      if (queue.status === 'stale') {
        startReading({ mode: 'page', presetId: queue.presetId }).catch(() => {});
        return;
      }
      queue.togglePlayPause();
    },
    onStopPlayback: () => {
      hideSectionOverlay();
      queue.stop();
      lastHighlightedIndex = -1;
      highlighter.destroy();
    },
    onPrev: () => queue.prev(),
    onNext: () => queue.next(),
    onJumpTo: (idx) => queue.jumpTo(idx),
    onSpeedChange: (speed) => queue.setSpeed(speed),
    onPresetChange: (presetId) => queue.switchPreset(presetId),
    onChunkModeChange: (mode) => queue.setChunkingMode(mode),
    onRefreshPage: () => {
      startReading({ mode: 'page', presetId: queue.presetId }).catch((err) => {
        player.showNotice({ type: 'error', text: err.message });
      });
    },
    onHoverSection: (secId) => {
      const sec = pageSections.find((s) => s.id === secId);
      if (sec) showSectionOverlay(sec);
    },
    onLeaveSection: () => hideSectionOverlay(),
    onSelectSection: (secId) => {
      const sec = pageSections.find((s) => s.id === secId);
      if (!sec || !lastConfig) return;
      hideSectionOverlay();
      readSpecificSection(sec, lastConfig, queue.presetId).catch((err) => {
        player.showNotice({ type: 'error', text: err.message });
      });
    },
    onStop: () => {
      routeWatcher.stop();
      hideSectionOverlay();
      queue.stop();
      lastHighlightedIndex = -1;
      highlighter.destroy();
    },
    onOpenOptions: () => {
      sendRuntimeMessage({ type: MSG.OPEN_OPTIONS }).catch(() => {});
    },
  });

  const queue = new AudioQueue({
    onStateChange: (state) => {
      player.update(state);
    },
    onSentenceChange: (idx, sentence) => {
      if (idx < 0 || !sentence) {
        lastHighlightedIndex = -1;
        highlighter.clear();
        return;
      }
      const enabled = lastConfig?.settings?.highlightSpoken !== false;
      const allowBackward = lastHighlightedIndex >= 0 && idx <= lastHighlightedIndex;
      lastHighlightedIndex = idx;
      highlighter.highlightSentence(sentence, enabled, { index: idx, allowBackward });
    },
    onNotice: (notice) => {
      player.showNotice(notice);
    },
  });

  async function readSpecificSection(section, config, presetId) {
    const extracted = extractReadableFromRoot(section.element, {
      ...(config.settings || {}),
      explicitSection: section.kind !== 'main',
    });
    const text = extracted.text;
    const highlightRoot = extracted.root || section.element;

    player.showRouteChanged(false);
    player.showNotice(null);
    routeWatcher.syncCurrentUrl();
    activeSectionId = section.id;
    player.setSections(pageSections, activeSectionId, section.label);

    if (!text) {
      player.showNotice({ type: 'error', text: `No readable text found in "${section.label}".` });
      return;
    }

    lastHighlightedIndex = -1;
    if (config.settings?.highlightSpoken !== false) {
      highlighter.indexRoot(highlightRoot, config.settings);
    } else {
      highlighter.destroy();
    }

    await queue.start(text, { config, presetId });
  }

  function extractReadingContent({ mode = 'page', selectionText = '', config }) {
    let text = '';
    let highlightRoot = document.body;
    let activeLabel = '';

    if (mode === 'selection') {
      const sel = window.getSelection();
      const liveSelection = sel ? sel.toString().trim() : '';
      text = liveSelection || (selectionText || '').trim();
      if (sel && sel.rangeCount > 0) {
        const container = sel.getRangeAt(0).commonAncestorContainer;
        highlightRoot = container.nodeType === 1 ? container : (container.parentElement || document.body);
      }
      activeLabel = 'Selection';
    } else if (mode === 'section') {
      const resolved = resolveSectionFromTarget(lastContextTarget);
      const extracted = extractReadableFromRoot(resolved.element, {
        ...(config.settings || {}),
        explicitSection: resolved.kind !== 'main',
      });
      text = extracted.text;
      highlightRoot = extracted.root || resolved.element;
      activeLabel = resolved.label;
    } else {
      const extracted = extractReadablePageText(config.settings || {});
      text = extracted.text;
      highlightRoot = extracted.root || document.body;
      activeLabel = '';
    }

    return { text, highlightRoot, activeLabel };
  }

  async function extractPreview({
    mode = 'page',
    presetId,
    selectionText = '',
    chunkingMode = null,
    chunkMaxChars = null,
  } = {}) {
    const res = await sendRuntimeMessage({ type: MSG.GET_CONFIG });
    if (!res?.ok || !res.config) {
      throw new Error('Could not load VoxBridge settings.');
    }
    const config = res.config;
    const { text, activeLabel } = extractReadingContent({ mode, selectionText, config });
    const { mode: effMode, maxChars: effMaxChars } = resolveEffectiveChunking(config, presetId, {
      chunkingModeOverride: chunkingMode,
      chunkMaxCharsOverride: chunkMaxChars,
    });
    const chunks = text ? splitIntoChunks(text, { mode: effMode, maxChars: effMaxChars }) : [];
    const spokenChunks = chunks.map((c) => formatTextForSpeech(c, config.settings) || c);
    const sections =
      mode === 'selection'
        ? []
        : detectPageSections(new WeakMap(), config.settings || {}).map((s) => ({
            id: s.id,
            label: s.label,
            kind: s.kind,
          }));

    return {
      ok: true,
      url: window.location?.href || '',
      title: document.title || '',
      mode: mode || 'page',
      activeLabel,
      chunkingMode: effMode,
      chunkMaxChars: effMaxChars,
      text,
      chunks,
      spokenChunks,
      sections,
    };
  }

  async function startReading({ mode, presetId, selectionText }) {
    const res = await sendRuntimeMessage({ type: MSG.GET_CONFIG });
    if (!res?.ok || !res.config) {
      throw new Error('Could not load VoxBridge settings.');
    }
    const config = res.config;
    lastConfig = config;
    hideSectionOverlay();

    const { text, highlightRoot, activeLabel } = extractReadingContent({
      mode,
      selectionText,
      config,
    });

    player.mount(
      config.settings?.playerCorner || 'bottom-right',
      config.settings?.theme || 'auto'
    );
    player.showRouteChanged(false);
    player.showNotice(null);
    player.showDownloadProgress(null);
    routeWatcher.start();
    routeWatcher.syncCurrentUrl();

    if (mode === 'selection') {
      pageSections = [];
      activeSectionId = null;
      player.setSections([], null, 'Selection');
    } else {
      refreshDetectedSections(highlightRoot, activeLabel, config.settings);
    }

    if (!text) {
      player.showNotice({
        type: 'error',
        text:
          mode === 'selection'
            ? 'Highlight some text first, then right-click to read.'
            : mode === 'section'
              ? 'No readable text found in that section.'
              : 'No readable article text found on this page.',
      });
      return;
    }

    lastHighlightedIndex = -1;
    if (config.settings?.highlightSpoken !== false) {
      highlighter.indexRoot(highlightRoot, config.settings);
    } else {
      highlighter.destroy();
    }

    await queue.start(text, { config, presetId });
  }

  const onRuntimeMessage = (message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === MSG.START_READING) {
      startReading(message.payload || {})
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          player.mount();
          player.showNotice({ type: 'error', text: err.message });
          sendResponse({ ok: false, error: err.message });
        });
      return true;
    }

    if (message.type === MSG.STOP_READING) {
      routeWatcher.stop();
      hideSectionOverlay();
      queue.stop();
      lastHighlightedIndex = -1;
      highlighter.destroy();
      player.unmount();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === MSG.TOGGLE_PLAYBACK) {
      queue.togglePlayPause();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === MSG.KOKORO_PROGRESS) {
      player.showDownloadProgress(message.payload);
      return false;
    }

    if (message.type === MSG.GET_TAB_STATE) {
      sendResponse({
        ok: true,
        status: queue.status,
        currentIndex: queue.currentIndex,
        total: queue.sentences.length,
        presetId: queue.presetId,
      });
      return false;
    }

    if (message.type === MSG.EXTRACT_PREVIEW) {
      extractPreview(message.payload || {})
        .then((preview) => sendResponse(preview))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    return false;
  };

  capturedRuntime?.onMessage?.addListener?.(onRuntimeMessage);

  window.__VOXBRIDGE_INSTANCE__ = {
    isSameLiveRuntime(incomingRuntime) {
      try {
        if (!incomingRuntime || incomingRuntime !== capturedRuntime) return false;
        if (hadInitialRuntimeId && !capturedRuntime.id) return false;
        return true;
      } catch {
        return false;
      }
    },
    teardown() {
      try { routeWatcher.stop(); } catch { /* ignore */ }
      try { hideSectionOverlay(); } catch { /* ignore */ }
      try { queue.stop(); } catch { /* ignore */ }
      try { lastHighlightedIndex = -1; highlighter.destroy(); } catch { /* ignore */ }
      try { player.unmount(); } catch { /* ignore */ }
      try { document.removeEventListener('contextmenu', onContextMenu, true); } catch { /* ignore */ }
      try { capturedRuntime?.onMessage?.removeListener?.(onRuntimeMessage); } catch { /* ignore */ }
    },
  };
}
