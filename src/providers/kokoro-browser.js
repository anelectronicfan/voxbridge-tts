import { ext, hasOffscreenApi, sendRuntimeMessage, arrayBufferToBase64 } from '../shared/browser-api.js';
import {
  MSG,
  KOKORO_VOICES,
  KOKORO_LEADING_SILENCE_MS,
  clampKokoroSpeed,
} from '../shared/constants.js';

const OFFSCREEN_PATH = 'offscreen/offscreen.html';

let directTts = null;
let directConfigKey = '';
let directActiveDevice = '';
let directKokoroMod = null;
let directLoadingPromise = null;
const monitoredGpuDevices = new WeakSet();
const gpuErrorStateByDevice = new WeakMap();
// Serialize all Kokoro-82M ONNX inference calls so concurrent prefetches never
// collide with "Session already started" in either Firefox or Chromium offscreen mode.
let kokoroInferenceQueue = Promise.resolve();
// Track highest monotonic session/request token per client so superseded jobs
// return { cancelled: true } in 0ms without running ONNX inference.
const latestKokoroTokenByClient = new Map();

function recordKokoroToken(clientId = 'default', token = null) {
  if (typeof token !== 'number' || !Number.isFinite(token)) return;
  const key = clientId || 'default';
  const prev = latestKokoroTokenByClient.get(key) ?? -Infinity;
  if (token > prev) {
    latestKokoroTokenByClient.set(key, token);
  }
}

export function isKokoroTokenSuperseded(clientId = 'default', token = null) {
  if (typeof token !== 'number' || !Number.isFinite(token)) return false;
  const key = clientId || 'default';
  const latest = latestKokoroTokenByClient.get(key);
  return typeof latest === 'number' && token < latest;
}

export function cancelKokoroRequests(clientId = 'default', minToken = null) {
  const key = clientId || 'default';
  const prev = latestKokoroTokenByClient.get(key) ?? 0;
  const nextToken =
    typeof minToken === 'number' && Number.isFinite(minToken)
      ? Math.max(prev, minToken)
      : prev + 1;
  latestKokoroTokenByClient.set(key, nextToken);

  if (hasOffscreenApi) {
    sendRuntimeMessage({
      type: MSG.KOKORO_CANCEL,
      target: 'offscreen',
      payload: { clientId: key, token: nextToken },
    }).catch(() => {});
  }
  return nextToken;
}

export function enqueueKokoroInference(task, { clientId = 'default', token = null } = {}) {
  recordKokoroToken(clientId, token);
  const run = () => {
    if (isKokoroTokenSuperseded(clientId, token)) {
      return { cancelled: true };
    }
    return task();
  };
  const next = kokoroInferenceQueue.then(run, run);
  kokoroInferenceQueue = next.catch(() => {});
  return next;
}

/**
 * Keeps Firefox MV3 event pages alive while downloading/compiling or running
 * ONNX inference (Firefox otherwise terminates idle event pages after 30s).
 */
async function withBackgroundKeepAlive(fn) {
  const timer = setInterval(() => {
    try {
      ext.runtime?.getPlatformInfo?.(() => {
        void ext.runtime?.lastError;
      });
    } catch {
      // Ignore
    }
  }, 12000);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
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

async function ensureOffscreenDocument() {
  if (!hasOffscreenApi) return false;
  try {
    if (ext.runtime.getContexts) {
      const contexts = await ext.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [ext.runtime.getURL(OFFSCREEN_PATH)],
      });
      if (contexts && contexts.length > 0) return true;
    }
  } catch {
    // Fall through to createDocument
  }
  try {
    await ext.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['BLOBS', 'AUDIO_PLAYBACK'],
      justification: 'Run local in-browser Kokoro-82M WebGPU/WASM text-to-speech inference.',
    });
  } catch (err) {
    if (!String(err?.message || '').includes('single offscreen')) {
      throw err;
    }
  }
  return true;
}

