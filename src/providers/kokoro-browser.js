import { ext, hasOffscreenApi, sendRuntimeMessage } from '../shared/browser-api.js';
import {
  MSG,
  KOKORO_VOICES,
  clampKokoroSpeed,
} from '../shared/constants.js';
import {
  DEFAULT_KOKORO_MODEL_ID,
  createKokoroQueue,
  createKokoroSession,
  resolveKokoroDeviceAndDtype,
} from './kokoro-engine.js';

const OFFSCREEN_PATH = 'offscreen/offscreen.html';

const kokoroQueue = createKokoroQueue();
const directSession = createKokoroSession();

export function isKokoroTokenSuperseded(clientId = 'default', token = null) {
  return kokoroQueue.isSuperseded(clientId, token);
}

export function cancelKokoroRequests(clientId = 'default', minToken = null) {
  const key = clientId || 'default';
  const nextToken = kokoroQueue.cancel(key, minToken);

  if (hasOffscreenApi) {
    sendRuntimeMessage({
      type: MSG.KOKORO_CANCEL,
      target: 'offscreen',
      payload: { clientId: key, token: nextToken },
    }).catch(() => {});
  }
  return nextToken;
}

export function enqueueKokoroInference(task, opts = {}) {
  return kokoroQueue.enqueue(task, opts);
}

export function ensureDirectKokoroModel(opts = {}) {
  return directSession.ensureModel(opts);
}

export function resetDirectKokoroModelForTest() {
  directSession.unload();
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
    return directSession.synthesize({
      modelId: preset.model || provider.modelId || DEFAULT_KOKORO_MODEL_ID,
      requestedDevice: provider.device || 'auto',
      requestedDtype: provider.dtype || 'q8',
      voice: preset.voice || 'af_heart',
      speed: preset.speed,
      text,
      onProgress,
      isCancelled: () => isKokoroTokenSuperseded(clientId, token),
    });
  });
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
  kokoroQueue.recordToken(clientId, token);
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
              modelId: preset.model || provider.modelId || DEFAULT_KOKORO_MODEL_ID,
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
