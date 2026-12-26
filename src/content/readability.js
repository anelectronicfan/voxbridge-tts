/**
 * Lightweight Readability-style main content extractor for "Read Whole Page".
 * Supports semantic articles, modern div/span/custom-element layouts (Google
 * Search AI Overview / AI Mode, Bing, DuckDuckGo, Yahoo), wikis & docs
 * (Wikipedia/MediaWiki, Fandom, Docusaurus, Sphinx), forums (New/Old Reddit,
 * 4chan, Hacker News), long-form reading (AO3, Substack, Medium), web-hosted
 * PDF.js text layers, and open Shadow DOM while stripping navigation, ads,
 * sidebars, citations, icon ligatures, and boilerplate.
 */

const EXCLUDED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'CANVAS',
  'NAV', 'FOOTER', 'HEADER', 'ASIDE', 'BUTTON', 'INPUT', 'SELECT',
  'TEXTAREA', 'MENU', 'DIALOG', 'TEMPLATE', 'OPTION', 'DATALIST', 'IMG',
  'AUDIO', 'VIDEO', 'SOURCE', 'TRACK', 'MAP', 'AREA', 'PROGRESS', 'METER',
  'FIGURE', 'FIGCAPTION',
  // Embedded video & forum action/chrome custom elements
  'VIDEO-VOYAGER',
  'SHREDDIT-COMMENT-ACTION-ROW', 'SHREDDIT-POST-FLAIR',
  'SHREDDIT-POST-OVERFLOW-MENU', 'SHREDDIT-POST-SHARE-BUTTON',
  'SHREDDIT-COMMENTS-SORT-DROPDOWN', 'SHREDDIT-COMPOSER',
  'COMMENT-BODY-HEADER', 'FACEPLATE-NUMBER', 'FACEPLATE-TIMEAGO',
  'REDDIT-HEADER-LARGE', 'REDDIT-SIDEBAR-NAV',
  'LEFT-NAV-TOP-SECTION', 'FLEX-LEFT-NAV-CONTAINER',
]);

const EXCLUDED_ROLES = new Set([
  'navigation', 'banner', 'contentinfo', 'complementary', 'menu', 'menubar',
  'toolbar', 'tablist', 'dialog', 'alertdialog', 'search', 'tooltip',
]);

const EXCLUDED_SLOTS = new Set([
  'credit-bar', 'post-flair', 'commentAvatar', 'commentMeta', 'actionRow',
]);

const EXCLUDED_TESTIDS = new Set([
  'action-row', 'ad', 'ad-badge', 'duckassist-sources', 'duckassist-feedback',
  'related-searches', 'sidebar', 'paywall', 'post-preview',
]);

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'HR', 'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TR', 'UL',
]);

const BLOCK_ROLES = new Set([
  'heading', 'listitem', 'paragraph', 'region', 'article', 'main', 'row',
  'list', 'blockquote', 'term', 'definition', 'group',
]);

const GOOGLE_CHROME_IDS = new Set([
  'searchform', 'top_nav', 'hdtb', 'hdtb-msb', 'footcnt', 'fbar', 'sfcnt',
  'appbar', 'before-appbar', 'rhs', 'tads', 'tadsb', 'bottomads', 'botstuff',
  'bres', 'taw', 'extrares',
]);

// Unconditional structural noise IDs (never bypassed by the 600-char heuristic)
const HARD_EXCLUDED_IDS = new Set([
  // MediaWiki / Fandom
  'toc', 'catlinks', 'siteSub', 'contentSub', 'coordinates', 'mw-data-after-content',
  'WikiaRail', 'articleComments', 'mixed-content-footer',
  // Forums & imageboards
  'left-sidebar-container', 'right-sidebar-container',
  'boardNavDesktop', 'boardNavDesktopFoot', 'blotter', 'absbot',
  // AO3 & Medium
  'feedback', 'kudos', 'comments_placeholder', 'add_comment_placeholder',
  'paywall-background-color',
  // PDF.js chrome
  'sidebarContainer', 'toolbarContainer', 'secondaryToolbar', 'findbar',
  'loadingBar', 'errorWrapper', 'editorParamsToolbar',
  // Search engines (Bing / DDG / Yahoo)
  'b_header', 'b_footer', 'b_context', 'header_wrapper', 'more-results',
  'hd', 'ft', 'right',
]);

