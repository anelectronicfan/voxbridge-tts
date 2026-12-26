/**
 * Lightweight Readability-style main content extractor for "Read Whole Page".
 * Supports semantic articles, modern div/span/custom-element layouts (including
 * Google Search AI Overview / AI Mode), and open Shadow DOM while stripping
 * navigation, ads, sidebars, icon ligatures, and boilerplate.
 */

const EXCLUDED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'CANVAS',
  'NAV', 'FOOTER', 'HEADER', 'ASIDE', 'FORM', 'BUTTON', 'INPUT', 'SELECT',
  'TEXTAREA', 'MENU', 'DIALOG', 'TEMPLATE', 'OPTION', 'DATALIST', 'IMG',
  'AUDIO', 'VIDEO', 'SOURCE', 'TRACK', 'MAP', 'AREA', 'PROGRESS', 'METER',
]);

const EXCLUDED_ROLES = new Set([
  'navigation', 'banner', 'contentinfo', 'menu', 'menubar', 'toolbar',
  'tablist', 'dialog', 'alertdialog', 'search', 'tooltip',
]);

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'HR', 'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TR', 'UL',
]);

const BLOCK_ROLES = new Set([
  'heading', 'listitem', 'paragraph', 'region', 'article', 'main', 'row',
  'list', 'blockquote', 'term', 'definition', 'group',
]);

const GOOGLE_CHROME_IDS = new Set([
  'searchform', 'top_nav', 'hdtb', 'hdtb-msb', 'footcnt', 'fbar', 'sfcnt', 'appbar',
]);

const GOOGLE_AI_SELECTOR =
  '[data-subtree="aimc"], [data-subtree="aimfl"], #m-x-content, [data-mcpr], [data-aim="1"], [data-attrid="wa:/description"]';

// Token-bounded noise pattern so obfuscated classes (e.g. "mToc3b", "cNav2d")
// and normal words (e.g. "stock", "protocol", "card-header") are never false-matched.
const NOISE_PATTERN =
  /(?:^|[\s_-])(?:nav|navbar|navigation|menu|menubar|sidebar|sidenav|footer|site-footer|site-header|global-header|masthead|cookie|cookies|consent|banner|advert|advertisement|ad-slot|ad-container|adsense|promo|popup|modal|comments|comment-list|share|share-bar|social|social-links|related-posts|related-articles|breadcrumb|breadcrumbs|toc|table-of-contents|skip-link|sr-only|visually-hidden)(?:$|[\s_-])/i;

const ICON_FONT_PATTERN =
  /\b(google\s*symbols|material\s*icons|material\s*symbols|font\s*awesome|fontawesome|icomoon|ionicons|glyphicons|feather|remixicon|codicon)\b/i;

function getElementClassString(el) {
  if (!el || el.nodeType !== 1) return '';
  if (typeof el.className === 'string') return el.className;
  return el.getAttribute?.('class') || '';
}

function getComputedStyleCached(el, cache) {
  if (!el || el.nodeType !== 1) return null;
  if (cache && cache.has(el)) return cache.get(el);
  let style = null;
  try {
    style = window.getComputedStyle(el);
  } catch {
    style = null;
  }
  if (cache) cache.set(el, style);
  return style;
}

function getComposedChildren(node) {
  if (!node) return [];
  if (node.nodeType === 1) {
    if (node.id === 'voxbridge-player-host') return [];
    if (node.tagName === 'SLOT' && typeof node.assignedNodes === 'function') {
      const assigned = node.assignedNodes({ flatten: true });
      if (assigned && assigned.length > 0) return assigned;
    }
    if (node.shadowRoot) {
      return Array.from(node.shadowRoot.childNodes);
    }
  }
  return node.childNodes ? Array.from(node.childNodes) : [];
}

function getComposedParent(node) {
  if (!node) return null;
  if (node.assignedSlot) return node.assignedSlot;
  if (node.parentElement) return node.parentElement;
  if (node.parentNode) {
    if (node.parentNode.nodeType === 11 && node.parentNode.host) {
      return node.parentNode.host;
    }
    if (node.parentNode.nodeType === 1) return node.parentNode;
  }
  return null;
}

