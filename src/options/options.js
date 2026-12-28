import { sendRuntimeMessage, requestHostPermission } from '../shared/browser-api.js';
import {
  MSG,
  PROVIDER_TYPES,
  PROVIDER_TYPE_LABELS,
  PLAYBACK_MODES,
  CHUNKING_MODES,
  CHUNKING_MODE_LABELS,
  CHUNKING_DEFAULT_CHARS,
  READING_PROFILES,
  READING_PROFILE_DEFAULTS,
  resolveReadingFilters,
  createDefaultConfig,
} from '../shared/constants.js';

let config = null;
const toastEl = document.getElementById('save-toast');

function showToast(text, isErr = false) {
  toastEl.textContent = text;
  toastEl.className = `toast show${isErr ? ' err' : ''}`;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toastEl.className = 'toast';
  }, 2600);
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

async function persist(message = 'Saved') {
  const res = await sendRuntimeMessage({ type: MSG.SAVE_CONFIG, config });
  if (res?.ok) {
    config = res.config;
    renderAll();
    showToast(message);
  } else {
    showToast(res?.error || 'Failed to save', true);
  }
}

// Tabs
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`)?.classList.add('active');
  });
});

// ======================== PRESETS ========================
const presetsList = document.getElementById('presets-list');
const presetEditor = document.getElementById('preset-editor');
const presetEditorTitle = document.getElementById('preset-editor-title');
const presetForm = document.getElementById('preset-form');
const pfId = document.getElementById('pf-id');
const pfName = document.getElementById('pf-name');
const pfProvider = document.getElementById('pf-provider');
const pfVoice = document.getElementById('pf-voice');
const pfVoiceHint = document.getElementById('pf-voice-hint');
const pfModel = document.getElementById('pf-model');
const pfSpeed = document.getElementById('pf-speed');
const pfSpeedVal = document.getElementById('pf-speed-val');
const pfPlaybackWrap = document.getElementById('pf-playback-wrap');
const pfPlayback = document.getElementById('pf-playback');
const pfChunkMode = document.getElementById('pf-chunk-mode');
const pfChunkChars = document.getElementById('pf-chunk-chars');
const pfPrefetch = document.getElementById('pf-prefetch');

pfSpeed.addEventListener('input', () => {
  pfSpeedVal.textContent = Number(pfSpeed.value).toFixed(2).replace(/\.00$/, '.0');
});

pfProvider.addEventListener('change', () => {
  const prov = config.providers.find((p) => p.id === pfProvider.value);
  updatePresetPlaybackVisibility(prov);
  resetChoices(prov, '', '');
});

function updatePresetPlaybackVisibility(provider) {
  const isVoicebox = provider?.type === PROVIDER_TYPES.VOICEBOX;
  pfPlaybackWrap.classList.toggle('hidden', !isVoicebox);
  if (!isVoicebox) {
    pfPlayback.value = PLAYBACK_MODES.BROWSER;
  }
}

function renderPresets() {
  presetsList.innerHTML = '';
  for (const preset of config.presets) {
    const provider = config.providers.find((p) => p.id === preset.providerId);
    const isDefault = preset.id === config.defaultPresetId;
    const chunkLabel =
      preset.chunkingMode && preset.chunkingMode !== CHUNKING_MODES.INHERIT
        ? CHUNKING_MODE_LABELS[preset.chunkingMode] || preset.chunkingMode
        : `Flow: Global (${config.settings?.chunkingMode || 'balanced'})`;

    const card = document.createElement('div');
    card.className = `item-card${isDefault ? ' is-default' : ''}`;
    card.innerHTML = `
      <div class="item-head">
        <div>
          <div class="item-title">${escapeHtml(preset.name)}</div>
          <div class="item-sub">${escapeHtml(provider ? provider.name : 'Missing provider')}${preset.voice ? ` · Voice: ${escapeHtml(voiceLabel(preset))}` : ''}</div>
        </div>
      </div>
      <div class="badges">
        ${isDefault ? '<span class="badge primary">★ Default</span>' : ''}
        <span class="badge">${Number(preset.speed || 1).toFixed(2).replace(/\.00$/, '.0')}x</span>
        <span class="badge">${escapeHtml(chunkLabel)}</span>
        ${preset.playbackMode === PLAYBACK_MODES.VOICEBOX_HANDOFF ? '<span class="badge handoff">Desktop Hand-off</span>' : ''}
      </div>
      <div class="card-actions">
        ${!isDefault ? `<button class="btn btn-sm btn-secondary" data-action="default" data-id="${preset.id}">Set Default</button>` : ''}
        <button class="btn btn-sm btn-secondary" data-action="edit" data-id="${preset.id}">Edit</button>
        <button class="btn btn-sm btn-secondary" data-action="dup" data-id="${preset.id}">Duplicate</button>
        ${config.presets.length > 1 ? `<button class="btn btn-sm btn-danger" data-action="delete" data-id="${preset.id}">Delete</button>` : ''}
      </div>
    `;
    presetsList.appendChild(card);
  }
}

presetsList.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;

  if (action === 'default') {
    config.defaultPresetId = id;
    await persist('Default preset updated');
  } else if (action === 'edit') {
    const preset = config.presets.find((p) => p.id === id);
    if (preset) openPresetEditor(preset);
  } else if (action === 'dup') {
    const src = config.presets.find((p) => p.id === id);
    if (src) {
      const copy = { ...src, id: uid('preset'), name: `${src.name} (Copy)` };
      config.presets.push(copy);
      await persist('Preset duplicated');
    }
  } else if (action === 'delete') {
    config.presets = config.presets.filter((p) => p.id !== id);
    if (config.defaultPresetId === id && config.presets.length > 0) {
      config.defaultPresetId = config.presets[0].id;
    }
    await persist('Preset deleted');
  }
});

function openPresetEditor(preset = null) {
  pfProvider.innerHTML = '';
  for (const prov of config.providers) {
    const opt = document.createElement('option');
    opt.value = prov.id;
    opt.textContent = `${prov.name} (${PROVIDER_TYPE_LABELS[prov.type] || prov.type})`;
    pfProvider.appendChild(opt);
  }

  presetEditorTitle.textContent = preset ? `Edit Preset: ${preset.name}` : 'Create New Preset';
  pfId.value = preset?.id || '';
  pfName.value = preset?.name || '';
  pfProvider.value = preset?.providerId || config.providers[0]?.id || '';
  pfSpeed.value = String(preset?.speed ?? 1.0);
  pfSpeedVal.textContent = Number(pfSpeed.value).toFixed(2).replace(/\.00$/, '.0');
  pfPlayback.value = preset?.playbackMode || PLAYBACK_MODES.BROWSER;
  pfChunkMode.value = preset?.chunkingMode || CHUNKING_MODES.INHERIT;
  pfChunkChars.value = preset?.chunkMaxChars ? String(preset.chunkMaxChars) : '';
  pfPrefetch.value =
    preset?.prefetchCount !== null && preset?.prefetchCount !== undefined && preset?.prefetchCount !== ''
      ? String(preset.prefetchCount)
      : '';
  const prov = config.providers.find((p) => p.id === pfProvider.value);
  resetChoices(prov, preset?.voice || '', preset?.model || '');
  updatePresetPlaybackVisibility(prov);

  presetEditor.classList.remove('hidden');
  presetEditor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

document.getElementById('btn-new-preset').addEventListener('click', () => openPresetEditor(null));
document.getElementById('btn-close-preset-editor').addEventListener('click', () => {
  presetEditor.classList.add('hidden');
});

// Keep discovery results in the options page only. Presets still store plain IDs.
const voiceLists = new Map();
const modelHint = document.getElementById('pf-model-hint');
const fetchModels = document.getElementById('btn-fetch-models');
let voiceRequest = 0;
let modelRequest = 0;

function providerKey(p) {
  return JSON.stringify([p.id, p.type, p.baseUrl, p.useOpenAICompat]);
}

function voiceLabel(preset) {
  const p = config.providers.find(item => item.id === preset.providerId);
  const match = p && voiceLists.get(providerKey(p))?.find(v => v.id === preset.voice);
  return match?.name || (/^[a-f0-9-]{36}$/i.test(preset.voice) ? 'Saved profile (edit to resolve)' : preset.voice);
}

function customField(select) {
  return document.getElementById(select.id + '-custom');
}

function choiceValue(select) {
  const field = customField(select);
  return field.disabled ? select.value : field.value.trim();
}

function syncCustom(select) {
  const field = customField(select);
  const manual = select.selectedOptions[0]?.dataset.manual === 'true';
  field.hidden = field.disabled = !manual;
  field.required = manual;
  field.pattern = '.*\\S.*';
}

for (const select of [pfVoice, pfModel]) {
  select.addEventListener('change', () => {
    syncCustom(select);
    if (!customField(select).disabled) customField(select).focus();
  });
}

function fillChoices(select, entries, current, defaultLabel, reset = false) {
  const field = customField(select);
  const manual = !reset && !field.disabled;
  if (reset) field.value = '';
  const options = new Map([['', defaultLabel]]);
  for (const { id, name } of entries) {
    if (id) options.set(id, name || id);
  }
  if (current && !manual && !options.has(current)) options.set(current, 'Unlisted ID · ' + current);
  select.replaceChildren();
  for (const [value, label] of options) select.add(new Option(label, value));
  const other = new Option(select === pfVoice ? 'Enter voice ID manually…' : 'Add custom model…', '');
  other.dataset.manual = 'true';
  select.add(other);
  if (manual) other.selected = true;
  else select.value = current;
  syncCustom(select);
}

function fillModels(p, current, discovered = [], reset = false) {
  const ids = new Set(discovered);
  if (p.type === PROVIDER_TYPES.VOICEBOX && p.useOpenAICompat) {
    for (const id of ['tts-1', 'tts-1-hd', 'qwen', 'qwen_custom_voice', 'qwen_voice_design', 'kokoro']) ids.add(id);
  } else {
    ids.add(p.defaultModel || p.modelId);
    if (p.type === PROVIDER_TYPES.OPENAI_COMPAT && /^https:\/\/api\.openai\.com\/v1\/?$/.test(p.baseUrl)) {
      for (const id of ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd']) ids.add(id);
    }
  }
  for (const preset of config.presets) {
    if (preset.providerId === p.id && preset.model) ids.add(preset.model);
  }
  const label = p.defaultModel || p.modelId;
  fillChoices(pfModel, Array.from(ids, id => ({ id })), current,
    label ? 'Provider default (' + label + ')' : 'Provider default', reset);
}

function resetChoices(p, voice, model) {
  voiceRequest++;
  modelRequest++;
  if (!p) return;
  const cached = voiceLists.get(providerKey(p)) || [];
  fillChoices(pfVoice, cached, voice, 'Provider default', true);
  fillModels(p, model, [], true);
  fetchModels.hidden = !p.baseUrl || ![PROVIDER_TYPES.OPENAI_COMPAT, PROVIDER_TYPES.VOICEBOX].includes(p.type);
  modelHint.textContent = 'Custom IDs are available again while saved in a preset for this provider.';
  pfVoiceHint.textContent = 'Fetch Voices to refresh the Voice dropdown.';
  if ([PROVIDER_TYPES.WEB_SPEECH, PROVIDER_TYPES.KOKORO_BROWSER].includes(p.type) ||
      (p.type === PROVIDER_TYPES.VOICEBOX && /^http:\/\/(127\.0\.0\.1|localhost):17493\/?$/.test(p.baseUrl))) {
    loadVoices(p, false);
  }
}

async function loadVoices(prov, interactive) {
  const request = ++voiceRequest;
  pfVoiceHint.textContent = 'Fetching voices…';
  try {
    let voices;
    if (prov.type === PROVIDER_TYPES.WEB_SPEECH) {
      voices = (window.speechSynthesis?.getVoices() || []).map(v => ({ id: v.name, name: v.name + ' (' + v.lang + ')' }));
    } else {
      if (interactive && prov.baseUrl && !(await requestHostPermission(prov.baseUrl))) throw new Error();
      if (request !== voiceRequest) return;
      const res = await sendRuntimeMessage({ type: MSG.LIST_VOICES, provider: prov });
      voices = res?.voices || [];
    }
    if (request !== voiceRequest) return;
    if (!voices.length) throw new Error();
    voiceLists.set(providerKey(prov), voices);
    const current = choiceValue(pfVoice);
    fillChoices(pfVoice, voices, current, 'Provider default');
    pfVoiceHint.textContent = current && !voices.some(v => v.id === current)
      ? 'Current ID was not found. It is still selected.'
      : voices.length + ' available. Open Voice to switch.';
    renderPresets();
  } catch {
    if (request === voiceRequest) pfVoiceHint.textContent = 'No voices returned. Check the provider or enter a voice ID manually.';
  }
}

document.getElementById('btn-fetch-voices').addEventListener('click', () => {
  const p = config.providers.find(p => p.id === pfProvider.value);
  if (p) loadVoices(p, true);
});

fetchModels.addEventListener('click', async () => {
  const p = config.providers.find(p => p.id === pfProvider.value);
  if (!p?.baseUrl) return;
  const request = ++modelRequest;
  modelHint.textContent = 'Fetching models…';
  try {
    const base = p.baseUrl.replace(/\/+$/, '');
    const url = new URL(base + (base.endsWith('/v1') ? '/models' : '/v1/models'));
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error();
    if (!(await requestHostPermission(base))) throw new Error();
    if (request !== modelRequest) return;
    const headers = p.apiKey?.trim() ? { Authorization: 'Bearer ' + p.apiKey.trim() } : {};
    const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error();
    const ids = (await res.json()).data.map(m => m.id).filter(id =>
      typeof id === 'string' && (url.hostname === 'api.openai.com' ? /tts/i.test(id) : !/whisper|transcrib/i.test(id)));
    if (!ids.length) throw new Error();
    if (request !== modelRequest) return;
    fillModels(p, choiceValue(pfModel), ids);
    modelHint.textContent = 'Provider models and saved IDs loaded. Some models may not support speech.';
  } catch {
    if (request === modelRequest) modelHint.textContent = 'Models unavailable. Choose a saved model or add a custom ID.';
  }
});

presetForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = pfId.value || uid('preset');
  const nextPreset = {
    id,
    name: pfName.value.trim() || 'Untitled Preset',
    providerId: pfProvider.value,
    voice: choiceValue(pfVoice),
    model: choiceValue(pfModel),
    speed: Number(pfSpeed.value) || 1.0,
    playbackMode: pfPlayback.value || PLAYBACK_MODES.BROWSER,
    chunkingMode: pfChunkMode.value || CHUNKING_MODES.INHERIT,
    chunkMaxChars: pfChunkChars.value ? Number(pfChunkChars.value) : null,
    prefetchCount: pfPrefetch.value !== '' ? Number(pfPrefetch.value) : null,
    extraParams: config.presets.find((p) => p.id === id)?.extraParams || {},
  };

  const idx = config.presets.findIndex((p) => p.id === id);
  if (idx >= 0) config.presets[idx] = nextPreset;
  else config.presets.push(nextPreset);

  presetEditor.classList.add('hidden');
  await persist('Preset saved & context menu updated');
});

// ======================== PROVIDERS ========================
const providersList = document.getElementById('providers-list');
const providerEditor = document.getElementById('provider-editor');
const providerEditorTitle = document.getElementById('provider-editor-title');
const providerForm = document.getElementById('provider-form');
const prId = document.getElementById('pr-id');
const prName = document.getElementById('pr-name');
const prType = document.getElementById('pr-type');
const prBaseUrl = document.getElementById('pr-base-url');
const prApiKey = document.getElementById('pr-api-key');
const prDefaultModel = document.getElementById('pr-default-model');
const prLanguage = document.getElementById('pr-language');
const prVbOpenai = document.getElementById('pr-vb-openai');
const prResponseFormat = document.getElementById('pr-response-format');
const prElFormat = document.getElementById('pr-el-format');
const prKokoroModel = document.getElementById('pr-kokoro-model');
const prKokoroDtype = document.getElementById('pr-kokoro-dtype');
const prKokoroDevice = document.getElementById('pr-kokoro-device');
const prCustomMethod = document.getElementById('pr-custom-method');
const prCustomRespMode = document.getElementById('pr-custom-resp-mode');
const prCustomRespPath = document.getElementById('pr-custom-resp-path');
const prCustomHeaders = document.getElementById('pr-custom-headers');
const prCustomBody = document.getElementById('pr-custom-body');
const prTestResult = document.getElementById('pr-test-result');

function syncProviderTypeFields(type) {
  providerForm.querySelectorAll('[data-for]').forEach((el) => {
    const allowed = el.dataset.for.split(/\s+/);
    el.classList.toggle('hidden', !allowed.includes(type));
  });

  if (type === PROVIDER_TYPES.VOICEBOX && !prBaseUrl.value) {
    prBaseUrl.value = 'http://127.0.0.1:17493';
  } else if (type === PROVIDER_TYPES.OPENAI_COMPAT && !prBaseUrl.value) {
    prBaseUrl.value = 'http://127.0.0.1:8880/v1';
  } else if (type === PROVIDER_TYPES.ELEVENLABS && !prBaseUrl.value) {
    prBaseUrl.value = 'https://api.elevenlabs.io/v1';
  }
}

prType.addEventListener('change', () => syncProviderTypeFields(prType.value));

function collectProviderFromForm() {
  return {
    id: prId.value || uid('prov'),
    name: prName.value.trim() || PROVIDER_TYPE_LABELS[prType.value] || 'Provider',
    type: prType.value,
    baseUrl: prBaseUrl.value.trim(),
    apiKey: prApiKey.value,
    defaultModel: prDefaultModel.value.trim(),
    language: prLanguage.value.trim() || 'en',
    useOpenAICompat: prVbOpenai.checked,
    responseFormat: prResponseFormat.value || 'mp3',
    outputFormat: prElFormat.value || 'mp3_44100_128',
    modelId: prKokoroModel.value.trim() || 'onnx-community/Kokoro-82M-v1.0-ONNX',
    dtype: prKokoroDtype.value || 'q8',
    device: prKokoroDevice.value || 'auto',
    method: prCustomMethod.value || 'POST',
    responseMode: prCustomRespMode.value || 'binary',
    responsePath: prCustomRespPath.value.trim(),
    headersJson: prCustomHeaders.value.trim(),
    bodyTemplate: prCustomBody.value.trim(),
  };
}

function renderProviders() {
  providersList.innerHTML = '';
  for (const prov of config.providers) {
    const card = document.createElement('div');
    card.className = 'item-card';
    const subText =
      prov.type === PROVIDER_TYPES.KOKORO_BROWSER
        ? `${prov.modelId || 'Kokoro-82M'} (${prov.dtype || 'q8'} · ${prov.device || 'auto'})`
        : prov.type === PROVIDER_TYPES.WEB_SPEECH
          ? 'Built-in browser SpeechSynthesis'
          : prov.baseUrl || 'No URL configured';

    card.innerHTML = `
      <div class="item-head">
        <div>
          <div class="item-title">${escapeHtml(prov.name)}</div>
          <div class="item-sub">${escapeHtml(subText)}</div>
        </div>
      </div>
      <div class="badges">
        <span class="badge primary">${escapeHtml(PROVIDER_TYPE_LABELS[prov.type] || prov.type)}</span>
        ${prov.defaultModel ? `<span class="badge">${escapeHtml(prov.defaultModel)}</span>` : ''}
      </div>
      <div class="item-sub" id="card-test-${prov.id}"></div>
      <div class="card-actions">
        <button class="btn btn-sm btn-secondary" data-paction="test" data-id="${prov.id}">Test</button>
        <button class="btn btn-sm btn-secondary" data-paction="edit" data-id="${prov.id}">Edit</button>
        ${config.providers.length > 1 ? `<button class="btn btn-sm btn-danger" data-paction="delete" data-id="${prov.id}">Delete</button>` : ''}
      </div>
    `;
    providersList.appendChild(card);
  }
}

providersList.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-paction]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.paction;
  const prov = config.providers.find((p) => p.id === id);
  if (!prov) return;

  if (action === 'test') {
    const out = document.getElementById(`card-test-${prov.id}`);
    if (out) out.textContent = 'Testing connection…';
    const granted = prov.baseUrl ? await requestHostPermission(prov.baseUrl) : true;
    const res = await sendRuntimeMessage({ type: MSG.TEST_PROVIDER, provider: prov });
    if (out) {
      const suffix = !res?.ok && !granted ? ' — host permission not granted' : '';
      out.textContent = `${res?.ok ? '✓ ' : '✗ '}${res?.message || ''}${suffix}`;
      out.style.color = res?.ok ? '#22c55e' : '#f87171';
    }
  } else if (action === 'edit') {
    openProviderEditor(prov);
  } else if (action === 'delete') {
    const inUse = config.presets.some((pr) => pr.providerId === id);
    if (inUse) {
      showToast('Reassign presets using this provider before deleting.', true);
      return;
    }
    config.providers = config.providers.filter((p) => p.id !== id);
    await persist('Provider deleted');
  }
});

function openProviderEditor(prov = null) {
  providerEditorTitle.textContent = prov ? `Edit Provider: ${prov.name}` : 'Add TTS Provider';
  prId.value = prov?.id || '';
  prName.value = prov?.name || '';
  prType.value = prov?.type || PROVIDER_TYPES.OPENAI_COMPAT;
  prBaseUrl.value = prov?.baseUrl || '';
  prApiKey.value = prov?.apiKey || '';
  prDefaultModel.value = prov?.defaultModel || '';
  prLanguage.value = prov?.language || 'en';
  prVbOpenai.checked = Boolean(prov?.useOpenAICompat);
  prResponseFormat.value = prov?.responseFormat || 'mp3';
  prElFormat.value = prov?.outputFormat || 'mp3_44100_128';
  prKokoroModel.value = prov?.modelId || 'onnx-community/Kokoro-82M-v1.0-ONNX';
  prKokoroDtype.value = prov?.dtype || 'q8';
  prKokoroDevice.value = prov?.device || 'auto';
  prCustomMethod.value = prov?.method || 'POST';
  prCustomRespMode.value = prov?.responseMode || 'binary';
  prCustomRespPath.value = prov?.responsePath || '';
  prCustomHeaders.value = prov?.headersJson || '';
  prCustomBody.value = prov?.bodyTemplate || '';
  prTestResult.className = 'test-result full-span hidden';

  syncProviderTypeFields(prType.value);
  providerEditor.classList.remove('hidden');
  providerEditor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

document.getElementById('btn-new-provider').addEventListener('click', () => openProviderEditor(null));
document.getElementById('btn-close-provider-editor').addEventListener('click', () => {
  providerEditor.classList.add('hidden');
});

document.getElementById('btn-test-provider-form').addEventListener('click', async () => {
  const prov = collectProviderFromForm();
  prTestResult.className = 'test-result full-span';
  prTestResult.textContent = 'Testing connection…';

  const granted = prov.baseUrl ? await requestHostPermission(prov.baseUrl) : true;
  const res = await sendRuntimeMessage({ type: MSG.TEST_PROVIDER, provider: prov });
  const suffix = !res?.ok && !granted ? ' — host permission not granted' : '';
  prTestResult.className = `test-result full-span ${res?.ok ? 'ok' : 'err'}`;
  prTestResult.textContent = `${res?.ok ? '✓ ' : '✗ '}${res?.message || 'Test completed'}${suffix}`;
});

providerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const nextProv = collectProviderFromForm();
  const granted = nextProv.baseUrl ? await requestHostPermission(nextProv.baseUrl) : true;
  const idx = config.providers.findIndex((p) => p.id === nextProv.id);
  if (idx >= 0) config.providers[idx] = nextProv;
  else config.providers.push(nextProv);

  providerEditor.classList.add('hidden');
  await persist(
    granted ? 'Provider saved' : 'Provider saved (grant host permission when testing if blocked)'
  );
});

// ======================== GENERAL SETTINGS ========================
const generalForm = document.getElementById('general-form');
const gsChunkMode = document.getElementById('gs-chunk-mode');
const gsChunkChars = document.getElementById('gs-chunk-chars');
const gsPrefetch = document.getElementById('gs-prefetch');
const gsCorner = document.getElementById('gs-corner');
const gsTheme = document.getElementById('gs-theme');
const gsFallback = document.getElementById('gs-fallback');
const gsHighlight = document.getElementById('gs-highlight');

// US-13 Reading Verbosity Presets & Advanced Filters
const rpCardsWrap = document.getElementById('rp-cards');
const rpCustomBadge = document.getElementById('rp-custom-badge');
const rfStripEmojis = document.getElementById('rf-strip-emojis');
const rfStripHashtags = document.getElementById('rf-strip-hashtags');
const rfStripSocialMetrics = document.getElementById('rf-strip-social-metrics');
const rfStripFigures = document.getElementById('rf-strip-figures');
const rfShortenUrls = document.getElementById('rf-shorten-urls');
const rfIncludeUi = document.getElementById('rf-include-ui');

let selectedReadingProfile = READING_PROFILES.CLEAN;

function collectReadingFiltersFromForm() {
  return {
    stripEmojis: Boolean(rfStripEmojis?.checked),
    stripHashtags: Boolean(rfStripHashtags?.checked),
    stripSocialMetrics: Boolean(rfStripSocialMetrics?.checked),
    stripFiguresAndCaptions: Boolean(rfStripFigures?.checked),
    shortenUrls: Boolean(rfShortenUrls?.checked),
    includeUiControls: Boolean(rfIncludeUi?.checked),
  };
}

function applyReadingFiltersToForm(profile, filters) {
  selectedReadingProfile = READING_PROFILE_DEFAULTS[profile] ? profile : READING_PROFILES.CLEAN;
  if (rfStripEmojis) rfStripEmojis.checked = Boolean(filters.stripEmojis);
  if (rfStripHashtags) rfStripHashtags.checked = Boolean(filters.stripHashtags);
  if (rfStripSocialMetrics) rfStripSocialMetrics.checked = Boolean(filters.stripSocialMetrics);
  if (rfStripFigures) rfStripFigures.checked = Boolean(filters.stripFiguresAndCaptions);
  if (rfShortenUrls) rfShortenUrls.checked = Boolean(filters.shortenUrls);
  if (rfIncludeUi) rfIncludeUi.checked = Boolean(filters.includeUiControls);
  syncProfileCardsUI();
}

function syncProfileCardsUI() {
  const current = collectReadingFiltersFromForm();
  const base = READING_PROFILE_DEFAULTS[selectedReadingProfile] || READING_PROFILE_DEFAULTS[READING_PROFILES.CLEAN];
  const isCustom = Object.keys(base).some((k) => Boolean(current[k]) !== Boolean(base[k]));
  rpCustomBadge?.classList.toggle('hidden', !isCustom);

  rpCardsWrap?.querySelectorAll('.profile-card').forEach((card) => {
    const active = card.dataset.profile === selectedReadingProfile;
    card.classList.toggle('active', active);
    card.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

rpCardsWrap?.addEventListener('click', (e) => {
  const card = e.target.closest('.profile-card[data-profile]');
  if (!card) return;
  const profile = card.dataset.profile;
  const defaults = READING_PROFILE_DEFAULTS[profile];
  if (!defaults) return;
  applyReadingFiltersToForm(profile, defaults);
});

[
  rfStripEmojis,
  rfStripHashtags,
  rfStripSocialMetrics,
  rfStripFigures,
  rfShortenUrls,
  rfIncludeUi,
].forEach((input) => {
  input?.addEventListener('change', () => syncProfileCardsUI());
});

gsChunkMode.addEventListener('change', () => {
  const recommended = CHUNKING_DEFAULT_CHARS[gsChunkMode.value];
  if (recommended) gsChunkChars.value = String(recommended);
});

function renderGeneral() {
  const s = config.settings || {};
  gsChunkMode.value = s.chunkingMode || CHUNKING_MODES.BALANCED;
  gsChunkChars.value = String(s.chunkMaxChars || CHUNKING_DEFAULT_CHARS[gsChunkMode.value] || 650);
  gsPrefetch.value = String(s.prefetchCount ?? 2);
  gsCorner.value = s.playerCorner || 'bottom-right';
  gsTheme.value = s.theme || 'auto';
  gsFallback.checked = s.autoFallbackToWebSpeech !== false;
  gsHighlight.checked = s.highlightSpoken !== false;

  const resolved = resolveReadingFilters(s);
  applyReadingFiltersToForm(resolved.profile, resolved);
}

generalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  config.settings = {
    ...config.settings,
    chunkingMode: gsChunkMode.value,
    chunkMaxChars: Math.max(80, Number(gsChunkChars.value) || 650),
    prefetchCount: Math.max(0, Math.min(4, Number(gsPrefetch.value) || 0)),
    playerCorner: gsCorner.value,
    theme: gsTheme.value,
    autoFallbackToWebSpeech: gsFallback.checked,
    highlightSpoken: gsHighlight.checked,
    readingProfile: selectedReadingProfile,
    readingFilters: collectReadingFiltersFromForm(),
  };
  await persist('General settings saved');
});

// Export / Import / Reset
document.getElementById('btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'voxbridge-config.json';
  a.click();
  URL.revokeObjectURL(url);
});

document.getElementById('input-import').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed.providers) || !Array.isArray(parsed.presets)) {
      throw new Error('Invalid VoxBridge config JSON.');
    }
    config = parsed;
    await persist('Configuration imported');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    e.target.value = '';
  }
});

document.getElementById('btn-reset').addEventListener('click', async () => {
  if (!confirm('Reset all VoxBridge providers, presets, and settings to defaults?')) return;
  config = createDefaultConfig();
  await persist('Reset to defaults');
});

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderAll() {
  renderPresets();
  renderProviders();
  renderGeneral();
}

async function init() {
  const res = await sendRuntimeMessage({ type: MSG.GET_CONFIG });
  if (res?.ok && res.config) {
    config = res.config;
    renderAll();
  }
}

init();
