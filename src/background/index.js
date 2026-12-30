import { ext, sendTabMessage, queryTabs } from '../shared/browser-api.js';
import { MSG, PLAYBACK_MODES, STORAGE_KEY } from '../shared/constants.js';
import {
  loadConfig,
  saveConfig,
  resolvePresetAndProvider,
  redactConfigForContentScript,
} from '../shared/storage.js';
import {
  testProviderConnection,
  listProviderVoices,
  listProviderModels,
  synthesizeWithProvider,
  cancelProviderSynthesis,
  triggerVoiceboxHandoff,
} from '../providers/index.js';

const MENU_ROOT = 'voxbridge-root';
const MENU_READ_SELECTION = 'voxbridge-read-selection';
const MENU_SELECTION_PRESETS = 'voxbridge-selection-presets';
const MENU_READ_SECTION = 'voxbridge-read-section';
const MENU_SECTION_PRESETS = 'voxbridge-section-presets';
const MENU_READ_PAGE = 'voxbridge-read-page';
const MENU_PAGE_PRESETS = 'voxbridge-page-presets';
const MENU_STOP = 'voxbridge-stop';
const MENU_OPTIONS = 'voxbridge-options';

const SEL_PRESET_PREFIX = 'voxbridge-sel-preset:';
const SECTION_PRESET_PREFIX = 'voxbridge-sec-preset:';
const PAGE_PRESET_PREFIX = 'voxbridge-page-preset:';

let rebuildMenuQueue = Promise.resolve();

function createMenuItem(props) {
  if (!ext?.contextMenus || typeof ext.contextMenus.create !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      const maybe = ext.contextMenus.create(props, () => {
        // Ignore duplicate/transient menu creation errors
        void ext.runtime?.lastError;
        resolve();
      });
      if (maybe && typeof maybe.then === 'function') {
        maybe.then(resolve, resolve);
      }
    } catch {
      resolve();
    }
  });
}

function removeAllMenus() {
  if (!ext?.contextMenus || typeof ext.contextMenus.removeAll !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      const maybe = ext.contextMenus.removeAll(() => {
        void ext.runtime?.lastError;
        resolve();
      });
      if (maybe && typeof maybe.then === 'function') {
        maybe.then(resolve, resolve);
      }
    } catch {
      resolve();
    }
  });
}

