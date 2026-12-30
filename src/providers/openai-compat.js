import { arrayBufferToBase64 } from '../shared/browser-api.js';
import { KOKORO_VOICES, OPENAI_VOICES } from '../shared/constants.js';

function cleanBaseUrl(url) {
  return (url || 'http://127.0.0.1:8880/v1').replace(/\/+$/, '');
}

function endpointUrl(baseUrl, path) {
  const clean = cleanBaseUrl(baseUrl);
  // Allow users to paste either http://localhost:8880 or http://localhost:8880/v1
  if (clean.endsWith('/v1')) {
    return `${clean}${path}`;
  }
  return `${clean}/v1${path}`;
}

function buildHeaders(provider, extra = {}) {
  const headers = { ...extra };
  if (provider.apiKey && provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  return headers;
}

export async function testOpenAICompat(provider) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const modelsUrl = endpointUrl(provider.baseUrl, '/models');
    const res = await fetch(modelsUrl, {
      method: 'GET',
      headers: buildHeaders(provider),
      signal: controller.signal,
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const count = Array.isArray(data.data) ? data.data.length : (Array.isArray(data) ? data.length : 0);
      return {
        ok: true,
        message: `Connected (${modelsUrl})${count ? ` — ${count} model(s)` : ''}`,
      };
    }

    // Some local servers only implement /audio/voices or /health
    const voicesRes = await fetch(endpointUrl(provider.baseUrl, '/audio/voices'), {
      method: 'GET',
      headers: buildHeaders(provider),
      signal: controller.signal,
    });
    if (voicesRes.ok) {
      return { ok: true, message: `Connected to ${cleanBaseUrl(provider.baseUrl)}` };
    }

    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  } catch (err) {
    return {
      ok: false,
      message: `Connection failed (${cleanBaseUrl(provider.baseUrl)}): ${err.name === 'AbortError' ? 'Timed out' : err.message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function listOpenAICompatVoices(provider) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(endpointUrl(provider.baseUrl, '/audio/voices'), {
      method: 'GET',
      headers: buildHeaders(provider),
      signal: controller.signal,
    });
    if (res.ok) {
      const data = await res.json();
      const raw = Array.isArray(data) ? data : (data.voices || data.data || []);
      if (raw.length > 0) {
        return raw.map((v) => {
          if (typeof v === 'string') return { id: v, name: v };
          return { id: String(v.id || v.voice_id || v.name), name: String(v.name || v.id) };
        });
      }
    }
  } catch {
    // Fall back to curated defaults below
  } finally {
    clearTimeout(timer);
  }

  const lowerUrl = (provider.baseUrl || '').toLowerCase();
  const lowerModel = (provider.defaultModel || '').toLowerCase();
  if (lowerUrl.includes('openai.com')) {
    return OPENAI_VOICES;
  }
  if (lowerModel.includes('kokoro') || lowerUrl.includes('8880')) {
    return KOKORO_VOICES;
  }
  return [...KOKORO_VOICES, ...OPENAI_VOICES];
}

export async function listOpenAICompatModels(provider) {
  if (!provider?.baseUrl || !/^https?:\/\//i.test(String(provider.baseUrl).trim())) {
    return [];
  }
  const urlStr = endpointUrl(provider.baseUrl, '/models');
  let hostname = '';
  try {
    hostname = typeof URL === 'function' ? new URL(urlStr).hostname : (urlStr.match(/^https?:\/\/([^/:?#]+)/i)?.[1] || '');
  } catch {
    return [];
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(urlStr, {
      method: 'GET',
      headers: buildHeaders(provider),
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    const raw = Array.isArray(data)
      ? data
      : Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.models)
          ? data.models
          : [];
    const isOpenAiHost = hostname.toLowerCase() === 'api.openai.com';
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const id = typeof item === 'string' ? item.trim() : typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id) continue;
      const keep = isOpenAiHost ? /tts/i.test(id) : !/whisper|transcrib/i.test(id);
      if (!keep || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeOpenAICompat(provider, preset, text, signal) {
  const url = endpointUrl(provider.baseUrl, '/audio/speech');
  const format = provider.responseFormat || 'mp3';
  const body = {
    model: preset.model || provider.defaultModel || 'kokoro',
    voice: preset.voice || 'af_heart',
    input: text,
    response_format: format,
    speed: Math.min(4.0, Math.max(0.25, Number(preset.speed) || 1.0)),
    ...(preset.extraParams || {}),
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: buildHeaders(provider, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`TTS request failed (${res.status}): ${detail.slice(0, 200)}`);
  }

  const fallbackMime = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    opus: 'audio/opus',
    aac: 'audio/aac',
    flac: 'audio/flac',
    ogg: 'audio/ogg',
  }[format] || 'audio/mpeg';

  const headerMime = (res.headers.get('content-type') || '').split(';')[0];
  const mimeType = headerMime.startsWith('audio/') ? headerMime : fallbackMime;
  const buffer = await res.arrayBuffer();
  return { audioBase64: arrayBufferToBase64(buffer), mimeType };
}
