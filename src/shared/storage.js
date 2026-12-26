import { storageGet, storageSet } from './browser-api.js';
import { STORAGE_KEY, createDefaultConfig } from './constants.js';

function mergeConfig(stored) {
  const defaults = createDefaultConfig();
  if (!stored || typeof stored !== 'object') {
    return defaults;
  }

  return {
    version: defaults.version,
    defaultPresetId: stored.defaultPresetId || defaults.defaultPresetId,
    settings: {
      ...defaults.settings,
      ...(stored.settings || {}),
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