async function rebuildContextMenus() {
  if (!ext?.contextMenus || typeof ext.contextMenus.create !== 'function') {
    return;
  }
  rebuildMenuQueue = rebuildMenuQueue.then(async () => {
    const config = await loadConfig();
    const { preset: defaultPreset } = resolvePresetAndProvider(config, config.defaultPresetId);
    const defaultLabel = defaultPreset ? defaultPreset.name : 'Default';

    await removeAllMenus();

    await createMenuItem({
      id: MENU_ROOT,
      title: 'VoxBridge Text-to-Speech',
      contexts: ['selection', 'page'],
    });

    await createMenuItem({
      id: MENU_READ_SELECTION,
      parentId: MENU_ROOT,
      title: `Read Selection (${defaultLabel})`,
      contexts: ['selection'],
    });

    await createMenuItem({
      id: MENU_SELECTION_PRESETS,
      parentId: MENU_ROOT,
      title: 'Read Selection with Preset',
      contexts: ['selection'],
    });

    for (const preset of config.presets) {
      const isDefault = preset.id === config.defaultPresetId;
      await createMenuItem({
        id: `${SEL_PRESET_PREFIX}${preset.id}`,
        parentId: MENU_SELECTION_PRESETS,
        title: `${isDefault ? '★ ' : ''}${preset.name}`,
        contexts: ['selection'],
      });
    }

    await createMenuItem({
      id: 'voxbridge-sep-1',
      parentId: MENU_ROOT,
      type: 'separator',
      contexts: ['selection'],
    });

    await createMenuItem({
      id: MENU_READ_SECTION,
      parentId: MENU_ROOT,
      title: `Read This Section (${defaultLabel})`,
      contexts: ['page', 'selection'],
    });

    await createMenuItem({
      id: MENU_SECTION_PRESETS,
      parentId: MENU_ROOT,
      title: 'Read This Section with Preset',
      contexts: ['page', 'selection'],
    });

    for (const preset of config.presets) {
      const isDefault = preset.id === config.defaultPresetId;
      await createMenuItem({
        id: `${SECTION_PRESET_PREFIX}${preset.id}`,
        parentId: MENU_SECTION_PRESETS,
        title: `${isDefault ? '★ ' : ''}${preset.name}`,
        contexts: ['page', 'selection'],
      });
    }

    await createMenuItem({
      id: 'voxbridge-sep-section',
      parentId: MENU_ROOT,
      type: 'separator',
      contexts: ['page', 'selection'],
    });

    await createMenuItem({
      id: MENU_READ_PAGE,
      parentId: MENU_ROOT,
      title: `Read Whole Page (${defaultLabel})`,
      contexts: ['page', 'selection'],
    });

    await createMenuItem({
      id: MENU_PAGE_PRESETS,
      parentId: MENU_ROOT,
      title: 'Read Whole Page with Preset',
      contexts: ['page', 'selection'],
    });

    for (const preset of config.presets) {
      const isDefault = preset.id === config.defaultPresetId;
      await createMenuItem({
        id: `${PAGE_PRESET_PREFIX}${preset.id}`,
        parentId: MENU_PAGE_PRESETS,
        title: `${isDefault ? '★ ' : ''}${preset.name}`,
        contexts: ['page', 'selection'],
      });
    }

    await createMenuItem({
      id: 'voxbridge-sep-2',
      parentId: MENU_ROOT,
      type: 'separator',
      contexts: ['page', 'selection'],
    });

    await createMenuItem({
      id: MENU_STOP,
      parentId: MENU_ROOT,
      title: 'Stop Reading',
      contexts: ['page', 'selection'],
    });

    await createMenuItem({
      id: MENU_OPTIONS,
      parentId: MENU_ROOT,
      title: 'Providers & Presets Settings…',
      contexts: ['page', 'selection'],
    });
  });

  return rebuildMenuQueue;
}

/**
 * Sends a message to a tab, dynamically injecting the content script bundle first
 * if the tab was open before the extension was installed/reloaded.
 */
async function sendToTabWithInjection(tabId, message) {
  try {
    return await sendTabMessage(tabId, message);
  } catch (err) {
    if (ext.scripting?.executeScript) {
      await ext.scripting.executeScript({
        target: { tabId },
        files: ['content/content.bundle.js'],
      });
      return sendTabMessage(tabId, message);
    }
    throw err;
  }
}

async function dispatchReadToTab(tabId, { mode, presetId, selectionText }) {
  const config = await loadConfig();
  await sendToTabWithInjection(tabId, {
    type: MSG.START_READING,
    payload: {
      mode, // 'selection' | 'page'
      presetId: presetId || config.defaultPresetId,
      selectionText: selectionText || '',
    },
  });
}

// Lifecycle hooks
ext?.runtime?.onInstalled?.addListener(() => {
  rebuildContextMenus().catch(console.error);
});

ext?.runtime?.onStartup?.addListener(() => {
  rebuildContextMenus().catch(console.error);
});

ext?.storage?.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEY]) {
    rebuildContextMenus().catch(console.error);
  }
});

