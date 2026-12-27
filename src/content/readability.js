/**
 * Lightweight Readability-style main content extractor for "Read Whole Page".
 * Supports semantic articles, modern div/span/custom-element layouts (Google
 * Search AI Overview / AI Mode, Bing, DuckDuckGo, Yahoo), wikis & docs
 * (Wikipedia/MediaWiki, Fandom, Docusaurus, Sphinx), forums (New/Old Reddit,
 * 4chan, Hacker News), long-form reading (AO3, Substack, Medium), web-hosted
 * PDF.js text layers, and open Shadow DOM while stripping navigation, ads,
 * sidebars, citations, icon ligatures, and boilerplate.
 */

import { resolveReadingFilters } from '../shared/constants.js';

const EXCLUDED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'CANVAS',
  'INPUT', 'SELECT', 'TEXTAREA', 'MENU', 'DIALOG', 'TEMPLATE', 'OPTION', 'DATALIST',
  'IMG', 'AUDIO', 'VIDEO', 'SOURCE', 'TRACK', 'MAP', 'AREA', 'PROGRESS', 'METER',
  // Embedded video & forum action/chrome custom elements
  'VIDEO-VOYAGER',
  'SHREDDIT-COMMENT-ACTION-ROW', 'SHREDDIT-POST-FLAIR',
  'SHREDDIT-POST-OVERFLOW-MENU', 'SHREDDIT-POST-SHARE-BUTTON',
  'SHREDDIT-COMMENTS-SORT-DROPDOWN', 'SHREDDIT-COMPOSER',
  'COMMENT-BODY-HEADER',
  'REDDIT-HEADER-LARGE', 'REDDIT-SIDEBAR-NAV',
  'LEFT-NAV-TOP-SECTION', 'FLEX-LEFT-NAV-CONTAINER',
]);

const LANDMARK_CHROME_TAGS = new Set(['NAV', 'FOOTER', 'HEADER', 'ASIDE']);
const FIGURE_TAGS = new Set(['FIGURE', 'FIGCAPTION']);

const SOCIAL_METRIC_TAGS = new Set([
  'FACEPLATE-NUMBER', 'FACEPLATE-TIMEAGO',
  'REEL-ACTION-BAR-VIEW-MODEL', 'LIKE-BUTTON-VIEW-MODEL', 'DISLIKE-BUTTON-VIEW-MODEL',
  'YTD-COMMENT-ACTION-BUTTONS-RENDERER', 'YTD-COMMENT-ENGAGEMENT-BAR',
  'YTD-MENU-RENDERER', 'YT-BUTTON-VIEW-MODEL', 'YTD-SUBSCRIBE-BUTTON-RENDERER',
]);

const SOCIAL_METRIC_CLASSES = new Set([
  'score', 'tagline', 'subtext', 'subline', 'comhead', 'published-time-text',
  'ytd-comment-action-buttons-renderer',
]);

const YOUTUBE_METRIC_IDS = new Set([
  'actions', 'like-button', 'dislike-button', 'comments-button', 'share-button',
  'remix-button', 'pivot-button', 'menu-button', 'vote-count-middle', 'action-buttons',
  'published-time-text', 'reply-button-end', 'more-replies', 'less-replies',
  'subscribe-button', 'sponsor-button', 'simple-box',
]);

const FIGURE_CLASSES = new Set(['thumb', 'thumbcaption', 'tmulti', 'gallery']);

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
  'ambox', 'ombox', 'cmbox', 'tmbox', 'mbox-small',
  'shortdescription', 'noprint', 'printfooter', 'catlinks', 'toc',
  'vector-toc', 'vector-page-toolbar',
  'page-header__meta', 'page-header__actions',
  'page-header__categories', 'page-footer', 'fandom-sticky-header',
  'global-navigation', 'notifications-placeholder',
  'wds-banner-notification__container', 'WikiaRail', 'page__right-rail',
  'mcf-wrapper', 'article-comments', 'fan-feed',
  // Docs (Docusaurus + Sphinx / ReadTheDocs)
  'hash-link', 'headerlink', 'viewcode-link', 'footnote-reference',
  'theme-doc-version-badge', 'theme-doc-toc-mobile', 'table-of-contents',
  'rst-versions',
  // Forums & imageboards (Old Reddit, 4chan, Hacker News)
  'side', 'midcol', 'rank', 'domain', 'flat-list',
  'panestack-title', 'menuarea', 'morechildren', 'usertext-edit',
  'footer-parent', 'boardBanner', 'navLinks', 'bottomCtrl', 'postInfoM',
  'sideArrows', 'fileText', 'nameBlock', 'dateTime', 'postNum',
  'postMenuBtn', 'backlink', 'quotelink', 'deadlink', 'pagetop', 'sitebit',
  'yclinks', 'morelink', 'votelinks',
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

