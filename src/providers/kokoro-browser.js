import { ext, hasOffscreenApi, sendRuntimeMessage, arrayBufferToBase64 } from '../shared/browser-api.js';
import { MSG, KOKORO_VOICES } from '../shared/constants.js';

const OFFSCREEN_PATH = 'offscreen/offscreen.html';

let directTts = null;
let directConfigKey = '';
let directLoadingPromise = null;
// Serialize all Kokoro-82M ONNX inference calls so concurrent prefetches never
// collide with "Session already started" in either Firefox or Chromium offscreen mode.
let kokoroInferenceQueue = Promise.resolve();

export function enqueueKokoroInference(task) {
  const next = kokoroInferenceQueue.then(task, task);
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

/**
 * Direct in-context runner used on Firefox (where MV3 background pages support
 * WebAssembly, WebGPU, and dynamic module imports without needing chrome.offscreen).
 */
async function synthesizeDirectInContext(provider, preset, text, onProgress) {
  return withBackgroundKeepAlive(async () => {
    const bundlePresent = await checkVendorBundlePresent();
    if (!bundlePresent) {
      throw new Error(
        'In-browser Kokoro-82M runtime is not bundled yet. Run "python3 scripts/fetch-kokoro-runtime.py && python3 scripts/build.py" in the voxbridge-tts folder and reload the extension.'
      );
    }

    const modelId = preset.model || provider.modelId || 'onnx-community/Kokoro-82M-v1.0-ONNX';
    const { device, dtype } = resolveKokoroDeviceAndDtype(
      provider.device || 'auto',
      provider.dtype || 'q8'
    );
    const configKey = `${modelId}|${dtype}|${device}`;

    if (!directTts || directConfigKey !== configKey) {
      if (!directLoadingPromise) {
        directLoadingPromise = (async () => {
          const modUrl = ext.runtime.getURL('vendor/kokoro/kokoro.mjs');
          const mod = await import(modUrl);
          const wasmDir = ext.runtime.getURL('vendor/kokoro/');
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

          try {
            directTts = await loadInstance(device, dtype);
            directConfigKey = configKey;
          } catch (err) {
            if (device === 'webgpu') {
              // Fall back cleanly from WebGPU fp32 to WASM q8
              const fallbackDtype = provider.dtype || 'q8';
              directTts = await loadInstance('wasm', fallbackDtype);
              directConfigKey = `${modelId}|${fallbackDtype}|wasm`;
            } else {
              throw err;
            }
          }
          return directTts;
        })().finally(() => {
          directLoadingPromise = null;
        });
      }
      await directLoadingPromise;
    }

    const voice = preset.voice || 'af_heart';
    const speed = Number(preset.speed) || 1.0;
    const audio = await directTts.generate(text, { voice, speed });

    // Always encode clean standard 16-bit PCM WAV from Float32Array samples
    const blob =
      audio?.audio && audio.audio.length > 0
        ? encodeFloat32ToWavBlob(audio.audio, audio.sampling_rate || 24000)
        : audio.toBlob();
    const buffer = await blob.arrayBuffer();
    return { audioBase64: arrayBufferToBase64(buffer), mimeType: 'audio/wav' };
  });
}

export function encodeFloat32ToWavBlob(samples, sampleRate = 24000) {
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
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

  let offset = 44;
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

export async function synthesizeKokoroBrowser(provider, preset, text, onProgress) {
  const bundled = await checkVendorBundlePresent();
  if (!bundled) {
    throw new Error(
      'In-browser Kokoro-82M runtime is not bundled yet. Run "python3 scripts/fetch-kokoro-runtime.py && python3 scripts/build.py" in voxbridge-tts, then reload the extension.'
    );
  }

  if (hasOffscreenApi) {
    return enqueueKokoroInference(() =>
      withBackgroundKeepAlive(async () => {
        await ensureOffscreenDocument();
        const res = await sendRuntimeMessage({
          type: MSG.KOKORO_SYNTHESIZE,
          target: 'offscreen',
          payload: {
            text,
            voice: preset.voice || 'af_heart',
            speed: Number(preset.speed) || 1.0,
            modelId: preset.model || provider.modelId || 'onnx-community/Kokoro-82M-v1.0-ONNX',
            dtype: provider.dtype || 'q8',
            device: provider.device || 'auto',
          },
        });
        if (!res || !res.ok) {
          throw new Error(res?.error || 'Offscreen Kokoro synthesis failed.');
        }
        return { audioBase64: res.audioBase64, mimeType: res.mimeType || 'audio/wav' };
      })
    );
  }

  return enqueueKokoroInference(() => synthesizeDirectInContext(provider, preset, text, onProgress));
}
