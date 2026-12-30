import { PROVIDER_TYPES, HTTP_SYNTHESIS_TIMEOUT_MS } from '../shared/constants.js';
import {
  testVoicebox,
  listVoiceboxVoices,
  listVoiceboxModels,
  synthesizeVoicebox,
  handoffVoiceboxSpeak,
} from './voicebox.js';
import {
  testOpenAICompat,
  listOpenAICompatVoices,
  listOpenAICompatModels,
  synthesizeOpenAICompat,
} from './openai-compat.js';
import { testElevenLabs, listElevenLabsVoices, synthesizeElevenLabs } from './elevenlabs.js';
import { testCustomHttp, synthesizeCustomHttp } from './custom-http.js';
import {
  testKokoroBrowser,
  listKokoroBrowserVoices,
  synthesizeKokoroBrowser,
  cancelKokoroRequests,
} from './kokoro-browser.js';

// Track in-flight HTTP synthesis AbortControllers per clientId so pause/skip/stop
// aborts pending cloud/local requests immediately instead of leaving them running.
const activeHttpControllersByClient = new Map();
const latestHttpTokenByClient = new Map();

function recordHttpToken(clientId = 'default', token = null) {
  if (typeof token !== 'number' || !Number.isFinite(token)) return;
  const key = clientId || 'default';
  const prev = latestHttpTokenByClient.get(key) ?? -Infinity;
  if (token > prev) {
    latestHttpTokenByClient.set(key, token);
  }
}

function isHttpTokenSuperseded(clientId = 'default', token = null) {
  if (typeof token !== 'number' || !Number.isFinite(token)) return false;
  const key = clientId || 'default';
  const latest = latestHttpTokenByClient.get(key);
  return typeof latest === 'number' && token < latest;
}

export function cancelHttpRequests(clientId = 'default', minToken = null) {
  const key = clientId || 'default';
  const prev = latestHttpTokenByClient.get(key) ?? 0;
  const nextToken =
    typeof minToken === 'number' && Number.isFinite(minToken)
      ? Math.max(prev, minToken)
      : prev + 1;
  latestHttpTokenByClient.set(key, nextToken);

  const jobs = activeHttpControllersByClient.get(key);
  if (jobs) {
    for (const job of Array.from(jobs)) {
      if (typeof job.token !== 'number' || job.token < nextToken) {
        job.cancelled = true;
        job.controller.abort();
        jobs.delete(job);
      }
    }
    if (jobs.size === 0) {
      activeHttpControllersByClient.delete(key);
    }
  }
  return nextToken;
}

async function runHttpSynthesis(
  fn,
  { signal: externalSignal, clientId = 'default', token = null, timeoutMs = HTTP_SYNTHESIS_TIMEOUT_MS } = {}
) {
  const key = clientId || 'default';
  recordHttpToken(key, token);
  if (isHttpTokenSuperseded(key, token)) {
    return { cancelled: true };
  }

  const controller = new AbortController();
  const job = { controller, token, cancelled: false, timedOut: false };
  let jobs = activeHttpControllersByClient.get(key);
  if (!jobs) {
    jobs = new Set();
    activeHttpControllersByClient.set(key, jobs);
  }
  jobs.add(job);

  const onExternalAbort = () => {
    job.cancelled = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          job.timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const res = await fn(controller.signal);
    if (job.cancelled || isHttpTokenSuperseded(key, token)) {
      return { cancelled: true };
    }
    return res;
  } catch (err) {
    if (job.cancelled || isHttpTokenSuperseded(key, token)) {
      return { cancelled: true };
    }
    if (job.timedOut || err?.name === 'AbortError') {
      throw new Error(`TTS server request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener?.('abort', onExternalAbort);
    }
    const currentJobs = activeHttpControllersByClient.get(key);
    if (currentJobs) {
      currentJobs.delete(job);
      if (currentJobs.size === 0) {
        activeHttpControllersByClient.delete(key);
      }
    }
  }
}

export async function testProviderConnection(provider) {
  if (!provider || typeof provider !== 'object') {
    return { ok: false, message: 'No provider configuration supplied.' };
  }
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
  if (!provider || typeof provider !== 'object') return [];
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

export async function listProviderModels(provider) {
  if (!provider || typeof provider !== 'object') return [];
  switch (provider.type) {
    case PROVIDER_TYPES.VOICEBOX:
      return listVoiceboxModels(provider);
    case PROVIDER_TYPES.OPENAI_COMPAT:
      return listOpenAICompatModels(provider);
    default:
      return [];
  }
}

export async function synthesizeWithProvider(
  provider,
  preset,
  text,
  { signal, onProgress, clientId, token, tabId, timeoutMs } = {}
) {
  const httpOpts = { signal, clientId, token, timeoutMs };
  switch (provider.type) {
    case PROVIDER_TYPES.VOICEBOX:
      return runHttpSynthesis((sig) => synthesizeVoicebox(provider, preset, text, sig), httpOpts);
    case PROVIDER_TYPES.OPENAI_COMPAT:
      return runHttpSynthesis((sig) => synthesizeOpenAICompat(provider, preset, text, sig), httpOpts);
    case PROVIDER_TYPES.ELEVENLABS:
      return runHttpSynthesis((sig) => synthesizeElevenLabs(provider, preset, text, sig), httpOpts);
    case PROVIDER_TYPES.CUSTOM_HTTP:
      return runHttpSynthesis((sig) => synthesizeCustomHttp(provider, preset, text, sig), httpOpts);
    case PROVIDER_TYPES.KOKORO_BROWSER:
      return synthesizeKokoroBrowser(provider, preset, text, onProgress, { clientId, token, tabId });
    case PROVIDER_TYPES.WEB_SPEECH:
      return { useWebSpeech: true };
    default:
      throw new Error(`Unsupported provider type: ${provider.type}`);
  }
}

export function cancelProviderSynthesis(clientId, token) {
  cancelHttpRequests(clientId, token);
  return cancelKokoroRequests(clientId, token);
}

export async function triggerVoiceboxHandoff(provider, preset, text) {
  if (provider.type !== PROVIDER_TYPES.VOICEBOX) {
    throw new Error('Desktop hand-off is only supported for Voicebox providers.');
  }
  return handoffVoiceboxSpeak(provider, preset, text);
}