function containsComposed(ancestor, descendant) {
  if (!ancestor || !descendant) return false;
  if (ancestor === descendant) return true;
  if (typeof ancestor.contains === 'function' && ancestor.contains(descendant)) return true;
  let cur = getComposedParent(descendant);
  while (cur) {
    if (cur === ancestor) return true;
    cur = getComposedParent(cur);
  }
  return false;
}

function lowestCommonComposedAncestor(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (containsComposed(a, b)) return a;
  if (containsComposed(b, a)) return b;

  const ancestors = new Set();
  let cur = a;
  while (cur) {
    ancestors.add(cur);
    cur = getComposedParent(cur);
  }
  cur = b;
  while (cur) {
    if (ancestors.has(cur)) return cur;
    cur = getComposedParent(cur);
  }
  return document.body;
}

function isGoogleSearchPage() {
  try {
    const host = window.location?.hostname || '';
    const path = window.location?.pathname || '';
    return /(^|\.)google\.[a-z.]+$/i.test(host) && /^\/search\b/i.test(path);
  } catch {
    return false;
  }
}

function isGoogleAiMarker(el) {
  if (!el || el.nodeType !== 1 || typeof el.matches !== 'function') return false;
  try {
    return el.matches(GOOGLE_AI_SELECTOR);
  } catch {
    return false;
  }
}

function isElementExcluded(el, { isGoogleSearch = false, root = null } = {}) {
  if (!el || el.nodeType !== 1) return true;
  if (el.id === 'voxbridge-player-host') return true;
  if (EXCLUDED_TAGS.has(el.tagName)) return true;

  if (isGoogleSearch && el !== root && el.id && GOOGLE_CHROME_IDS.has(el.id)) {
    return true;
  }

  const role = (el.getAttribute('role') || '').toLowerCase();
  if (role) {
    if (EXCLUDED_ROLES.has(role)) return true;
    if (role === 'button' && (el.textContent || '').trim().length < 220) {
      return true;
    }
  }
  return false;
}

function isElementVisible(el, styleCache = null) {
  if (!el || el.nodeType !== 1) return false;
  if (el.hidden) return false;

  const style = getComputedStyleCached(el, styleCache);
  if (style) {
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse'
    ) {
      return false;
    }
    if (style.opacity !== '' && parseFloat(style.opacity) === 0) {
      return false;
    }
    if (style.fontFamily && ICON_FONT_PATTERN.test(style.fontFamily)) {
      return false;
    }
    if (
      style.clip === 'rect(0px, 0px, 0px, 0px)' ||
      style.clip === 'rect(0, 0, 0, 0)' ||
      (style.clipPath && /inset\(\s*(?:50|100)%/i.test(style.clipPath))
    ) {
      return false;
    }

    if (style.display !== 'contents' && typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      const clipsOverflow =
        style.overflow === 'hidden' ||
        style.overflow === 'clip' ||
        style.overflowY === 'hidden' ||
        style.overflowY === 'clip' ||
        style.overflowX === 'hidden' ||
        style.overflowX === 'clip';
      if (clipsOverflow && (rect.width <= 1 || rect.height <= 1)) {
        return false;
      }
    }
  }

  if (el.getAttribute('aria-hidden') === 'true') {
    // Skip decorative icons, citation badges, and hidden/collapsed aria-hidden nodes,
    // but allow visibly rendered prose containers (e.g. Google AI wrappers or content
    // transiently marked aria-hidden while a popup/menu is open).
    if (el.tagName === 'I' || el.tagName === 'SVG' || el.tagName === 'IMG' || el.tagName === 'BUTTON') {
      return false;
    }
    if (style && style.display !== 'contents' && typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 20) {
        return false;
      }
    }
    const textLen = (el.textContent || '').replace(/\s+/g, ' ').trim().length;
    if (textLen < 40) {
      return false;
    }
  }

  return true;
}

function isElementChainVisible(el, stopAt, styleCache = null) {
  let cur = el;
  while (cur && cur !== stopAt && cur !== document.documentElement) {
    if (cur.nodeType === 1 && !isElementVisible(cur, styleCache)) {
      return false;
    }
    cur = getComposedParent(cur);
  }
  return true;
}

