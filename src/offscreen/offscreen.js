import { ext } from '../shared/browser-api.js';
import { MSG } from '../shared/constants.js';
import {
  DEFAULT_KOKORO_MODEL_ID,
  createKokoroQueue,
  createKokoroSession,
} from '../providers/kokoro-engine.js';

export function createOffscreenMessageHandler({
  runtime = ext?.runtime,
  importModule = null,
} = {}) {
  const offscreenQueue = createKokoroQueue({
    cancelledResult: { ok: true, cancelled: true },
  });
  const offscreenSession = createKokoroSession();
  let activeProgressTabId = null;

  return (message, _sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') return false;

    if (message.type === MSG.KOKORO_CANCEL) {
      const { clientId = 'default', token = null } = message.payload || {};
      offscreenQueue.cancel(clientId, token);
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

      offscreenQueue
        .enqueue(
          async () => {
            if (typeof tabId === 'number') {
              activeProgressTabId = tabId;
            }
            const res = await offscreenSession.synthesize({
              modelId: modelId || DEFAULT_KOKORO_MODEL_ID,
              requestedDevice: device || 'auto',
              requestedDtype: dtype || 'q8',
              voice: voice || 'af_heart',
              speed,
              text,
              importModule,
              isCancelled: () => offscreenQueue.isSuperseded(clientId, token),
              onProgress: (info) => {
                runtime
                  ?.sendMessage?.({
                    type: MSG.KOKORO_PROGRESS,
                    targetTabId: activeProgressTabId,
                    payload: {
                      ...info,
                      tabId: activeProgressTabId,
                    },
                  })
                  ?.catch?.(() => {});
              },
            });
            if (res?.cancelled) {
              return { ok: true, cancelled: true };
            }
            return {
              ok: true,
              ...res,
            };
          },
          { clientId, token }
        )
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;
    }

    if (message.type === MSG.KOKORO_UNLOAD) {
      offscreenQueue
        .enqueue(async () => {
          offscreenSession.unload();
          return { ok: true };
        })
        .then((res) => sendResponse(res))
        .catch(() => sendResponse({ ok: true }));
      return true;
    }

    return false;
  };
}

ext?.runtime?.onMessage?.addListener?.(createOffscreenMessageHandler());
