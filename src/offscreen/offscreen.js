import { ext, arrayBufferToBase64 } from '../shared/browser-api.js';
import {
  MSG,
  KOKORO_LEADING_SILENCE_MS,
  clampKokoroSpeed,
} from '../shared/constants.js';
import {
  encodeFloat32ToWavBlob,
  resolveKokoroDeviceAndDtype,
  runKokoroGenerateWithGuard,
} from '../providers/kokoro-browser.js';

let tts = null;
let loadedKey = '';
let activeDevice = '';
let loadedMod = null;
let loadingPromise = null;
// ONNX Runtime Web throws "Session already started" if two generate() calls overlap
// on the same InferenceSession (e.g. Chunk 0 + prefetched Chunk 1). Serialize all calls.
let inferenceQueue = Promise.resolve();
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

function enqueueInference(task, { clientId = 'default', token = null } = {}) {
  recordToken(clientId, token);
  const run = () => {
    if (isSuperseded(clientId, token)) {
      return { ok: true, cancelled: true };
    }
    return task();
  };
  const next = inferenceQueue.then(run, run);
  inferenceQueue = next.catch(() => {});
  return next;
}

let activeProgressTabId = null;

async function ensureModel({ modelId, dtype, device, tabId = null, forceWasm = false }) {
  const resolved = resolveKokoroDeviceAndDtype(device || 'auto', dtype || 'q8');
  const key = `${modelId}|${resolved.dtype}|${resolved.device}`;
  const fallbackKey = `${modelId}|${dtype || 'q8'}|wasm`;

  if (tts && !forceWasm && (loadedKey === key || loadedKey === fallbackKey)) return tts;
  if (tts && forceWasm && activeDevice === 'wasm' && (loadedKey === key || loadedKey === fallbackKey)) {
    return tts;
  }

  if (typeof tabId === 'number') {
    activeProgressTabId = tabId;
  }

  if (!loadingPromise) {
    loadingPromise = (async () => {
      const modUrl = ext.runtime.getURL('vendor/kokoro/kokoro.mjs');
      const mod = await import(modUrl);
      loadedMod = mod;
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
                targetTabId: activeProgressTabId,
                payload: {
                  status: info.status || 'downloading',
                  file: info.file || '',
                  progress: Math.round(info.progress),
                  device: `${dev}/${dt}`,
                  tabId: activeProgressTabId,
                },
              }).catch?.(() => {});
            }
          },
        });
      };

      const targetDevice = forceWasm ? 'wasm' : resolved.device;
      const targetDtype = forceWasm ? (dtype || 'q8') : resolved.dtype;

      try {
        tts = await loadWithDevice(targetDevice, targetDtype);
        activeDevice = targetDevice;
        loadedKey = key;
      } catch (err) {
        if (targetDevice === 'webgpu') {
          const fallbackDtype = dtype || 'q8';
          tts = await loadWithDevice('wasm', fallbackDtype);
          activeDevice = 'wasm';
          // Store requested key so subsequent chunks reuse the fallback WASM session
          // instead of retrying WebGPU and reloading the model on every sentence.
          loadedKey = key;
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

  if (message.type === MSG.KOKORO_CANCEL) {
    const { clientId = 'default', token = null } = message.payload || {};
    const key = clientId || 'default';
    const prev = latestTokenByClient.get(key) ?? 0;
    const nextToken =
      typeof token === 'number' && Number.isFinite(token) ? Math.max(prev, token) : prev + 1;
    latestTokenByClient.set(key, nextToken);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === MSG.KOKORO_SYNTHESIZE) {
    const {
      text,
      voice,
      speed,
      modelId,
      dtype,
      device,
      clientId = 'default',
      token = null,
      tabId = null,
    } = message.payload || {};
    enqueueInference(
      async () => {
        if (isSuperseded(clientId, token)) {
          return { ok: true, cancelled: true };
        }
        const modelOpts = {
          modelId: modelId || 'onnx-community/Kokoro-82M-v1.0-ONNX',
          dtype: dtype || 'q8',
          device: device || 'auto',
          tabId,
        };
        const instance = await ensureModel(modelOpts);
        if (isSuperseded(clientId, token)) {
          return { ok: true, cancelled: true };
        }

        const genSpeed = clampKokoroSpeed(speed);
        const { audio, notice } = await runKokoroGenerateWithGuard({
          instance,
          activeDevice,
          gpuDevice: loadedMod?.env?.backends?.onnx?.webgpu?.device || null,
          text,
          voice: voice || 'af_heart',
          speed: genSpeed,
          onFallbackToWasm: () => ensureModel({ ...modelOpts, forceWasm: true }),
        });

        const blob =
          audio?.audio && audio.audio.length > 0
            ? encodeFloat32ToWavBlob(audio.audio, audio.sampling_rate || 24000, KOKORO_LEADING_SILENCE_MS)
            : audio.toBlob();

        const buffer = await blob.arrayBuffer();
        return {
          ok: true,
          audioBase64: arrayBufferToBase64(buffer),
          mimeType: 'audio/wav',
          generatedSpeed: genSpeed,
          ...(notice ? { notice } : {}),
        };
      },
      { clientId, token }
    )
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (message.type === MSG.KOKORO_UNLOAD) {
    enqueueInference(async () => {
      tts = null;
      loadedKey = '';
      activeDevice = '';
      loadedMod = null;
      return { ok: true };
    })
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