function isBlockElement(el, styleCache) {
  if (!el || el.nodeType !== 1) return false;
  const style = getComputedStyleCached(el, styleCache);
  const display = style?.display || '';
  if (
    display === 'inline' ||
    display === 'inline-block' ||
    display === 'inline-flex' ||
    display === 'inline-grid' ||
    display === 'inline-table' ||
    display === 'ruby' ||
    display === 'ruby-text'
  ) {
    return false;
  }
  if (
    display === 'block' ||
    display === 'flex' ||
    display === 'grid' ||
    display === 'list-item' ||
    display === 'table' ||
    display === 'table-row' ||
    display === 'table-caption' ||
    display === 'flow-root'
  ) {
    return true;
  }
  if (BLOCK_TAGS.has(el.tagName)) return true;
  const role = (el.getAttribute('role') || '').toLowerCase();
  return BLOCK_ROLES.has(role);
}

function isNoiseClassOrId(el) {
  if (!el || el.nodeType !== 1) return false;
  if (isGoogleAiMarker(el)) return false;
  const classAndId = `${getElementClassString(el)} ${el.id || ''}`.trim();
  if (!classAndId) return false;
  return NOISE_PATTERN.test(classAndId);
}

function querySelectorAllDeep(root, selector) {
  const results = [];
  const visited = new Set();

  const visit = (container) => {
    if (!container || visited.has(container)) return;
    visited.add(container);

    if (typeof container.querySelectorAll === 'function') {
      try {
        for (const match of container.querySelectorAll(selector)) {
          if (match.id !== 'voxbridge-player-host') {
            results.push(match);
          }
        }
      } catch {
        // Ignore invalid selector errors
      }
    }

    const elements =
      typeof container.querySelectorAll === 'function'
        ? container.querySelectorAll('*')
        : [];
    for (const el of elements) {
      if (el.id === 'voxbridge-player-host') continue;
      if (el.shadowRoot) {
        visit(el.shadowRoot);
      }
    }
  };

  visit(root);
  return results;
}

function getCleanTextLength(root, styleCache, isGoogleSearch, limit = Infinity) {
  let len = 0;

  const walk = (node) => {
    if (!node || len >= limit) return;
    if (node.nodeType === 3) {
      const t = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (t) len += t.length + 1;
      return;
    }
    if (node.nodeType === 1) {
      if (isElementExcluded(node, { isGoogleSearch, root })) return;
      if (!isElementVisible(node, styleCache)) return;
      for (const child of getComposedChildren(node)) {
        walk(child);
        if (len >= limit) return;
      }
    }
  };

  walk(root);
  return len;
}

function findGoogleAiContainer(styleCache) {
  const body = document.body;
  if (!body) return null;

  // 1. Prefer Google's structural AI Overview / AI Mode subtree markers
  const marked = querySelectorAllDeep(body, GOOGLE_AI_SELECTOR).filter(
    (el) =>
      el !== body &&
      el.id !== 'rcnt' &&
      el.id !== 'main' &&
      !isElementExcluded(el, { isGoogleSearch: true }) &&
      isElementChainVisible(el, body, styleCache)
  );

  // Pick outermost marked container that has real visible prose
  const validMarked = marked.filter(
    (el) => getCleanTextLength(el, styleCache, true, 120) >= 60
  );
  if (validMarked.length > 0) {
    const outermost = validMarked.find(
      (candidate) => !validMarked.some((other) => other !== candidate && containsComposed(other, candidate))
    );
    if (outermost) return outermost;
  }

  // 2. Semantic fallback: locate a visible "AI Overview" heading and climb to its card wrapper
  const headings = querySelectorAllDeep(body, '[role="heading"], h1, h2, h3');
  for (const h of headings) {
    if (!isElementChainVisible(h, body, styleCache)) continue;
    const label = (h.textContent || '').replace(/\s+/g, ' ').trim();
    if (!/^AI Overview\b/i.test(label)) continue;

    let cur = getComposedParent(h);
    let bestWrapper = null;
    while (cur && cur !== body && cur.id !== 'rcnt' && cur.id !== 'center_col' && cur.id !== 'main') {
      const cleanLen = getCleanTextLength(cur, styleCache, true, 180);
      if (cleanLen >= 100) {
        bestWrapper = cur;
        break;
      }
      cur = getComposedParent(cur);
    }
    if (bestWrapper) return bestWrapper;
  }

  return null;
}

