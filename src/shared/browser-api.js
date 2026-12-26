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
    const origin = `${parsed.protocol}//${parsed.host}/*`;
    // Localhost & built-in hosts are already granted in manifest.
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === 'api.openai.com' ||
      parsed.hostname === 'api.elevenlabs.io'
    ) {
      return Promise.resolve(true);
    }
    if (!ext.permissions?.request) return Promise.resolve(true);
    return new Promise((resolve) => {
      try {
        const maybePromise = ext.permissions.request({ origins: [origin] }, (granted) => {
          resolve(Boolean(granted));
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then((granted) => resolve(Boolean(granted)), () => resolve(false));
        }
      } catch {
        resolve(false);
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
