/**
 * Low-level audio output backends for AudioQueue: CSP-safe HTMLAudio (blob URL)
 * with Web Audio fallback, plus Web Speech utterance tracking. Owns every live
 * playback handle so pause/resume/rate/cleanup stay in one place.
 *
 * Session gating is delegated to the owning queue via two predicates:
 *   isCurrent(sid) — sid is still the active session
 *   isPlaying(sid) — sid is active AND the queue status is 'playing'
 */

import { clampPlaybackRate } from './playback-config.js';

const NOVELTY_VOICE_PATTERN =
  /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)$/i;
const NATURAL_VOICE_PATTERN =
  /^(Samantha|Daniel|Alex|Karen|Moira|Tessa|Serena|Ava|Allison|Google US English)$/i;

export function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Picks the preset's named voice, otherwise a natural English voice — avoiding
 * macOS novelty voices (Albert, Bad News, Zarvox, …) that Firefox may list first.
 */
export function pickWebSpeechVoice(voices, preferredVoice = '') {
  const list = Array.isArray(voices) ? voices : Array.from(voices || []);
  let chosen = null;
  if (preferredVoice) {
    chosen = list.find((v) => v.name === preferredVoice || v.voiceURI === preferredVoice) || null;
  }
  if (!chosen && list.length > 0) {
    chosen =
      list.find((v) => NATURAL_VOICE_PATTERN.test(v.name)) ||
      list.find((v) => /^en/i.test(v.lang) && !NOVELTY_VOICE_PATTERN.test(v.name) && v.default) ||
      list.find((v) => /^en/i.test(v.lang) && !NOVELTY_VOICE_PATTERN.test(v.name)) ||
      null;
  }
  return chosen;
}

function getSpeechSynthesis() {
  return typeof window !== 'undefined' ? window.speechSynthesis : undefined;
}

export class AudioOutput {
  constructor({ isCurrent = () => true, isPlaying = () => true } = {}) {
    this.isCurrent = isCurrent;
    this.isPlaying = isPlaying;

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
  }

  async playEncoded(base64, mimeType, sid, playbackRate = 1.0) {
    const bytes = base64ToUint8Array(base64);
    try {
      await this.playViaHtmlAudio(bytes, mimeType, sid, playbackRate);
    } catch {
      if (!this.isPlaying(sid)) return;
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
      audio.playbackRate = clampPlaybackRate(playbackRate);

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
          if (!this.isCurrent(sid)) done(resolve);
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
    if (!this.isPlaying(sid)) return;

    this.webAudioBuffer = decoded;
    this.webAudioPausedOffset = 0;

    return this.startWebAudioFromOffset(0, sid, playbackRate);
  }

  startWebAudioFromOffset(offset, sid, playbackRate = 1.0) {
    return new Promise((resolve) => {
      if (!this.audioCtx || !this.webAudioBuffer || !this.isCurrent(sid)) {
        resolve();
        return;
      }
      const source = this.audioCtx.createBufferSource();
      source.buffer = this.webAudioBuffer;
      const effectiveRate = clampPlaybackRate(playbackRate);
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
          if (this.isPlaying(sid)) {
            this.webAudioBuffer = null;
            this.webAudioPausedOffset = 0;
            resolve();
          }
        }
      };

      source.start(0, offset);
    });
  }

  /** Cancel queued/active speech only when needed (macOS Firefox artifacts on idle cancel()). */
  cancelSpeechIfBusy() {
    const synth = getSpeechSynthesis();
    if (synth && (synth.speaking || synth.pending)) {
      synth.cancel();
    }
  }

  speak(utterance) {
    this.webSpeechUtterance = utterance;
    getSpeechSynthesis()?.speak(utterance);
  }

  releaseUtterance(utterance) {
    if (this.webSpeechUtterance === utterance) {
      this.webSpeechUtterance = null;
    }
  }

  /** @returns {'html' | 'webaudio' | 'speech' | null} which backend was paused */
  pause() {
    if (this.audioEl) {
      this.audioEl.pause();
      return 'html';
    }
    if (this.webAudioSource && this.audioCtx) {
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
      return 'webaudio';
    }
    const synth = getSpeechSynthesis();
    if (this.webSpeechUtterance && synth) {
      synth.pause();
      return 'speech';
    }
    return null;
  }

  /**
   * Resumes whichever backend was paused.
   * @returns {boolean} false when nothing resumable exists (caller should replay the chunk)
   */
  resume(sid, playbackRate, { onWebAudioEnded } = {}) {
    if (this.audioEl) {
      const p = this.audioEl.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return true;
    }
    if (this.webAudioBuffer && this.audioCtx) {
      this.startWebAudioFromOffset(this.webAudioPausedOffset, sid, playbackRate).then(() => {
        onWebAudioEnded?.();
      });
      return true;
    }
    const synth = getSpeechSynthesis();
    if (this.webSpeechUtterance && synth) {
      synth.resume();
      return true;
    }
    return false;
  }

  setRate(rate) {
    if (this.audioEl) {
      this.audioEl.preservesPitch = true;
      if ('mozPreservesPitch' in this.audioEl) this.audioEl.mozPreservesPitch = true;
      if ('webkitPreservesPitch' in this.audioEl) this.audioEl.webkitPreservesPitch = true;
      this.audioEl.playbackRate = rate;
    }
    if (this.webAudioSource?.playbackRate) {
      this.webAudioSource.playbackRate.value = rate;
    }
  }

  cleanup({ skipSpeechCancel = false } = {}) {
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
          getSpeechSynthesis()?.cancel();
        } catch {
          // Ignore
        }
      }
    }
  }
}
