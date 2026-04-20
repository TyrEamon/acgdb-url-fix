// ==UserScript==
// @name         ACGDB PotPlayer Raw URL修复
// @namespace    https://acgdb.de/
// @version      0.3.0
// @description  Replace ACGDB/OpenList PotPlayer links with the playable media node returned by /api/fs/get.
// @match        https://acgdb.de/*
// @match        https://*.acgdb.de/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const MEDIA_EXT_RE = /\.(mp4|mkv|webm|m4v|mov|avi|flv|wmv|mp3|m4a|flac|wav|ogg|opus)(?:$|[?#])/i;
  const PLAYBACK_MODE = 'proxy'; // Use 'proxy' for auto CDN selection, or 'rewrite' to force RAW_HOST_REWRITE.
  const RAW_HOST_REWRITE = {
    'proxy.acgdb.de': '900066.xyz',
  };
  const cache = new Map();
  let scheduled = 0;
  let lastPath = '';

  function safeDecode(value) {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  function currentOpenListPath() {
    return safeDecode(location.pathname);
  }

  function isMediaPage() {
    return MEDIA_EXT_RE.test(location.pathname);
  }

  function isPotplayerAnchor(anchor) {
    if (!anchor) return false;
    const href = anchor.getAttribute('href') || '';
    if (/^potplayer:\/\//i.test(href)) return true;
    return Boolean(anchor.querySelector('img[src*="/images/potplayer"], img[src*="potplayer"]'));
  }

  function findPotplayerAnchors() {
    return Array.from(document.querySelectorAll('a')).filter(isPotplayerAnchor);
  }

  async function fetchFileInfo(path) {
    const response = await fetch('/api/fs/get', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
      },
      body: JSON.stringify({
        path,
        password: '',
      }),
    });

    if (!response.ok) {
      throw new Error(`/api/fs/get failed: HTTP ${response.status}`);
    }

    const json = await response.json();
    if (json.code !== 200 || !json.data) {
      throw new Error(json.message || '/api/fs/get returned no data');
    }

    return json.data;
  }

  async function getRawUrl(path) {
    const cached = cache.get(path);
    if (cached && Date.now() - cached.time < 5 * 60 * 1000) {
      return cached.rawUrl;
    }

    const data = await fetchFileInfo(path);
    const rawUrl = data.raw_url || data.rawUrl;
    if (!rawUrl) {
      throw new Error('/api/fs/get returned no raw_url');
    }

    const playableUrl = normalizePlayableUrl(rawUrl);
    cache.set(path, {
      rawUrl: playableUrl,
      time: Date.now(),
    });
    return playableUrl;
  }

  function encodePlusInPath(url) {
    const queryIndex = url.indexOf('?');
    const head = queryIndex === -1 ? url : url.slice(0, queryIndex);
    const tail = queryIndex === -1 ? '' : url.slice(queryIndex);
    return head.replace(/\+/g, '%2B') + tail;
  }

  function normalizePlayableUrl(rawUrl) {
    if (PLAYBACK_MODE !== 'rewrite') {
      return rawUrl;
    }

    try {
      const url = new URL(rawUrl);
      const rewrittenHost = RAW_HOST_REWRITE[url.hostname];
      if (rewrittenHost) {
        url.hostname = rewrittenHost;
      }
      return encodePlusInPath(url.href);
    } catch {
      return rawUrl;
    }
  }

  function toPotplayerUrl(rawUrl) {
    return `potplayer://${rawUrl}`;
  }

  function markAnchor(anchor, rawUrl) {
    const fixedHref = toPotplayerUrl(rawUrl);
    anchor.setAttribute('href', fixedHref);
    anchor.dataset.acgdbPotplayerFixed = '1';
    anchor.dataset.acgdbRawUrl = rawUrl;
    anchor.title = 'PotPlayer fixed to OpenList playable URL';

    const img = anchor.querySelector('img');
    if (img) {
      img.title = anchor.title;
      img.alt = img.alt || 'PotPlayer';
    }
  }

  async function applyFix() {
    if (!isMediaPage()) return;

    const anchors = findPotplayerAnchors();
    if (!anchors.length) return;

    const path = currentOpenListPath();
    try {
      const rawUrl = await getRawUrl(path);
      for (const anchor of anchors) {
        markAnchor(anchor, rawUrl);
      }
      console.info('[ACGDB PotPlayer Fix] updated PotPlayer link:', rawUrl);
    } catch (error) {
      console.warn('[ACGDB PotPlayer Fix] failed:', error);
    }
  }

  function scheduleApplyFix(delay = 120) {
    clearTimeout(scheduled);
    scheduled = setTimeout(applyFix, delay);
  }

  function patchHistory(name) {
    const original = history[name];
    history[name] = function patchedHistory() {
      const result = original.apply(this, arguments);
      scheduleApplyFix(250);
      return result;
    };
  }

  document.addEventListener('click', (event) => {
    const anchor = event.target && event.target.closest ? event.target.closest('a') : null;
    if (!isPotplayerAnchor(anchor)) return;

    if (anchor.dataset.acgdbPotplayerFixed === '1') return;

    event.preventDefault();
    event.stopImmediatePropagation();

    getRawUrl(currentOpenListPath()).then((rawUrl) => {
      markAnchor(anchor, rawUrl);
      location.href = toPotplayerUrl(rawUrl);
    }).catch((error) => {
      console.warn('[ACGDB PotPlayer Fix] click fallback failed:', error);
    });
  }, true);

  patchHistory('pushState');
  patchHistory('replaceState');
  window.addEventListener('popstate', () => scheduleApplyFix(250));

  const observer = new MutationObserver(() => {
    const path = location.pathname;
    if (path !== lastPath) {
      lastPath = path;
      scheduleApplyFix(250);
      return;
    }
    scheduleApplyFix();
  });

  function start() {
    lastPath = location.pathname;
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    scheduleApplyFix();
  }

  if (document.documentElement) {
    start();
  } else {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  }
})();
