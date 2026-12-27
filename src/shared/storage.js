import { storageGet, storageSet } from './browser-api.js';
import {
  STORAGE_KEY,
  READING_PROFILES,
  READING_PROFILE_DEFAULTS,
  createDefaultConfig,
} from './constants.js';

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
    providers: Array.isArray(stored.providers) && stored.providers.length > 0
      ? stored.providers
      : defaults.providers,
    presets: Array.isArray(stored.presets) && stored.presets.length > 0
      ? stored.presets
      : defaults.presets,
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
