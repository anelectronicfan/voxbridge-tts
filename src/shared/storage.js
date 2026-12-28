import { storageGet, storageSet } from './browser-api.js';
import {
  STORAGE_KEY,
  READING_PROFILES,
  READING_PROFILE_DEFAULTS,
  createDefaultConfig,
} from './constants.js';

const ALLOWED_PROVIDER_TYPES = new Set([
  'voicebox',
  'openai_compat',
  'elevenlabs',
  'custom_http',
  'kokoro_browser',
  'web_speech',
]);

function sanitizeProviderUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return trimmed;
  } catch {
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }
}

function sanitizeProviders(list, fallback) {
  if (!Array.isArray(list) || list.length === 0) return fallback;
  const cleaned = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const type = ALLOWED_PROVIDER_TYPES.has(item.type) ? item.type : 'openai_compat';
    const copy = { ...item, type };
    if ('baseUrl' in copy) {
      copy.baseUrl = sanitizeProviderUrl(copy.baseUrl);
    }
    cleaned.push(copy);
  }
  return cleaned.length > 0 ? cleaned : fallback;
}

function mergeConfig(stored) {
  const defaults = createDefaultConfig();
  if (!stored || typeof stored !== 'object') {
    return defaults;
  }

  const storedSettings = stored.settings && typeof stored.settings === 'object' ? stored.settings : {};
  const rawProfile = storedSettings.readingProfile || defaults.settings.readingProfile;
  const readingProfile = READING_PROFILE_DEFAULTS[rawProfile] ? rawProfile : READING_PROFILES.CLEAN;
  const profileBase = READING_PROFILE_DEFAULTS[readingProfile];
  const storedFilters =
    storedSettings.readingFilters && typeof storedSettings.readingFilters === 'object'
      ? storedSettings.readingFilters
      : {};

  return {
    version: defaults.version,
    defaultPresetId: stored.defaultPresetId || defaults.defaultPresetId,
    settings: {
      ...defaults.settings,
      ...storedSettings,
      readingProfile,
      readingFilters: {
        ...profileBase,
        ...storedFilters,
      },
    },
    providers: sanitizeProviders(stored.providers, defaults.providers),
    presets: Array.isArray(stored.presets) && stored.presets.length > 0
      ? stored.presets
      : defaults.presets,
  };
}

export function redactConfigForContentScript(config) {
  if (!config || typeof config !== 'object') return config;
  return {
    ...config,
    providers: Array.isArray(config.providers)
      ? config.providers.map((prov) => ({
          id: prov.id,
          name: prov.name,
          type: prov.type,
          defaultModel: prov.defaultModel || '',
          modelId: prov.modelId || '',
          device: prov.device || '',
          dtype: prov.dtype || '',
        }))
      : [],
  };
}

export async function loadConfig() {
  const result = await storageGet(STORAGE_KEY);
  const config = mergeConfig(result[STORAGE_KEY]);
  // Ensure defaultPresetId points to an existing preset
  if (!config.presets.some((p) => p.id === config.defaultPresetId) && config.presets.length > 0) {
    config.defaultPresetId = config.presets[0].id;
  }
  return config;
}

export async function saveConfig(config) {
  const merged = mergeConfig(config);
  await storageSet({ [STORAGE_KEY]: merged });
  return merged;
}

export function resolvePresetAndProvider(config, presetId) {
  const preset =
    config.presets.find((p) => p.id === presetId) ||
    config.presets.find((p) => p.id === config.defaultPresetId) ||
    config.presets[0];

  const provider = preset
    ? config.providers.find((prov) => prov.id === preset.providerId) || config.providers[0]
    : config.providers[0];

  return { preset, provider };
}