const YOUTUBE_METRIC_NOISE_LINE =
  /^(?:(?:\d[\d.,]*\s*[KMB]?)|(?:save|share|remix|like|dislike|subscribe|subscribed|reply|replies|comments?|sort\s+by|add\s+a\s+comment(?:\.\.\.|…)?|top\s+comments|newest\s+first|show\s+more|read\s+more)|(?:\d+\s+(?:sec(?:ond)?|min(?:ute)?|hour|day|week|month|year)s?\s+ago(?:\s*\(edited\))?)|(?:\d[\d.,]*\s*[KMB]?\s+(?:repl(?:y|ies)|likes?|comments?)))$/i;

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
    if (node.id === 'voxbridge-player-host' || node.id === 'voxbridge-section-overlay') return [];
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

function isYouTubePage() {
  const { host } = getPageHostAndPath();
  return /(^|\.)youtube\.com$/i.test(host);
}

function isYouTubeShortsPage() {
  const { host, path } = getPageHostAndPath();
  return /(^|\.)youtube\.com$/i.test(host) && /^\/shorts\b/i.test(path);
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
      const links = Array.from(el.querySelectorAll('a'));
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

function isElementExcluded(
  el,
  {
    isGoogleSearch = false,
    isYouTube = false,
    root = null,
    explicitSection = false,
    filters = null,
  } = {}
) {
  if (!el || el.nodeType !== 1) return true;
  if (el.id === 'voxbridge-player-host' || el.id === 'voxbridge-section-overlay') return true;
  if (EXCLUDED_TAGS.has(el.tagName)) return true;

  const activeFilters = filters || getReadingFilters();

  if (el.tagName === 'BUTTON' && !activeFilters.includeUiControls) {
    return true;
  }

  if (FIGURE_TAGS.has(el.tagName) && activeFilters.stripFiguresAndCaptions) {
    return true;
  }

  if (SOCIAL_METRIC_TAGS.has(el.tagName) && activeFilters.stripSocialMetrics && !activeFilters.includeUiControls) {
    return true;
  }

  // Skip inactive virtualized YouTube Shorts when an active Short exists
  if (
    isYouTube &&
    el.tagName === 'YTD-REEL-VIDEO-RENDERER' &&
    el !== root &&
    el.getAttribute('is-active') === null &&
    el.parentElement?.querySelector?.('ytd-reel-video-renderer[is-active]')
  ) {
    return true;
  }

  if (LANDMARK_CHROME_TAGS.has(el.tagName) && el !== root && !explicitSection) {
    return true;
  }

  if (el.tagName === 'FORM' && !isContentFormWrapper(el)) {
    return true;
  }

  if (el !== root && el.id) {
    if (!explicitSection && HARD_EXCLUDED_IDS.has(el.id)) return true;
    if (isGoogleSearch && GOOGLE_CHROME_IDS.has(el.id)) return true;
    if (isYouTube && activeFilters.stripSocialMetrics && !activeFilters.includeUiControls && YOUTUBE_METRIC_IDS.has(el.id)) {
      return true;
    }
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
      if (!isGoogleAiMarker(el) && el !== root && !explicitSection) return true;
    } else if (role === 'navigation' || role === 'banner' || role === 'contentinfo') {
      if (el !== root && !explicitSection) return true;
    } else if (EXCLUDED_ROLES.has(role)) {
      if (el !== root) return true;
    } else if (role === 'button' && !activeFilters.includeUiControls && isExcludedRoleButton(el)) {
      return true;
    }
  }

  if (el !== root) {
    const tokens = getClassTokens(el);
    if (tokens.length > 0) {
      for (const tok of tokens) {
        if (!explicitSection && HARD_EXCLUDED_CLASSES.has(tok)) return true;
        if (activeFilters.stripFiguresAndCaptions && FIGURE_CLASSES.has(tok)) return true;
        if (activeFilters.stripSocialMetrics && !activeFilters.includeUiControls && SOCIAL_METRIC_CLASSES.has(tok)) {
          return true;
        }
      }
      // Tag-specific / compound hard exclusions
      if (el.tagName === 'SUP' && tokens.includes('reference')) return true;
      if (el.tagName === 'TABLE' && tokens.includes('metadata')) return true;
      if (el.tagName === 'DL' && tokens.includes('work') && tokens.includes('meta')) return true;
      if (tokens.includes('dd') && tokens.includes('Ad')) return true;
      if (tokens.includes('reply') && !tokens.includes('post') && (el.textContent || '').trim().length < 24 && !activeFilters.includeUiControls) {
        return true;
      }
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

  // 9. YouTube Shorts (ytd-shorts / #shorts-container / #anchored-panel)
  if (isYouTubeShortsPage()) {
    const ytShortsRoot = pickFirstValidRoot(
      [
        document.querySelector('ytd-shorts'),
        document.getElementById('shorts-container'),
        document.getElementById('anchored-panel'),
        document.querySelector('ytd-reel-video-renderer[is-active]'),
      ],
      styleCache,
      false,
      20
    );
    if (ytShortsRoot) return ytShortsRoot;
  }

  return findBestScoredRoot(styleCache, false);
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
        const len = getCleanTextLength(cur, styleCache, isGoogleSearchPage(), 40, { explicitSection: true });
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

  const isGoogleSearch = isGoogleSearchPage();
  const isYouTube = isYouTubePage();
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
      isYouTube,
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

  // 1. Primary / Main section (with site-aware splits for Shorts, 4chan multi-thread, Reddit)
  if (isYouTubeShortsPage()) {
    const activeShort =
      document.querySelector('ytd-reel-video-renderer[is-active]') ||
      document.querySelector('ytd-reel-video-renderer') ||
      document.getElementById('shorts-container');
    if (activeShort) tryAdd(activeShort, 'main', 'Short Info');
    const anchoredPanel = document.getElementById('anchored-panel') || document.querySelector('.anchored-panel');
    if (anchoredPanel) tryAdd(anchoredPanel, 'comments', 'Comments');
  } else {
    const mainRoot = findMainContentRoot(styleCache);
    if (mainRoot && mainRoot !== body) {
      tryAdd(mainRoot, 'main');
    }
  }

  // 4chan board index: expose individual visible threads alongside All Threads
  const delform = document.getElementById('delform');
  if (delform) {
    const threads = Array.from(delform.querySelectorAll('.thread'));
    if (threads.length > 1) {
      for (const th of threads.slice(0, 3)) {
        tryAdd(th, 'thread');
      }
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
    // Skip tiny breadcrumb/pagination navs
    const alreadyCovered = sections.some((s) => s.kind === 'nav' && (containsComposed(s.element, el) || containsComposed(el, s.element)));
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
    const alreadyCovered = sections.some((s) => s.kind === 'sidebar' && (containsComposed(s.element, el) || containsComposed(el, s.element)));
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

function isWikipediaEndMatterHeading(el, styleCache, isGoogleSearch, extraOpts = {}) {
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
  const headingText = extractCleanElementText(headingEl, styleCache, isGoogleSearch, extraOpts);
  return Boolean(headingText && WIKI_END_MATTER_HEADINGS.test(headingText));
}

export function extractReadableFromRoot(root, options = {}) {
  const styleCache = options.styleCache || new WeakMap();
  const isGoogleSearch = isGoogleSearchPage();
  const isYouTube = isYouTubePage();
  const explicitSection = Boolean(options.explicitSection);
  const filters = getReadingFilters(options);
  const excludeOpts = { isGoogleSearch, isYouTube, root, explicitSection, filters };

  if (!root) {
    return { text: '', root: document.body };
  }

  const isMediaWikiRoot =
    !explicitSection &&
    (hasClass(root, 'mw-parser-output') ||
      Boolean(typeof root?.querySelector === 'function' && root.querySelector('.mw-parser-output')));
  const blocks = [];

  if (!explicitSection) {
    const rootHasExtractedH1 = Boolean(
      findFirstVisibleH1(root, styleCache, { checkExcludedAncestors: true, isGoogleSearch })
    );
    const rootHasAnyHeading = rootHasExtractedH1 || rootStartsWithHeading(root, styleCache, { isGoogleSearch });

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
    } else if (!titleToPrepend && !isGoogleSearch && !isYouTube && !rootHasAnyHeading) {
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
    if (
      isYouTube &&
      filters.stripSocialMetrics &&
      !filters.includeUiControls &&
      YOUTUBE_METRIC_NOISE_LINE.test(text)
    ) {
      return;
    }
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

    if (isMediaWikiRoot && node !== root && isWikipediaEndMatterHeading(node, styleCache, isGoogleSearch, excludeOpts)) {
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
