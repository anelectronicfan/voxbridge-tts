/**
 * Cross-browser WebExtension API shim (Chromium & Firefox MV3).
 * Normalizes promise-based calls across chrome.* and browser.*.
 */
export const ext = typeof globalThis.browser !== 'undefined' ? globalThis.browser : globalThis.chrome;

export const isFirefox =
  typeof globalThis.browser !== 'undefined' &&
  typeof globalThis.navigator !== 'undefined' &&
  /Firefox/i.test(globalThis.navigator.userAgent);

export const hasOffscreenApi = Boolean(ext?.offscreen && typeof ext.offscreen.createDocument === 'function');

export function storageGet(keys) {
  return new Promise((resolve, reject) => {
    try {
      const maybePromise = ext.storage.local.get(keys, (result) => {
        const err = ext.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve(result || {});
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

export function storageSet(items) {
  return new Promise((resolve, reject) => {
    try {
      const maybePromise = ext.storage.local.set(items, () => {
        const err = ext.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve();
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

export function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    try {
      const maybePromise = ext.runtime.sendMessage(message, (response) => {
        const err = ext.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve(response);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

export function sendTabMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    try {
      const maybePromise = ext.tabs.sendMessage(tabId, message, (response) => {
        const err = ext.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve(response);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

export function queryTabs(queryInfo) {
  return new Promise((resolve, reject) => {
    try {
      const maybePromise = ext.tabs.query(queryInfo, (tabs) => {
        const err = ext.runtime?.lastError;
        if (err) reject(new Error(err.message));
        else resolve(tabs || []);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

export function requestHostPermission(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return Promise.resolve(false);
    }
    const hostname = parsed.hostname;
    const origin = `${parsed.protocol}//${hostname}/*`;
    // Localhost & built-in hosts are already granted in manifest.
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '[::1]' ||
      hostname === '::1' ||
      hostname === 'api.openai.com' ||
      hostname === 'api.elevenlabs.io'
    ) {
      return Promise.resolve(true);
    }
    if (!ext?.permissions?.request) return Promise.resolve(true);

    const isBrowserPromiseApi = typeof globalThis.browser !== 'undefined' && ext === globalThis.browser;
    const checkContains = () => {
      if (typeof ext.permissions?.contains !== 'function') return Promise.resolve(false);
      return new Promise((resolve) => {
        try {
          const maybe = isBrowserPromiseApi
            ? ext.permissions.contains({ origins: [origin] })
            : ext.permissions.contains({ origins: [origin] }, (has) => {
                void ext.runtime?.lastError;
                resolve(Boolean(has));
              });
          if (maybe && typeof maybe.then === 'function') {
            maybe.then((has) => resolve(Boolean(has)), () => resolve(false));
          } else if (isBrowserPromiseApi) {
            resolve(Boolean(maybe));
          }
        } catch {
          resolve(false);
        }
      });
    };

    return new Promise((resolve) => {
      try {
        const maybePromise = isBrowserPromiseApi
          ? ext.permissions.request({ origins: [origin] })
          : ext.permissions.request({ origins: [origin] }, (granted) => {
              void ext.runtime?.lastError;
              resolve(Boolean(granted));
            });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(
            (granted) => resolve(Boolean(granted)),
            () => checkContains().then(resolve)
          );
        } else if (isBrowserPromiseApi) {
          resolve(Boolean(maybePromise));
        }
      } catch {
        checkContains().then(resolve);
      }
    });
  } catch {
    return Promise.resolve(false);
  }
}

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}
