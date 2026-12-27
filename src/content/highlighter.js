/**
 * Non-destructive live sentence highlighter using the CSS Custom Highlight API
 * (never mutates React/Vue/SPA DOM nodes). Gracefully becomes a no-op if unsupported.
 */

const HIGHLIGHT_NAME = 'voxbridge-spoken';
const STYLE_ID = 'voxbridge-highlight-style';

const HIGHLIGHT_SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE', 'SVG', 'BUTTON',
  'INPUT', 'SELECT', 'OPTION', 'IFRAME', 'OBJECT', 'EMBED', 'CANVAS',
  'FIGURE', 'FIGCAPTION', 'IMG', 'AUDIO', 'VIDEO', 'VIDEO-VOYAGER',
]);

const HIGHLIGHT_SKIP_CLASSES = new Set([
  'mw-editsection', 'mw-editsection-bracket', 'mw-cite-backlink', 'mw-jump-link',
  'infobox', 'portable-infobox', 'navbox', 'vertical-navbox', 'hatnote',
  'reflist', 'references', 'thumb', 'thumbcaption', 'noprint', 'shortdescription',
  'sideArrows', 'fileText', 'nameBlock', 'dateTime', 'postNum', 'quotelink', 'backlink',
]);

const HIGHLIGHT_BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DETAILS', 'DIV',
  'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5',
  'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
  'SUMMARY', 'TABLE', 'TD', 'TH', 'TR', 'UL',
]);

const HIGHLIGHT_ICON_FONT_RE =
  /\b(google\s*symbols|material\s*icons|material\s*symbols|font\s*awesome|fontawesome|icomoon|ionicons|glyphicons|feather|remixicon|codicon)\b/i;

const HIGHLIGHT_ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u00AD]/;

function buildNormalizedProjection(str) {
  let norm = '';
  const map = [];
  let inSpace = true;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (/[\p{L}\p{N}]/u.test(ch)) {
      norm += ch.toLowerCase();
      map.push(i);
      inSpace = false;
    } else if (!inSpace) {
      norm += ' ';
      map.push(i);
      inSpace = true;
    }
  }

  if (norm.endsWith(' ')) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map };
}

function getHighlightClassTokens(el) {
  const cls = typeof el.className === 'string' ? el.className : (el.getAttribute?.('class') || '');
  const trimmed = cls.trim();
  return trimmed ? trimmed.split(/\s+/) : [];
}

function isHighlightExcludedElement(el, rootNode) {
  if (!el || el.nodeType !== 1) return true;
  if (el.id === 'voxbridge-player-host' || el.id === 'voxbridge-section-overlay') return true;
  if (el === rootNode) return false;
  if (HIGHLIGHT_SKIP_TAGS.has(el.tagName)) return true;

  if (
    el.getAttribute?.('data-subtree') === 'aimhl' ||
    el.getAttribute?.('data-crb') !== null ||
    el.getAttribute?.('data-vid') !== null
  ) {
    return true;
  }

  const role = (el.getAttribute?.('role') || '').toLowerCase();
  if (role === 'button') {
    if (typeof isExcludedRoleButton === 'function') {
      if (isExcludedRoleButton(el)) return true;
    } else if (!['SPAN', 'A', 'B', 'STRONG', 'EM', 'I', 'MARK'].includes(el.tagName)) {
      return true;
    }
  }

  const tokens = getHighlightClassTokens(el);
  if (tokens.length > 0) {
    for (const tok of tokens) {
      if (HIGHLIGHT_SKIP_CLASSES.has(tok)) return true;
    }
    if (el.tagName === 'SUP' && tokens.includes('reference')) return true;
  }

  return false;
}

export class PageHighlighter {
  constructor() {
    this.supported =
      typeof CSS !== 'undefined' &&
      Boolean(CSS.highlights) &&
      typeof Highlight === 'function';
    this.textIndex = [];
    this.fullText = '';
    this.normText = '';
    this.normMap = [];
    this.searchCursor = 0;
  }