// Unconditional structural noise class tokens (exact token match, O(1) per class)
const HARD_EXCLUDED_CLASSES = new Set([
  // MediaWiki / Wikipedia / Fandom
  'mw-editsection', 'mw-editsection-bracket', 'mw-jump-link',
  'mw-references-wrap', 'mw-cite-backlink', 'infobox', 'portable-infobox',
  'navbox', 'vertical-navbox', 'sistersitebox', 'authority-control',
  'reflist', 'references', 'hatnote', 'dablink', 'rellink',
  'ambox', 'ombox', 'cmbox', 'tmbox', 'mbox-small', 'metadata',
  'shortdescription', 'noprint', 'printfooter', 'catlinks', 'toc',
  'vector-toc', 'vector-page-toolbar', 'thumb', 'thumbcaption', 'tmulti',
  'gallery', 'page-header__meta', 'page-header__actions',
  'page-header__categories', 'page-footer', 'fandom-sticky-header',
  'global-navigation', 'notifications-placeholder',
  'wds-banner-notification__container', 'WikiaRail', 'page__right-rail',
  'mcf-wrapper', 'article-comments', 'fan-feed',
  // Docs (Docusaurus + Sphinx / ReadTheDocs)
  'hash-link', 'headerlink', 'viewcode-link', 'footnote-reference',
  'theme-doc-version-badge', 'theme-doc-toc-mobile', 'table-of-contents',
  'rst-versions',
  // Forums & imageboards (Old Reddit, 4chan, Hacker News)
  'side', 'midcol', 'rank', 'score', 'domain', 'tagline', 'flat-list',
  'panestack-title', 'menuarea', 'morechildren', 'usertext-edit',
  'footer-parent', 'boardBanner', 'navLinks', 'bottomCtrl', 'postInfoM',
  'sideArrows', 'fileText', 'nameBlock', 'dateTime', 'postNum',
  'postMenuBtn', 'backlink', 'quotelink', 'deadlink', 'pagetop', 'sitebit',
  'subtext', 'subline', 'comhead', 'yclinks', 'morelink', 'votelinks',
  // Long-form reading (AO3, Substack, Medium)
  'landmark', 'kudos', 'feedback', 'speechify-ignore',
  'subscription-widget-wrap', 'subscription-widget-wrap-editor',
  'subscribe-widget', 'captioned-button-wrap', 'paywall', 'paywall-jump',
  'paywall-title', 'post-ufi', 'post-footer', 'post-recommendations',
  'recommendations-list', 'recommendations', 'more-posts', 'topbar',
  'comments-section',
  // Search engines (Bing, DuckDuckGo, Yahoo)
  'b_ad', 'b_adTop', 'b_adBottom', 'sb_adTA', 'b_pag', 'b_rs', 'b_bop',
  'b_magellan', 'b_attribution', 'gs_cit', 'results--ads', 'result--ad',
  'module--about', 'searchSuperTop', 'searchCenterTopAds',
  'searchCenterBottomAds', 'searchCenterFooter', 'compPagination',
  'searchRightTop', 'searchRightMiddle', 'searchRightBottom', 'AlsoTry',
  // PDF.js
  'toolbar', 'findbar', 'secondaryToolbar', 'annotationLayer',
  'endOfContent', 'hiddenCopyElement',
]);

const GOOGLE_AI_SELECTOR =
  '[data-subtree="aimc"], [data-subtree="aimfl"], #m-x-content, [data-mcpr], [data-aim="1"], [data-attrid="wa:/description"]';

