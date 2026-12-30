/**
 * Pure helpers for preset Voice and Model dropdown controls in Options UI.
 * Discovery results stay in memory on the options page; presets store plain IDs.
 */

export function providerKey(p) {
  return JSON.stringify([p?.id, p?.type, p?.baseUrl, p?.useOpenAICompat]);
}

export function voiceLabel(preset, providers = [], voiceLists = new Map()) {
  const p = Array.isArray(providers) ? providers.find((item) => item.id === preset?.providerId) : null;
  const match = p && voiceLists?.get?.(providerKey(p))?.find((v) => v.id === preset?.voice);
  return (
    match?.name ||
    (/^[a-f0-9-]{36}$/i.test(preset?.voice || '') ? 'Saved profile (edit to resolve)' : preset?.voice)
  );
}

export function customField(select, doc = document) {
  return doc.getElementById(select.id + '-custom');
}

export function choiceValue(select, doc = document) {
  const field = customField(select, doc);
  return field.disabled ? select.value : field.value.trim();
}

export function syncCustom(select, doc = document) {
  const field = customField(select, doc);
  const manual = select.selectedOptions[0]?.dataset.manual === 'true';
  field.hidden = field.disabled = !manual;
  field.required = manual;
  field.pattern = '.*\\S.*';
}

export function fillChoices(
  select,
  entries,
  current,
  defaultLabel,
  reset = false,
  { isVoice = false, doc = document, OptionCtor = Option } = {}
) {
  const field = customField(select, doc);
  const manual = !reset && !field.disabled;
  if (reset) field.value = '';
  const options = new Map([['', defaultLabel]]);
  for (const { id, name } of entries) {
    if (id) options.set(id, name || id);
  }
  if (current && !manual && !options.has(current)) {
    options.set(current, 'Unlisted ID · ' + current);
  }
  select.replaceChildren();
  for (const [value, label] of options) {
    select.add(new OptionCtor(label, value));
  }
  const other = new OptionCtor(isVoice ? 'Enter voice ID manually…' : 'Add custom model…', '');
  other.dataset.manual = 'true';
  select.add(other);
  if (manual) other.selected = true;
  else select.value = current;
  syncCustom(select, doc);
}

export function fillModels(
  provider,
  current,
  discovered = [],
  reset = false,
  { select, presets = [], doc = document, OptionCtor = Option } = {}
) {
  const ids = new Set(discovered);
  if (provider.type === 'voicebox' && provider.useOpenAICompat) {
    for (const id of ['tts-1', 'tts-1-hd', 'qwen', 'qwen_custom_voice', 'qwen_voice_design', 'kokoro']) {
      ids.add(id);
    }
  } else {
    ids.add(provider.defaultModel || provider.modelId);
    if (
      provider.type === 'openai_compat' &&
      /^https:\/\/api\.openai\.com\/v1\/?$/.test(provider.baseUrl || '')
    ) {
      for (const id of ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd']) ids.add(id);
    }
  }
  for (const preset of presets) {
    if (preset.providerId === provider.id && preset.model) ids.add(preset.model);
  }
  const label = provider.defaultModel || provider.modelId;
  fillChoices(
    select,
    Array.from(ids, (id) => ({ id })),
    current,
    label ? 'Provider default (' + label + ')' : 'Provider default',
    reset,
    { isVoice: false, doc, OptionCtor }
  );
}
