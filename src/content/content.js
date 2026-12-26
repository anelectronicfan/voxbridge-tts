import { ext, sendRuntimeMessage } from '../shared/browser-api.js';
import { MSG } from '../shared/constants.js';
import { extractReadablePageText } from './readability.js';
import { PageHighlighter } from './highlighter.js';
import { AudioQueue } from './audio-queue.js';
import { FloatingPlayerUI } from './player-ui.js';

if (!window.__VOXBRIDGE_INITIALIZED__) {
  window.__VOXBRIDGE_INITIALIZED__ = true;

  // Warm up browser voice list early so fallback picks a natural voice on first use
  try {
    window.speechSynthesis?.getVoices?.();
  } catch {
    // Ignore
  }

  const highlighter = new PageHighlighter();
  let lastConfig = null;

  const player = new FloatingPlayerUI({
    onTogglePlay: () => queue.togglePlayPause(),
    onPrev: () => queue.prev(),
    onNext: () => queue.next(),
    onJumpTo: (idx) => queue.jumpTo(idx),
    onSpeedChange: (speed) => queue.setSpeed(speed),
    onPresetChange: (presetId) => queue.switchPreset(presetId),
    onChunkModeChange: (mode) => queue.setChunkingMode(mode),
    onStop: () => {
      queue.stop();
      highlighter.clear();
    },
    onOpenOptions: () => {
      sendRuntimeMessage({ type: MSG.OPEN_OPTIONS }).catch(() => {});
    },
  });

  const queue = new AudioQueue({
    onStateChange: (state) => {
      player.update(state);
    },
    onSentenceChange: (_idx, sentence) => {
      const enabled = lastConfig?.settings?.highlightSpoken !== false;
      highlighter.highlightSentence(sentence, enabled);
    },
    onNotice: (notice) => {
      player.showNotice(notice);
    },
  });

  async function startReading({ mode, presetId, selectionText }) {
    const res = await sendRuntimeMessage({ type: MSG.GET_CONFIG });
    if (!res?.ok || !res.config) {
      throw new Error('Could not load VoxBridge settings.');
    }
    const config = res.config;
    lastConfig = config;

    let text = '';
    let highlightRoot = document.body;

    if (mode === 'selection') {
      const sel = window.getSelection();
      const liveSelection = sel ? sel.toString().trim() : '';
      text = liveSelection || (selectionText || '').trim();
      if (sel && sel.rangeCount > 0) {
        const container = sel.getRangeAt(0).commonAncestorContainer;
        highlightRoot = container.nodeType === 1 ? container : (container.parentElement || document.body);
      }
    } else {
      const extracted = extractReadablePageText();
      text = extracted.text;
      highlightRoot = extracted.root || document.body;
    }

    player.mount(
      config.settings?.playerCorner || 'bottom-right',
      config.settings?.theme || 'auto'
    );
    player.showNotice(null);
    player.showDownloadProgress(null);

    if (!text) {
      player.showNotice({
        type: 'error',
        text: mode === 'selection' ? 'Highlight some text first, then right-click to read.' : 'No readable article text found on this page.',
      });
      return;
    }

    if (config.settings?.highlightSpoken !== false) {
      highlighter.indexRoot(highlightRoot);
    } else {
      highlighter.clear();
    }

    await queue.start(text, { config, presetId });
  }

  ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
      queue.stop();
      highlighter.clear();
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

    return false;
  });
}