// Context menu click handler (desktop browsers; unavailable on Firefox for Android)
if (ext?.contextMenus?.onClicked) {
  ext.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab || typeof tab.id !== 'number') return;

    const menuId = String(info.menuItemId || '');
    if (menuId === MENU_OPTIONS) {
      ext.runtime.openOptionsPage();
      return;
    }

    if (menuId === MENU_STOP) {
      sendToTabWithInjection(tab.id, { type: MSG.STOP_READING }).catch(() => {});
      return;
    }

    if (menuId === MENU_READ_SELECTION) {
      dispatchReadToTab(tab.id, {
        mode: 'selection',
        selectionText: info.selectionText || '',
      }).catch(console.error);
      return;
    }

    if (menuId.startsWith(SEL_PRESET_PREFIX)) {
      const presetId = menuId.slice(SEL_PRESET_PREFIX.length);
      dispatchReadToTab(tab.id, {
        mode: 'selection',
        presetId,
        selectionText: info.selectionText || '',
      }).catch(console.error);
      return;
    }

    if (menuId === MENU_READ_SECTION) {
      dispatchReadToTab(tab.id, { mode: 'section' }).catch(console.error);
      return;
    }

    if (menuId.startsWith(SECTION_PRESET_PREFIX)) {
      const presetId = menuId.slice(SECTION_PRESET_PREFIX.length);
      dispatchReadToTab(tab.id, { mode: 'section', presetId }).catch(console.error);
      return;
    }

    if (menuId === MENU_READ_PAGE) {
      dispatchReadToTab(tab.id, { mode: 'page' }).catch(console.error);
      return;
    }

    if (menuId.startsWith(PAGE_PRESET_PREFIX)) {
      const presetId = menuId.slice(PAGE_PRESET_PREFIX.length);
      dispatchReadToTab(tab.id, { mode: 'page', presetId }).catch(console.error);
    }
  });
}

function isTrustedExtensionSender(sender) {
  const ownId = ext?.runtime?.id;
  if (ownId && sender?.id && sender.id !== ownId) {
    return false;
  }
  return true;
}

function isExtensionPageSender(sender) {
  if (!isTrustedExtensionSender(sender)) return false;
  // Content scripts always carry sender.tab; popup/offscreen have no sender.tab.
  // Options opened in a full tab has sender.tab, so verify sender.url starts with our extension base URL.
  const baseUrl =
    typeof ext?.runtime?.getURL === 'function' ? ext.runtime.getURL('') : '';
  const senderUrl = String(sender?.url || sender?.origin || '');
  if (baseUrl && senderUrl) {
    return senderUrl.startsWith(baseUrl);
  }
  return !sender?.tab;
}

