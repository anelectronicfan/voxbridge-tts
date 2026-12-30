import { sendRuntimeMessage } from '../shared/browser-api.js';
import {
  MSG,
  PLAYBACK_MODES,
  PROVIDER_TYPES,
  CHUNKING_MODES,
  CHUNKING_DEFAULT_CHARS,
  clampKokoroSpeed,
} from '../shared/constants.js';
import { splitIntoChunks, formatTextForSpeech } from '../shared/text-processing.js';

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function resolveEffectiveChunking(
  config,
  presetId,
  { chunkingModeOverride = null, chunkMaxCharsOverride = null } = {}
) {
  const presets = Array.isArray(config?.presets) ? config.presets : [];
  const preset =
    presets.find((p) => p.id === presetId) ||
    presets.find((p) => p.id === config?.defaultPresetId) ||
    presets[0] ||
    null;
  const settings = config?.settings || {};

  let mode = chunkingModeOverride;
  if (!mode) {
    if (preset?.chunkingMode && preset.chunkingMode !== CHUNKING_MODES.INHERIT) {
      mode = preset.chunkingMode;
    } else {
      mode = settings.chunkingMode || CHUNKING_MODES.BALANCED;
    }
  }

  let maxChars = null;
  if (chunkMaxCharsOverride && Number(chunkMaxCharsOverride) > 0) {
    maxChars = Number(chunkMaxCharsOverride);
  } else if (chunkingModeOverride) {
    // Use the sensible default cap for the live-selected mode
    maxChars = CHUNKING_DEFAULT_CHARS[mode] || 650;
  } else if (preset?.chunkMaxChars && Number(preset.chunkMaxChars) > 0) {
    maxChars = Number(preset.chunkMaxChars);
  } else if (
    preset?.chunkingMode &&
    preset.chunkingMode !== CHUNKING_MODES.INHERIT &&
    preset.chunkingMode !== settings.chunkingMode
  ) {
    maxChars = CHUNKING_DEFAULT_CHARS[mode] || 650;
  } else if (settings.chunkMaxChars && Number(settings.chunkMaxChars) > 0) {
    maxChars = Number(settings.chunkMaxChars);
  } else {
    maxChars = CHUNKING_DEFAULT_CHARS[mode] || 650;
  }

  const prefetchCount =
    preset?.prefetchCount !== null && preset?.prefetchCount !== undefined && preset?.prefetchCount !== ''
      ? Math.max(0, Math.min(4, Number(preset.prefetchCount)))
      : Math.max(0, Math.min(4, Number(settings.prefetchCount ?? 2)));

  return { mode, maxChars, prefetchCount };
}

/**
 * Configurable-chunk TTS playback queue with prefetching,
 * HTMLAudio + WebAudio CSP-safe playback, live chunk-mode switching,
 * and automatic Web Speech API fallback.
 */
