import { arrayBufferToBase64 } from '../shared/browser-api.js';

function cleanBaseUrl(url) {
  return (url || 'https://api.elevenlabs.io/v1').replace(/\/+$/, '');
}

function buildHeaders(provider, extra = {}) {
  const headers = { ...extra };
  if (provider.apiKey && provider.apiKey.trim()) {
    headers['xi-api-key'] = provider.apiKey.trim();
  }
  return headers;
}

export async function testElevenLabs(provider) {
  if (!provider.apiKey || !provider.apiKey.trim()) {
    return { ok: false, message: 'Add your ElevenLabs API key first.' };
  }
  const base = cleanBaseUrl(provider.baseUrl);
  try {
    const res = await fetch(`${base}/voices`, {
      method: 'GET',
      headers: buildHeaders(provider),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const data = await res.json();
    const count = Array.isArray(data.voices) ? data.voices.length : 0;
    return { ok: true, message: `Connected to ElevenLabs — ${count} voice(s) available` };
  } catch (err) {
    return { ok: false, message: `ElevenLabs error: ${err.message}` };
  }
}

export async function listElevenLabsVoices(provider) {
  if (!provider.apiKey || !provider.apiKey.trim()) return [];
  const base = cleanBaseUrl(provider.baseUrl);
  try {
    const res = await fetch(`${base}/voices`, {
      method: 'GET',
      headers: buildHeaders(provider),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.voices || []).map((v) => ({
      id: v.voice_id,
      name: `${v.name}${v.category ? ` (${v.category})` : ''}`,
    }));
  } catch {
    return [];
  }
}

export async function synthesizeElevenLabs(provider, preset, text, signal) {
  if (!provider.apiKey || !provider.apiKey.trim()) {
    throw new Error('ElevenLabs API key is not configured.');
  }
  const voiceId = preset.voice || '21m00Tcm4TlvDq8ikWAM'; // Rachel fallback
  const base = cleanBaseUrl(provider.baseUrl);
  const outputFormat = provider.outputFormat || 'mp3_44100_128';
  const url = `${base}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(outputFormat)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: buildHeaders(provider, {
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    }),
    body: JSON.stringify({
      text,
      model_id: preset.model || provider.defaultModel || 'eleven_flash_v2_5',
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.75,
        speed: Math.min(1.2, Math.max(0.7, Number(preset.speed) || 1.0)),
      },
    }),
    signal,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`ElevenLabs TTS failed (${res.status}): ${detail.slice(0, 180)}`);
  }

  const mimeType = (res.headers.get('content-type') || 'audio/mpeg').split(';')[0];
  const buffer = await res.arrayBuffer();
  return { audioBase64: arrayBufferToBase64(buffer), mimeType };
}
