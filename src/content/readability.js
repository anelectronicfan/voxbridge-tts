/**
 * Lightweight Readability-style main content extractor for "Read Whole Page".
 * Site-specific matching, root selection, end-matter cutoffs, and exclusions
 * live in the declarative SITE_RULES registry (src/content/site-rules.js).
 */

import { resolveReadingFilters } from '../shared/constants.js';
import {
  EXCLUDED_TAGS,
  LANDMARK_CHROME_TAGS,
  FIGURE_TAGS,
  SOCIAL_METRIC_TAGS,
  SOCIAL_METRIC_CLASSES,
  FIGURE_CLASSES,
  EXCLUDED_ROLES,
  EXCLUDED_SLOTS,
  EXCLUDED_TESTIDS,
  GOOGLE_AI_SELECTOR,
  ICON_FONT_PATTERN,
  HARD_EXCLUDED_IDS,
  HARD_EXCLUDED_CLASSES,
  getElementClassString,
  getClassTokens,
  hasClass,
  getComposedChildren,
  isGoogleAiMarker,
  isExcludedRoleButton,
  isContentFormAllowed,
  matchSiteRules,
} from './site-rules.js';

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'HR', 'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TR', 'UL',
]);

const BLOCK_ROLES = new Set([
  'heading', 'listitem', 'paragraph', 'region', 'article', 'main', 'row',
  'list', 'blockquote', 'term', 'definition', 'group',
]);

// Token-bounded noise pattern so obfuscated classes (e.g. "mToc3b", "cNav2d")
// and normal words (e.g. "stock", "protocol", "card-header") are never false-matched.
const NOISE_PATTERN =
  /(?:^|[\s_-])(?:nav|navbar|navigation|menu|menubar|sidebar|sidenav|footer|site-footer|site-header|global-header|masthead|cookie|cookies|consent|banner|advert|advertisement|ad-slot|ad-container|adsense|promo|popup|modal|comments|comment-list|share|share-bar|social|social-links|related-posts|related-articles|breadcrumb|breadcrumbs|toc|table-of-contents|skip-link|sr-only|visually-hidden)(?:$|[\s_-])/i;