// Token-bounded noise pattern so obfuscated classes (e.g. "mToc3b", "cNav2d")
// and normal words (e.g. "stock", "protocol", "card-header") are never false-matched.
const NOISE_PATTERN =
  /(?:^|[\s_-])(?:nav|navbar|navigation|menu|menubar|sidebar|sidenav|footer|site-footer|site-header|global-header|masthead|cookie|cookies|consent|banner|advert|advertisement|ad-slot|ad-container|adsense|promo|popup|modal|comments|comment-list|share|share-bar|social|social-links|related-posts|related-articles|breadcrumb|breadcrumbs|toc|table-of-contents|skip-link|sr-only|visually-hidden)(?:$|[\s_-])/i;

const ICON_FONT_PATTERN =
  /\b(google\s*symbols|material\s*icons|material\s*symbols|font\s*awesome|fontawesome|icomoon|ionicons|glyphicons|feather|remixicon|codicon)\b/i;

const RAW_MARKDOWN_NOISE_PATTERN =
  /(?:\|\s*---+\s*\||\|\s*\|\s*[^|]+\s*\|\s*\||^#{2,6}\s+.*\|)/;

const INLINE_ENTITY_TAGS = new Set([
  'SPAN', 'A', 'B', 'STRONG', 'EM', 'I', 'MARK', 'U', 'ABBR', 'CITE',
]);

const UI_BUTTON_LABEL_PATTERN =
  /^(?:show\s+(?:more|less|all)|see\s+(?:more|less|all)|read\s+more|view\s+(?:more|all|related\s+links?)|listen|copy(?:\s+link)?|share|more(?:\s+options)?|close|dismiss|cancel|submit|(?:send\s+)?feedback|thumbs?\s*(?:up|down)|helpful|not\s+helpful|like|dislike|reply|link|menu|options|settings|learn\s+more|export|save|skip|collapse|expand|sign\s+in|log\s+in|subscribe|follow)$/i;

const UI_BUTTON_ARIA_PATTERN =
  /\b(?:view\s+related\s+links?|citation|more\s+options|open\s+menu|close|dismiss|feedback|thumbs?\s*(?:up|down)|copy|share|listen|show\s+(?:more|less|all)|collapse|expand)\b/i;

const WIKI_END_MATTER_HEADINGS =
  /^(?:see\s+also|notes|references|notes\s+and\s+references|citations|bibliography|further\s+reading|external\s+links|works\s+cited|footnotes)$/i;

function getElementClassString(el) {
  if (!el || el.nodeType !== 1) return '';
  if (typeof el.className === 'string') return el.className;
  return el.getAttribute?.('class') || '';
}

function getClassTokens(el) {
  const cls = getElementClassString(el).trim();
  return cls ? cls.split(/\s+/) : [];
}

function hasClass(el, name) {
  const tokens = getClassTokens(el);
  return tokens.includes(name);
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

function getPageHostAndPath() {
  try {
    return {
      host: window.location?.hostname || '',
      path: window.location?.pathname || '',
    };
  } catch {
    return { host: '', path: '' };
  }
}

function isGoogleSearchPage() {
  const { host, path } = getPageHostAndPath();
  return /(^|\.)google\.[a-z.]+$/i.test(host) && /^\/search\b/i.test(path);
}

function isBingSearchPage() {
  const { host } = getPageHostAndPath();
  return /(^|\.)bing\.com$/i.test(host);
}

function isDuckDuckGoPage() {
  const { host } = getPageHostAndPath();
  return /(^|\.)duckduckgo\.com$/i.test(host);
}

function isYahooSearchPage() {
  const { host } = getPageHostAndPath();
  return /(^|\.)search\.yahoo\.com$/i.test(host);
}

function isGoogleAiMarker(el) {
  if (!el || el.nodeType !== 1 || typeof el.matches !== 'function') return false;
  try {
    return el.matches(GOOGLE_AI_SELECTOR);
  } catch {
    return false;
  }
}

function isContentFormWrapper(el) {
  if (!el || el.tagName !== 'FORM') return false;
  // 4chan wraps the entire board/thread inside form#delform
  if (el.id === 'delform' || el.getAttribute('name') === 'delform') return true;
  // Old Reddit wraps every rendered post & comment body inside form.usertext
  if (hasClass(el, 'usertext') && !hasClass(el, 'cloneable')) {
    if (typeof el.querySelector === 'function' && el.querySelector('.usertext-body')) {
      return true;
    }
  }
  return false;
}

export function isExcludedRoleButton(el) {
  if (!el || el.nodeType !== 1) return true;
  const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (txt.length >= 220) return false;
  // Empty or icon/symbol-only buttons (no letters or digits)
  if (!txt || !/[A-Za-z0-9\u00C0-\u024F\u0370-\u052F\u0590-\u06FF\u3040-\u9FFF\uAC00-\uD7AF]/.test(txt)) {
    return true;
  }
  // Block/container UI buttons (e.g., <div role="button">Show more</div>)
  if (!INLINE_ENTITY_TAGS.has(el.tagName)) return true;
  // Inline UI controls, menu triggers, citation counters, or action chips
  const hasPopup = (el.getAttribute('aria-haspopup') || '').toLowerCase();
  if (hasPopup === 'menu' || hasPopup === 'listbox' || hasPopup === 'true') return true;
  if (UI_BUTTON_LABEL_PATTERN.test(txt)) return true;
  if (/^(?:\[\d+\]|\+?\d+)$/.test(txt)) return true;
  const ariaLabel = (el.getAttribute('aria-label') || '').trim();
  if (ariaLabel && UI_BUTTON_ARIA_PATTERN.test(ariaLabel)) return true;
  return false;
}

function getSpacedText(node, limit = 360) {
  const parts = [];
  let len = 0;
  const walk = (n) => {
    if (!n || len > limit) return;
    if (n.nodeType === 3) {
      const t = (n.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (t) {
        parts.push(t);
        len += t.length + 1;
      }
      return;
    }
    if (n.nodeType === 1) {
      for (const c of getComposedChildren(n)) {
        walk(c);
        if (len > limit) return;
      }
    }
  };
  walk(node);
  return parts.join(' ').trim();
}

function isEmbeddedYoutubeCard(el, root = null) {
  if (!el || el.nodeType !== 1) return false;
  if (
    el === root ||
    isGoogleAiMarker(el) ||
    el.id === 'rcnt' ||
    el.id === 'center_col' ||
    el.id === 'main' ||
    el.id === 'search' ||
    el.id === 'rso'
  ) {
    return false;
  }

  const surl = el.getAttribute('data-surl') || el.getAttribute('data-curl') || el.getAttribute('data-lpage') || '';
  if (/youtube\.com|youtu\.be/i.test(surl)) return true;

  const txt = getSpacedText(el, 340);
  if (!txt || txt.length > 320) return false;

  const hasViews = /\b[\d.,]+\s*[KMB]?\s+views\b/i.test(txt);
  const hasAgo = /\b\d+\s+(?:sec(?:ond)?|min(?:ute)?|hour|day|week|month|year)s?\s+ago\b/i.test(txt);
  const hasViewsAgo = hasViews && hasAgo;
  const hasYoutubeLabel = /\bYouTube\b/i.test(txt);

  if (el.tagName === 'A') {
    const href = el.getAttribute('href') || '';
    if (/youtube\.com\/(?:watch|shorts)|youtu\.be\//i.test(href)) {
      if (hasViews || hasYoutubeLabel || hasAgo) {
        return true;
      }
    }
    return false;
  }

  // Standalone compact video metadata lines (fallback if card wasn't wrapped in one small div)
  if (txt.length <= 90) {
    if (/^[\d.,]+\s*[KMB]?\s+views\s*[·•|\-]\s*.*?\bago$/i.test(txt)) return true;
    if (/^YouTube\s*[·•|\-]\s*[^.?!]{1,70}$/i.test(txt)) return true;
  }

  // Compact video card container inside Google AI Overview / SERP (even without <video-voyager>)
  if (el.tagName !== 'P' && !hasClass(el, 'Y3BBE')) {
    if (hasViewsAgo && hasYoutubeLabel) {
      return true;
    }
    if (typeof el.querySelectorAll === 'function') {
      const links = el.querySelectorAll('a');
      const hasYoutubeWatchLink = links.some((a) =>
        /youtube\.com\/(?:watch|shorts)|youtu\.be\//i.test(a.getAttribute('href') || '')
      );
      if (hasYoutubeWatchLink && (hasViews || hasYoutubeLabel || hasAgo)) {
        return true;
      }
    }
  }

  return false;
}

function isElementExcluded(el, { isGoogleSearch = false, root = null } = {}) {
  if (!el || el.nodeType !== 1) return true;
  if (el.id === 'voxbridge-player-host') return true;
  if (EXCLUDED_TAGS.has(el.tagName)) return true;

  if (el.tagName === 'FORM' && !isContentFormWrapper(el)) {
    return true;
  }

  if (el !== root && el.id) {
    if (HARD_EXCLUDED_IDS.has(el.id)) return true;
    if (isGoogleSearch && GOOGLE_CHROME_IDS.has(el.id)) return true;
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

  if (isGoogleSearch && isEmbeddedYoutubeCard(el, root)) {
    return true;
  }

  const role = (el.getAttribute('role') || '').toLowerCase();
  if (role) {
    if (role === 'complementary') {
      if (!isGoogleAiMarker(el) && el !== root) return true;
    } else if (EXCLUDED_ROLES.has(role)) {
      return true;
    } else if (role === 'button' && isExcludedRoleButton(el)) {
      return true;
    }
  }

  if (el !== root) {
    const tokens = getClassTokens(el);
    if (tokens.length > 0) {
      for (const tok of tokens) {
        if (HARD_EXCLUDED_CLASSES.has(tok)) return true;
      }
      // Tag-specific / compound hard exclusions
      if (el.tagName === 'SUP' && tokens.includes('reference')) return true;
      if (el.tagName === 'DL' && tokens.includes('work') && tokens.includes('meta')) return true;
      if (tokens.includes('dd') && tokens.includes('Ad')) return true;
      if (tokens.includes('reply') && !tokens.includes('post') && (el.textContent || '').trim().length < 24) return true;
      if (tokens.includes('summary')) {
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        const isChanContext =
          root && (root.id === 'delform' || hasClass(root, 'board') || hasClass(root, 'thread'));
        if (
          /\b(?:replies?|posts?|images?)\b[\s\S]*\bomitted\b/i.test(txt) ||
          (isChanContext && txt.length < 180)
        ) {
          return true;
        }
      }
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

  const marked = querySelectorAllDeep(body, GOOGLE_AI_SELECTOR).filter(
    (el) =>
      el !== body &&
      el.id !== 'rcnt' &&
      el.id !== 'main' &&
      !isElementExcluded(el, { isGoogleSearch: true }) &&
      isElementChainVisible(el, body, styleCache)
  );

  const validMarked = marked.filter(
    (el) => getCleanTextLength(el, styleCache, true, 120) >= 60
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
  if (tag.includes('-')) return true;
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

function pickFirstValidRoot(candidates, styleCache, isGoogleSearch = false, minLen = 60) {
  for (const el of candidates) {
    if (!el) continue;
    if (!isElementChainVisible(el, document.body, styleCache)) continue;
    if (getCleanTextLength(el, styleCache, isGoogleSearch, minLen + 40) >= minLen) {
      return el;
    }
  }
  return null;
}

export function findMainContentRoot(styleCache = new WeakMap()) {
  const isGoogleSearch = isGoogleSearchPage();

  // 1. Google Search & AI Mode
  if (isGoogleSearch) {
    const aiContainer = findGoogleAiContainer(styleCache);
    let root = pickFirstValidRoot(
      [
        document.getElementById('rcnt'),
        document.getElementById('center_col'),
        document.querySelector('main, [role="main"]'),
        document.getElementById('main'),
      ],
      styleCache,
      true,
      80
    );

    if (!root) {
      root = findBestScoredRoot(styleCache, true);
    }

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

  // 2. Other Search Engines (Bing, DuckDuckGo, Yahoo)
  if (isBingSearchPage()) {
    const bingRoot = pickFirstValidRoot(
      [document.getElementById('b_results'), document.querySelector('main')],
      styleCache,
      false,
      60
    );
    if (bingRoot) return bingRoot;
  }

  if (isDuckDuckGoPage()) {
    const ddgRoot = pickFirstValidRoot(
      [document.querySelector('section[data-testid="mainline"]'), document.getElementById('links')],
      styleCache,
      false,
      60
    );
    if (ddgRoot) return ddgRoot;
  }

  if (isYahooSearchPage()) {
    const yahooRoot = pickFirstValidRoot(
      [document.getElementById('web'), document.getElementById('main')],
      styleCache,
      false,
      60
    );
    if (yahooRoot) return yahooRoot;
  }

  // 3. PDF.js multi-page viewer
  const pdfViewer = document.getElementById('viewer');
  if (pdfViewer && (hasClass(pdfViewer, 'pdfViewer') || pdfViewer.querySelector('.textLayer'))) {
    const chosen = pickFirstValidRoot([pdfViewer], styleCache, false, 30);
    if (chosen) return chosen;
  }

  // 4. AO3 (#workskin)
  const ao3Workskin = document.getElementById('workskin');
  if (ao3Workskin) {
    const chosen = pickFirstValidRoot([ao3Workskin], styleCache, false, 60);
    if (chosen) return chosen;
  }

  // 5. MediaWiki / Wikipedia / Fandom (.mw-parser-output)
  const mwOutput = document.querySelector('.mw-parser-output');
  if (mwOutput) {
    const chosen = pickFirstValidRoot([mwOutput], styleCache, false, 60);
    if (chosen) return chosen;
  }

  // 6. 4chan (form#delform > .board / .thread)
  const delform = document.getElementById('delform');
  if (delform) {
    const threads = delform.querySelectorAll('.thread');
    const board = delform.querySelector('.board');
    const candidates =
      threads.length > 1
        ? [board, delform]
        : [threads[0], board, delform];
    const chanRoot = pickFirstValidRoot(candidates, styleCache, false, 40);
    if (chanRoot) return chanRoot;
  }

  // 7. Hacker News (table#hnmain > tr#bigbox)
  const hnMain = document.getElementById('hnmain');
  if (hnMain) {
    const hnRoot = pickFirstValidRoot(
      [document.getElementById('bigbox'), hnMain],
      styleCache,
      false,
      40
    );
    if (hnRoot) return hnRoot;
  }

  // 8. New Reddit (<main id="main-content"> enclosing post + comment tree)
  const redditMain = document.getElementById('main-content');
  if (redditMain && redditMain.querySelector('shreddit-post, shreddit-comment-tree')) {
    const chosen = pickFirstValidRoot([redditMain], styleCache, false, 60);
    if (chosen) return chosen;
  }

  return findBestScoredRoot(styleCache, false);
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

function findFirstVisibleH1(scope, styleCache, { checkExcludedAncestors = false, skipChromeH1 = false, isGoogleSearch = false } = {}) {
  const headings = querySelectorAllDeep(scope, 'h1');
  for (const h1 of headings) {
    if (isElementExcluded(h1, { isGoogleSearch }) || !isElementChainVisible(h1, scope, styleCache)) {
      continue;
    }
    if (checkExcludedAncestors && hasExcludedAncestor(h1, scope, { isGoogleSearch, root: scope })) {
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

function rootStartsWithHeading(root, styleCache, { isGoogleSearch = false } = {}) {
  const headings = querySelectorAllDeep(root, 'h1, h2, h3, [role="heading"], .titleline, .subject');
  for (const h of headings) {
    if (isElementExcluded(h, { isGoogleSearch, root })) continue;
    if (hasExcludedAncestor(h, root, { isGoogleSearch, root })) continue;
    if (!isElementChainVisible(h, root, styleCache)) continue;
    const text = (h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim();
    if (text.length >= 2) return true;
  }
  return false;
}

function extractCleanElementText(el, styleCache, isGoogleSearch) {
  const parts = [];
  const collect = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      parts.push(node.nodeValue || '');
      return;
    }
    if (node.nodeType !== 1) return;
    if (isElementExcluded(node, { isGoogleSearch })) return;
    if (!isElementVisible(node, styleCache)) return;
    for (const child of getComposedChildren(node)) {
      collect(child);
    }
  };
  collect(el);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function isWikipediaEndMatterHeading(el, styleCache, isGoogleSearch) {
  if (!el || el.nodeType !== 1) return false;
  let headingEl = null;
  if (el.tagName === 'H2') {
    headingEl = el;
  } else if (
    hasClass(el, 'mw-heading2') ||
    (hasClass(el, 'mw-heading') && typeof el.querySelector === 'function' && el.querySelector('h2'))
  ) {
    headingEl = el.querySelector('h2') || el;
  }
  if (!headingEl) return false;
  const headingText = extractCleanElementText(headingEl, styleCache, isGoogleSearch);
  return Boolean(headingText && WIKI_END_MATTER_HEADINGS.test(headingText));
}

export function extractReadablePageText() {
  const styleCache = new WeakMap();
  const isGoogleSearch = isGoogleSearchPage();
  const root = findMainContentRoot(styleCache);
  const isMediaWikiRoot =
    hasClass(root, 'mw-parser-output') ||
    Boolean(typeof root?.querySelector === 'function' && root.querySelector('.mw-parser-output'));
  const blocks = [];

  const rootHasExtractedH1 = Boolean(
    findFirstVisibleH1(root, styleCache, { checkExcludedAncestors: true, isGoogleSearch })
  );
  const rootHasAnyHeading = rootHasExtractedH1 || rootStartsWithHeading(root, styleCache, { isGoogleSearch });

  // Prefer explicit #firstHeading (Wikipedia/Fandom) or non-chrome visible <h1>
  // (including an <h1> trapped inside an excluded <header> within root, as on Docusaurus/Wikipedia)
  let titleToPrepend = '';
  const firstHeading = document.getElementById('firstHeading');
  if (firstHeading && isElementChainVisible(firstHeading, document.body, styleCache)) {
    titleToPrepend = extractCleanElementText(firstHeading, styleCache, isGoogleSearch);
  }
  if (!titleToPrepend && !rootHasExtractedH1) {
    // Check for an <h1> inside root trapped under an excluded <header> first
    titleToPrepend = findFirstVisibleH1(root, styleCache, {
      checkExcludedAncestors: false,
      skipChromeH1: true,
      isGoogleSearch,
    });
  }
  if (!titleToPrepend && !rootHasAnyHeading) {
    titleToPrepend = findFirstVisibleH1(document.body || document, styleCache, {
      checkExcludedAncestors: false,
      skipChromeH1: true,
      isGoogleSearch,
    });
  }

  if (titleToPrepend && !rootHasExtractedH1) {
    blocks.push(titleToPrepend);
  } else if (!titleToPrepend && !isGoogleSearch && !rootHasAnyHeading) {
    const docTitle = (document.title || '').trim();
    if (docTitle) blocks.push(docTitle);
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
    if (text.length >= 2 || (text.length === 1 && /[A-Za-z0-9]/.test(text))) {
      blocks.push(text);
    }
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

    if (isMediaWikiRoot && node !== root && isWikipediaEndMatterHeading(node, styleCache, isGoogleSearch)) {
      flushInline();
      stopWalking = true;
      return;
    }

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
      if (inTextLayer) {
        // PDF.js soft line wrap: de-hyphenate line-end hyphen or join with a space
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
      // PDF.js places adjacent textLayer <span> tokens via CSS coordinates without whitespace text nodes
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

  // Deduplicate adjacent identical blocks
  const deduped = [];
  for (const b of blocks) {
    if (deduped[deduped.length - 1] !== b) {
      deduped.push(b);
    }
  }

  return { text: deduped.join('\n\n'), root };
}
