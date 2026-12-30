/**
 * Shared Kokoro-82M WebGPU/WASM inference engine used by both:
 *   - Firefox MV3 direct background execution (src/providers/kokoro-browser.js)
 *   - Chromium MV3 offscreen document execution (src/offscreen/offscreen.js)
 *
 * Centralizes device/dtype precision rules, ONNX concurrency serialization,
 * monotonic per-client cancellation tokens, WebGPU validation/sample guards
 * with automatic WASM failover, model caching, and 16-bit PCM WAV encoding.
 */

import { ext, arrayBufferToBase64 } from '../shared/browser-api.js';
import {
  KOKORO_LEADING_SILENCE_MS,
  clampKokoroSpeed,
} from '../shared/constants.js';

export const DEFAULT_KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

const monitoredGpuDevices = new WeakSet();
const gpuErrorStateByDevice = new WeakMap();

/**
 * Creates a FIFO inference serializer with monotonic per-client token superseding.
 * Prevents ONNX Runtime Web "Session already started" overlap errors and skips
 * stale queued requests in 0ms.
 */
export function createKokoroQueue({ cancelledResult = { cancelled: true } } = {}) {
  let chain = Promise.resolve();
  const latestTokenByClient = new Map();

  function recordToken(clientId = 'default', token = null) {
    if (typeof token !== 'number' || !Number.isFinite(token)) return;
    const key = clientId || 'default';
    const prev = latestTokenByClient.get(key) ?? -Infinity;
    if (token > prev) {
      latestTokenByClient.set(key, token);
    }
  }

  function isSuperseded(clientId = 'default', token = null) {
    if (typeof token !== 'number' || !Number.isFinite(token)) return false;
    const key = clientId || 'default';
    const latest = latestTokenByClient.get(key);
    return typeof latest === 'number' && token < latest;
  }

  function cancel(clientId = 'default', minToken = null) {
    const key = clientId || 'default';
    const prev = latestTokenByClient.get(key) ?? 0;
    const nextToken =
      typeof minToken === 'number' && Number.isFinite(minToken)
        ? Math.max(prev, minToken)
        : prev + 1;
    latestTokenByClient.set(key, nextToken);
    return nextToken;
  }

  function enqueue(task, { clientId = 'default', token = null } = {}) {
    recordToken(clientId, token);
    const run = () => {
      if (isSuperseded(clientId, token)) {
        return { ...cancelledResult };
      }
      return task();
    };
    const next = chain.then(run, run);
    chain = next.catch(() => {});
    return next;
  }

  return {
    recordToken,
    isSuperseded,
    cancel,
    enqueue,
  };
}

export function resolveKokoroDeviceAndDtype(requestedDevice = 'auto', requestedDtype = 'q8') {
  const hasWebGpu = typeof navigator !== 'undefined' && Boolean(navigator.gpu);
  const device =
    requestedDevice === 'auto'
      ? (hasWebGpu ? 'webgpu' : 'wasm')
      : requestedDevice;

  // Critical ONNX Runtime WebGPU rule: Kokoro-82M produces garbled/distorted audio
  // with quantized (q8/q4/fp16) weights on WebGPU. WebGPU requires fp32; WASM uses q8 cleanly.
  const dtype = device === 'webgpu' ? 'fp32' : (requestedDtype || 'q8');
  return { device, dtype };
}

export function monitorWebGpuDevice(gpuDevice) {
  if (!gpuDevice || typeof gpuDevice !== 'object') return null;
  let state = gpuErrorStateByDevice.get(gpuDevice);
  if (!state) {
    state = { count: 0, lastError: '' };
    gpuErrorStateByDevice.set(gpuDevice, state);
  }
  if (!monitoredGpuDevices.has(gpuDevice) && typeof gpuDevice.addEventListener === 'function') {
    monitoredGpuDevices.add(gpuDevice);
    try {
      gpuDevice.addEventListener('uncapturederror', (event) => {
        state.count += 1;
        state.lastError = String(event?.error?.message || event?.error || 'Uncaptured WebGPU error');
      });
    } catch {
      // Ignore unsupported event targets
    }
  }
  return state;
}

export function inspectKokoroAudioSamples(samples) {
  if (!samples || typeof samples.length !== 'number' || samples.length === 0) {
    return { ok: false, reason: 'empty audio buffer' };
  }
  const len = samples.length;
  let nonFinite = 0;
  let extreme = 0;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      nonFinite += 1;
      continue;
    }
    const av = Math.abs(v);
    if (av > 10) extreme += 1;
    if (av > peak) peak = av;
  }
  if (nonFinite >= 8 || nonFinite / len > 0.001) {
    return { ok: false, reason: `corrupted non-finite samples (${nonFinite}/${len})`, peak, nonFinite, extreme };
  }
  if (extreme / len > 0.01) {
    return { ok: false, reason: `corrupted extreme amplitude (${extreme}/${len})`, peak, nonFinite, extreme };
  }
  if (peak < 1e-5) {
    return { ok: false, reason: 'silent audio output', peak, nonFinite, extreme };
  }
  return { ok: true, peak, nonFinite, extreme };
}

