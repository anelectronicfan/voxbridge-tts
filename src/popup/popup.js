import { ext, sendRuntimeMessage, queryTabs } from '../shared/browser-api.js';
import { MSG, CHUNKING_DEFAULT_CHARS, BUILD_INFO } from '../shared/constants.js';
import { resolvePresetAndProvider } from '../shared/storage.js';

const presetSelect = document.getElementById('preset-select');
const chunkSelect = document.getElementById('chunk-select');
const providerDot = document.getElementById('provider-dot');
const providerStatus = document.getElementById('provider-status');
const btnTest = document.getElementById('btn-test');
const btnReadSelection = document.getElementById('btn-read-selection');
const btnReadPage = document.getElementById('btn-read-page');
const btnStop = document.getElementById('btn-stop');
const btnReloadExt = document.getElementById('btn-reload-ext');
const btnOpenOptions = document.getElementById('btn-open-options');
const popupBuildStamp = document.getElementById('popup-build-stamp');
const feedback = document.getElementById('feedback');

let currentConfig = null;

function showFeedback(text, isErr = false) {
  feedback.textContent = text;
  feedback.className = `feedback show${isErr ? ' err' : ''}`;
}

async function getActiveTabId() {
  const tabs = await queryTabs({ active: true, currentWindow: true });
  return tabs[0]?.id;
}

async function checkActiveProvider() {
  if (!currentConfig) return;
  const { provider } = resolvePresetAndProvider(currentConfig, currentConfig.defaultPresetId);
  if (!provider) return;

  providerDot.className = 'dot warn';
  providerStatus.textContent = `Testing ${provider.name}…`;

  try {
    const res = await sendRuntimeMessage({ type: MSG.TEST_PROVIDER, provider });
    providerDot.className = `dot ${res?.ok ? 'ok' : 'err'}`;
    providerStatus.textContent = res?.message || (res?.ok ? `${provider.name} ready` : `${provider.name} offline`);
  } catch (err) {
    providerDot.className = 'dot err';
    providerStatus.textContent = err.message;
  }
}

function render() {
  if (!currentConfig) return;
  presetSelect.innerHTML = '';
  for (const preset of currentConfig.presets) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.name;
    presetSelect.appendChild(opt);
  }
  presetSelect.value = currentConfig.defaultPresetId;
  chunkSelect.value = currentConfig.settings?.chunkingMode || 'balanced';
}

async function init() {
  const res = await sendRuntimeMessage({ type: MSG.GET_CONFIG });
  if (res?.ok && res.config) {
    currentConfig = res.config;
    render();
    checkActiveProvider();
  }
}

presetSelect.addEventListener('change', async () => {
  if (!currentConfig) return;
  currentConfig.defaultPresetId = presetSelect.value;
  await sendRuntimeMessage({ type: MSG.SAVE_CONFIG, config: currentConfig });
  checkActiveProvider();
});

chunkSelect.addEventListener('change', async () => {
  if (!currentConfig) return;
  const mode = chunkSelect.value;
  currentConfig.settings.chunkingMode = mode;
  currentConfig.settings.chunkMaxChars = CHUNKING_DEFAULT_CHARS[mode] || 650;
  await sendRuntimeMessage({ type: MSG.SAVE_CONFIG, config: currentConfig });
  showFeedback(`Default flow set to "${mode}".`);
});

btnTest.addEventListener('click', () => checkActiveProvider());

if (popupBuildStamp && BUILD_INFO?.label) {
  popupBuildStamp.textContent = BUILD_INFO.label;
  popupBuildStamp.title = BUILD_INFO.commitDate
    ? `Built from commit ${BUILD_INFO.commit} (${BUILD_INFO.commitDate})`
    : BUILD_INFO.label;
}

btnReloadExt?.addEventListener('click', () => {
  ext?.runtime?.reload?.();
});

btnOpenOptions.addEventListener('click', () => {
  ext.runtime.openOptionsPage();
});

async function triggerRead(mode) {
  try {
    const tabId = await getActiveTabId();
    if (typeof tabId !== 'number') {
      showFeedback('No active webpage tab found.', true);
      return;
    }
    const res = await sendRuntimeMessage({
      type: MSG.START_READING,
      targetTabId: tabId,
      payload: { mode, presetId: currentConfig?.defaultPresetId },
    });
    if (!res?.ok) throw new Error(res?.error || 'Could not start reading on this page.');
    window.close();
  } catch (err) {
    showFeedback(err.message || 'Cannot read browser internal pages (chrome://, about:).', true);
  }
}

btnReadSelection.addEventListener('click', () => triggerRead('selection'));
btnReadPage.addEventListener('click', () => triggerRead('page'));

btnStop.addEventListener('click', async () => {
  const tabId = await getActiveTabId();
  if (typeof tabId === 'number') {
    await sendRuntimeMessage({ type: MSG.STOP_READING, targetTabId: tabId }).catch(() => {});
  }
  window.close();
});

init();