const RAW_MARKDOWN_NOISE_PATTERN =
  /(?:\|\s*---+\s*\||\|\s*\|\s*[^|]+\s*\|\s*\||^#{2,6}\s+.*\|)/;

function getReadingFilters(options = null) {
  if (typeof resolveReadingFilters === 'function') {
    return resolveReadingFilters(options);
  }
  const src = options && typeof options === 'object' ? options : {};
  const profile = src.readingProfile || src.profile || 'clean';
  const presets = {
    clean: {
      stripEmojis: true,
      stripHashtags: true,
      stripSocialMetrics: true,
      stripFiguresAndCaptions: true,
      shortenUrls: true,
      includeUiControls: false,
    },
    social: {
      stripEmojis: true,
      stripHashtags: false,
      stripSocialMetrics: false,
      stripFiguresAndCaptions: true,
      shortenUrls: true,
      includeUiControls: false,
    },
    accessibility: {
      stripEmojis: false,
      stripHashtags: false,
      stripSocialMetrics: false,
      stripFiguresAndCaptions: false,
      shortenUrls: false,
      includeUiControls: true,
    },
  };
  const base = presets[profile] || presets.clean;
  const nested = src.readingFilters && typeof src.readingFilters === 'object' ? src.readingFilters : {};
  const pick = (k) => (typeof src[k] === 'boolean' ? src[k] : typeof nested[k] === 'boolean' ? nested[k] : base[k]);
  return {
    profile: presets[profile] ? profile : 'clean',
    stripEmojis: pick('stripEmojis'),
    stripHashtags: pick('stripHashtags'),
    stripSocialMetrics: pick('stripSocialMetrics'),
    stripFiguresAndCaptions: pick('stripFiguresAndCaptions'),
    shortenUrls: pick('shortenUrls'),
    includeUiControls: pick('includeUiControls'),
  };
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

function hasRuleId(activeRules, id) {
  return Array.isArray(activeRules) && activeRules.some((r) => r.id === id);
}

function isElementExcluded(
  el,
  {
    isGoogleSearch = false,
    activeRules = null,
    root = null,
    explicitSection = false,
    filters = null,
  } = {}
) {
  if (!el || el.nodeType !== 1) return true;
  if (el.id === 'voxbridge-player-host' || el.id === 'voxbridge-section-overlay') return true;
  if (EXCLUDED_TAGS.has(el.tagName)) return true;

  const activeFilters = filters || getReadingFilters();
  const rules = activeRules || matchSiteRules(document);

  if (el.tagName === 'BUTTON' && !activeFilters.includeUiControls) return true;
  if (FIGURE_TAGS.has(el.tagName) && activeFilters.stripFiguresAndCaptions) return true;
  if (SOCIAL_METRIC_TAGS.has(el.tagName) && activeFilters.stripSocialMetrics && !activeFilters.includeUiControls) {
    return true;
  }

  if (LANDMARK_CHROME_TAGS.has(el.tagName) && el !== root && !explicitSection) {
    return true;
  }

  if (el.tagName === 'FORM' && !isContentFormAllowed(el)) {
    return true;
  }

  if (el !== root && el.id && !explicitSection && HARD_EXCLUDED_IDS.has(el.id)) {
    return true;
  }

  const slotAttr = el.getAttribute('slot');
  if (slotAttr && EXCLUDED_SLOTS.has(slotAttr)) return true;

  const testId = el.getAttribute('data-testid');
  if (testId && EXCLUDED_TESTIDS.has(testId)) return true;

  if (
    el.getAttribute('data-layout') === 'ad' ||
    el.getAttribute('data-text-ad') !== null ||
    el.getAttribute('data-crb') !== null ||
    el.getAttribute('data-vid') !== null ||
    el.getAttribute('data-subtree') === 'aimhl'
  ) {
    return true;
  }

  const role = (el.getAttribute('role') || '').toLowerCase();
  if (role) {
    if (role === 'complementary') {
      if (!isGoogleAiMarker(el) && el !== root && !explicitSection) return true;
    } else if (role === 'navigation' || role === 'banner' || role === 'contentinfo') {
      if (el !== root && !explicitSection) return true;
    } else if (EXCLUDED_ROLES.has(role)) {
      if (el !== root) return true;
    } else if (role === 'button' && !activeFilters.includeUiControls && isExcludedRoleButton(el)) {
      return true;
    }
  }

  const tokens = el !== root ? getClassTokens(el) : [];
  if (el !== root && tokens.length > 0) {
    for (const tok of tokens) {
      if (!explicitSection && HARD_EXCLUDED_CLASSES.has(tok)) return true;
      if (activeFilters.stripFiguresAndCaptions && FIGURE_CLASSES.has(tok)) return true;
      if (activeFilters.stripSocialMetrics && !activeFilters.includeUiControls && SOCIAL_METRIC_CLASSES.has(tok)) {
        return true;
      }
    }
    if (el.tagName === 'SUP' && tokens.includes('reference')) return true;
    if (el.tagName === 'TABLE' && tokens.includes('metadata')) return true;
    if (
      tokens.includes('reply') &&
      !tokens.includes('post') &&
      (el.textContent || '').trim().length < 24 &&
      !activeFilters.includeUiControls
    ) {
      return true;
    }
  }

  const ruleCtx = {
    root,
    explicitSection,
    filters: activeFilters,
    tokens,
    isGoogleSearch,
  };
  for (const rule of rules) {
    if (typeof rule.isExcluded === 'function' && rule.isExcluded(el, ruleCtx)) {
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

function hasExcludedAncestor(el, stopAt, opts = {}) {
  let cur = getComposedParent(el);
  while (cur && cur !== stopAt && cur !== document.documentElement) {
    if (cur.nodeType === 1 && isElementExcluded(cur, opts)) {
      return true;
    }
    cur = getComposedParent(cur);
  }
  return false;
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
          if (match.id !== 'voxbridge-player-host' && match.id !== 'voxbridge-section-overlay') {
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
      if (el.id === 'voxbridge-player-host' || el.id === 'voxbridge-section-overlay') continue;
      if (el.shadowRoot) {
        visit(el.shadowRoot);
      }
    }
  };

  visit(root);
  return results;
}

function getCleanTextLength(root, styleCache, isGoogleSearch, limit = Infinity, extraOpts = {}) {
  let len = 0;

  const walk = (node) => {
    if (!node || len >= limit) return;
    if (node.nodeType === 3) {
      const t = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (t) len += t.length + 1;
      return;
    }
    if (node.nodeType === 1) {
      if (isElementExcluded(node, { isGoogleSearch, root, ...extraOpts })) return;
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

function findGoogleAiContainer(styleCache, activeRules = null) {
  const body = document.body;
  if (!body) return null;
  const rules = activeRules || matchSiteRules(document);

  const marked = querySelectorAllDeep(body, GOOGLE_AI_SELECTOR).filter(
    (el) =>
      el !== body &&
      el.id !== 'rcnt' &&
      el.id !== 'main' &&
      !isElementExcluded(el, { isGoogleSearch: true, activeRules: rules }) &&
      isElementChainVisible(el, body, styleCache)
  );

  const validMarked = marked.filter(
    (el) => getCleanTextLength(el, styleCache, true, 120, { activeRules: rules }) >= 60
  );
  if (validMarked.length > 0) {
    const outermost = validMarked.find(
      (candidate) => !validMarked.some((other) => other !== candidate && containsComposed(other, candidate))
    );
    if (outermost) return outermost;
  }

  const headings = querySelectorAllDeep(body, '[role="heading"], h1, h2, h3');
  for (const h of headings) {
    if (!isElementChainVisible(h, body, styleCache)) continue;
    const label = (h.textContent || '').replace(/\s+/g, ' ').trim();
    if (!/^AI Overview\b/i.test(label)) continue;

    let cur = getComposedParent(h);
    let bestWrapper = null;
    while (cur && cur !== body && cur.id !== 'rcnt' && cur.id !== 'center_col' && cur.id !== 'main') {
      const cleanLen = getCleanTextLength(cur, styleCache, true, 180, { activeRules: rules });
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
  if (tag.includes('-')) return true;
  const role = (el.getAttribute('role') || '').toLowerCase();
  return role === 'main' || role === 'article' || role === 'region';
}

function findBestScoredRoot(styleCache, isGoogleSearch, activeRules = null) {
  const body = document.body;
  if (!body) return document.documentElement;
  const rules = activeRules || matchSiteRules(document);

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
      if (isElementExcluded(node, { isGoogleSearch, activeRules: rules })) {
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

function pickFirstValidRoot(candidates, styleCache, isGoogleSearch = false, minLen = 60, activeRules = null) {
  const rules = activeRules || matchSiteRules(document);
  for (const el of candidates) {
    if (!el) continue;
    if (!isElementChainVisible(el, document.body, styleCache)) continue;
    if (getCleanTextLength(el, styleCache, isGoogleSearch, minLen + 40, { activeRules: rules }) >= minLen) {
      return el;
    }
  }
  return null;
}

export function findMainContentRoot(styleCache = new WeakMap()) {
  const activeRules = matchSiteRules(document);
  const isGoogleSearch = hasRuleId(activeRules, 'google-search');

  const helpers = {
    doc: document,
    styleCache,
    pickFirstValidRoot: (cands, cache, isG, minLen) =>
      pickFirstValidRoot(cands, cache, isG, minLen, activeRules),
    findGoogleAiContainer: (cache) => findGoogleAiContainer(cache, activeRules),
    findBestScoredRoot: (cache, isG) => findBestScoredRoot(cache, isG, activeRules),
    containsComposed,
    lowestCommonComposedAncestor,
    getCleanTextLength: (root, cache, isG, limit, extraOpts) =>
      getCleanTextLength(root, cache, isG, limit, { activeRules, ...extraOpts }),
  };

  for (const rule of activeRules) {
    if (typeof rule.findRoot === 'function') {
      const chosen = rule.findRoot(helpers);
      if (chosen) return chosen;
    } else if (Array.isArray(rule.rootSelectors) && rule.rootSelectors.length > 0) {
      const candidates = rule.rootSelectors.map((sel) => {
        try {
          return document.querySelector(sel);
        } catch {
          return null;
        }
      });
      const chosen = pickFirstValidRoot(
        candidates,
        styleCache,
        isGoogleSearch,
        rule.minRootChars || 60,
        activeRules
      );
      if (chosen) return chosen;
    }
  }

  return findBestScoredRoot(styleCache, false, activeRules);
}

function truncateSectionLabel(label, maxLen = 24) {
  const clean = String(label || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Section';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1).trim()}…` : clean;
}

function inferSectionLabel(el, kind = 'section', styleCache = new WeakMap()) {
  if (!el || el.nodeType !== 1) return 'Section';
  if (el.id === 'anchored-panel' || hasClass(el, 'anchored-panel')) return 'Comments';
  if (
    el.id === 'comments' ||
    el.tagName === 'YTD-COMMENTS' ||
    el.tagName === 'SHREDDIT-COMMENT-TREE' ||
    hasClass(el, 'commentarea') ||
    hasClass(el, 'comments-section')
  ) {
    return 'Comments';
  }
  if (el.tagName === 'YTD-REEL-VIDEO-RENDERER' || el.id === 'shorts-container' || el.tagName === 'YTD-SHORTS') {
    return 'Short Info';
  }
  if (el.id === 'vector-toc' || hasClass(el, 'vector-toc') || el.id === 'toc') {
    return 'Contents';
  }
  if (hasClass(el, 'infobox') || hasClass(el, 'portable-infobox')) {
    return 'Infobox';
  }
  if (hasClass(el, 'thread')) {
    const subj = el.querySelector?.('.subject');
    const subjText = subj ? (subj.textContent || '').replace(/\s+/g, ' ').trim() : '';
    return subjText ? truncateSectionLabel(subjText) : 'Thread';
  }
  if (hasClass(el, 'board') && el.querySelectorAll?.('.thread')?.length > 1) {
    return 'All Threads';
  }
  if (isGoogleAiMarker(el)) return 'AI Overview';
  if (hasClass(el, 'mw-parser-output')) return 'Article';
  if (el.id === 'guide' || el.id === 'guide-content' || el.tagName === 'YTD-GUIDE-RENDERER') {
    return 'Navigation';
  }

  const ariaLabel = (el.getAttribute?.('aria-label') || '').trim();
  if (ariaLabel && ariaLabel.length <= 32) {
    return truncateSectionLabel(ariaLabel);
  }

  const heading = el.querySelector?.('h1, h2, h3, [role="heading"]');
  if (heading && isElementChainVisible(heading, el, styleCache)) {
    const hTxt = (heading.textContent || '').replace(/\s+/g, ' ').trim();
    if (hTxt && hTxt.length >= 2 && hTxt.length <= 36) {
      return truncateSectionLabel(hTxt);
    }
  }

  const fallbacks = {
    main: 'Main Content',
    comments: 'Comments',
    nav: 'Navigation',
    sidebar: 'Sidebar',
    thread: 'Thread',
    section: 'Section',
  };
  return fallbacks[kind] || 'Section';
}

function classifySectionContainer(el) {
  if (!el || el.nodeType !== 1) return null;
  const tag = el.tagName;
  const role = (el.getAttribute?.('role') || '').toLowerCase();

  if (
    el.id === 'anchored-panel' ||
    hasClass(el, 'anchored-panel') ||
    el.id === 'comments' ||
    tag === 'YTD-COMMENTS' ||
    tag === 'SHREDDIT-COMMENT-TREE' ||
    hasClass(el, 'commentarea') ||
    hasClass(el, 'comments-section')
  ) {
    return 'comments';
  }
  if (
    el.id === 'guide-content' ||
    el.id === 'guide' ||
    tag === 'YTD-GUIDE-RENDERER' ||
    el.id === 'vector-toc' ||
    hasClass(el, 'vector-toc') ||
    el.id === 'toc' ||
    el.id === 'left-sidebar-container' ||
    tag === 'NAV' ||
    role === 'navigation'
  ) {
    return 'nav';
  }
  if (
    hasClass(el, 'infobox') ||
    hasClass(el, 'portable-infobox') ||
    el.id === 'right-sidebar-container' ||
    hasClass(el, 'side') ||
    tag === 'ASIDE' ||
    role === 'complementary'
  ) {
    return 'sidebar';
  }
  if (hasClass(el, 'thread')) {
    return 'thread';
  }
  if (
    tag === 'YTD-REEL-VIDEO-RENDERER' ||
    isGoogleAiMarker(el) ||
    hasClass(el, 'mw-parser-output') ||
    el.id === 'workskin' ||
    tag === 'MAIN' ||
    role === 'main'
  ) {
    return 'main';
  }
  if (tag === 'ARTICLE' || role === 'article' || tag === 'SECTION' || role === 'region') {
    return 'section';
  }
  return null;
}

/**
 * Resolves the nearest meaningful page section container around a right-clicked target element.
 * Supports YouTube Shorts `div#anchored-panel`, navigation/sidebars, 4chan `.thread`,
 * semantic landmarks (`<article>`, `<aside>`, `<nav>`, `<section>`), and prose blocks.
 */
export function resolveSectionFromTarget(targetEl, styleCache = new WeakMap()) {
  const body = document.body;
  const activeRules = matchSiteRules(document);
  const isGoogleSearch = hasRuleId(activeRules, 'google-search');

  if (!targetEl) {
    const mainRoot = findMainContentRoot(styleCache);
    return {
      element: mainRoot,
      label: inferSectionLabel(mainRoot, 'main', styleCache),
      kind: 'main',
    };
  }

  let cur = targetEl.nodeType === 1 ? targetEl : getComposedParent(targetEl);
  let fallbackBlock = null;

  while (cur && cur !== body && cur !== document.documentElement) {
    if (cur.nodeType === 1 && cur.id !== 'voxbridge-player-host' && cur.id !== 'voxbridge-section-overlay') {
      const kind = classifySectionContainer(cur);
      if (kind) {
        return {
          element: cur,
          label: inferSectionLabel(cur, kind, styleCache),
          kind,
        };
      }
      if (!fallbackBlock && isBlockElement(cur, styleCache)) {
        const len = getCleanTextLength(cur, styleCache, isGoogleSearch, 40, {
          activeRules,
          explicitSection: true,
        });
        if (len >= 20) {
          fallbackBlock = cur;
        }
      }
    }
    cur = getComposedParent(cur);
  }

  if (fallbackBlock) {
    return {
      element: fallbackBlock,
      label: inferSectionLabel(fallbackBlock, 'section', styleCache),
      kind: 'section',
    };
  }

  const mainRoot = findMainContentRoot(styleCache);
  return {
    element: mainRoot,
    label: inferSectionLabel(mainRoot, 'main', styleCache),
    kind: 'main',
  };
}

/**
 * Detects visible, distinct, readable regions on the current page for the HUD Section Switcher.
 */
export function detectPageSections(styleCache = new WeakMap(), options = {}) {
  const body = document.body;
  if (!body) return [];

  const activeRules = matchSiteRules(document);
  const isGoogleSearch = hasRuleId(activeRules, 'google-search');
  const filters = getReadingFilters(options);
  const sections = [];
  const seenElements = new Set();

  const tryAdd = (el, kind, customLabel = null) => {
    if (!el || el.nodeType !== 1 || el === body || el === document.documentElement) return;
    if (el.id === 'voxbridge-player-host' || el.id === 'voxbridge-section-overlay') return;
    if (seenElements.has(el)) return;
    if (!isElementChainVisible(el, body, styleCache)) return;

    const minChars = kind === 'nav' || kind === 'sidebar' ? 12 : 20;
    const len = getCleanTextLength(el, styleCache, isGoogleSearch, minChars + 10, {
      activeRules,
      explicitSection: kind !== 'main',
      filters,
    });
    if (len < minChars) return;

    seenElements.add(el);
    const label = customLabel ? truncateSectionLabel(customLabel) : inferSectionLabel(el, kind, styleCache);
    sections.push({
      id: `sec-${sections.length}`,
      label,
      element: el,
      kind,
    });
  };

  // 1. Primary / Main section (delegated to matched site rules when specialized)
  let handledPrimary = false;
  for (const rule of activeRules) {
    if (typeof rule.collectPrimarySections === 'function') {
      handledPrimary = Boolean(rule.collectPrimarySections({ doc: document, tryAdd }));
      if (handledPrimary) break;
    }
  }
  if (!handledPrimary) {
    const mainRoot = findMainContentRoot(styleCache);
    if (mainRoot && mainRoot !== body) {
      tryAdd(mainRoot, 'main');
    }
  }

  // Site-specific extra sections (e.g., individual 4chan threads alongside All Threads)
  for (const rule of activeRules) {
    if (typeof rule.collectExtraSections === 'function') {
      rule.collectExtraSections({ doc: document, tryAdd });
    }
  }

  // 2. Comments panels (YouTube Shorts/Watch, Reddit, generic)
  const commentSelectors = [
    '#anchored-panel',
    '.anchored-panel',
    'ytd-comments',
    '#comments',
    'shreddit-comment-tree',
    '.commentarea',
    '.comments-section',
  ];
  for (const el of querySelectorAllDeep(body, commentSelectors.join(', '))) {
    tryAdd(el, 'comments', 'Comments');
    if (sections.length >= 8) break;
  }

  // 3. Navigation & TOC sidebars (YouTube guide, Wikipedia TOC, Reddit left sidebar, <nav>)
  const navSelectors = [
    'ytd-guide-renderer',
    '#guide-content',
    '#guide',
    '#vector-toc',
    '.vector-toc',
    '#toc',
    '#left-sidebar-container',
    'nav',
    '[role="navigation"]',
  ];
  for (const el of querySelectorAllDeep(body, navSelectors.join(', '))) {
    if (sections.length >= 8) break;
    const alreadyCovered = sections.some(
      (s) => s.kind === 'nav' && (containsComposed(s.element, el) || containsComposed(el, s.element))
    );
    if (alreadyCovered) continue;
    tryAdd(el, 'nav');
  }

  // 4. Complementary sidebars / Infoboxes
  const sidebarSelectors = [
    '.infobox',
    '.portable-infobox',
    '#right-sidebar-container',
    '.side',
    'aside',
    '[role="complementary"]',
  ];
  for (const el of querySelectorAllDeep(body, sidebarSelectors.join(', '))) {
    if (sections.length >= 8) break;
    if (isGoogleSearch && el.getAttribute?.('data-subtree') === 'aimhl') continue;
    const alreadyCovered = sections.some(
      (s) => s.kind === 'sidebar' && (containsComposed(s.element, el) || containsComposed(el, s.element))
    );
    if (alreadyCovered) continue;
    tryAdd(el, 'sidebar');
  }

  return sections.slice(0, 8);
}

function isSiteLogoOrSidebarH1(h1) {
  let cur = getComposedParent(h1);
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (cur.nodeType === 1) {
      if (cur.id === 'header' || hasClass(cur, 'topbar') || hasClass(cur, 'navbar') || hasClass(cur, 'side')) {
        return true;
      }
      if (cur.tagName === 'ASIDE' || cur.tagName === 'NAV') return true;
      const role = (cur.getAttribute('role') || '').toLowerCase();
      if (role === 'complementary' || role === 'navigation') return true;
    }
    cur = getComposedParent(cur);
  }
  return false;
}

function findFirstVisibleH1(
  scope,
  styleCache,
  { checkExcludedAncestors = false, skipChromeH1 = false, isGoogleSearch = false, activeRules = null } = {}
) {
  const rules = activeRules || matchSiteRules(document);
  const headings = querySelectorAllDeep(scope, 'h1');
  for (const h1 of headings) {
    if (isElementExcluded(h1, { isGoogleSearch, activeRules: rules }) || !isElementChainVisible(h1, scope, styleCache)) {
      continue;
    }
    if (checkExcludedAncestors && hasExcludedAncestor(h1, scope, { isGoogleSearch, activeRules: rules, root: scope })) {
      continue;
    }
    if (skipChromeH1 && isSiteLogoOrSidebarH1(h1)) {
      continue;
    }
    const text = (h1.innerText || h1.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length >= 2) return text;
  }
  return '';
}

function rootStartsWithHeading(root, styleCache, { isGoogleSearch = false, activeRules = null } = {}) {
  const rules = activeRules || matchSiteRules(document);
  const headings = querySelectorAllDeep(root, 'h1, h2, h3, [role="heading"], .titleline, .subject');
  for (const h of headings) {
    if (isElementExcluded(h, { isGoogleSearch, activeRules: rules, root })) continue;
    if (hasExcludedAncestor(h, root, { isGoogleSearch, activeRules: rules, root })) continue;
    if (!isElementChainVisible(h, root, styleCache)) continue;
    const text = (h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length >= 2) return true;
  }
  return false;
}

function extractCleanElementText(el, styleCache, isGoogleSearch, extraOpts = {}) {
  const parts = [];
  const collect = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      parts.push(node.nodeValue || '');
      return;
    }
    if (node.nodeType !== 1) return;
    if (isElementExcluded(node, { isGoogleSearch, ...extraOpts })) return;
    if (!isElementVisible(node, styleCache)) return;
    for (const child of getComposedChildren(node)) {
      collect(child);
    }
  };
  collect(el);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export function extractReadableFromRoot(root, options = {}) {
  const styleCache = options.styleCache || new WeakMap();
  const activeRules = matchSiteRules(document);
  const isGoogleSearch = hasRuleId(activeRules, 'google-search');
  const skipDocTitleFallback = activeRules.some((r) => r.skipDocumentTitleFallback);
  const explicitSection = Boolean(options.explicitSection);
  const filters = getReadingFilters(options);
  const excludeOpts = { isGoogleSearch, activeRules, root, explicitSection, filters };

  if (!root) {
    return { text: '', root: document.body };
  }

  const blocks = [];

  if (!explicitSection) {
    const rootHasExtractedH1 = Boolean(
      findFirstVisibleH1(root, styleCache, { checkExcludedAncestors: true, isGoogleSearch, activeRules })
    );
    const rootHasAnyHeading =
      rootHasExtractedH1 || rootStartsWithHeading(root, styleCache, { isGoogleSearch, activeRules });

    let titleToPrepend = '';
    const firstHeading = document.getElementById('firstHeading');
    if (firstHeading && isElementChainVisible(firstHeading, document.body, styleCache)) {
      titleToPrepend = extractCleanElementText(firstHeading, styleCache, isGoogleSearch, excludeOpts);
    }
    if (!titleToPrepend && !rootHasExtractedH1) {
      titleToPrepend = findFirstVisibleH1(root, styleCache, {
        checkExcludedAncestors: false,
        skipChromeH1: true,
        isGoogleSearch,
        activeRules,
      });
    }
    if (!titleToPrepend && !rootHasAnyHeading) {
      titleToPrepend = findFirstVisibleH1(document.body || document, styleCache, {
        checkExcludedAncestors: false,
        skipChromeH1: true,
        isGoogleSearch,
        activeRules,
      });
    }

    if (titleToPrepend && !rootHasExtractedH1) {
      blocks.push(titleToPrepend);
    } else if (!titleToPrepend && !skipDocTitleFallback && !rootHasAnyHeading) {
      const docTitle = (document.title || '').trim();
      if (docTitle) blocks.push(docTitle);
    }
  }

  let inlineParts = [];
  let pendingSpace = false;
  let stopWalking = false;

  const flushInline = () => {
    if (inlineParts.length === 0) {
      pendingSpace = false;
      return;
    }
    const text = inlineParts.join('').replace(/\s+/g, ' ').trim();
    inlineParts = [];
    pendingSpace = false;
    if (!text) return;
    if (RAW_MARKDOWN_NOISE_PATTERN.test(text)) return;
    if (activeRules.some((rule) => typeof rule.filterLine === 'function' && rule.filterLine(text, filters))) {
      return;
    }
    if (text.length >= 2 || (text.length === 1 && /[A-Za-z0-9]/.test(text))) {
      blocks.push(text);
    }
  };

  const stopCtx = {
    root,
    explicitSection,
    styleCache,
    isGoogleSearch,
    excludeOpts,
    extractCleanElementText,
  };

  const walk = (node, inTextLayer = false) => {
    if (!node || stopWalking) return;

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

    if (
      activeRules.some(
        (rule) => typeof rule.shouldStopWalking === 'function' && rule.shouldStopWalking(node, stopCtx)
      )
    ) {
      flushInline();
      stopWalking = true;
      return;
    }

    if (isElementExcluded(node, excludeOpts)) {
      if (inlineParts.length > 0) pendingSpace = true;
      return;
    }

    if (!isElementVisible(node, styleCache)) {
      if (inlineParts.length > 0) pendingSpace = true;
      return;
    }

    if (!explicitSection && node !== root && isNoiseClassOrId(node)) {
      const cleanLen = getCleanTextLength(node, styleCache, isGoogleSearch, 650, excludeOpts);
      if (cleanLen < 600) {
        if (inlineParts.length > 0) pendingSpace = true;
        return;
      }
    }

    if (node.tagName === 'BR') {
      if (inTextLayer) {
        if (inlineParts.length > 0) {
          const lastIdx = inlineParts.length - 1;
          if (/[A-Za-z]-$/.test(inlineParts[lastIdx])) {
            inlineParts[lastIdx] = inlineParts[lastIdx].slice(0, -1);
            pendingSpace = false;
          } else {
            pendingSpace = true;
          }
        }
      } else {
        flushInline();
      }
      return;
    }

    if ((node.tagName === 'TD' || node.tagName === 'TH') && inlineParts.length > 0) {
      const prev = inlineParts[inlineParts.length - 1];
      if (!/[—–:;,.]\s*$/.test(prev)) {
        inlineParts.push(' — ');
        pendingSpace = false;
      }
    }

    const nextInTextLayer = inTextLayer || hasClass(node, 'textLayer');
    const isBlock = isBlockElement(node, styleCache);
    if (isBlock) flushInline();

    for (const child of getComposedChildren(node)) {
      if (stopWalking) break;
      const prevPartsLen = inlineParts.length;
      walk(child, nextInTextLayer);
      if (stopWalking) break;
      if (
        nextInTextLayer &&
        child.nodeType === 1 &&
        child.tagName === 'SPAN' &&
        inlineParts.length > prevPartsLen
      ) {
        const last = inlineParts[inlineParts.length - 1];
        if (!/[\s-]$/.test(last)) {
          pendingSpace = true;
        }
      }
    }

    if (isBlock) flushInline();
  };

  walk(root, false);
  flushInline();

  if (blocks.length === 0) {
    const fallback = (root?.innerText || document.body?.innerText || '').trim();
    return { text: fallback, root };
  }

  const deduped = [];
  for (const b of blocks) {
    if (deduped[deduped.length - 1] !== b) {
      deduped.push(b);
    }
  }

  return { text: deduped.join('\n\n'), root };
}

export function extractReadablePageText(options = {}) {
  const styleCache = options.styleCache || new WeakMap();
  const root = findMainContentRoot(styleCache);
  return extractReadableFromRoot(root, { ...options, styleCache, explicitSection: false });
}
