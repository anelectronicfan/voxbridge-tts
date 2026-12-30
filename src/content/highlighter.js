/**
 * Non-destructive live sentence highlighter using the CSS Custom Highlight API
 * (never mutates React/Vue/SPA DOM nodes). Gracefully becomes a no-op if unsupported.
 *
 * Shares exclusion rules with readability.js via src/content/site-rules.js.
 */

import { resolveReadingFilters } from '../shared/constants.js';
import {
  ICON_FONT_PATTERN,
  isHighlightExcludedElement,
} from './site-rules.js';

const HIGHLIGHT_NAME = 'voxbridge-spoken';
const STYLE_ID = 'voxbridge-highlight-style';

const HIGHLIGHT_BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DETAILS', 'DIV',
  'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5',
  'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
  'SUMMARY', 'TABLE', 'TD', 'TH', 'TR', 'UL',
]);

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

function isIgnoredMutationNode(node) {
  let cur = node;
  while (cur) {
    if (cur.nodeType === 1) {
      if (
        cur.id === 'voxbridge-player-host' ||
        cur.id === 'voxbridge-section-overlay' ||
        cur.id === STYLE_ID
      ) {
        return true;
      }
    }
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else if (cur.parentNode) {
      cur = cur.parentNode.nodeType === 11 && cur.parentNode.host ? cur.parentNode.host : cur.parentNode;
    } else {
      cur = null;
    }
  }
  return false;
}

export class PageHighlighter {
  constructor() {
    this.supported =
      typeof CSS !== 'undefined' &&
      Boolean(CSS.highlights) &&
      typeof Highlight === 'function';
    this.rootNode = null;
    this.indexOptions = {};
    this.textIndex = [];
    this.fullText = '';
    this.normText = '';
    this.normMap = [];
    this.boundsByIndex = new Map();
    this.searchCursor = 0;
    this.indexDirty = false;
    this.observer = null;
    this.injectedStyles = new Set();
  }

  ensureStyle(targetRoot = document) {
    if (!this.supported || !targetRoot) return;
    const existing =
      (typeof targetRoot.getElementById === 'function' && targetRoot.getElementById(STYLE_ID)) ||
      (typeof targetRoot.querySelector === 'function' && targetRoot.querySelector(`#${STYLE_ID}`));
    if (existing) {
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
      this.injectedStyles.add(style);
    } else if (typeof targetRoot.appendChild === 'function') {
      targetRoot.appendChild(style);
      this.injectedStyles.add(style);
    }
  }

  removeInjectedStyles() {
    for (const styleEl of this.injectedStyles) {
      try {
        if (typeof styleEl.remove === 'function') {
          styleEl.remove();
        } else if (styleEl.parentNode && typeof styleEl.parentNode.removeChild === 'function') {
          styleEl.parentNode.removeChild(styleEl);
        } else if (styleEl.parentNode && Array.isArray(styleEl.parentNode.childNodes)) {
          const i = styleEl.parentNode.childNodes.indexOf(styleEl);
          if (i >= 0) styleEl.parentNode.childNodes.splice(i, 1);
        }
      } catch {
        // Ignore cleanup errors on detached roots
      }
    }
    this.injectedStyles.clear();
  }

  disconnectObserver() {
    if (this.observer) {
      try {
        this.observer.disconnect();
      } catch {
        // Ignore
      }
      this.observer = null;
    }
  }

  observeRoot(target) {
    if (!target || typeof MutationObserver !== 'function') return;
    if (!this.observer) {
      this.observer = new MutationObserver((records) => {
        if (!Array.isArray(records) || records.length === 0) return;
        let relevant = false;
        for (const rec of records) {
          if (!rec?.target || isIgnoredMutationNode(rec.target)) continue;
          const added = rec.addedNodes ? Array.from(rec.addedNodes) : [];
          const removed = rec.removedNodes ? Array.from(rec.removedNodes) : [];
          if (rec.type === 'childList' || added.length > 0 || removed.length > 0) {
            if (
              added.some((n) => !isIgnoredMutationNode(n)) ||
              removed.some((n) => !isIgnoredMutationNode(n))
            ) {
              relevant = true;
              break;
            }
          } else {
            relevant = true;
            break;
          }
        }
        if (relevant) {
          this.indexDirty = true;
          this.boundsByIndex.clear();
        }
      });
    }
    try {
      this.observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    } catch {
      // Ignore unsupported observation targets (e.g. minimal mock nodes)
    }
  }