export async function runKokoroGenerateWithGuard({
  instance,
  activeDevice,
  gpuDevice = null,
  text,
  voice,
  speed,
  onFallbackToWasm = null,
}) {
  const useWebGpuGuard = activeDevice === 'webgpu';
  const errorState = useWebGpuGuard ? monitorWebGpuDevice(gpuDevice) : null;
  const startErrorCount = errorState ? errorState.count : 0;
  const canScope =
    useWebGpuGuard &&
    gpuDevice &&
    typeof gpuDevice.pushErrorScope === 'function' &&
    typeof gpuDevice.popErrorScope === 'function';

  let audio = null;
  let failureReason = '';
  let scopePushed = false;
  let scopedError = null;
  let genError = null;

  try {
    if (canScope) {
      gpuDevice.pushErrorScope('validation');
      scopePushed = true;
    }
    audio = await instance.generate(text, { voice, speed });
  } catch (err) {
    genError = err;
  } finally {
    if (scopePushed) {
      try {
        scopedError = await gpuDevice.popErrorScope();
      } catch {
        // Never leak or crash while popping the validation scope
      }
    }
  }

  if (genError) {
    failureReason = genError?.message || String(genError);
  } else if (scopedError) {
    failureReason = String(scopedError?.message || scopedError || 'WebGPU validation error');
  } else if (errorState && errorState.count > startErrorCount) {
    failureReason = errorState.lastError || 'WebGPU uncaptured validation error';
  } else if (audio?.audio || typeof audio?.toBlob !== 'function') {
    const sampleCheck = inspectKokoroAudioSamples(audio?.audio);
    if (!sampleCheck.ok) {
      failureReason = sampleCheck.reason;
    }
  }

  if (!failureReason) {
    return { audio, fellBackToWasm: false, notice: '' };
  }

  if (useWebGpuGuard && typeof onFallbackToWasm === 'function') {
    const wasmInstance = await onFallbackToWasm(failureReason);
    const wasmAudio = await wasmInstance.generate(text, { voice, speed });
    if (wasmAudio?.audio || typeof wasmAudio?.toBlob !== 'function') {
      const wasmCheck = inspectKokoroAudioSamples(wasmAudio?.audio);
      if (!wasmCheck.ok) {
        throw new Error(`Kokoro-82M WASM fallback produced invalid audio (${wasmCheck.reason}).`);
      }
    }
    return {
      audio: wasmAudio,
      fellBackToWasm: true,
      notice: `Kokoro-82M hit a WebGPU error (${failureReason}) and automatically switched to WASM.`,
    };
  }

  if (genError) throw genError;
  throw new Error(`Kokoro-82M generated invalid audio (${failureReason}).`);
}

export function encodeFloat32ToWavBlob(samples, sampleRate = 24000, leadingSilenceMs = 0) {
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const padSamples =
    leadingSilenceMs > 0 ? Math.max(0, Math.round((sampleRate * leadingSilenceMs) / 1000)) : 0;
  const totalSamples = padSamples + samples.length;
  const dataSize = totalSamples * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  // Leading silence samples are already zero-initialized in the ArrayBuffer.
  let offset = 44 + padSamples * bytesPerSample;
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i];
    const s = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export async function encodeKokoroAudioToBase64Wav(audio, leadingSilenceMs = KOKORO_LEADING_SILENCE_MS) {
  const blob =
    audio?.audio && audio.audio.length > 0
      ? encodeFloat32ToWavBlob(audio.audio, audio.sampling_rate || 24000, leadingSilenceMs)
      : audio.toBlob();
  const buffer = await blob.arrayBuffer();
  return arrayBufferToBase64(buffer);
}

/**
 * Manages a cached Kokoro-82M ONNX model session with WebGPU->WASM load fallback
 * and mid-session WebGPU validation/sample failover.
 */
