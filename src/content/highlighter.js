/**
 * Non-destructive live sentence highlighter using the CSS Custom Highlight API
 * (never mutates React/Vue/SPA DOM nodes). Gracefully becomes a no-op if unsupported.
 */

const HIGHLIGHT_NAME = 'voxbridge-spoken';
const STYLE_ID = 'voxbridge-highlight-style';

const HIGHLIGHT_SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE', 'SVG', 'BUTTON',
  'INPUT', 'SELECT', 'OPTION', 'IFRAME', 'OBJECT', 'EMBED', 'CANVAS',
]);

const HIGHLIGHT_BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DETAILS', 'DIV',
  'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5',
  'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
  'SUMMARY', 'TABLE', 'TD', 'TH', 'TR', 'UL',
]);

export class PageHighlighter {
  constructor() {
    this.supported =
      typeof CSS !== 'undefined' &&
      Boolean(CSS.highlights) &&
      typeof Highlight === 'function';
    this.textIndex = [];
    this.fullText = '';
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
    this.searchCursor = 0;

    if (!this.supported || !rootNode) return;
    this.ensureStyle(document);

    let currentOffset = 0;
    let pendingSpace = false;

    const isVisibleForHighlight = (el) => {
      if (el.hidden) return false;
      try {
        const style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          (style.opacity !== '' && parseFloat(style.opacity) === 0)
        ) {
          return false;
        }
      } catch {
        // Ignore style lookup errors
      }
      return true;
    };

    const walk = (node) => {
      if (!node) return;

      if (node.nodeType === 3) {
        const raw = node.nodeValue || '';
        if (!raw) return;
        if (!raw.trim()) {
          if (this.fullText.length > 0) pendingSpace = true;
          return;
        }

        // Collapse runs of whitespace into single spaces while mapping indices back
        const normalizedChars = [];
        const origOffsets = [];
        let inSpace = false;

        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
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

        if (
          pendingSpace &&
          this.fullText.length > 0 &&
          !/\s$/.test(this.fullText) &&
          !/^[\s,.;:!?)}\]”’]/.test(normStr)
        ) {
          this.fullText += ' ';
          currentOffset += 1;
        }
        pendingSpace = false;

        this.textIndex.push({
          node,
          start: currentOffset,
          end: currentOffset + normStr.length,
          origOffsets,
          rawLength: raw.length,
        });

        this.fullText += normStr;
        currentOffset += normStr.length;
        return;
      }

      if (node.nodeType !== 1) return;
      if (node.id === 'voxbridge-player-host') return;
      if (node !== rootNode && HIGHLIGHT_SKIP_TAGS.has(node.tagName)) {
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
  }

  highlightSentence(sentence, enabled = true) {
    if (!this.supported || !enabled || !sentence || this.textIndex.length === 0) {
      this.clear();
      return;
    }

    const needle = sentence.replace(/\s+/g, ' ').trim();
    if (needle.length < 3) return;

    // Search forward from cursor first; if user skipped backwards, search from start
    let idx = this.fullText.indexOf(needle, this.searchCursor);
    if (idx === -1) {
      idx = this.fullText.indexOf(needle);
    }
    // Try matching first 32 chars if punctuation/whitespace differs slightly
    let matchLen = needle.length;
    if (idx === -1 && needle.length > 32) {
      const prefix = needle.slice(0, 32);
      idx = this.fullText.indexOf(prefix, this.searchCursor);
      if (idx === -1) idx = this.fullText.indexOf(prefix);
      matchLen = Math.min(needle.length, this.fullText.length - idx);
    }

    if (idx === -1) return;
    this.searchCursor = idx;

    const matchStart = idx;
    const matchEnd = idx + matchLen;

    const startLoc = this.resolveOffset(matchStart, false);
    const endLoc = this.resolveOffset(matchEnd, true);
    if (!startLoc || !endLoc) return;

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
      // Ignore DOM range errors on mutated pages
    }
  }

  resolveOffset(globalOffset, isEnd) {
    for (let i = 0; i < this.textIndex.length; i++) {
      const entry = this.textIndex[i];
      if (globalOffset >= entry.start && globalOffset <= entry.end) {
        const local = globalOffset - entry.start;
        if (local >= entry.origOffsets.length) {
          return { node: entry.node, offset: entry.rawLength };
        }
        return { node: entry.node, offset: entry.origOffsets[local] };
      }
      if (isEnd && globalOffset < entry.start && i > 0) {
        const prev = this.textIndex[i - 1];
        return { node: prev.node, offset: prev.rawLength };
      }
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
