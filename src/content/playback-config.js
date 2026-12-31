/**
 * Pure playback configuration helpers shared by AudioQueue and content.js
 * (EXTRACT_PREVIEW dry-runs): preset/provider resolution, effective chunking,
 * and playback-rate clamping. No DOM, audio, or messaging side effects.
 */

import { CHUNKING_MODES, CHUNKING_DEFAULT_CHARS } from '../shared/constants.js';

export const MIN_PLAYBACK_RATE = 0.5;
export const MAX_PLAYBACK_RATE = 2.5;

export function clampPlaybackRate(value) {
  return Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, Number(value) || 1.0));
}

/**
 * Content-script twin of storage.js resolvePresetAndProvider (kept separate so
 * the content bundle never pulls in storage APIs). Null-safe for missing config.
 */
export function resolvePlaybackPreset(config, presetId) {
  if (!config) return { preset: null, provider: null };
  const presets = Array.isArray(config.presets) ? config.presets : [];
  const providers = Array.isArray(config.providers) ? config.providers : [];
  const preset =
    presets.find((p) => p.id === presetId) ||
    presets.find((p) => p.id === config.defaultPresetId) ||
    presets[0];
  const provider = preset
    ? providers.find((pr) => pr.id === preset.providerId) || providers[0]
    : providers[0];
  return { preset, provider };
}

export function resolveEffectiveChunking(
  config,
  presetId,
  { chunkingModeOverride = null, chunkMaxCharsOverride = null } = {}
) {
  const presets = Array.isArray(config?.presets) ? config.presets : [];
  const preset =
    presets.find((p) => p.id === presetId) ||
    presets.find((p) => p.id === config?.defaultPresetId) ||
    presets[0] ||
    null;
  const settings = config?.settings || {};

  let mode = chunkingModeOverride;
  if (!mode) {
    if (preset?.chunkingMode && preset.chunkingMode !== CHUNKING_MODES.INHERIT) {
      mode = preset.chunkingMode;
    } else {
      mode = settings.chunkingMode || CHUNKING_MODES.BALANCED;
    }
  }

  let maxChars = null;
  if (chunkMaxCharsOverride && Number(chunkMaxCharsOverride) > 0) {
    maxChars = Number(chunkMaxCharsOverride);
  } else if (chunkingModeOverride) {
    // Use the sensible default cap for the live-selected mode
    maxChars = CHUNKING_DEFAULT_CHARS[mode] || 650;
  } else if (preset?.chunkMaxChars && Number(preset.chunkMaxChars) > 0) {
    maxChars = Number(preset.chunkMaxChars);
  } else if (
    preset?.chunkingMode &&
    preset.chunkingMode !== CHUNKING_MODES.INHERIT &&
    preset.chunkingMode !== settings.chunkingMode
  ) {
    maxChars = CHUNKING_DEFAULT_CHARS[mode] || 650;
  } else if (settings.chunkMaxChars && Number(settings.chunkMaxChars) > 0) {
    maxChars = Number(settings.chunkMaxChars);
  } else {
    maxChars = CHUNKING_DEFAULT_CHARS[mode] || 650;
  }

  const prefetchCount =
    preset?.prefetchCount !== null && preset?.prefetchCount !== undefined && preset?.prefetchCount !== ''
      ? Math.max(0, Math.min(4, Number(preset.prefetchCount)))
      : Math.max(0, Math.min(4, Number(settings.prefetchCount ?? 2)));

  return { mode, maxChars, prefetchCount };
}