function isCandidateTag(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === 'ARTICLE' || tag === 'MAIN' || tag === 'SECTION' || tag === 'DIV') {
    return true;
  }
  if (tag.includes('-')) return true; // Custom elements (e.g. <m-x-content>, <shreddit-post>)
  const role = (el.getAttribute('role') || '').toLowerCase();
  return role === 'main' || role === 'article' || role === 'region';
}

function findBestScoredRoot(styleCache, isGoogleSearch) {
  const body = document.body;
  if (!body) return document.documentElement;

  let bestEl = null;
  let bestScore = -Infinity;
  let bestDepth = -1;

  const measure = (node, depth, inLink, inParagraph) => {
    if (!node) return { totalLen: 0, linkLen: 0, pLen: 0 };

    if (node.nodeType === 3) {
      const t = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!t) return { totalLen: 0, linkLen: 0, pLen: 0 };
      const n = t.length;
      return {
        totalLen: n,
        linkLen: inLink ? n : 0,
        pLen: inParagraph ? n : 0,
      };
    }

    if (node.nodeType !== 1) return { totalLen: 0, linkLen: 0, pLen: 0 };
    if (node !== body) {
      if (isElementExcluded(node, { isGoogleSearch })) {
        return { totalLen: 0, linkLen: 0, pLen: 0 };
      }
      if (!isElementVisible(node, styleCache)) {
        return { totalLen: 0, linkLen: 0, pLen: 0 };
      }
    }

    const nextInLink = inLink || node.tagName === 'A';
    const isP = node.tagName === 'P';

    let totalLen = 0;
    let linkLen = 0;
    let pLen = 0;
    let ownPLen = 0;

    for (const child of getComposedChildren(node)) {
      const m = measure(child, depth + 1, nextInLink, inParagraph || isP);
      totalLen += m.totalLen;
      linkLen += m.linkLen;
      if (isP) {
        ownPLen += m.totalLen;
      } else {
        pLen += m.pLen;
      }
    }

    if (isP && ownPLen >= 40) {
      pLen += ownPLen;
    }

    if (node !== body && totalLen >= 120 && isCandidateTag(node)) {
      let score = 0;
      const tag = node.tagName;
      const role = (node.getAttribute('role') || '').toLowerCase();

      if (tag === 'ARTICLE' || role === 'article') score += 55;
      if (tag === 'MAIN' || role === 'main') score += 50;
      if (isGoogleAiMarker(node)) score += 45;
      if (isNoiseClassOrId(node)) score -= 45;

      const nonLinkLen = Math.max(0, totalLen - linkLen);
      score += Math.min(200, pLen / 25);
      score += Math.min(180, nonLinkLen / 40);

      const linkDensity = totalLen > 0 ? linkLen / totalLen : 1;
      if (linkDensity > 0.65) score -= 80;
      else if (linkDensity > 0.45) score -= 40;

      // Slight depth bonus prefers the tightest wrapper when scores are effectively tied
      const effectiveScore = score + depth * 0.05;
      if (
        effectiveScore > bestScore ||
        (effectiveScore === bestScore && depth > bestDepth)
      ) {
        bestScore = effectiveScore;
        bestEl = node;
        bestDepth = depth;
      }
    }

    return { totalLen, linkLen, pLen };
  };

  measure(body, 0, false, false);
  return bestScore > 15 && bestEl ? bestEl : body;
}

export function findMainContentRoot(styleCache = new WeakMap()) {
  const isGoogleSearch = isGoogleSearchPage();

  if (isGoogleSearch) {
    const aiContainer = findGoogleAiContainer(styleCache);
    const serpRootCandidates = [
      document.getElementById('rcnt'),
      document.getElementById('center_col'),
      document.querySelector('main, [role="main"]'),
      document.getElementById('main'),
    ].filter((el) => el && isElementVisible(el, styleCache));

    let root = null;
    for (const candidate of serpRootCandidates) {
      if (getCleanTextLength(candidate, styleCache, true, 120) >= 80) {
        root = candidate;
        break;
      }
    }

    if (!root) {
      root = findBestScoredRoot(styleCache, true);
    }

    // Guarantee Google Search AI Overview / AI Mode is never sliced off by a narrower root
    if (aiContainer && !containsComposed(root, aiContainer)) {
      const lca = lowestCommonComposedAncestor(root, aiContainer);
      if (lca && lca !== document.documentElement) {
        root = lca;
      } else {
        root = aiContainer;
      }
    }

    return root || document.body;
  }

  return findBestScoredRoot(styleCache, false);
}

