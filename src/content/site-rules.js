/**
 * Declarative SITE_RULES registry and shared DOM/exclusion helpers consumed by
 * both src/content/readability.js and src/content/highlighter.js.
 *
 * Hybrid matching strategy:
 *   - Hostname + path rules for search engines and YouTube
 *   - DOM-signature rules for platform families (MediaWiki, PDF.js, AO3,
 *     4chan, Hacker News, New/Old Reddit) so mirrors and self-hosted wikis work.
 */

export const EXCLUDED_TAGS = new Set([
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

export const LANDMARK_CHROME_TAGS = new Set(['NAV', 'FOOTER', 'HEADER', 'ASIDE']);
export const FIGURE_TAGS = new Set(['FIGURE', 'FIGCAPTION']);

export const SOCIAL_METRIC_TAGS = new Set([
  'FACEPLATE-NUMBER', 'FACEPLATE-TIMEAGO',
  'REEL-ACTION-BAR-VIEW-MODEL', 'LIKE-BUTTON-VIEW-MODEL', 'DISLIKE-BUTTON-VIEW-MODEL',
  'YTD-COMMENT-ACTION-BUTTONS-RENDERER', 'YTD-COMMENT-ENGAGEMENT-BAR',
  'YTD-MENU-RENDERER', 'YT-BUTTON-VIEW-MODEL', 'YTD-SUBSCRIBE-BUTTON-RENDERER',
]);

export const SOCIAL_METRIC_CLASSES = new Set([
  'score', 'tagline', 'subtext', 'subline', 'comhead', 'published-time-text',
  'ytd-comment-action-buttons-renderer',
]);

export const YOUTUBE_METRIC_IDS = new Set([
  'actions', 'like-button', 'dislike-button', 'comments-button', 'share-button',
  'remix-button', 'pivot-button', 'menu-button', 'vote-count-middle', 'action-buttons',
  'published-time-text', 'reply-button-end', 'more-replies', 'less-replies',
  'subscribe-button', 'sponsor-button', 'simple-box',
]);

export const FIGURE_CLASSES = new Set(['thumb', 'thumbcaption', 'tmulti', 'gallery']);

export const EXCLUDED_ROLES = new Set([
  'navigation', 'banner', 'contentinfo', 'complementary', 'menu', 'menubar',
  'toolbar', 'tablist', 'dialog', 'alertdialog', 'search', 'tooltip',
]);

export const EXCLUDED_SLOTS = new Set([
  'credit-bar', 'post-flair', 'commentAvatar', 'commentMeta', 'actionRow',
]);

export const EXCLUDED_TESTIDS = new Set([
  'action-row', 'ad', 'ad-badge', 'duckassist-sources', 'duckassist-feedback',
  'related-searches', 'sidebar', 'paywall', 'post-preview',
]);

export const GOOGLE_CHROME_IDS = new Set([
  'searchform', 'top_nav', 'hdtb', 'hdtb-msb', 'footcnt', 'fbar', 'sfcnt',
  'appbar', 'before-appbar', 'rhs', 'tads', 'tadsb', 'bottomads', 'botstuff',
  'bres', 'taw', 'extrares',
]);

export const GOOGLE_AI_SELECTOR =
  '[data-subtree="aimc"], [data-subtree="aimfl"], #m-x-content, [data-mcpr], [data-aim="1"], [data-attrid="wa:/description"]';

export const ICON_FONT_PATTERN =
  /\b(google\s*symbols|material\s*icons|material\s*symbols|font\s*awesome|fontawesome|icomoon|ionicons|glyphicons|feather|remixicon|codicon)\b/i;

export const INLINE_ENTITY_TAGS = new Set([
  'SPAN', 'A', 'B', 'STRONG', 'EM', 'I', 'MARK', 'U', 'ABBR', 'CITE',
]);

export const UI_BUTTON_LABEL_PATTERN =
  /^(?:show\s+(?:more|less|all)|see\s+(?:more|less|all)|read\s+more|view\s+(?:more|all|related\s+links?)|listen|copy(?:\s+link)?|share|more(?:\s+options)?|close|dismiss|cancel|submit|(?:send\s+)?feedback|thumbs?\s*(?:up|down)|helpful|not\s+helpful|like|dislike|reply|link|menu|options|settings|learn\s+more|export|save|skip|collapse|expand|sign\s+in|log\s+in|subscribe|follow)$/i;

export const UI_BUTTON_ARIA_PATTERN =
  /\b(?:view\s+related\s+links?|citation|more\s+options|open\s+menu|close|dismiss|feedback|thumbs?\s*(?:up|down)|copy|share|listen|show\s+(?:more|less|all)|collapse|expand)\b/i;

export const WIKI_END_MATTER_HEADINGS =
  /^(?:see\s+also|notes|references|notes\s+and\s+references|citations|bibliography|further\s+reading|external\s+links|works\s+cited|footnotes)$/i;

export const YOUTUBE_METRIC_NOISE_LINE =
  /^(?:(?:\d[\d.,]*\s*[KMB]?)|(?:save|share|remix|like|dislike|subscribe|subscribed|reply|replies|comments?|sort\s+by|add\s+a\s+comment(?:\.\.\.|…)?|top\s+comments|newest\s+first|show\s+more|read\s+more)|(?:\d+\s+(?:sec(?:ond)?|min(?:ute)?|hour|day|week|month|year)s?\s+ago(?:\s*\(edited\))?)|(?:\d[\d.,]*\s*[KMB]?\s+(?:repl(?:y|ies)|likes?|comments?)))$/i;

export function getElementClassString(el) {
  if (!el || el.nodeType !== 1) return '';
  if (typeof el.className === 'string') return el.className;
  return el.getAttribute?.('class') || '';
}

export function getClassTokens(el) {
  const cls = getElementClassString(el).trim();
  return cls ? cls.split(/\s+/) : [];
}

export function hasClass(el, name) {
  const tokens = getClassTokens(el);
  return tokens.includes(name);
}

export function getComposedChildren(node) {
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

export function getSpacedText(node, limit = 360) {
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

export function getPageHostAndPath(loc = null) {
  try {
    const target = loc || (typeof window !== 'undefined' ? window.location : null);
    return {
      host: target?.hostname || '',
      path: target?.pathname || '',
    };
  } catch {
    return { host: '', path: '' };
  }
}

export function isGoogleAiMarker(el) {
  if (!el || el.nodeType !== 1 || typeof el.matches !== 'function') return false;
  try {
    return el.matches(GOOGLE_AI_SELECTOR);
  } catch {
    return false;
  }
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

export function isEmbeddedYoutubeCard(el, root = null, getSpacedTextFn = getSpacedText) {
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

  const txt = getSpacedTextFn(el, 340);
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

export const SITE_RULES = [
  {
    id: 'google-search',
    label: 'Google Search & AI Mode',
    match: {
      host: /(^|\.)google\.[a-z.]+$/i,
      path: /^\/search\b/i,
    },
    skipDocumentTitleFallback: true,
    findRoot({
      doc,
      styleCache,
      pickFirstValidRoot,
      findGoogleAiContainer,
      findBestScoredRoot,
      containsComposed,
      lowestCommonComposedAncestor,
    }) {
      const aiContainer = findGoogleAiContainer(styleCache);
      let root = pickFirstValidRoot(
        [
          doc.getElementById('rcnt'),
          doc.getElementById('center_col'),
          doc.querySelector('main, [role="main"]'),
          doc.getElementById('main'),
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
        if (lca && lca !== doc.documentElement) {
          root = lca;
        } else {
          root = aiContainer;
        }
      }

      return root || doc.body;
    },
    isExcluded(el, { root }) {
      if (el !== root && el.id && GOOGLE_CHROME_IDS.has(el.id)) return true;
      if (isEmbeddedYoutubeCard(el, root)) return true;
      return false;
    },
  },
  {
    id: 'bing-search',
    label: 'Bing Search',
    match: { host: /(^|\.)bing\.com$/i },
    rootSelectors: ['#b_results', 'main'],
    minRootChars: 60,
    excludedIds: ['b_header', 'b_footer', 'b_context'],
    excludedClasses: [
      'b_ad', 'b_adTop', 'b_adBottom', 'sb_adTA', 'b_pag', 'b_rs', 'b_bop',
      'b_magellan', 'b_attribution', 'gs_cit',
    ],
  },
  {
    id: 'ddg-search',
    label: 'DuckDuckGo Search',
    match: { host: /(^|\.)duckduckgo\.com$/i },
    rootSelectors: ['section[data-testid="mainline"]', '#links'],
    minRootChars: 60,
    excludedIds: ['header_wrapper', 'more-results'],
    excludedClasses: ['results--ads', 'result--ad', 'module--about'],
  },
  {
    id: 'yahoo-search',
    label: 'Yahoo Search',
    match: { host: /(^|\.)search\.yahoo\.com$/i },
    rootSelectors: ['#web', '#main'],
    minRootChars: 60,
    excludedIds: ['hd', 'ft', 'right'],
    excludedClasses: [
      'searchSuperTop', 'searchCenterTopAds', 'searchCenterBottomAds',
      'searchCenterFooter', 'compPagination', 'searchRightTop',
      'searchRightMiddle', 'searchRightBottom', 'AlsoTry',
    ],
    isExcluded(el, { root, tokens }) {
      return el !== root && tokens.includes('dd') && tokens.includes('Ad');
    },
  },
  {
    id: 'pdfjs',
    label: 'PDF.js Viewer',
    match: {
      domMatch(doc) {
        const viewer = doc?.getElementById?.('viewer');
        return Boolean(viewer && (hasClass(viewer, 'pdfViewer') || viewer.querySelector?.('.textLayer')));
      },
    },
    rootSelectors: ['#viewer'],
    minRootChars: 30,
    excludedIds: [
      'sidebarContainer', 'toolbarContainer', 'secondaryToolbar', 'findbar',
      'loadingBar', 'errorWrapper', 'editorParamsToolbar',
    ],
    excludedClasses: [
      'toolbar', 'findbar', 'secondaryToolbar', 'annotationLayer',
      'endOfContent', 'hiddenCopyElement',
    ],
  },
  {
    id: 'ao3',
    label: 'Archive of Our Own',
    match: {
      domMatch: (doc) => Boolean(doc?.getElementById?.('workskin')),
    },
    rootSelectors: ['#workskin'],
    minRootChars: 60,
    excludedIds: ['feedback', 'kudos', 'comments_placeholder', 'add_comment_placeholder'],
    excludedClasses: ['landmark', 'kudos', 'feedback', 'speechify-ignore'],
    isExcluded(el, { root, tokens }) {
      return el !== root && el.tagName === 'DL' && tokens.includes('work') && tokens.includes('meta');
    },
  },
  {
    id: 'mediawiki',
    label: 'MediaWiki / Wikipedia / Fandom',
    match: {
      domMatch: (doc) => Boolean(doc?.querySelector?.('.mw-parser-output')),
    },
    rootSelectors: ['.mw-parser-output'],
    minRootChars: 60,
    excludedIds: [
      'toc', 'catlinks', 'siteSub', 'contentSub', 'coordinates',
      'mw-data-after-content', 'WikiaRail', 'articleComments', 'mixed-content-footer',
    ],
    excludedClasses: [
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
    ],
    highlightSkipClasses: [
      'mw-editsection', 'mw-editsection-bracket', 'mw-cite-backlink', 'mw-jump-link',
      'infobox', 'portable-infobox', 'navbox', 'vertical-navbox', 'hatnote',
      'reflist', 'references', 'noprint', 'shortdescription',
    ],
    endMatterPattern: WIKI_END_MATTER_HEADINGS,
    shouldStopWalking(el, { root, explicitSection, styleCache, isGoogleSearch, excludeOpts, extractCleanElementText }) {
      if (explicitSection || !el || el === root || el.nodeType !== 1) return false;
      const isMwRoot =
        hasClass(root, 'mw-parser-output') ||
        Boolean(typeof root?.querySelector === 'function' && root.querySelector('.mw-parser-output'));
      if (!isMwRoot) return false;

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
      const headingText = extractCleanElementText(headingEl, styleCache, isGoogleSearch, excludeOpts);
      return Boolean(headingText && WIKI_END_MATTER_HEADINGS.test(headingText));
    },
  },
  {
    id: '4chan',
    label: '4chan',
    match: {
      domMatch: (doc) => Boolean(doc?.getElementById?.('delform')),
    },
    excludedIds: ['boardNavDesktop', 'boardNavDesktopFoot', 'blotter', 'absbot'],
    excludedClasses: [
      'boardBanner', 'navLinks', 'bottomCtrl', 'postInfoM',
      'sideArrows', 'fileText', 'nameBlock', 'dateTime', 'postNum',
      'postMenuBtn', 'backlink', 'quotelink', 'deadlink',
    ],
    highlightSkipClasses: [
      'sideArrows', 'fileText', 'nameBlock', 'dateTime', 'postNum', 'quotelink', 'backlink',
    ],
    allowContentForm: (el) => el.id === 'delform' || el.getAttribute?.('name') === 'delform',
    findRoot({ doc, styleCache, pickFirstValidRoot }) {
      const delform = doc.getElementById('delform');
      if (!delform) return null;
      const threads = delform.querySelectorAll('.thread');
      const board = delform.querySelector('.board');
      const candidates =
        threads.length > 1
          ? [board, delform]
          : [threads[0], board, delform];
      return pickFirstValidRoot(candidates, styleCache, false, 40);
    },
    isExcluded(el, { root, tokens }) {
      if (el === root || !tokens.includes('summary')) return false;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const isChanContext =
        root && (root.id === 'delform' || hasClass(root, 'board') || hasClass(root, 'thread'));
      return (
        /\b(?:replies?|posts?|images?)\b[\s\S]*\bomitted\b/i.test(txt) ||
        (Boolean(isChanContext) && txt.length < 180)
      );
    },
    collectExtraSections({ doc, tryAdd }) {
      const delform = doc.getElementById('delform');
      if (!delform) return;
      const threads = Array.from(delform.querySelectorAll('.thread'));
      if (threads.length > 1) {
        for (const th of threads.slice(0, 3)) {
          tryAdd(th, 'thread');
        }
      }
    },
  },
  {
    id: 'hacker-news',
    label: 'Hacker News',
    match: {
      domMatch: (doc) => Boolean(doc?.getElementById?.('hnmain')),
    },
    rootSelectors: ['#bigbox', '#hnmain'],
    minRootChars: 40,
    excludedClasses: ['pagetop', 'sitebit', 'yclinks', 'morelink', 'votelinks'],
  },
  {
    id: 'new-reddit',
    label: 'New Reddit',
    match: {
      domMatch(doc) {
        const main = doc?.getElementById?.('main-content');
        return Boolean(main && main.querySelector?.('shreddit-post, shreddit-comment-tree'));
      },
    },
    rootSelectors: ['#main-content'],
    minRootChars: 60,
    excludedIds: ['left-sidebar-container', 'right-sidebar-container'],
  },
  {
    id: 'old-reddit',
    label: 'Old Reddit',
    match: {
      domMatch: (doc) => Boolean(doc?.querySelector?.('form.usertext .usertext-body, .commentarea')),
    },
    excludedClasses: [
      'side', 'midcol', 'rank', 'domain', 'flat-list',
      'panestack-title', 'menuarea', 'morechildren', 'usertext-edit',
      'footer-parent',
    ],
    allowContentForm(el) {
      return (
        hasClass(el, 'usertext') &&
        !hasClass(el, 'cloneable') &&
        Boolean(typeof el.querySelector === 'function' && el.querySelector('.usertext-body'))
      );
    },
  },
  {
    id: 'youtube-shorts',
    label: 'YouTube Shorts',
    match: {
      host: /(^|\.)youtube\.com$/i,
      path: /^\/shorts\b/i,
    },
    rootSelectors: ['ytd-shorts', '#shorts-container', '#anchored-panel', 'ytd-reel-video-renderer[is-active]'],
    minRootChars: 20,
    skipDocumentTitleFallback: true,
    collectPrimarySections({ doc, tryAdd }) {
      const activeShort =
        doc.querySelector('ytd-reel-video-renderer[is-active]') ||
        doc.querySelector('ytd-reel-video-renderer') ||
        doc.getElementById('shorts-container');
      if (activeShort) tryAdd(activeShort, 'main', 'Short Info');
      const anchoredPanel = doc.getElementById('anchored-panel') || doc.querySelector('.anchored-panel');
      if (anchoredPanel) tryAdd(anchoredPanel, 'comments', 'Comments');
      return true;
    },
  },
  {
    id: 'youtube',
    label: 'YouTube',
    match: { host: /(^|\.)youtube\.com$/i },
    skipDocumentTitleFallback: true,
    isExcluded(el, { root, filters }) {
      if (
        el.tagName === 'YTD-REEL-VIDEO-RENDERER' &&
        el !== root &&
        el.getAttribute('is-active') === null &&
        el.parentElement?.querySelector?.('ytd-reel-video-renderer[is-active]')
      ) {
        return true;
      }
      if (
        el !== root &&
        el.id &&
        filters.stripSocialMetrics &&
        !filters.includeUiControls &&
        YOUTUBE_METRIC_IDS.has(el.id)
      ) {
        return true;
      }
      return false;
    },
    filterLine(text, filters) {
      return Boolean(filters.stripSocialMetrics && !filters.includeUiControls && YOUTUBE_METRIC_NOISE_LINE.test(text));
    },
  },
  {
    id: 'docs-platforms',
    label: 'Docs (Docusaurus / Sphinx / ReadTheDocs)',
    match: {
      domMatch: (doc) =>
        Boolean(
          doc?.querySelector?.(
            '.theme-doc-toc-mobile, .theme-doc-version-badge, .rst-versions, .headerlink, .hash-link'
          )
        ),
    },
    excludedClasses: [
      'hash-link', 'headerlink', 'viewcode-link', 'footnote-reference',
      'theme-doc-version-badge', 'theme-doc-toc-mobile', 'table-of-contents',
      'rst-versions',
    ],
  },
  {
    id: 'longform-platforms',
    label: 'Long-form Reading (Substack / Medium)',
    match: {
      domMatch: (doc) =>
        Boolean(
          doc?.getElementById?.('paywall-background-color') ||
          doc?.querySelector?.('.subscription-widget-wrap, .paywall, .post-ufi')
        ),
    },
    excludedIds: ['paywall-background-color'],
    excludedClasses: [
      'subscription-widget-wrap', 'subscription-widget-wrap-editor',
      'subscribe-widget', 'captioned-button-wrap', 'paywall', 'paywall-jump',
      'paywall-title', 'post-ufi', 'post-footer', 'post-recommendations',
      'recommendations-list', 'recommendations', 'more-posts', 'topbar',
      'comments-section',
    ],
  },
];

export const HARD_EXCLUDED_IDS = new Set(
  SITE_RULES.flatMap((rule) => rule.excludedIds || [])
);

export const HARD_EXCLUDED_CLASSES = new Set(
  SITE_RULES.flatMap((rule) => rule.excludedClasses || [])
);

export const HIGHLIGHT_SKIP_TAGS = new Set(EXCLUDED_TAGS);

export const HIGHLIGHT_SKIP_CLASSES = new Set(
  SITE_RULES.flatMap((rule) => rule.highlightSkipClasses || [])
);

export function findSiteRuleById(id) {
  return SITE_RULES.find((rule) => rule.id === id) || null;
}

export function matchSiteRules(doc = (typeof document !== 'undefined' ? document : null), loc = null) {
  const { host, path } = getPageHostAndPath(loc);
  const matched = [];
  for (const rule of SITE_RULES) {
    const m = rule.match;
    if (!m) continue;
    let ok = true;
    if (m.host && !m.host.test(host)) ok = false;
    if (ok && m.path && !m.path.test(path)) ok = false;
    if (ok && typeof m.domMatch === 'function') {
      try {
        ok = Boolean(doc && m.domMatch(doc));
      } catch {
        ok = false;
      }
    }
    if (ok) matched.push(rule);
  }
  return matched;
}

export function isContentFormAllowed(el) {
  if (!el || el.tagName !== 'FORM') return false;
  return SITE_RULES.some(
    (rule) => typeof rule.allowContentForm === 'function' && rule.allowContentForm(el)
  );
}

export function isHighlightExcludedElement(el, rootNode, { filters = null } = {}) {
  if (!el || el.nodeType !== 1) return true;
  if (el.id === 'voxbridge-player-host' || el.id === 'voxbridge-section-overlay') return true;
  if (el === rootNode) return false;
  if (HIGHLIGHT_SKIP_TAGS.has(el.tagName)) return true;

  const stripFigures = filters ? Boolean(filters.stripFiguresAndCaptions) : true;
  const includeUi = filters ? Boolean(filters.includeUiControls) : false;
  const stripMetrics = filters ? Boolean(filters.stripSocialMetrics) : true;

  if (el.tagName === 'BUTTON' && !includeUi) return true;
  if (FIGURE_TAGS.has(el.tagName) && stripFigures) return true;
  if (SOCIAL_METRIC_TAGS.has(el.tagName) && stripMetrics && !includeUi) return true;

  if (
    el.getAttribute?.('data-subtree') === 'aimhl' ||
    el.getAttribute?.('data-crb') !== null ||
    el.getAttribute?.('data-vid') !== null
  ) {
    return true;
  }

  const role = (el.getAttribute?.('role') || '').toLowerCase();
  if (role === 'button' && !includeUi && isExcludedRoleButton(el)) {
    return true;
  }

  const tokens = getClassTokens(el);
  if (tokens.length > 0) {
    for (const tok of tokens) {
      if (HIGHLIGHT_SKIP_CLASSES.has(tok)) return true;
      if (stripFigures && FIGURE_CLASSES.has(tok)) return true;
      if (stripMetrics && !includeUi && SOCIAL_METRIC_CLASSES.has(tok)) return true;
    }
    if (el.tagName === 'SUP' && tokens.includes('reference')) return true;
  }

  return false;
}
