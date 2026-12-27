import {
  CHUNKING_MODES,
  CHUNKING_DEFAULT_CHARS,
  resolveReadingFilters,
} from './constants.js';

/**
 * Splits text into configurable speakable chunks:
 * - 'sentence':  Sentence-by-sentence (fastest time-to-first-audio; ideal for lists/skimming)
 * - 'balanced':  Groups 2-4 sentences up to maxChars (smooth prosody + responsive start)
 * - 'paragraph': Keeps whole paragraphs together up to maxChars (natural story/article narration)
 * - 'full':      Sends the entire text in one pass (capped only at maxChars if set > 0)
 */

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc',
  'fig', 'no', 'vol', 'inc', 'ltd', 'co', 'corp', 'dept', 'est',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'e.g', 'i.e', 'u.s', 'u.k', 'u.n', 'a.m', 'p.m',
]);

const BARE_URL_PATTERN = /https?:\/\/[^\s<>()]+/gi;

export function isSpeakableChunk(text) {
  if (!text) return false;
  return /[\p{L}\p{N}]/u.test(text);
}

export function normalizeTextForSpeech(text) {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Formats a display chunk into clean spoken text for neural & browser TTS engines
 * (without altering the display chunk used for DOM highlighting).
 * Honors active US-13 reading verbosity filters (stripEmojis, stripHashtags, shortenUrls).
 */
export function formatTextForSpeech(text, options = null) {
  if (!text) return '';
  const filters = resolveReadingFilters(options);
  let out = normalizeTextForSpeech(text);

  // Replace bare URLs with a concise spoken hostname ("link to x.com") when enabled
  if (filters.shortenUrls !== false) {
    out = out.replace(BARE_URL_PATTERN, (rawUrl) => {
      const trailingMatch = rawUrl.match(/[.,;:!?)\]"'”’]+$/);
      const trailing = trailingMatch ? trailingMatch[0] : '';
      const cleanUrl = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;
      const hostMatch = cleanUrl.match(/^https?:\/\/(?:www\.)?([^/?#]+)/i);
      if (!hostMatch) return rawUrl;
      const host = hostMatch[1].toLowerCase();
      return `link to ${host}${trailing}`;
    });
  }

  // Strip pictographic emojis so TTS doesn't speak "fishing pole" for 🎣
  if (filters.stripEmojis) {
    out = out
      .replace(
        /(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu,
        ' '
      )
      .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, ' ')
      .replace(/[\uFE0E\uFE0F]/g, '');
  }

  // Clean trailing hashtag clusters (#movie #friscoking) and inline # prefixes (#harrypotter -> harrypotter)
  if (filters.stripHashtags) {
    out = out
      .replace(/(?:^|\s)(?:#[A-Za-z][A-Za-z0-9_]*)(?:\s+#[A-Za-z][A-Za-z0-9_]*)*(?=\s*$)/gm, '')
      .replace(/(^|[\s(\[{"'“‘])#([A-Za-z][A-Za-z0-9_]*)/g, '$1$2');
  }

  // Normalize Unicode minus U+2212 ("−") so Kokoro doesn't silently drop it
  out = out
    .replace(/(\s|^|[(\[{"'“‘])\u2212(?=\s|$|[.,;:!?)\]"'”’])/g, '$1minus')
    .replace(/(\s|^|[(\[{"'“‘])\u2212(?=\d)/g, '$1minus ')
    .replace(/\u2212/g, ' minus ');

  // Clean common shorthand/symbols that Kokoro mispronounces
  out = out
    .replace(/(^|[\s(\[{"'“‘])~(?=\s*\$?\d)/g, '$1about ')
    .replace(/\bvs\.(?=\s|$|[),;:])/gi, 'versus')
    .replace(/[\u25B6\u25B8\u25BA]/g, ' ');

  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

function maskBareUrls(text) {
  const urls = [];
  const masked = text.replace(BARE_URL_PATTERN, (rawUrl) => {
    const trailingMatch = rawUrl.match(/[.,;:!?)\]"'”’]+$/);
    const trailing = trailingMatch ? trailingMatch[0] : '';
    const cleanUrl = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;
    const idx = urls.length;
    urls.push(cleanUrl);
    return `VBURLTOKEN${idx}END${trailing}`;
  });
  return { masked, urls };
}

function unmaskBareUrls(text, urls) {
  if (!urls || urls.length === 0) return text;
  return text.replace(/VBURLTOKEN(\d+)END/g, (m, idxStr) => {
    const idx = Number(idxStr);
    return idx >= 0 && idx < urls.length ? urls[idx] : m;
  });
}

function splitLongClause(sentence, maxLen) {
  if (!maxLen || sentence.length <= maxLen) return [sentence];
  const parts = [];
  let remaining = sentence.trim();

  while (remaining.length > maxLen) {
    const windowStr = remaining.slice(0, maxLen);
    let splitIdx = -1;

    for (const pattern of [/[;:]\s+/g, /[—–]\s*/g, /,\s+/g, /\s+/g]) {
      let match;
      let lastIdx = -1;
      while ((match = pattern.exec(windowStr)) !== null) {
        if (match.index > maxLen * 0.35) {
          lastIdx = match.index + match[0].length;
        }
      }
      if (lastIdx !== -1) {
        splitIdx = lastIdx;
        break;
      }
    }

    if (splitIdx === -1) splitIdx = maxLen;
    parts.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }

  if (remaining) parts.push(remaining);
  return parts;
}

function shouldMergeWithPrevious(prev, next, maxLen) {
  if (maxLen && prev.length + next.length + 1 > maxLen) return false;
  const lastWordMatch = prev.match(/([A-Za-z.]+)\.$/);
  if (lastWordMatch) {
    const token = lastWordMatch[1].toLowerCase().replace(/\.$/, '');
    if (ABBREVIATIONS.has(token)) return true;
  }
  if (prev.length < 18 && !/[!?]$/.test(prev)) return true;
  return false;
}

function fallbackSentenceSplit(text) {
  const results = [];
  let buffer = '';
  const tokens = text.split(/(\s+)/);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    buffer += tok;
    if (/[.!?]["'”’)\]]*$/.test(tok)) {
      const clean = tok.replace(/["'”’)\]]+$/g, '').replace(/\.$/, '').toLowerCase();
      if (!ABBREVIATIONS.has(clean) && !/^\d+$/.test(clean)) {
        const trimmed = buffer.trim();
        if (trimmed) results.push(trimmed);
        buffer = '';
      }
    }
  }
  if (buffer.trim()) results.push(buffer.trim());
  return results;
}

function splitParagraphIntoSentences(para, maxLen) {
  const { masked, urls } = maskBareUrls(para);
  let rawSentences = [];
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
      for (const seg of segmenter.segment(masked)) {
        const s = seg.segment.trim();
        if (s) rawSentences.push(s);
      }
    } catch {
      rawSentences = fallbackSentenceSplit(masked);
    }
  } else {
    rawSentences = fallbackSentenceSplit(masked);
  }

  const merged = [];
  for (const s of rawSentences) {
    const prev = merged[merged.length - 1];
    if (prev && shouldMergeWithPrevious(prev, s, maxLen)) {
      merged[merged.length - 1] = `${prev} ${s}`;
    } else {
      merged.push(s);
    }
  }

  const out = [];
  for (const s of merged) {
    for (const c of splitLongClause(s, maxLen)) {
      const restored = unmaskBareUrls(c.trim(), urls).trim();
      if (isSpeakableChunk(restored)) out.push(restored);
    }
  }
  return out;
}

function packSentences(sentences, maxChars) {
  const packed = [];
  let current = '';
  for (const s of sentences) {
    if (!current) {
      current = s;
    } else if (current.length + 1 + s.length <= maxChars) {
      current = `${current} ${s}`;
    } else {
      packed.push(current);
      current = s;
    }
  }
  if (current) packed.push(current);
  return packed;
}

export function splitIntoSentences(rawText, maxSentenceLength = 320) {
  return splitIntoChunks(rawText, {
    mode: CHUNKING_MODES.SENTENCE,
    maxChars: maxSentenceLength,
  });
}

export function splitIntoChunks(rawText, { mode = CHUNKING_MODES.BALANCED, maxChars = null } = {}) {
  const normalized = normalizeTextForSpeech(rawText);
  if (!normalized) return [];

  const effectiveMode =
    mode && mode !== CHUNKING_MODES.INHERIT ? mode : CHUNKING_MODES.BALANCED;
  const resolvedMax =
    Number(maxChars) > 0
      ? Number(maxChars)
      : (CHUNKING_DEFAULT_CHARS[effectiveMode] || 650);

  if (effectiveMode === CHUNKING_MODES.FULL) {
    if (!isSpeakableChunk(normalized)) return [];
    if (normalized.length <= resolvedMax) {
      return [normalized];
    }
    // Only split mega-articles at paragraph/sentence boundaries if they exceed the cap
    const paragraphs = normalized.split(/\n+/).map((p) => p.trim()).filter(isSpeakableChunk);
    const chunks = [];
    let current = '';
    for (const p of paragraphs) {
      if (!current) {
        if (p.length <= resolvedMax) {
          current = p;
        } else {
          chunks.push(...packSentences(splitParagraphIntoSentences(p, resolvedMax), resolvedMax));
        }
      } else if (current.length + 2 + p.length <= resolvedMax) {
        current = `${current}\n\n${p}`;
      } else {
        chunks.push(current);
        if (p.length <= resolvedMax) {
          current = p;
        } else {
          chunks.push(...packSentences(splitParagraphIntoSentences(p, resolvedMax), resolvedMax));
          current = '';
        }
      }
    }
    if (current) chunks.push(current);
    return chunks.filter(isSpeakableChunk);
  }

  const paragraphs = normalized.split(/\n+/).map((p) => p.trim()).filter(isSpeakableChunk);
  const chunks = [];

  if (effectiveMode === CHUNKING_MODES.PARAGRAPH) {
    for (const para of paragraphs) {
      if (para.length <= resolvedMax) {
        chunks.push(para);
      } else {
        const sents = splitParagraphIntoSentences(para, resolvedMax);
        chunks.push(...packSentences(sents, resolvedMax));
      }
    }
    return chunks.filter(isSpeakableChunk);
  }

  if (effectiveMode === CHUNKING_MODES.BALANCED) {
    for (const para of paragraphs) {
      const sents = splitParagraphIntoSentences(para, resolvedMax);
      chunks.push(...packSentences(sents, resolvedMax));
    }
    return chunks.filter(isSpeakableChunk);
  }

  // Default: 'sentence'
  for (const para of paragraphs) {
    chunks.push(...splitParagraphIntoSentences(para, resolvedMax));
  }
  return chunks.filter(isSpeakableChunk);
}