export class AudioQueue {
  constructor({ onStateChange, onSentenceChange, onNotice }) {
    this.onStateChange = onStateChange;
    this.onSentenceChange = onSentenceChange;
    this.onNotice = onNotice;

    this.rawText = '';
    this.sentences = [];
    this.chunkOffsets = []; // Approximate char offset for each chunk so re-chunking keeps your place!
    this.currentIndex = 0;
    this.status = 'idle'; // 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error' | 'handoff'
    this.sessionId = 0;
    this.clientId = `vb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    this.config = null;
    this.presetId = null;
    this.speed = 1.0;
    this.chunkingModeOverride = null; // Live per-session override from floating player
    this.prefetchCache = new Map();
    this.skipDebounceTimer = null;
    this.skipDebounceMs = 150;
    this.currentAudioGeneratedSpeed = 1.0;
    this.currentPlaybackRate = 1.0;

    // Active playback handles
    this.audioEl = null;
    this.audioUrl = null;
    this.audioCtx = null;
    this.webAudioSource = null;
    this.webAudioBuffer = null;
    this.webAudioStartedAt = 0;
    this.webAudioStartOffset = 0;
    this.webAudioRateAtStart = 1.0;
    this.webAudioPausedOffset = 0;
    this.webSpeechUtterance = null;
    this.mediaSessionActive = false;
  }

  clearSkipDebounce() {
    if (this.skipDebounceTimer !== null) {
      clearTimeout(this.skipDebounceTimer);
      this.skipDebounceTimer = null;
    }
  }

  notifyKokoroCancel(token) {
    const { provider } = this.getActivePresetAndProvider();
    if (!provider || provider.type === PROVIDER_TYPES.WEB_SPEECH) return;
    sendRuntimeMessage({
      type: MSG.KOKORO_CANCEL,
      payload: { clientId: this.clientId, token },
    }).catch(() => {});
  }

  getActivePresetAndProvider() {
    if (!this.config) return { preset: null, provider: null };
    const preset =
      this.config.presets.find((p) => p.id === this.presetId) ||
      this.config.presets.find((p) => p.id === this.config.defaultPresetId) ||
      this.config.presets[0];
    const provider = preset
      ? this.config.providers.find((pr) => pr.id === preset.providerId) || this.config.providers[0]
      : this.config.providers[0];
    return { preset, provider };
  }

  getEffectiveChunking() {
    return resolveEffectiveChunking(this.config, this.presetId, {
      chunkingModeOverride: this.chunkingModeOverride,
    });
  }

  buildChunks(rawText) {
    const { mode, maxChars } = this.getEffectiveChunking();
    const chunks = splitIntoChunks(rawText, { mode, maxChars });
    const offsets = [];
    let running = 0;
    for (const c of chunks) {
      offsets.push(running);
      running += c.length + 1;
    }
    this.sentences = chunks;
    this.chunkOffsets = offsets;
  }

  getMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return null;
    return navigator.mediaSession || null;
  }

  registerMediaSessionHandlers() {
    const ms = this.getMediaSession();
    if (!ms) return;
    this.mediaSessionActive = true;
    if (typeof ms.setActionHandler !== 'function') return;

    const actions = [
      ['play', () => this.resume()],
      ['pause', () => this.pause()],
      ['previoustrack', () => this.prev()],
      ['nexttrack', () => this.next()],
      ['stop', () => this.stop()],
    ];
    for (const [action, handler] of actions) {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported action handlers on older browsers
      }
    }
  }

  clearMediaSession() {
    this.mediaSessionActive = false;
    const ms = this.getMediaSession();
    if (!ms) return;
    for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'stop']) {
      try {
        ms.setActionHandler?.(action, null);
      } catch {
        // Ignore
      }
    }
    try {
      ms.playbackState = 'none';
    } catch {
      // Ignore
    }
    try {
      ms.metadata = null;
    } catch {
      // Ignore
    }
  }

  updateMediaSession() {
    const ms = this.getMediaSession();
    if (!ms) return;

    if (this.status === 'idle' || this.status === 'stale') {
      this.clearMediaSession();
      return;
    }

    const mappedState =
      this.status === 'playing'
        ? 'playing'
        : this.status === 'paused' || this.status === 'loading'
          ? 'paused'
          : 'none';

    if (this.status === 'playing' || this.status === 'paused' || this.status === 'loading') {
      if (!this.mediaSessionActive) {
        this.registerMediaSessionHandlers();
      }
    }

    try {
      ms.playbackState = mappedState;
    } catch {
      // Ignore
    }

    if (typeof MediaMetadata === 'function' && this.sentences.length > 0 && mappedState !== 'none') {
      const { preset, provider } = this.getActivePresetAndProvider();
      const pageTitle =
        typeof document !== 'undefined' && document?.title ? String(document.title).trim() : '';
      const title = pageTitle || preset?.name || 'VoxBridge TTS';
      const artist = preset?.name || provider?.name || 'VoxBridge TTS';
      const total = this.sentences.length;
      const chunkNum = Math.min(total, this.currentIndex + 1);
      const album = `Chunk ${chunkNum} / ${total}`;
      try {
        ms.metadata = new MediaMetadata({ title, artist, album });
      } catch {
        // Ignore
      }
    }
  }

  emitState() {
    this.updateMediaSession();
    const { preset, provider } = this.getActivePresetAndProvider();
    const { mode, maxChars, prefetchCount } = this.getEffectiveChunking();
    this.onStateChange?.({
      status: this.status,
      currentIndex: this.currentIndex,
      total: this.sentences.length,
      currentSentence: this.sentences[this.currentIndex] || '',
      sentences: this.sentences,
      presetId: preset?.id || '',
      presetName: preset?.name || '',
      providerName: provider?.name || '',
      providerType: provider?.type || '',
      speed: this.speed,
      chunkingMode: mode,
      chunkMaxChars: maxChars,
      prefetchCount,
      config: this.config,
    });
  }

  async start(rawText, { config, presetId }) {
    this.stop(false);
    this.sessionId += 1;
    const sid = this.sessionId;

    this.rawText = rawText || '';
    this.config = config;
    this.chunkingModeOverride = null;
    const { preset, provider } = this.resolveInitial(config, presetId);
    this.presetId = preset?.id || '';
    this.speed = Number(preset?.speed) || 1.0;

    this.buildChunks(this.rawText);
    this.currentIndex = 0;
    this.prefetchCache.clear();

    if (this.sentences.length === 0) {
      this.status = 'error';
      this.onNotice?.({ type: 'error', text: 'No readable text found.' });
      this.emitState();
      return;
    }

    // Voicebox Desktop Hand-off Mode
    if (
      provider?.type === PROVIDER_TYPES.VOICEBOX &&
      preset?.playbackMode === PLAYBACK_MODES.VOICEBOX_HANDOFF
    ) {
      this.status = 'loading';
      this.emitState();
      try {
        const res = await sendRuntimeMessage({
          type: MSG.VOICEBOX_HANDOFF,
          payload: {
            presetId: this.presetId,
            text: formatTextForSpeech(this.rawText, this.config?.settings) || this.rawText,
          },
        });
        if (sid !== this.sessionId) return;
        if (!res?.ok) throw new Error(res?.error || 'Voicebox desktop hand-off failed.');
        this.status = 'handoff';
        this.onNotice?.({ type: 'info', text: 'Playing in Voicebox desktop app (/speak).' });
        this.emitState();
      } catch (err) {
        if (sid !== this.sessionId) return;
        if (config?.settings?.autoFallbackToWebSpeech) {
          this.onNotice?.({
            type: 'warning',
            text: `${err.message} — falling back to Browser Voice.`,
          });
          await this.playIndex(0, sid, { forceWebSpeech: true });
        } else {
          this.status = 'error';
          this.onNotice?.({ type: 'error', text: err.message });
          this.emitState();
        }
      }
      return;
    }

    await this.playIndex(0, sid);
  }

  resolveInitial(config, presetId) {
    const preset =
      config.presets.find((p) => p.id === presetId) ||
      config.presets.find((p) => p.id === config.defaultPresetId) ||
      config.presets[0];
    const provider = preset
      ? config.providers.find((pr) => pr.id === preset.providerId) || config.providers[0]
      : config.providers[0];
    return { preset, provider };
  }

  prefetchAhead(fromIndex, sid) {
    const { prefetchCount } = this.getEffectiveChunking();
    const { provider } = this.getActivePresetAndProvider();
    if (!provider || provider.type === PROVIDER_TYPES.WEB_SPEECH || prefetchCount <= 0) return;

    for (let offset = 1; offset <= prefetchCount; offset++) {
      const idx = fromIndex + offset;
      if (idx < this.sentences.length && !this.prefetchCache.has(idx)) {
        this.requestSynthesis(idx, sid);
      }
    }
  }

  evictPendingPrefetches() {
    for (const [key, entry] of this.prefetchCache.entries()) {
      if (!entry.ready || entry.cancelled) {
        this.prefetchCache.delete(key);
      }
    }
  }

  requestSynthesis(index, sid) {
    const existing = this.prefetchCache.get(index);
    if (existing && !existing.cancelled) {
      if (existing.ready && existing.result) {
        return Promise.resolve(existing.result);
      }
      if (existing.sid === sid) {
        return existing.promise;
      }
    }

    const rawText = this.sentences[index];
    const spokenText = formatTextForSpeech(rawText, this.config?.settings) || rawText;
    const requestSpeed = Number(this.speed) || 1.0;
    const { provider } = this.getActivePresetAndProvider();
    const expectedGenSpeed =
      provider?.type === PROVIDER_TYPES.KOKORO_BROWSER
        ? clampKokoroSpeed(requestSpeed)
        : requestSpeed;

    const sendOnce = () =>
      sendRuntimeMessage({
        type: MSG.SYNTHESIZE,
        payload: {
          presetId: this.presetId,
          text: spokenText,
          speed: requestSpeed,
          clientId: this.clientId,
          token: sid,
        },
      });

    const entry = { sid, ready: false, cancelled: false, result: null, promise: null };

    const promise = sendOnce()
      .catch(async (err) => {
        // Retry once if the browser temporarily slept the MV3 event page
        if (sid === this.sessionId && /Receiving end does not exist|Could not establish connection/i.test(String(err?.message || ''))) {
          return sendOnce();
        }
        throw err;
      })
      .then((res) => {
        if (res?.cancelled) {
          entry.cancelled = true;
          if (this.prefetchCache.get(index) === entry) {
            this.prefetchCache.delete(index);
          }
          return { cancelled: true };
        }
        if (!res || !res.ok) {
          if (this.prefetchCache.get(index) === entry) {
            this.prefetchCache.delete(index);
          }
          throw new Error(res?.error || 'TTS synthesis failed');
        }
        const normalizedRes = {
          ...res,
          generatedSpeed: Number(res.generatedSpeed) || expectedGenSpeed,
        };
        entry.result = normalizedRes;
        entry.ready = true;
        if (sid !== this.sessionId) {
          return { cancelled: true };
        }
        return normalizedRes;
      }, (err) => {
        if (this.prefetchCache.get(index) === entry) {
          this.prefetchCache.delete(index);
        }
        throw err;
      });

    entry.promise = promise;
    promise.catch(() => {});
    this.prefetchCache.set(index, entry);

    for (const key of this.prefetchCache.keys()) {
      if (key < this.currentIndex - 1) {
        this.prefetchCache.delete(key);
      }
    }

    return promise;
  }

  async playIndex(index, sid = this.sessionId, { forceWebSpeech = false, fromNaturalAdvance = false } = {}) {
    if (sid !== this.sessionId) return;
    if (index < 0 || index >= this.sentences.length) {
      this.cleanupCurrentAudio({ skipSpeechCancel: fromNaturalAdvance });
      this.status = 'ended';
      this.onSentenceChange?.(-1, '');
      this.emitState();
      return;
    }

    this.cleanupCurrentAudio({ skipSpeechCancel: fromNaturalAdvance });
    this.currentIndex = index;
    const sentence = this.sentences[index];
    this.onSentenceChange?.(index, sentence);

    const { preset, provider } = this.getActivePresetAndProvider();
    if (forceWebSpeech || provider?.type === PROVIDER_TYPES.WEB_SPEECH) {
      this.status = 'playing';
      this.emitState();
      this.playWithWebSpeech(sentence, preset, sid, { skipCancel: fromNaturalAdvance });
      return;
    }

    this.status = 'loading';
    this.emitState();

    const synthPromise = this.requestSynthesis(index, sid);
    const deferPrefetch = provider?.type === PROVIDER_TYPES.KOKORO_BROWSER;
    if (!deferPrefetch) {
      this.prefetchAhead(index, sid);
    }

    try {
      const result = await synthPromise;
      if (sid !== this.sessionId || this.status === 'paused' || result?.cancelled) return;

      if (deferPrefetch) {
        this.prefetchAhead(index, sid);
      }

      if (result.useWebSpeech) {
        this.status = 'playing';
        this.emitState();
        this.playWithWebSpeech(sentence, preset, sid);
        return;
      }

      if (!result.audioBase64) {
        throw new Error('TTS provider returned empty audio.');
      }

      if (result.notice) {
        this.onNotice?.({ type: 'warning', text: result.notice });
      }

      const generatedSpeed = Number(result.generatedSpeed) || 1.0;
      this.currentAudioGeneratedSpeed = generatedSpeed;
      const playbackRate = Math.min(2.5, Math.max(0.5, (Number(this.speed) || 1.0) / generatedSpeed));
      this.currentPlaybackRate = playbackRate;

      this.status = 'playing';
      this.emitState();

      await this.playAudioPayload(result.audioBase64, result.mimeType || 'audio/mpeg', sid, playbackRate);
      if (sid !== this.sessionId || this.status !== 'playing') return;

      if (this.currentIndex + 1 < this.sentences.length) {
        await this.playIndex(this.currentIndex + 1, sid);
      } else {
        this.status = 'ended';
        this.onSentenceChange?.(-1, '');
        this.emitState();
      }
    } catch (err) {
      if (sid !== this.sessionId || this.status === 'paused') return;
      if (this.config?.settings?.autoFallbackToWebSpeech) {
        this.onNotice?.({
          type: 'warning',
          text: `${err.message} — using Browser Voice fallback.`,
        });
        this.status = 'playing';
        this.emitState();
        this.playWithWebSpeech(sentence, preset, sid);
      } else {
        this.status = 'error';
        this.onNotice?.({ type: 'error', text: err.message });
        this.emitState();
      }
    }
  }

  async playAudioPayload(base64, mimeType, sid, playbackRate = 1.0) {
    const bytes = base64ToUint8Array(base64);
    try {
      await this.playViaHtmlAudio(bytes, mimeType, sid, playbackRate);
    } catch {
      if (sid !== this.sessionId || this.status !== 'playing') return;
      await this.playViaWebAudio(bytes.buffer.slice(0), sid, playbackRate);
    }
  }

  playViaHtmlAudio(bytes, mimeType, sid, playbackRate = 1.0) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([bytes], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const audio = new Audio();
      audio.src = url;
      audio.preservesPitch = true;
      if ('mozPreservesPitch' in audio) audio.mozPreservesPitch = true;
      if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
      audio.playbackRate = Math.min(2.5, Math.max(0.5, Number(playbackRate) || 1.0));

      this.audioEl = audio;
      this.audioUrl = url;

      let settled = false;
      const done = (fn, arg) => {
        if (settled) return;
        settled = true;
        if (this.audioEl === audio) this.audioEl = null;
        if (this.audioUrl === url) {
          URL.revokeObjectURL(url);
          this.audioUrl = null;
        }
        fn(arg);
      };

      audio.onended = () => done(resolve);
      audio.onerror = () => done(reject, new Error('HTMLAudio playback blocked or failed'));

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          if (sid !== this.sessionId) done(resolve);
          else done(reject, err);
        });
      }
    });
  }

  async playViaWebAudio(arrayBuffer, sid, playbackRate = 1.0) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Web Audio API unavailable');
    if (!this.audioCtx) this.audioCtx = new AudioCtx();
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();

    const decoded = await this.audioCtx.decodeAudioData(arrayBuffer);
    if (sid !== this.sessionId || this.status !== 'playing') return;

    this.webAudioBuffer = decoded;
    this.webAudioPausedOffset = 0;

    return this.startWebAudioFromOffset(0, sid, playbackRate);
  }

  startWebAudioFromOffset(offset, sid, playbackRate = this.currentPlaybackRate || 1.0) {
    return new Promise((resolve) => {
      if (!this.audioCtx || !this.webAudioBuffer || sid !== this.sessionId) {
        resolve();
        return;
      }
      const source = this.audioCtx.createBufferSource();
      source.buffer = this.webAudioBuffer;
      const effectiveRate = Math.min(2.5, Math.max(0.5, Number(playbackRate) || 1.0));
      if (source.playbackRate) {
        source.playbackRate.value = effectiveRate;
      }
      source.connect(this.audioCtx.destination);

      this.webAudioSource = source;
      this.webAudioStartedAt = this.audioCtx.currentTime;
      this.webAudioStartOffset = offset;
      this.webAudioRateAtStart = effectiveRate;

      source.onended = () => {
        if (this.webAudioSource === source) {
          this.webAudioSource = null;
          if (this.status === 'playing' && sid === this.sessionId) {
            this.webAudioBuffer = null;
            this.webAudioPausedOffset = 0;
            resolve();
          }
        }
      };

      source.start(0, offset);
    });
  }

  playWithWebSpeech(sentence, preset, sid, { skipCancel = false } = {}) {
    if (typeof window.speechSynthesis === 'undefined') {
      this.status = 'error';
      this.onNotice?.({ type: 'error', text: 'Browser SpeechSynthesis API is unavailable.' });
      this.emitState();
      return;
    }

    // Avoid calling speechSynthesis.cancel() unless something is actively speaking/pending
    // (on macOS Firefox, unnecessary cancel() calls can trigger an audio artifact).
    if (!skipCancel && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      window.speechSynthesis.cancel();
    }
    const spokenSentence = formatTextForSpeech(sentence, this.config?.settings) || sentence;
    const utter = new SpeechSynthesisUtterance(spokenSentence);
    utter.rate = Math.min(2.5, Math.max(0.5, Number(this.speed) || 1.0));

    const voices = window.speechSynthesis.getVoices() || [];
    let chosenVoice = null;
    if (preset?.voice) {
      chosenVoice = voices.find((v) => v.name === preset.voice || v.voiceURI === preset.voice) || null;
    }
    if (!chosenVoice && voices.length > 0) {
      // Avoid macOS novelty voices (Albert, Bad News, Bells, Zarvox, etc.) if Firefox defaults to index 0
      const novelty = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)$/i;
      chosenVoice =
        voices.find((v) => /^(Samantha|Daniel|Alex|Karen|Moira|Tessa|Serena|Ava|Allison|Google US English)$/i.test(v.name)) ||
        voices.find((v) => /^en/i.test(v.lang) && !novelty.test(v.name) && v.default) ||
        voices.find((v) => /^en/i.test(v.lang) && !novelty.test(v.name)) ||
        null;
    }
    if (chosenVoice) {
      utter.voice = chosenVoice;
    }

    this.webSpeechUtterance = utter;

    utter.onend = () => {
      if (this.webSpeechUtterance === utter) {
        this.webSpeechUtterance = null;
      }
      if (sid !== this.sessionId || this.status !== 'playing') return;
      if (this.currentIndex + 1 < this.sentences.length) {
        // Brief breather so macOS speechsynthesisd finishes draining its audio buffer cleanly
        setTimeout(() => {
          if (sid !== this.sessionId || this.status !== 'playing') return;
          this.playIndex(this.currentIndex + 1, sid, { forceWebSpeech: true, fromNaturalAdvance: true });
        }, 35);
      } else {
        this.status = 'ended';
        this.onSentenceChange?.(-1, '');
        this.emitState();
      }
    };

    utter.onerror = (ev) => {
      if (sid !== this.sessionId || ev.error === 'interrupted' || ev.error === 'canceled') return;
      this.status = 'error';
      this.onNotice?.({ type: 'error', text: `Browser voice error: ${ev.error}` });
      this.emitState();
    };

    window.speechSynthesis.speak(utter);
  }

  pause() {
    if (this.status !== 'playing' && this.status !== 'loading') return;
    const wasLoading = this.status === 'loading';
    this.clearSkipDebounce();
    this.status = 'paused';

    if (wasLoading) {
      // Immediately cancel pending synthesis start so resolving audio never leaks playback
      this.sessionId += 1;
      this.notifyKokoroCancel(this.sessionId);
      this.evictPendingPrefetches();
      this.cleanupCurrentAudio();
    } else if (this.audioEl) {
      this.audioEl.pause();
    } else if (this.webAudioSource && this.audioCtx) {
      const elapsed = Math.max(0, this.audioCtx.currentTime - this.webAudioStartedAt);
      this.webAudioPausedOffset = Math.max(
        0,
        this.webAudioStartOffset + elapsed * (this.webAudioRateAtStart || 1.0)
      );
      const src = this.webAudioSource;
      this.webAudioSource = null;
      try {
        src.stop();
      } catch {
        // Ignore
      }
    } else if (this.webSpeechUtterance && window.speechSynthesis) {
      window.speechSynthesis.pause();
    }

    this.emitState();
  }

  resume() {
    this.clearSkipDebounce();
    if (this.status === 'ended' || (this.status === 'idle' && this.sentences.length > 0)) {
      this.sessionId += 1;
      this.playIndex(0, this.sessionId);
      return;
    }
    if (this.status !== 'paused') return;
    this.status = 'playing';

    if (this.audioEl) {
      this.audioEl.play().catch(() => {});
    } else if (this.webAudioBuffer && this.audioCtx) {
      const sid = this.sessionId;
      this.startWebAudioFromOffset(this.webAudioPausedOffset, sid, this.currentPlaybackRate).then(() => {
        if (sid === this.sessionId && this.status === 'playing') {
          this.playIndex(this.currentIndex + 1, sid);
        }
      });
    } else if (this.webSpeechUtterance && window.speechSynthesis) {
      window.speechSynthesis.resume();
    } else {
      this.playIndex(this.currentIndex, this.sessionId);
    }

    this.emitState();
  }

  togglePlayPause() {
    if (this.status === 'playing' || this.status === 'loading') this.pause();
    else if (
      this.status === 'paused' ||
      this.status === 'ended' ||
      (this.status === 'idle' && this.sentences.length > 0)
    ) {
      this.resume();
    }
  }

  jumpTo(index, { debounce = false } = {}) {
    if (index < 0 || index >= this.sentences.length) return;
    this.clearSkipDebounce();
    this.sessionId += 1;
    const sid = this.sessionId;
    this.notifyKokoroCancel(sid);
    this.evictPendingPrefetches();
    this.cleanupCurrentAudio();
    this.currentIndex = index;
    const sentence = this.sentences[index];
    this.onSentenceChange?.(index, sentence);

    if (this.status === 'paused') {
      // Jumping while paused updates index & highlight cleanly without synthesizing or playing
      this.emitState();
      return;
    }

    if (debounce && this.skipDebounceMs > 0) {
      this.status = 'loading';
      this.emitState();
      this.skipDebounceTimer = setTimeout(() => {
        this.skipDebounceTimer = null;
        if (sid !== this.sessionId || this.status === 'paused' || this.status === 'idle') return;
        this.playIndex(index, sid);
      }, this.skipDebounceMs);
      return;
    }

    this.playIndex(index, sid);
  }

  next() {
    if (this.currentIndex + 1 < this.sentences.length) {
      this.jumpTo(this.currentIndex + 1, { debounce: true });
    }
  }

  prev() {
    if (this.currentIndex > 0) {
      this.jumpTo(this.currentIndex - 1, { debounce: true });
    } else {
      this.jumpTo(0, { debounce: true });
    }
  }

  rechunkPreservingPosition() {
    const currentOffset = this.chunkOffsets[this.currentIndex] || 0;
    this.buildChunks(this.rawText);
    this.prefetchCache.clear();

    // Find the new chunk whose character offset is closest to where we were
    let nextIdx = 0;
    for (let i = 0; i < this.chunkOffsets.length; i++) {
      if (this.chunkOffsets[i] <= currentOffset) {
        nextIdx = i;
      } else {
        break;
      }
    }
    this.currentIndex = Math.min(nextIdx, Math.max(0, this.sentences.length - 1));
  }

  setChunkingMode(newMode) {
    if (!this.rawText) return;
    this.clearSkipDebounce();
    this.chunkingModeOverride = newMode;
    this.rechunkPreservingPosition();
    this.sessionId += 1;
    this.notifyKokoroCancel(this.sessionId);
    if (this.status === 'paused') {
      this.cleanupCurrentAudio();
      this.onSentenceChange?.(this.currentIndex, this.sentences[this.currentIndex] || '');
      this.emitState();
      return;
    }
    this.playIndex(this.currentIndex, this.sessionId);
  }

  switchPreset(newPresetId) {
    if (!this.config) return;
    const preset = this.config.presets.find((p) => p.id === newPresetId);
    if (!preset) return;
    this.clearSkipDebounce();
    this.presetId = newPresetId;
    this.speed = Number(preset.speed) || 1.0;
    this.chunkingModeOverride = null; // Adopt the new preset's chunking preference
    this.onNotice?.(null);

    const provider = this.config.providers.find((pr) => pr.id === preset.providerId);
    if (
      provider?.type === PROVIDER_TYPES.VOICEBOX &&
      preset.playbackMode === PLAYBACK_MODES.VOICEBOX_HANDOFF
    ) {
      const remainingText = this.sentences.slice(this.currentIndex).join('\n\n');
      this.start(remainingText, { config: this.config, presetId: newPresetId });
      return;
    }

    this.rechunkPreservingPosition();
    this.sessionId += 1;
    this.notifyKokoroCancel(this.sessionId);
    this.playIndex(this.currentIndex, this.sessionId);
  }

  setSpeed(newSpeed) {
    const prevSpeed = this.speed;
    const clamped = Math.min(2.5, Math.max(0.5, Number(newSpeed) || 1.0));
    this.speed = clamped;

    const { provider } = this.getActivePresetAndProvider();
    const isKokoro = provider?.type === PROVIDER_TYPES.KOKORO_BROWSER;
    const genSpeedChanged = !isKokoro || clampKokoroSpeed(prevSpeed) !== clampKokoroSpeed(clamped);

    if (genSpeedChanged) {
      for (const key of this.prefetchCache.keys()) {
        if (key > this.currentIndex) {
          this.prefetchCache.delete(key);
        }
      }
    }

    const nextRate = Math.min(2.5, Math.max(0.5, clamped / (this.currentAudioGeneratedSpeed || 1.0)));
    this.currentPlaybackRate = nextRate;

    if (this.audioEl) {
      this.audioEl.preservesPitch = true;
      if ('mozPreservesPitch' in this.audioEl) this.audioEl.mozPreservesPitch = true;
      if ('webkitPreservesPitch' in this.audioEl) this.audioEl.webkitPreservesPitch = true;
      this.audioEl.playbackRate = nextRate;
    }
    if (this.webAudioSource?.playbackRate) {
      this.webAudioSource.playbackRate.value = nextRate;
    }

    if (genSpeedChanged && (this.status === 'playing' || this.status === 'loading')) {
      this.prefetchAhead(this.currentIndex, this.sessionId);
    }

    this.emitState();
  }

  cleanupCurrentAudio({ skipSpeechCancel = false } = {}) {
    if (this.audioEl) {
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      this.audioEl.pause();
      this.audioEl.src = '';
      this.audioEl = null;
    }
    if (this.audioUrl) {
      URL.revokeObjectURL(this.audioUrl);
      this.audioUrl = null;
    }
    if (this.webAudioSource) {
      this.webAudioSource.onended = null;
      try {
        this.webAudioSource.stop();
      } catch {
        // Ignore
      }
      this.webAudioSource = null;
    }
    this.webAudioBuffer = null;
    this.webAudioPausedOffset = 0;

    if (this.webSpeechUtterance) {
      this.webSpeechUtterance.onend = null;
      this.webSpeechUtterance.onerror = null;
      this.webSpeechUtterance = null;
      if (!skipSpeechCancel) {
        try {
          window.speechSynthesis?.cancel();
        } catch {
          // Ignore
        }
      }
    }
  }

  stop(emit = true) {
    this.clearSkipDebounce();
    this.sessionId += 1;
    this.notifyKokoroCancel(this.sessionId);
    this.cleanupCurrentAudio();
    this.prefetchCache.clear();
    this.currentIndex = 0;
    this.status = 'idle';
    this.clearMediaSession();
    this.onSentenceChange?.(-1, '');
    if (emit) this.emitState();
  }

  invalidateForRouteChange() {
    this.clearSkipDebounce();
    this.sessionId += 1;
    this.notifyKokoroCancel(this.sessionId);
    this.cleanupCurrentAudio();
    this.prefetchCache.clear();
    this.rawText = '';
    this.sentences = [];
    this.chunkOffsets = [];
    this.currentIndex = 0;
    this.status = 'stale';
    this.clearMediaSession();
    this.onSentenceChange?.(-1, '');
    this.emitState();
  }
}

/**
 * Lightweight SPA route watcher (US-11): monitors popstate, hashchange,
 * YouTube's yt-navigate-finish, and periodic URL checks while the HUD is mounted.
 */
export class SpaRouteWatcher {
  constructor({ onRouteChange, getHref = () => window.location?.href || '', pollMs = 500 } = {}) {
    this.onRouteChange = onRouteChange;
    this.getHref = getHref;
    this.pollMs = pollMs;
    this.active = false;
    this.lastHref = '';
    this.timer = null;
    this._boundCheck = () => this.check();
  }

  start() {
    this.lastHref = this.getHref();
    if (this.active) return;
    this.active = true;

    try {
      window.addEventListener?.('popstate', this._boundCheck);
      window.addEventListener?.('hashchange', this._boundCheck);
      window.addEventListener?.('yt-navigate-finish', this._boundCheck);
      document.addEventListener?.('yt-navigate-finish', this._boundCheck);
    } catch {
      // Ignore in non-DOM environments
    }

    if (this.pollMs > 0) {
      this.timer = setInterval(this._boundCheck, this.pollMs);
    }
  }

  syncCurrentUrl() {
    this.lastHref = this.getHref();
  }

  check() {
    if (!this.active) return false;
    const current = this.getHref();
    if (current && this.lastHref && current !== this.lastHref) {
      const prev = this.lastHref;
      this.lastHref = current;
      this.onRouteChange?.(current, prev);
      return true;
    }
    if (current && !this.lastHref) {
      this.lastHref = current;
    }
    return false;
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    try {
      window.removeEventListener?.('popstate', this._boundCheck);
      window.removeEventListener?.('hashchange', this._boundCheck);
      window.removeEventListener?.('yt-navigate-finish', this._boundCheck);
      document.removeEventListener?.('yt-navigate-finish', this._boundCheck);
    } catch {
      // Ignore
    }
  }
}