  ensureStyle(targetRoot = document) {
    if (!this.supported || !targetRoot) return;
    if (typeof targetRoot.getElementById === 'function' && targetRoot.getElementById(STYLE_ID)) {
      return;
    }
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      ::highlight(${HIGHLIGHT_NAME}) {
        background-color: rgba(99, 102, 241, 0.28);
        color: inherit;
      }
    `;
    if (targetRoot === document) {
      (document.head || document.documentElement).appendChild(style);
    } else if (typeof targetRoot.appendChild === 'function') {
      targetRoot.appendChild(style);
    }
  }

  indexRoot(rootNode) {
    this.clear();
    this.textIndex = [];
    this.fullText = '';
    this.normText = '';
    this.normMap = [];
    this.searchCursor = 0;

    if (!this.supported || !rootNode) return;
    this.ensureStyle(document);

    let currentOffset = 0;
    let pendingSpace = false;
    let prevEndedWithSpace = true;

    const isVisibleForHighlight = (el) => {
      if (el.hidden) return false;
      let style = null;
      try {
        style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          (style.opacity !== '' && parseFloat(style.opacity) === 0) ||
          (style.fontFamily && HIGHLIGHT_ICON_FONT_RE.test(style.fontFamily))
        ) {
          return false;
        }
      } catch {
        // Ignore style lookup errors
      }
      if (el.getAttribute?.('aria-hidden') === 'true') {
        const textLen = (el.textContent || '').replace(/\s+/g, ' ').trim().length;
        if (textLen < 40) return false;
      }
      return true;
    };

    const walk = (node) => {
      if (!node) return;

      if (node.nodeType === 3) {
        const raw = node.nodeValue || '';
        if (!raw) return;

        // Check whether there is any non-whitespace, non-zero-width character
        let hasVisibleChar = false;
        let hasWhitespace = false;
        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          if (HIGHLIGHT_ZERO_WIDTH_RE.test(ch)) continue;
          if (/\s/.test(ch)) hasWhitespace = true;
          else {
            hasVisibleChar = true;
            break;
          }
        }
        if (!hasVisibleChar) {
          if (hasWhitespace && this.fullText.length > 0) pendingSpace = true;
          return;
        }

        // Peek first visible character to decide whether pendingSpace should be emitted
        let firstNonZw = '';
        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          if (!HIGHLIGHT_ZERO_WIDTH_RE.test(ch)) {
            firstNonZw = ch;
            break;
          }
        }

        if (
          pendingSpace &&
          this.fullText.length > 0 &&
          !prevEndedWithSpace &&
          firstNonZw &&
          !/[\s,.;:!?)}\]”’]/.test(firstNonZw)
        ) {
          this.fullText += ' ';
          currentOffset += 1;
          prevEndedWithSpace = true;
        }
        pendingSpace = false;

        // Collapse whitespace globally across text nodes and strip zero-width chars
        // while preserving exact original DOM offsets.
        const normalizedChars = [];
        const origOffsets = [];
        let inSpace = prevEndedWithSpace;

        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          if (HIGHLIGHT_ZERO_WIDTH_RE.test(ch)) continue;
          if (/\s/.test(ch)) {
            if (!inSpace) {
              normalizedChars.push(' ');
              origOffsets.push(i);
              inSpace = true;
            }
          } else {
            normalizedChars.push(ch);
            origOffsets.push(i);
            inSpace = false;
          }
        }

        const normStr = normalizedChars.join('');
        if (!normStr) return;

        this.textIndex.push({
          node,
          start: currentOffset,
          end: currentOffset + normStr.length,
          origOffsets,
          rawLength: raw.length,
        });

        this.fullText += normStr;
        currentOffset += normStr.length;
        prevEndedWithSpace = inSpace;
        return;
      }

      if (node.nodeType !== 1) return;
      if (isHighlightExcludedElement(node, rootNode)) {
        if (this.fullText.length > 0) pendingSpace = true;
        return;
      }
      if (node !== rootNode && !isVisibleForHighlight(node)) {
        if (this.fullText.length > 0) pendingSpace = true;
        return;
      }

      const isBlock = HIGHLIGHT_BLOCK_TAGS.has(node.tagName);
      if (isBlock && this.fullText.length > 0) pendingSpace = true;

      if (node.tagName === 'SLOT' && typeof node.assignedNodes === 'function') {
        const assigned = node.assignedNodes({ flatten: true });
        if (assigned && assigned.length > 0) {
          for (const child of assigned) walk(child);
        } else {
          for (const child of node.childNodes) walk(child);
        }
      } else if (node.shadowRoot) {
        this.ensureStyle(node.shadowRoot);
        for (const child of node.shadowRoot.childNodes) walk(child);
      } else {
        for (const child of node.childNodes) walk(child);
      }

      if (isBlock && this.fullText.length > 0) pendingSpace = true;
    };

    walk(rootNode);

    const projected = buildNormalizedProjection(this.fullText);
    this.normText = projected.norm;
    this.normMap = projected.map;
  }

  findMatchBounds(needle) {
    // Tier 1: Exact match in fullText (forward from cursor first, then wrap)
    let idx = this.fullText.indexOf(needle, this.searchCursor);
    if (idx === -1) {
      idx = this.fullText.indexOf(needle);
    }
    if (idx !== -1) {
      return { start: idx, end: idx + needle.length };
    }

    // Tier 2: Normalized alphanumeric match (resilient to em-dash spacing, smart quotes, inline spans)
    const { norm: normNeedle } = buildNormalizedProjection(needle);
    if (normNeedle.length >= 3 && this.normText.length > 0) {
      // Map searchCursor to approximate normText cursor
      let normCursor = 0;
      if (this.searchCursor > 0) {
        for (let i = 0; i < this.normMap.length; i++) {
          if (this.normMap[i] >= this.searchCursor) {
            normCursor = i;
            break;
          }
        }
      }
      let nIdx = this.normText.indexOf(normNeedle, normCursor);
      if (nIdx === -1) {
        nIdx = this.normText.indexOf(normNeedle);
      }
      if (nIdx !== -1) {
        const start = this.normMap[nIdx];
        let end = this.normMap[nIdx + normNeedle.length - 1] + 1;
        // Include trailing sentence punctuation if needle ended with matching punctuation
        const tailPunct = needle.match(/[.,;:!?)\]"'”’]+$/);
        if (tailPunct) {
          const after = this.fullText.slice(end, end + tailPunct[0].length);
          if (after === tailPunct[0]) {
            end += tailPunct[0].length;
          } else if (after && /[.,;:!?)\]"'”’]/.test(after[0])) {
            end += 1;
          }
        }
        return { start, end };
      }
    }

    // Tier 3: Start + End anchor match so inline DOM noise never truncates the end of a sentence
    if (needle.length > 24) {
      for (const prefixLen of [36, 24, 16]) {
        if (needle.length <= prefixLen) continue;
        const prefix = needle.slice(0, prefixLen);
        let pIdx = this.fullText.indexOf(prefix, this.searchCursor);
        if (pIdx === -1) pIdx = this.fullText.indexOf(prefix);
        if (pIdx === -1) continue;

        let end = Math.min(this.fullText.length, pIdx + needle.length);
        for (const suffixLen of [24, 16, 10]) {
          if (needle.length <= prefixLen + suffixLen) continue;
          const suffix = needle.slice(-suffixLen);
          const winStart = pIdx + Math.max(prefixLen, Math.floor(needle.length * 0.5));
          const winEnd = Math.min(this.fullText.length, pIdx + Math.ceil(needle.length * 1.45) + 48);
          const sIdx = this.fullText.indexOf(suffix, winStart);
          if (sIdx !== -1 && sIdx + suffix.length <= winEnd) {
            end = sIdx + suffix.length;
            break;
          }
        }
        return { start: pIdx, end };
      }
    }

    return null;
  }

  highlightSentence(sentence, enabled = true) {
    if (!this.supported || !enabled || !sentence || this.textIndex.length === 0) {
      this.clear();
      return;
    }

    const needle = sentence
      .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (needle.length < 2) {
      this.clear();
      return;
    }

    const bounds = this.findMatchBounds(needle);
    if (!bounds || bounds.end <= bounds.start) {
      this.clear();
      return;
    }

    this.searchCursor = bounds.start;

    const startLoc = this.resolveOffset(bounds.start, false);
    const endLoc = this.resolveOffset(bounds.end, true);
    if (!startLoc || !endLoc) {
      this.clear();
      return;
    }
    if (
      typeof startLoc.node.getRootNode === 'function' &&
      typeof endLoc.node.getRootNode === 'function' &&
      startLoc.node.getRootNode() !== endLoc.node.getRootNode()
    ) {
      this.clear();
      return;
    }

    try {
      const range = document.createRange();
      range.setStart(startLoc.node, startLoc.offset);
      range.setEnd(endLoc.node, endLoc.offset);
      CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));

      // Smoothly scroll into view if outside viewport
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        if (rect.top < 80 || rect.bottom > window.innerHeight - 120) {
          startLoc.node.parentElement?.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
        }
      }
    } catch {
      this.clear();
    }
  }

  resolveOffset(globalOffset, isEnd) {
    if (!isEnd) {
      for (let i = 0; i < this.textIndex.length; i++) {
        const entry = this.textIndex[i];
        if (globalOffset >= entry.start && globalOffset < entry.end) {
          const local = globalOffset - entry.start;
          return { node: entry.node, offset: entry.origOffsets[local] ?? 0 };
        }
        // If globalOffset landed on a synthetic space gap, advance to the start of the next text node
        if (globalOffset < entry.start) {
          return { node: entry.node, offset: entry.origOffsets[0] ?? 0 };
        }
      }
      return null;
    }

    for (let i = 0; i < this.textIndex.length; i++) {
      const entry = this.textIndex[i];
      if (globalOffset > entry.start && globalOffset <= entry.end) {
        const local = globalOffset - entry.start;
        if (local <= 0) {
          return { node: entry.node, offset: entry.origOffsets[0] ?? 0 };
        }
        const prevCharOrig = entry.origOffsets[local - 1];
        const endOff =
          typeof prevCharOrig === 'number'
            ? Math.min(entry.rawLength, prevCharOrig + 1)
            : entry.rawLength;
        return { node: entry.node, offset: endOff };
      }
      if (globalOffset <= entry.start && i > 0) {
        const prev = this.textIndex[i - 1];
        const lastOrig = prev.origOffsets[prev.origOffsets.length - 1];
        const endOff =
          typeof lastOrig === 'number'
            ? Math.min(prev.rawLength, lastOrig + 1)
            : prev.rawLength;
        return { node: prev.node, offset: endOff };
      }
    }

    if (this.textIndex.length > 0) {
      const last = this.textIndex[this.textIndex.length - 1];
      return { node: last.node, offset: last.rawLength };
    }
    return null;
  }

  clear() {
    if (this.supported) {
      try {
        CSS.highlights.delete(HIGHLIGHT_NAME);
      } catch {
        // Ignore
      }
    }
  }
}