async function checkVendorBundlePresent() {
  try {
    const markerUrl = ext.runtime.getURL('vendor/kokoro/ready.json');
    const markerRes = await fetch(markerUrl);
    if (!markerRes.ok) return false;
    const marker = await markerRes.json();
    if (!marker || !marker.ready) return false;

    const url = ext.runtime.getURL('vendor/kokoro/kokoro.mjs');
    const res = await fetch(url);
    if (!res.ok) return false;
    const text = await res.text();
    return text.length > 200;
  } catch {
    return false;
  }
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

export async function ensureDirectKokoroModel({
  modelId = 'onnx-community/Kokoro-82M-v1.0-ONNX',
  requestedDevice = 'auto',
  requestedDtype = 'q8',
  onProgress = null,
  importModule = null,
  forceWasm = false,
} = {}) {
  const { device, dtype } = resolveKokoroDeviceAndDtype(requestedDevice, requestedDtype);
  const configKey = `${modelId}|${dtype}|${device}`;
  const fallbackKey = `${modelId}|${requestedDtype || 'q8'}|wasm`;

  if (
    directTts &&
    !forceWasm &&
    (directConfigKey === configKey || directConfigKey === fallbackKey)
  ) {
    return directTts;
  }

  if (directTts && forceWasm && directActiveDevice === 'wasm' && (directConfigKey === configKey || directConfigKey === fallbackKey)) {
    return directTts;
  }

  if (!directLoadingPromise) {
    directLoadingPromise = (async () => {
      const mod =
        typeof importModule === 'function'
          ? await importModule()
          : await import(ext.runtime.getURL('vendor/kokoro/kokoro.mjs'));
      directKokoroMod = mod;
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
        mod.KokoroTTS.from_pretrained(modelId, {
          dtype: dt,
          device: dev,
          progress_callback: (info) => {
            if (onProgress && typeof info?.progress === 'number') {
              onProgress({
                status: info.status || 'downloading',
                file: info.file || '',
                progress: Math.round(info.progress),
                device: `${dev}/${dt}`,
              });
            }
          },
        });

      const targetDevice = forceWasm ? 'wasm' : device;
      const targetDtype = forceWasm ? (requestedDtype || 'q8') : dtype;

      try {
        directTts = await loadInstance(targetDevice, targetDtype);
        directActiveDevice = targetDevice;
        directConfigKey = configKey;
      } catch (err) {
        if (targetDevice === 'webgpu') {
          // Fall back cleanly from WebGPU fp32 to WASM q8 and remember the requested key
          // so subsequent chunks reuse the loaded WASM session instead of reloading every chunk.
          const fallbackDtype = requestedDtype || 'q8';
          directTts = await loadInstance('wasm', fallbackDtype);
          directActiveDevice = 'wasm';
          directConfigKey = configKey;
        } else {
          throw err;
        }
      }
      return directTts;
    })().finally(() => {
      directLoadingPromise = null;
    });
  }

  return directLoadingPromise;
}

export function resetDirectKokoroModelForTest() {
  directTts = null;
  directConfigKey = '';
  directActiveDevice = '';
  directKokoroMod = null;
  directLoadingPromise = null;
}

/**
 * Direct in-context runner used on Firefox (where MV3 background pages support
 * WebAssembly, WebGPU, and dynamic module imports without needing chrome.offscreen).
 */
async function synthesizeDirectInContext(
  provider,
  preset,
  text,
  onProgress,
  { clientId = 'default', token = null } = {}
) {
  if (isKokoroTokenSuperseded(clientId, token)) {
    return { cancelled: true };
  }

  return withBackgroundKeepAlive(async () => {
    const bundlePresent = await checkVendorBundlePresent();
    if (!bundlePresent) {
      throw new Error(
        'In-browser Kokoro-82M runtime is not bundled yet. Run "python3 scripts/fetch-kokoro-runtime.py && python3 scripts/build.py" in the voxbridge-tts folder and reload the extension.'
      );
    }
    if (isKokoroTokenSuperseded(clientId, token)) {
      return { cancelled: true };
    }

    const modelId = preset.model || provider.modelId || 'onnx-community/Kokoro-82M-v1.0-ONNX';
    const requestedDevice = provider.device || 'auto';
    const requestedDtype = provider.dtype || 'q8';
    const instance = await ensureDirectKokoroModel({
      modelId,
      requestedDevice,
      requestedDtype,
      onProgress,
    });

    if (isKokoroTokenSuperseded(clientId, token)) {
      return { cancelled: true };
    }

    const voice = preset.voice || 'af_heart';
    const genSpeed = clampKokoroSpeed(preset.speed);
    const { audio, notice } = await runKokoroGenerateWithGuard({
      instance,
      activeDevice: directActiveDevice,
      gpuDevice: directKokoroMod?.env?.backends?.onnx?.webgpu?.device || null,
      text,
      voice,
      speed: genSpeed,
      onFallbackToWasm: () =>
        ensureDirectKokoroModel({
          modelId,
          requestedDevice,
          requestedDtype,
          onProgress,
          forceWasm: true,
        }),
    });

    // Always encode clean standard 16-bit PCM WAV with a tiny leading silence pad
    // so audio hardware wake-up never clips chunk onsets.
    const blob =
      audio?.audio && audio.audio.length > 0
        ? encodeFloat32ToWavBlob(audio.audio, audio.sampling_rate || 24000, KOKORO_LEADING_SILENCE_MS)
        : audio.toBlob();
    const buffer = await blob.arrayBuffer();
    return {
      audioBase64: arrayBufferToBase64(buffer),
      mimeType: 'audio/wav',
      generatedSpeed: genSpeed,
      ...(notice ? { notice } : {}),
    };
  });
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

export async function testKokoroBrowser(provider) {
  const bundled = await checkVendorBundlePresent();
  if (!bundled) {
    return {
      ok: false,
      message:
        'Kokoro-82M runtime files are not bundled yet. Run "python3 scripts/fetch-kokoro-runtime.py && python3 scripts/build.py" to enable offline in-browser AI TTS.',
    };
  }
  const { device, dtype } = resolveKokoroDeviceAndDtype(
    provider.device || 'auto',
    provider.dtype || 'q8'
  );
  return {
    ok: true,
    message: `Kokoro-82M runtime ready (${device.toUpperCase()} · ${dtype}; downloads & caches on first use).`,
  };
}

export function listKokoroBrowserVoices() {
  return KOKORO_VOICES;
}

export async function synthesizeKokoroBrowser(
  provider,
  preset,
  text,
  onProgress,
  { clientId = 'default', token = null, tabId = null } = {}
) {
  recordKokoroToken(clientId, token);
  const bundled = await checkVendorBundlePresent();
  if (!bundled) {
    throw new Error(
      'In-browser Kokoro-82M runtime is not bundled yet. Run "python3 scripts/fetch-kokoro-runtime.py && python3 scripts/build.py" in voxbridge-tts, then reload the extension.'
    );
  }
  if (isKokoroTokenSuperseded(clientId, token)) {
    return { cancelled: true };
  }

  if (hasOffscreenApi) {
    const genSpeed = clampKokoroSpeed(preset.speed);
    return enqueueKokoroInference(
      () =>
        withBackgroundKeepAlive(async () => {
          if (isKokoroTokenSuperseded(clientId, token)) {
            return { cancelled: true };
          }
          await ensureOffscreenDocument();
          if (isKokoroTokenSuperseded(clientId, token)) {
            return { cancelled: true };
          }
          const res = await sendRuntimeMessage({
            type: MSG.KOKORO_SYNTHESIZE,
            target: 'offscreen',
            payload: {
              text,
              voice: preset.voice || 'af_heart',
              speed: genSpeed,
              modelId: preset.model || provider.modelId || 'onnx-community/Kokoro-82M-v1.0-ONNX',
              dtype: provider.dtype || 'q8',
              device: provider.device || 'auto',
              clientId,
              token,
              tabId,
            },
          });
          if (res?.cancelled) {
            return { cancelled: true };
          }
          if (!res || !res.ok) {
            throw new Error(res?.error || 'Offscreen Kokoro synthesis failed.');
          }
          return {
            audioBase64: res.audioBase64,
            mimeType: res.mimeType || 'audio/wav',
            generatedSpeed: Number(res.generatedSpeed) || genSpeed,
            ...(res.notice ? { notice: res.notice } : {}),
          };
        }),
      { clientId, token }
    );
  }

  return enqueueKokoroInference(
    () => synthesizeDirectInContext(provider, preset, text, onProgress, { clientId, token }),
    { clientId, token }
  );
}