// Runtime message broker (proxies localhost / cloud fetches so content scripts never hit CORS or Mixed Content)
ext?.runtime?.onMessage?.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;
  if (!isTrustedExtensionSender(sender)) return false;
  // Ignore messages explicitly targeted to the offscreen document
  if (message.target === 'offscreen') return false;

  if (message.type === MSG.KOKORO_PROGRESS) {
    if (!isExtensionPageSender(sender)) return false;
    const targetTabId = message.targetTabId ?? message.payload?.tabId;
    if (typeof targetTabId === 'number') {
      sendTabMessage(targetTabId, message).catch(() => {});
      return false;
    }
    // Fallback when no tabId was attached
    queryTabs({ active: true, currentWindow: true })
      .then((tabs) => {
        for (const t of tabs) {
          if (typeof t.id === 'number') {
            sendTabMessage(t.id, message).catch(() => {});
          }
        }
      })
      .catch(() => {});
    return false;
  }

  if (message.type === MSG.OPEN_OPTIONS) {
    ext.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === MSG.GET_CONFIG) {
    const fromExtensionPage = isExtensionPageSender(sender);
    loadConfig()
      .then((config) =>
        sendResponse({
          ok: true,
          config: fromExtensionPage ? config : redactConfigForContentScript(config),
        })
      )
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.SAVE_CONFIG) {
    if (!isExtensionPageSender(sender)) {
      sendResponse({ ok: false, error: 'Unauthorized sender for SAVE_CONFIG.' });
      return false;
    }
    saveConfig(message.config)
      .then(async (config) => {
        await rebuildContextMenus();
        sendResponse({ ok: true, config });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.TEST_PROVIDER) {
    if (!isExtensionPageSender(sender)) {
      sendResponse({ ok: false, message: 'Unauthorized sender for TEST_PROVIDER.' });
      return false;
    }
    testProviderConnection(message.provider)
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, message: err.message }));
    return true;
  }

  if (message.type === MSG.LIST_VOICES) {
    if (!isExtensionPageSender(sender)) {
      sendResponse({ ok: false, voices: [], error: 'Unauthorized sender for LIST_VOICES.' });
      return false;
    }
    listProviderVoices(message.provider)
      .then((voices) => sendResponse({ ok: true, voices }))
      .catch((err) => sendResponse({ ok: false, voices: [], error: err.message }));
    return true;
  }

  if (message.type === MSG.LIST_MODELS) {
    if (!isExtensionPageSender(sender)) {
      sendResponse({ ok: false, models: [], error: 'Unauthorized sender for LIST_MODELS.' });
      return false;
    }
    listProviderModels(message.provider)
      .then((models) => sendResponse({ ok: true, models }))
      .catch((err) => sendResponse({ ok: false, models: [], error: err.message }));
    return true;
  }

  if (message.type === MSG.KOKORO_CANCEL) {
    cancelProviderSynthesis(message.payload?.clientId, message.payload?.token);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === MSG.SYNTHESIZE) {
    (async () => {
      try {
        const text = typeof message.payload?.text === 'string' ? message.payload.text : '';
        if (!text.trim()) {
          throw new Error('No text provided for synthesis.');
        }
        const config = await loadConfig();
        const { preset, provider } = resolvePresetAndProvider(config, message.payload?.presetId);
        if (!preset || !provider) {
          throw new Error('No TTS preset or provider is configured.');
        }

        const effectivePreset = {
          ...preset,
          speed: message.payload?.speed ?? preset.speed,
        };

        const tabId = sender?.tab?.id;
        const onProgress = (info) => {
          if (typeof tabId === 'number') {
            sendTabMessage(tabId, { type: MSG.KOKORO_PROGRESS, payload: info }).catch(() => {});
          }
        };

        const result = await synthesizeWithProvider(provider, effectivePreset, text, {
          onProgress,
          clientId: message.payload?.clientId,
          token: message.payload?.token,
          tabId,
        });

        if (result?.cancelled) {
          sendResponse({ ok: true, cancelled: true });
          return;
        }

        sendResponse({
          ok: true,
          ...result,
          providerName: provider.name,
          providerType: provider.type,
          presetName: preset.name,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err?.message || String(err),
        });
      }
    })();
    return true;
  }

  if (message.type === MSG.VOICEBOX_HANDOFF) {
    (async () => {
      try {
        const text = typeof message.payload?.text === 'string' ? message.payload.text : '';
        const config = await loadConfig();
        const { preset, provider } = resolvePresetAndProvider(config, message.payload?.presetId);
        if (!preset || !provider) {
          throw new Error('No preset or provider configured.');
        }
        const result = await triggerVoiceboxHandoff(provider, preset, text);
        sendResponse(result);
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === MSG.START_READING && message.targetTabId) {
    if (!isExtensionPageSender(sender)) {
      sendResponse({ ok: false, error: 'Unauthorized sender for START_READING.' });
      return false;
    }
    dispatchReadToTab(message.targetTabId, {
      mode: message.payload?.mode || 'page',
      presetId: message.payload?.presetId,
      selectionText: message.payload?.selectionText || '',
    })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.STOP_READING && message.targetTabId) {
    if (!isExtensionPageSender(sender)) {
      sendResponse({ ok: false, error: 'Unauthorized sender for STOP_READING.' });
      return false;
    }
    sendToTabWithInjection(message.targetTabId, { type: MSG.STOP_READING })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.EXTRACT_PREVIEW && message.targetTabId) {
    if (!isExtensionPageSender(sender)) {
      sendResponse({ ok: false, error: 'Unauthorized sender for EXTRACT_PREVIEW.' });
      return false;
    }
    sendToTabWithInjection(message.targetTabId, {
      type: MSG.EXTRACT_PREVIEW,
      payload: message.payload || {},
    })
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});

// Ensure menus exist immediately when service worker wakes up on fresh install/reload
rebuildContextMenus().catch(console.error);
