import { ext, arrayBufferToBase64 } from '../shared/browser-api.js';
import { MSG } from '../shared/constants.js';
import { encodeFloat32ToWavBlob, resolveKokoroDeviceAndDtype } from '../providers/kokoro-browser.js';

let tts = null;
let loadedKey = '';
let loadingPromise = null;
// ONNX Runtime Web throws "Session already started" if two generate() calls overlap
// on the same InferenceSession (e.g. Chunk 0 + prefetched Chunk 1). Serialize all calls.
let inferenceQueue = Promise.resolve();

function enqueueInference(task) {
  const next = inferenceQueue.then(task, task);
  inferenceQueue = next.catch(() => {});
  return next;
}

async function ensureModel({ modelId, dtype, device }) {
  const resolved = resolveKokoroDeviceAndDtype(device || 'auto', dtype || 'q8');
  const key = `${modelId}|${resolved.dtype}|${resolved.device}`;

  if (tts && loadedKey === key) return tts;

  if (!loadingPromise) {
    loadingPromise = (async () => {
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

      const loadWithDevice = async (dev, dt) => {
        return mod.KokoroTTS.from_pretrained(modelId, {
          dtype: dt,
          device: dev,
          progress_callback: (info) => {
            if (typeof info?.progress === 'number') {
              ext.runtime.sendMessage({
                type: MSG.KOKORO_PROGRESS,
                payload: {
                  status: info.status || 'downloading',
                  file: info.file || '',
                  progress: Math.round(info.progress),
                  device: `${dev}/${dt}`,
                },
              }).catch?.(() => {});
            }
          },
        });
      };

      try {
        tts = await loadWithDevice(resolved.device, resolved.dtype);
        loadedKey = key;
      } catch (err) {
        if (resolved.device === 'webgpu') {
          const fallbackDtype = dtype || 'q8';
          tts = await loadWithDevice('wasm', fallbackDtype);
          loadedKey = `${modelId}|${fallbackDtype}|wasm`;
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

ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  if (message.type === MSG.KOKORO_SYNTHESIZE) {
    enqueueInference(async () => {
      const { text, voice, speed, modelId, dtype, device } = message.payload;
      const instance = await ensureModel({
        modelId: modelId || 'onnx-community/Kokoro-82M-v1.0-ONNX',
        dtype: dtype || 'q8',
        device: device || 'auto',
      });

      const audio = await instance.generate(text, {
        voice: voice || 'af_heart',
        speed: Number(speed) || 1.0,
      });

      const blob =
        audio?.audio && audio.audio.length > 0
          ? encodeFloat32ToWavBlob(audio.audio, audio.sampling_rate || 24000)
          : audio.toBlob();

      const buffer = await blob.arrayBuffer();
      return {
        ok: true,
        audioBase64: arrayBufferToBase64(buffer),
        mimeType: 'audio/wav',
      };
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (message.type === MSG.KOKORO_UNLOAD) {
    enqueueInference(async () => {
      tts = null;
      loadedKey = '';
      return { ok: true };
    })
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