function findFirstVisibleH1(scope, styleCache) {
  const headings = querySelectorAllDeep(scope, 'h1');
  for (const h1 of headings) {
    if (isElementExcluded(h1) || !isElementChainVisible(h1, scope, styleCache)) continue;
    const text = (h1.innerText || h1.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length >= 2) return text;
  }
  return '';
}

function rootStartsWithHeading(root, styleCache) {
  const headings = querySelectorAllDeep(root, 'h1, h2, [role="heading"]');
  for (const h of headings) {
    if (isElementExcluded(h) || !isElementChainVisible(h, root, styleCache)) continue;
    const text = (h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length >= 2) return true;
  }
  return false;
}

export function extractReadablePageText() {
  const styleCache = new WeakMap();
  const isGoogleSearch = isGoogleSearchPage();
  const root = findMainContentRoot(styleCache);
  const blocks = [];

  const visibleDocH1 = findFirstVisibleH1(document.body || document, styleCache);
  const rootHasVisibleH1 = Boolean(findFirstVisibleH1(root, styleCache));
  if (visibleDocH1 && !rootHasVisibleH1) {
    blocks.push(visibleDocH1);
  } else if (!visibleDocH1 && !isGoogleSearch && !rootStartsWithHeading(root, styleCache)) {
    const docTitle = (document.title || '').trim();
    if (docTitle) blocks.push(docTitle);
  }

  let inlineParts = [];
  let pendingSpace = false;

  const flushInline = () => {
    if (inlineParts.length === 0) {
      pendingSpace = false;
      return;
    }
    const text = inlineParts.join('').replace(/\s+/g, ' ').trim();
    inlineParts = [];
    pendingSpace = false;
    if (text.length >= 2 || (text.length === 1 && /[A-Za-z0-9]/.test(text))) {
      blocks.push(text);
    }
  };

  const walk = (node) => {
    if (!node) return;

    if (node.nodeType === 3) {
      const raw = node.nodeValue || '';
      if (!raw) return;
      if (/^\s+$/.test(raw)) {
        if (inlineParts.length > 0) pendingSpace = true;
        return;
      }
      if (pendingSpace && inlineParts.length > 0) {
        const prev = inlineParts[inlineParts.length - 1];
        const prevEndsOpen = /[\s(\[“‘/]$/.test(prev);
        const nextStartsPunct = /^[\s,.;:!?)}\]”’]/.test(raw);
        if (!prevEndsOpen && !nextStartsPunct) {
          inlineParts.push(' ');
        }
      }
      pendingSpace = false;
      inlineParts.push(raw);
      return;
    }

    if (node.nodeType !== 1) return;

    if (isElementExcluded(node, { isGoogleSearch, root })) {
      if (inlineParts.length > 0) pendingSpace = true;
      return;
    }

    if (!isElementVisible(node, styleCache)) {
      if (inlineParts.length > 0) pendingSpace = true;
      return;
    }

    if (node !== root && isNoiseClassOrId(node)) {
      const cleanLen = getCleanTextLength(node, styleCache, isGoogleSearch, 650);
      if (cleanLen < 600) {
        if (inlineParts.length > 0) pendingSpace = true;
        return;
      }
    }

    if (node.tagName === 'BR') {
      flushInline();
      return;
    }

    if ((node.tagName === 'TD' || node.tagName === 'TH') && inlineParts.length > 0) {
      const prev = inlineParts[inlineParts.length - 1];
      if (!/[—–:;,.]\s*$/.test(prev)) {
        inlineParts.push(' — ');
        pendingSpace = false;
      }
    }

    const isBlock = isBlockElement(node, styleCache);
    if (isBlock) flushInline();

    for (const child of getComposedChildren(node)) {
      walk(child);
    }

    if (isBlock) flushInline();
  };

  walk(root);
  flushInline();

  if (blocks.length === 0) {
    const fallback = (root?.innerText || document.body?.innerText || '').trim();
    return { text: fallback, root };
  }

  // Deduplicate adjacent identical blocks
  const deduped = [];
  for (const b of blocks) {
    if (deduped[deduped.length - 1] !== b) {
      deduped.push(b);
    }
  }

  return { text: deduped.join('\n\n'), root };
}