  indexRoot(rootNode, options = {}) {
    this.disconnectObserver();
    this.clear();
    this.rootNode = rootNode || null;
    this.indexOptions = options && typeof options === 'object' ? options : {};
    this.textIndex = [];
    this.fullText = '';
    this.normText = '';
    this.normMap = [];
    this.boundsByIndex.clear();
    this.searchCursor = 0;
    this.indexDirty = false;

    if (!this.supported || !rootNode) return;
    this.ensureStyle(document);
    this.observeRoot(rootNode);

    const filters =
      typeof resolveReadingFilters === 'function' ? resolveReadingFilters(this.indexOptions) : null;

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
          (style.fontFamily && ICON_FONT_PATTERN.test(style.fontFamily))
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
      if (isHighlightExcludedElement(node, rootNode, { filters })) {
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
        this.observeRoot(node.shadowRoot);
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

  findNormCursorForOffset(rawOffset) {
    let lo = 0;
    let hi = this.normMap.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.normMap[mid] < rawOffset) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  findMatchBounds(needle, { minOffset = 0, maxOffset = this.fullText.length } = {}) {
    const lo = Math.max(0, minOffset);
    const hi = Math.min(this.fullText.length, maxOffset);
    if (lo >= hi || !needle) return null;

    // Tier 1: Exact match strictly within [lo, hi]
    const idx = this.fullText.indexOf(needle, lo);
    if (idx !== -1 && idx + needle.length <= hi) {
      return { start: idx, end: idx + needle.length };
    }

    // Tier 2: Normalized alphanumeric match (resilient to em-dash spacing, smart quotes, inline spans)
    const { norm: normNeedle } = buildNormalizedProjection(needle);
    if (normNeedle.length >= 3 && this.normText.length > 0) {
      const normStart = this.findNormCursorForOffset(lo);
      const nIdx = this.normText.indexOf(normNeedle, normStart);
      if (nIdx !== -1) {
        const start = this.normMap[nIdx];
        let end = this.normMap[nIdx + normNeedle.length - 1] + 1;
        if (start >= lo && end <= hi) {
          const tailPunct = needle.match(/[.,;:!?)\]"'”’]+$/);
          if (tailPunct) {
            const after = this.fullText.slice(end, Math.min(hi, end + tailPunct[0].length));
            if (after === tailPunct[0]) {
              end += tailPunct[0].length;
            } else if (after && /[.,;:!?)\]"'”’]/.test(after[0])) {
              end += 1;
            }
          }
          if (end <= hi) {
            return { start, end };
          }
        }
      }
    }

    // Tier 3: Start + End anchor match strictly within [lo, hi]
    if (needle.length > 24) {
      for (const prefixLen of [36, 24, 16]) {
        if (needle.length <= prefixLen) continue;
        const prefix = needle.slice(0, prefixLen);
        const pIdx = this.fullText.indexOf(prefix, lo);
        if (pIdx === -1 || pIdx + prefixLen > hi) continue;

        let end = Math.min(hi, pIdx + needle.length);
        for (const suffixLen of [24, 16, 10]) {
          if (needle.length <= prefixLen + suffixLen) continue;
          const suffix = needle.slice(-suffixLen);
          const winStart = pIdx + Math.max(prefixLen, Math.floor(needle.length * 0.5));
          const winEnd = Math.min(hi, pIdx + Math.ceil(needle.length * 1.45) + 48);
          const sIdx = this.fullText.indexOf(suffix, winStart);
          if (sIdx !== -1 && sIdx + suffix.length <= winEnd) {
            end = sIdx + suffix.length;
            break;
          }
        }
        if (end > pIdx && end <= hi) {
          return { start: pIdx, end };
        }
      }
    }

    return null;
  }

  getBackwardSearchWindow(index) {
    let prevEnd = 0;
    let nextStart = this.fullText.length;
    if (typeof index !== 'number') {
      return { prevEnd, nextStart };
    }
    for (const [cachedIdx, cachedBounds] of this.boundsByIndex.entries()) {
      if (cachedIdx < index && cachedBounds.end > prevEnd) {
        prevEnd = cachedBounds.end;
      } else if (cachedIdx > index && cachedBounds.start < nextStart) {
        nextStart = cachedBounds.start;
      }
    }
    if (prevEnd > nextStart) {
      return { prevEnd: 0, nextStart };
    }
    return { prevEnd, nextStart };
  }

  highlightSentence(sentence, enabled = true, { index = null, allowBackward = false } = {}) {
    if (!this.supported || !enabled || !sentence) {
      this.clear();
      return;
    }

    let reindexed = false;
    if (this.indexDirty && this.rootNode) {
      this.indexRoot(this.rootNode, this.indexOptions);
      reindexed = true;
    }

    if (this.textIndex.length === 0) {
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

    let bounds = null;
    if (allowBackward && !reindexed) {
      if (typeof index === 'number' && this.boundsByIndex.has(index)) {
        bounds = this.boundsByIndex.get(index);
      } else {
        const { prevEnd, nextStart } = this.getBackwardSearchWindow(index);
        bounds =
          this.findMatchBounds(needle, { minOffset: prevEnd, maxOffset: nextStart }) ||
          this.findMatchBounds(needle, { minOffset: 0, maxOffset: nextStart }) ||
          this.findMatchBounds(needle, { minOffset: 0, maxOffset: this.fullText.length });
      }
    } else {
      // Strictly forward-only on normal advance so repeated sentences never wrap to an earlier match
      bounds = this.findMatchBounds(needle, {
        minOffset: reindexed ? 0 : this.searchCursor,
        maxOffset: this.fullText.length,
      });
    }

    if (!bounds || bounds.end <= bounds.start) {
      this.clear();
      return;
    }

    let startLoc = this.resolveOffset(bounds.start, false);
    let endLoc = this.resolveOffset(bounds.end, true);

    if (
      this.rootNode &&
      !reindexed &&
      (!startLoc || !endLoc || startLoc.node.isConnected === false || endLoc.node.isConnected === false)
    ) {
      this.indexRoot(this.rootNode, this.indexOptions);
      reindexed = true;
      bounds = this.findMatchBounds(needle, { minOffset: 0, maxOffset: this.fullText.length });
      if (!bounds || bounds.end <= bounds.start) {
        this.clear();
        return;
      }
      startLoc = this.resolveOffset(bounds.start, false);
      endLoc = this.resolveOffset(bounds.end, true);
    }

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

      if (typeof index === 'number') {
        this.boundsByIndex.set(index, bounds);
      }
      this.searchCursor = bounds.end;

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
    const len = this.textIndex.length;
    if (len === 0) return null;

    if (!isEnd) {
      let lo = 0;
      let hi = len;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.textIndex[mid].end <= globalOffset) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      if (lo >= len) return null;
      const entry = this.textIndex[lo];
      if (globalOffset >= entry.start && globalOffset < entry.end) {
        const local = globalOffset - entry.start;
        return { node: entry.node, offset: entry.origOffsets[local] ?? 0 };
      }
      return { node: entry.node, offset: entry.origOffsets[0] ?? 0 };
    }

    let lo = 0;
    let hi = len;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.textIndex[mid].end < globalOffset) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    if (lo >= len) {
      const last = this.textIndex[len - 1];
      return { node: last.node, offset: last.rawLength };
    }
    const entry = this.textIndex[lo];
    if (globalOffset > entry.start && globalOffset <= entry.end) {
      const local = globalOffset - entry.start;
      const prevCharOrig = entry.origOffsets[local - 1];
      const endOff =
        typeof prevCharOrig === 'number'
          ? Math.min(entry.rawLength, prevCharOrig + 1)
          : entry.rawLength;
      return { node: entry.node, offset: endOff };
    }
    if (lo > 0) {
      const prev = this.textIndex[lo - 1];
      const lastOrig = prev.origOffsets[prev.origOffsets.length - 1];
      const endOff =
        typeof lastOrig === 'number'
          ? Math.min(prev.rawLength, lastOrig + 1)
          : prev.rawLength;
      return { node: prev.node, offset: endOff };
    }
    return { node: entry.node, offset: entry.origOffsets[0] ?? 0 };
  }

  clear({ removeStyles = false } = {}) {
    if (this.supported) {
      try {
        CSS.highlights.delete(HIGHLIGHT_NAME);
      } catch {
        // Ignore
      }
    }
    if (removeStyles) {
      this.removeInjectedStyles();
    }
  }

  destroy() {
    this.disconnectObserver();
    this.clear({ removeStyles: true });
    this.rootNode = null;
    this.indexOptions = {};
    this.textIndex = [];
    this.fullText = '';
    this.normText = '';
    this.normMap = [];
    this.boundsByIndex.clear();
    this.searchCursor = 0;
    this.indexDirty = false;
  }
}
