import { arrayBufferToBase64 } from '../shared/browser-api.js';

function getByPath(obj, pathStr) {
  if (!pathStr) return obj;
  return pathStr.split('.').reduce((acc, key) => (acc && acc[key] !== undefined ? acc[key] : undefined), obj);
}

function renderTemplate(template, vars) {
  const jsonEscaped = (val) => JSON.stringify(String(val ?? '')).slice(1, -1);
  return template
    .replace(/\{\{text\}\}/g, jsonEscaped(vars.text))
    .replace(/\{\{voice\}\}/g, jsonEscaped(vars.voice))
    .replace(/\{\{model\}\}/g, jsonEscaped(vars.model))
    .replace(/\{\{speed\}\}/g, String(vars.speed ?? 1.0));
}

function parseHeaders(provider) {
  const headers = { 'Content-Type': 'application/json' };
  if (provider.apiKey && provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  if (provider.headersJson && provider.headersJson.trim()) {
    try {
      Object.assign(headers, JSON.parse(provider.headersJson));
    } catch {
      // Ignore malformed optional headers
    }
  }
  return headers;
}

function assertHttpUrl(rawUrl, label = 'Custom HTTP URL') {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:/i.test(trimmed)) {
      throw new Error(`${label} must use http:// or https://.`);
    }
    throw new Error(`${label} is not a valid URL.`);
  }
  if (typeof URL === 'function') {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`${label} is not a valid URL.`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`${label} must use http:// or https://.`);
    }
    return parsed.toString();
  }
  return trimmed;
}

export async function testCustomHttp(provider) {
  if (!provider?.baseUrl) {
    return { ok: false, message: 'Enter a custom endpoint URL first.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const result = await synthesizeCustomHttp(
      provider,
      { voice: '', model: '', speed: 1.0 },
      'Hello.',
      controller.signal
    );
    if (result.audioBase64) {
      return { ok: true, message: `Custom endpoint returned ${result.mimeType} audio successfully.` };
    }
    return { ok: false, message: 'Endpoint responded without audio data.' };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? 'Timed out' : err?.message || String(err);
    return { ok: false, message: `Custom HTTP error: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeCustomHttp(provider, preset, text, signal) {
  if (!provider?.baseUrl) {
    throw new Error('Custom HTTP provider is missing a URL.');
  }
  assertHttpUrl(provider.baseUrl);
  const method = (provider.method || 'POST').toUpperCase();
  const headers = parseHeaders(provider);
  const template =
    provider.bodyTemplate ||
    '{"text": "{{text}}", "voice": "{{voice}}", "model": "{{model}}", "speed": {{speed}}}';

  const vars = {
    text,
    voice: preset.voice || '',
    model: preset.model || provider.defaultModel || '',
    speed: Number(preset.speed) || 1.0,
  };

  let url = provider.baseUrl;
  const fetchOptions = { method, headers, signal };

  if (method === 'GET') {
    url = url
      .replace(/\{\{text\}\}/g, encodeURIComponent(vars.text))
      .replace(/\{\{voice\}\}/g, encodeURIComponent(vars.voice))
      .replace(/\{\{model\}\}/g, encodeURIComponent(vars.model))
      .replace(/\{\{speed\}\}/g, encodeURIComponent(String(vars.speed)));
    delete headers['Content-Type'];
  } else {
    fetchOptions.body = renderTemplate(template, vars);
  }

  assertHttpUrl(url);
  const res = await fetch(url, fetchOptions);
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Custom HTTP failed (${res.status}): ${detail.slice(0, 180)}`);
  }

  const mode = provider.responseMode || 'binary';
  if (mode === 'json_base64') {
    const data = await res.json();
    const b64 = getByPath(data, provider.responsePath || 'audio');
    if (!b64 || typeof b64 !== 'string') {
      throw new Error(`Could not find base64 audio at path "${provider.responsePath || 'audio'}"`);
    }
    const cleaned = b64.includes(',') ? b64.split(',')[1] : b64;
    return { audioBase64: cleaned, mimeType: provider.responseMime || 'audio/wav' };
  }

  if (mode === 'json_url') {
    const data = await res.json();
    const audioUrl = getByPath(data, provider.responsePath || 'audio_url');
    if (!audioUrl || typeof audioUrl !== 'string') {
      throw new Error(`Could not find audio URL at path "${provider.responsePath || 'audio_url'}"`);
    }
    const resolvedUrl = assertHttpUrl(new URL(audioUrl, provider.baseUrl).toString(), 'Custom HTTP audio_url');
    const audioRes = await fetch(resolvedUrl, { method: 'GET', headers, signal });
    if (!audioRes.ok) throw new Error(`Failed fetching audio URL (${audioRes.status})`);
    const buffer = await audioRes.arrayBuffer();
    const mimeType = (audioRes.headers.get('content-type') || provider.responseMime || 'audio/wav').split(';')[0];
    return { audioBase64: arrayBufferToBase64(buffer), mimeType };
  }

  const buffer = await res.arrayBuffer();
  const headerMime = (res.headers.get('content-type') || '').split(';')[0];
  const mimeType = headerMime.startsWith('audio/') ? headerMime : (provider.responseMime || 'audio/wav');
  return { audioBase64: arrayBufferToBase64(buffer), mimeType };
}
