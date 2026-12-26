import { PROVIDER_TYPES } from '../shared/constants.js';
import { testVoicebox, listVoiceboxVoices, synthesizeVoicebox, handoffVoiceboxSpeak } from './voicebox.js';
import { testOpenAICompat, listOpenAICompatVoices, synthesizeOpenAICompat } from './openai-compat.js';
import { testElevenLabs, listElevenLabsVoices, synthesizeElevenLabs } from './elevenlabs.js';
import { testCustomHttp, synthesizeCustomHttp } from './custom-http.js';
import {
  testKokoroBrowser,
  listKokoroBrowserVoices,
  synthesizeKokoroBrowser,
  cancelKokoroRequests,
} from './kokoro-browser.js';

export async function testProviderConnection(provider) {
  switch (provider.type) {
    case PROVIDER_TYPES.VOICEBOX:
      return testVoicebox(provider);
    case PROVIDER_TYPES.OPENAI_COMPAT:
      return testOpenAICompat(provider);
    case PROVIDER_TYPES.ELEVENLABS:
      return testElevenLabs(provider);
    case PROVIDER_TYPES.CUSTOM_HTTP:
      return testCustomHttp(provider);
    case PROVIDER_TYPES.KOKORO_BROWSER:
      return testKokoroBrowser(provider);
    case PROVIDER_TYPES.WEB_SPEECH:
      return { ok: true, message: 'Built-in browser SpeechSynthesis is always ready (zero network/server required).' };
    default:
      return { ok: false, message: `Unknown provider type: ${provider.type}` };
  }
}

export async function listProviderVoices(provider) {
  switch (provider.type) {
    case PROVIDER_TYPES.VOICEBOX:
      return listVoiceboxVoices(provider);
    case PROVIDER_TYPES.OPENAI_COMPAT:
      return listOpenAICompatVoices(provider);
    case PROVIDER_TYPES.ELEVENLABS:
      return listElevenLabsVoices(provider);
    case PROVIDER_TYPES.KOKORO_BROWSER:
      return listKokoroBrowserVoices();
    case PROVIDER_TYPES.CUSTOM_HTTP:
    case PROVIDER_TYPES.WEB_SPEECH:
    default:
      return [];
  }
}

export async function synthesizeWithProvider(
  provider,
  preset,
  text,
  { signal, onProgress, clientId, token } = {}
) {
  switch (provider.type) {
    case PROVIDER_TYPES.VOICEBOX:
      return synthesizeVoicebox(provider, preset, text, signal);
    case PROVIDER_TYPES.OPENAI_COMPAT:
      return synthesizeOpenAICompat(provider, preset, text, signal);
    case PROVIDER_TYPES.ELEVENLABS:
      return synthesizeElevenLabs(provider, preset, text, signal);
    case PROVIDER_TYPES.CUSTOM_HTTP:
      return synthesizeCustomHttp(provider, preset, text, signal);
    case PROVIDER_TYPES.KOKORO_BROWSER:
      return synthesizeKokoroBrowser(provider, preset, text, onProgress, { clientId, token });
    case PROVIDER_TYPES.WEB_SPEECH:
      return { useWebSpeech: true };
    default:
      throw new Error(`Unsupported provider type: ${provider.type}`);
  }
}

export function cancelProviderSynthesis(clientId, token) {
  return cancelKokoroRequests(clientId, token);
}

export async function triggerVoiceboxHandoff(provider, preset, text) {
  if (provider.type !== PROVIDER_TYPES.VOICEBOX) {
    throw new Error('Desktop hand-off is only supported for Voicebox providers.');
  }
  return handoffVoiceboxSpeak(provider, preset, text);
}