export function createKokoroSession() {
  let tts = null;
  let configKey = '';
  let activeDevice = '';
  let kokoroMod = null;
  let loadingPromise = null;
  let activeOnProgress = null;

  async function ensureModel({
    modelId = DEFAULT_KOKORO_MODEL_ID,
    requestedDevice = 'auto',
    requestedDtype = 'q8',
    onProgress = null,
    importModule = null,
    forceWasm = false,
  } = {}) {
    const resolvedModelId = modelId || DEFAULT_KOKORO_MODEL_ID;
    const resolvedDtypePref = requestedDtype || 'q8';
    const { device, dtype } = resolveKokoroDeviceAndDtype(requestedDevice || 'auto', resolvedDtypePref);
    const key = `${resolvedModelId}|${dtype}|${device}`;
    const fallbackKey = `${resolvedModelId}|${resolvedDtypePref}|wasm`;

    if (typeof onProgress === 'function') {
      activeOnProgress = onProgress;
    }

    if (tts && !forceWasm && (configKey === key || configKey === fallbackKey)) {
      return tts;
    }
    if (tts && forceWasm && activeDevice === 'wasm' && (configKey === key || configKey === fallbackKey)) {
      return tts;
    }

    if (!loadingPromise) {
      loadingPromise = (async () => {
        const mod =
          typeof importModule === 'function'
            ? await importModule()
            : await import(ext.runtime.getURL('vendor/kokoro/kokoro.mjs'));
        kokoroMod = mod;
        const wasmDir =
          typeof ext?.runtime?.getURL === 'function' ? ext.runtime.getURL('vendor/kokoro/') : '';
        if (mod.env?.backends?.onnx?.wasm) {
          mod.env.backends.onnx.wasm.wasmPaths = wasmDir;
          if (!globalThis.crossOriginIsolated) {
            mod.env.backends.onnx.wasm.numThreads = 1;
          }
        } else if (mod.env) {
          mod.env.wasmPaths = wasmDir;
        }

        const loadInstance = (dev, dt) =>
          mod.KokoroTTS.from_pretrained(resolvedModelId, {
            dtype: dt,
            device: dev,
            progress_callback: (info) => {
              if (activeOnProgress && typeof info?.progress === 'number') {
                activeOnProgress({
                  status: info.status || 'downloading',
                  file: info.file || '',
                  progress: Math.round(info.progress),
                  device: `${dev}/${dt}`,
                });
              }
            },
          });

        const targetDevice = forceWasm ? 'wasm' : device;
        const targetDtype = forceWasm ? resolvedDtypePref : dtype;

        try {
          tts = await loadInstance(targetDevice, targetDtype);
          activeDevice = targetDevice;
          configKey = key;
        } catch (err) {
          if (targetDevice === 'webgpu') {
            // Fall back cleanly from WebGPU fp32 to WASM q8 and store under the requested key
            // so subsequent chunks reuse the loaded WASM session instead of reloading every chunk.
            tts = await loadInstance('wasm', resolvedDtypePref);
            activeDevice = 'wasm';
            configKey = key;
          } else {
            throw err;
          }
        }
        return tts;
      })().finally(() => {
        loadingPromise = null;
      });
    }

    return loadingPromise;
  }

  async function synthesize({
    modelId = DEFAULT_KOKORO_MODEL_ID,
    requestedDevice = 'auto',
    requestedDtype = 'q8',
    voice = 'af_heart',
    speed = 1.0,
    text = '',
    onProgress = null,
    importModule = null,
    isCancelled = null,
  } = {}) {
    if (isCancelled?.()) {
      return { cancelled: true };
    }

    const instance = await ensureModel({
      modelId,
      requestedDevice,
      requestedDtype,
      onProgress,
      importModule,
    });

    if (isCancelled?.()) {
      return { cancelled: true };
    }

    const genSpeed = clampKokoroSpeed(speed);
    const { audio, notice } = await runKokoroGenerateWithGuard({
      instance,
      activeDevice,
      gpuDevice: kokoroMod?.env?.backends?.onnx?.webgpu?.device || null,
      text,
      voice: voice || 'af_heart',
      speed: genSpeed,
      onFallbackToWasm: () =>
        ensureModel({
          modelId,
          requestedDevice,
          requestedDtype,
          onProgress,
          importModule,
          forceWasm: true,
        }),
    });

    const audioBase64 = await encodeKokoroAudioToBase64Wav(audio, KOKORO_LEADING_SILENCE_MS);
    return {
      audioBase64,
      mimeType: 'audio/wav',
      generatedSpeed: genSpeed,
      ...(notice ? { notice } : {}),
    };
  }

  function unload() {
    tts = null;
    configKey = '';
    activeDevice = '';
    kokoroMod = null;
    loadingPromise = null;
    activeOnProgress = null;
  }

  function getState() {
    return {
      loaded: Boolean(tts),
      configKey,
      activeDevice,
    };
  }

  return {
    ensureModel,
    synthesize,
    unload,
    getState,
  };
}
