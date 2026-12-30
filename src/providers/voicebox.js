import { arrayBufferToBase64 } from '../shared/browser-api.js';

function cleanBaseUrl(url) {
  return (url || 'http://127.0.0.1:17493').replace(/\/+$/, '');
}

function buildHeaders(provider, extra = {}) {
  const headers = { ...extra };
  if (provider.apiKey && provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  return headers;
}

async function fetchProfiles(provider, signal) {
  const base = cleanBaseUrl(provider.baseUrl);
  const res = await fetch(`${base}/profiles`, {
    method: 'GET',
    headers: buildHeaders(provider),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Voicebox /profiles failed (${res.status})`);
  }
  const data = await res.json();
  const list = Array.isArray(data) ? data : (data.profiles || data.items || []);
  return list.map((p) => ({
    id: String(p.id ?? p.profile_id ?? p.name ?? ''),
    name: p.name ? `${p.name}${p.language ? ` (${p.language})` : ''}` : String(p.id),
    language: p.language || '',
  })).filter((p) => p.id);
}

export async function testVoicebox(provider) {
  const base = cleanBaseUrl(provider.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      headers: buildHeaders(provider),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    let info = '';
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const data = await res.json();
      const gpu = data.gpu || data.device || data.backend || '';
      const loaded = data.model_loaded ? 'model loaded' : (data.status || 'online');
      info = [loaded, gpu].filter(Boolean).join(' · ');
    }
    let profileCount = 0;
    try {
      const profiles = await fetchProfiles(provider, controller.signal);
      profileCount = profiles.length;
    } catch {
      // Optional
    }
    return {
      ok: true,
      message: `Connected to Voicebox${info ? ` (${info})` : ''}${profileCount ? ` — ${profileCount} voice profile(s)` : ''}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Cannot reach Voicebox at ${base}: ${err.name === 'AbortError' ? 'Timed out' : err.message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function listVoiceboxVoices(provider) {
  try {
    return await fetchProfiles(provider);
  } catch {
    return [];
  }
}

export async function listVoiceboxModels(provider) {
  if (!provider?.baseUrl || !/^https?:\/\//i.test(String(provider.baseUrl).trim())) {
    return [];
  }
  const base = cleanBaseUrl(provider.baseUrl);
  const urlStr = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
  if (!/^https?:\/\//i.test(urlStr)) return [];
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
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const id = typeof item === 'string' ? item.trim() : typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id || /whisper|transcrib/i.test(id) || seen.has(id)) continue;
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

export async function synthesizeVoicebox(provider, preset, text, signal) {
  const base = cleanBaseUrl(provider.baseUrl);
  const speed = Number(preset.speed) || 1.0;

  // Optional OpenAI-compatible path inside Voicebox (/v1/audio/speech)
  if (provider.useOpenAICompat) {
    const res = await fetch(`${base}/v1/audio/speech`, {
      method: 'POST',
      headers: buildHeaders(provider, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model: preset.model || provider.defaultModel || 'qwen3-tts',
        voice: preset.voice || 'default',
        input: text,
        speed,
        response_format: 'wav',
      }),
      signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Voicebox /v1/audio/speech failed (${res.status}): ${detail.slice(0, 180)}`);
    }
    const mimeType = (res.headers.get('content-type') || 'audio/wav').split(';')[0];
    const buffer = await res.arrayBuffer();
    return { audioBase64: arrayBufferToBase64(buffer), mimeType };
  }

  // Native Voicebox /generate workflow
  let profileId = preset.voice || '';
  if (!profileId) {
    const profiles = await fetchProfiles(provider, signal).catch(() => []);
    if (profiles.length > 0) {
      profileId = profiles[0].id;
    }
  }

  // If no profile ID could be resolved, try Voicebox's OpenAI-compatible endpoint automatically
  if (!profileId) {
    const fallbackRes = await fetch(`${base}/v1/audio/speech`, {
      method: 'POST',
      headers: buildHeaders(provider, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model: preset.model || provider.defaultModel || 'qwen3-tts',
        voice: 'default',
        input: text,
        speed,
      }),
      signal,
    });
    if (!fallbackRes.ok) {
      throw new Error('Voicebox has no voice profiles yet. Create a voice profile in Voicebox or select one in VoxBridge Options.');
    }
    const mimeType = (fallbackRes.headers.get('content-type') || 'audio/wav').split(';')[0];
    const buffer = await fallbackRes.arrayBuffer();
    return { audioBase64: arrayBufferToBase64(buffer), mimeType };
  }

  const payload = {
    text,
    profile_id: profileId,
    language: provider.language || 'en',
  };
  if (preset.model || provider.defaultModel) {
    payload.model = preset.model || provider.defaultModel;
  }
  if (speed !== 1.0) {
    payload.speed = speed;
  }

  const genRes = await fetch(`${base}/generate`, {
    method: 'POST',
    headers: buildHeaders(provider, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal,
  });

  if (!genRes.ok) {
    const detail = await genRes.text().catch(() => '');
    throw new Error(`Voicebox /generate failed (${genRes.status}): ${detail.slice(0, 180)}`);
  }

  const contentType = (genRes.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('audio/') || contentType.includes('application/octet-stream')) {
    const buffer = await genRes.arrayBuffer();
    return {
      audioBase64: arrayBufferToBase64(buffer),
      mimeType: contentType.includes('audio/') ? contentType.split(';')[0] : 'audio/wav',
    };
  }

  // Voicebox JSON response containing generation id or audio URL
  const data = await genRes.json();
  const generationId = data.id || data.generation_id;
  const audioUrl = data.audio_url
    ? (data.audio_url.startsWith('http') ? data.audio_url : `${base}${data.audio_url.startsWith('/') ? '' : '/'}${data.audio_url}`)
    : generationId
      ? `${base}/audio/${encodeURIComponent(generationId)}`
      : null;

  if (!audioUrl) {
    throw new Error('Voicebox /generate did not return an audio file or generation ID.');
  }

  // Queued generations can return 404 until the WAV has been written.
  const pending = generationId && ['queued', 'pending', 'generating', 'processing'].includes(data.status);
  const getAudio = () => fetch(audioUrl, { method: 'GET', headers: buildHeaders(provider), signal });
  let audioRes = await getAudio();
  for (let attempt = 0; pending && audioRes.status === 404 && attempt < 42; attempt++) {
    await new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason || new Error('Cancelled'));
      const timer = setTimeout(() => {
        signal?.removeEventListener?.('abort', cancel);
        resolve();
      }, Math.min(250 * (attempt + 1), 1000));
      function cancel() {
        clearTimeout(timer);
        reject(signal.reason || new Error('Cancelled'));
      }
      signal?.addEventListener?.('abort', cancel, { once: true });
    });
    audioRes = await getAudio();
  }
  if (!audioRes.ok) {
    throw new Error(`Voicebox audio fetch failed (${audioRes.status})`);
  }
  const audioMime = (audioRes.headers.get('content-type') || 'audio/wav').split(';')[0];
  const audioBuffer = await audioRes.arrayBuffer();
  return { audioBase64: arrayBufferToBase64(audioBuffer), mimeType: audioMime };
}

export async function handoffVoiceboxSpeak(provider, preset, text) {
  const base = cleanBaseUrl(provider.baseUrl);
  let profileId = preset.voice || '';
  if (!profileId) {
    const profiles = await fetchProfiles(provider).catch(() => []);
    if (profiles.length > 0) profileId = profiles[0].id;
  }

  const payload = {
    text,
    language: provider.language || 'en',
  };
  if (profileId) payload.profile_id = profileId;
  if (preset.model || provider.defaultModel) {
    payload.model = preset.model || provider.defaultModel;
  }

  const res = await fetch(`${base}/speak`, {
    method: 'POST',
    headers: buildHeaders(provider, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Voicebox /speak failed (${res.status}): ${detail.slice(0, 180)}`);
  }

  return { ok: true, message: 'Sent to Voicebox desktop player' };
}
