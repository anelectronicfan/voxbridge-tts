import { sendRuntimeMessage } from '../shared/browser-api.js';
import { MSG, PLAYBACK_MODES, PROVIDER_TYPES, clampKokoroSpeed } from '../shared/constants.js';
import { splitIntoChunks, formatTextForSpeech } from '../shared/text-processing.js';
import { clampPlaybackRate, resolvePlaybackPreset, resolveEffectiveChunking } from './playback-config.js';
import { MediaSessionController } from './media-session.js';
import { AudioOutput, pickWebSpeechVoice } from './audio-output.js';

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

    // Active playback handles (HTMLAudio / WebAudio / Web Speech)
    this.output = new AudioOutput({
      isCurrent: (sid) => sid === this.sessionId,
      isPlaying: (sid) => sid === this.sessionId && this.status === 'playing',
    });
    this.mediaSession = new MediaSessionController({
      play: () => this.resume(),
      pause: () => this.pause(),
      previoustrack: () => this.prev(),
      nexttrack: () => this.next(),
      stop: () => this.stop(),
    });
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
    return resolvePlaybackPreset(this.config, this.presetId);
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

  buildMediaMetadata() {
    if (this.sentences.length === 0) return null;
    const { preset, provider } = this.getActivePresetAndProvider();
    const pageTitle =
      typeof document !== 'undefined' && document?.title ? String(document.title).trim() : '';
    const title = pageTitle || preset?.name || 'VoxBridge TTS';
    const artist = preset?.name || provider?.name || 'VoxBridge TTS';
    const total = this.sentences.length;
    const chunkNum = Math.min(total, this.currentIndex + 1);
    return { title, artist, album: `Chunk ${chunkNum} / ${total}` };
  }

  clearMediaSession() {
    this.mediaSession.clear();
  }

  updateMediaSession() {
    this.mediaSession.update(this.status, () => this.buildMediaMetadata());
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
    return resolvePlaybackPreset(config, presetId);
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
      const playbackRate = clampPlaybackRate((Number(this.speed) || 1.0) / generatedSpeed);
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

  playAudioPayload(base64, mimeType, sid, playbackRate = 1.0) {
    return this.output.playEncoded(base64, mimeType, sid, playbackRate);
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
    if (!skipCancel) this.output.cancelSpeechIfBusy();
    const spokenSentence = formatTextForSpeech(sentence, this.config?.settings) || sentence;
    const utter = new SpeechSynthesisUtterance(spokenSentence);
    utter.rate = clampPlaybackRate(this.speed);

    const chosenVoice = pickWebSpeechVoice(window.speechSynthesis.getVoices() || [], preset?.voice);
    if (chosenVoice) {
      utter.voice = chosenVoice;
    }

    utter.onend = () => {
      this.output.releaseUtterance(utter);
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

    this.output.speak(utter);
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
    } else {
      this.output.pause();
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

    const sid = this.sessionId;
    const resumed = this.output.resume(sid, this.currentPlaybackRate, {
      onWebAudioEnded: () => {
        if (sid === this.sessionId && this.status === 'playing') {
          this.playIndex(this.currentIndex + 1, sid);
        }
      },
    });
    if (!resumed) {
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
    const clamped = clampPlaybackRate(newSpeed);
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

    const nextRate = clampPlaybackRate(clamped / (this.currentAudioGeneratedSpeed || 1.0));
    this.currentPlaybackRate = nextRate;
    this.output.setRate(nextRate);

    if (genSpeedChanged && (this.status === 'playing' || this.status === 'loading')) {
      this.prefetchAhead(this.currentIndex, this.sessionId);
    }

    this.emitState();
  }

  cleanupCurrentAudio(opts = {}) {
    this.output.cleanup(opts);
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
