// ==UserScript==
// @name         ACGDB Mobile VLC Raw URL修复
// @namespace    https://acgdb.de/
// @version      0.2.0
// @description  Fix ACGDB/OpenList VLC/MX Player links and add mobile-friendly quick buttons.
// @match        https://acgdb.de/*
// @match        https://*.acgdb.de/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const MEDIA_EXT_RE = /\.(mp4|mkv|webm|m4v|mov|avi|flv|wmv|mp3|m4a|flac|wav|ogg|opus)(?:$|[?#])/i;

  // Android Chrome/Kiwi usually works best with "android-intent".
  // If your browser does not support intent: URLs, try "vlc-scheme".
  // For iOS VLC, try "ios-x-callback".
  const VLC_OPEN_MODE = 'android-intent';
  const MX_PLAYER_PACKAGE = 'com.mxtech.videoplayer.ad';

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

  function fileTitleFromPath(path) {
    const name = String(path || '').split('/').pop() || document.title || 'video';
    return safeDecode(name.replace(/\+/g, ' '));
  }

  function isVlcAnchor(anchor) {
    if (!anchor) return false;
    const href = anchor.getAttribute('href') || '';
    if (/^vlc:\/\//i.test(href)) return true;
    if (/^intent:/i.test(href) && /org\.videolan\.vlc/i.test(href)) return true;
    return Boolean(anchor.querySelector('img[src*="/images/vlc"], img[src*="vlc"]'));
  }

  function findVlcAnchors() {
    return Array.from(document.querySelectorAll('a')).filter(isVlcAnchor);
  }

  function isMxAnchor(anchor) {
    if (!anchor) return false;
    const href = anchor.getAttribute('href') || '';
    if (/com\.mxtech\.videoplayer/i.test(href)) return true;
    return Boolean(anchor.querySelector('img[src*="/images/mxplayer"], img[src*="mxplayer"]'));
  }

  function findMxAnchors() {
    return Array.from(document.querySelectorAll('a')).filter(isMxAnchor);
  }

  function pathFromSameOriginMediaLink(href) {
    try {
      const url = new URL(href, location.href);
      if (url.origin !== location.origin) return '';
      if (!MEDIA_EXT_RE.test(url.pathname)) return '';
      return safeDecode(url.pathname);
    } catch {
      return '';
    }
  }

  function pathFromDirectLink(href) {
    if (!href) return '';

    let value = extractHttpUrlFromPlayerHref(href);
    value = value.replace(/^https\/\//i, 'https://');

    try {
      const url = new URL(value, location.href);
      if (!/^\/d\//i.test(url.pathname)) return '';
      return safeDecode(url.pathname.replace(/^\/d/i, ''));
    } catch {
      return '';
    }
  }

  function extractHttpUrlFromPlayerHref(href) {
    let value = href.trim();

    if (/^intent:/i.test(value)) {
      value = value.replace(/^intent:/i, '').split('#Intent')[0];
    }

    value = value.replace(/^vlc:\/\//i, '');

    return value;
  }

  function targetPathFromVlcAnchor(anchor) {
    const rawHref = anchor.getAttribute('href') || '';
    const parsedPath = pathFromDirectLink(rawHref);
    if (parsedPath) return parsedPath;

    if (anchor.dataset.acgdbTargetPath) {
      return anchor.dataset.acgdbTargetPath;
    }

    return isMediaPage() ? currentOpenListPath() : '';
  }

  function targetPathFromMxAnchor(anchor) {
    const rawHref = anchor.getAttribute('href') || '';
    const parsedPath = pathFromDirectLink(rawHref);
    if (parsedPath) return parsedPath;

    if (anchor.dataset.acgdbTargetPath) {
      return anchor.dataset.acgdbTargetPath;
    }

    return isMediaPage() ? currentOpenListPath() : '';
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

    cache.set(path, {
      rawUrl,
      time: Date.now(),
    });
    return rawUrl;
  }

  function toVlcUrl(rawUrl, title) {
    if (VLC_OPEN_MODE === 'vlc-scheme') {
      return `vlc://${rawUrl}`;
    }

    if (VLC_OPEN_MODE === 'ios-x-callback') {
      return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(rawUrl)}`;
    }

    return `intent:${rawUrl}#Intent;package=org.videolan.vlc;type=video/*;S.title=${encodeURIComponent(title || 'video')};end`;
  }

  function mxPackageFromAnchor(anchor) {
    const href = anchor.getAttribute('href') || '';
    const packageMatch = href.match(/package=([^;#]+)/i);
    if (packageMatch) return packageMatch[1];

    const img = anchor.querySelector('img');
    const src = img ? img.getAttribute('src') || '' : '';
    if (/mxplayer-pro/i.test(src)) return 'com.mxtech.videoplayer.pro';

    return MX_PLAYER_PACKAGE;
  }

  function toMxUrl(rawUrl, title, packageName = MX_PLAYER_PACKAGE) {
    return `intent:${rawUrl}#Intent;package=${packageName};type=video/*;S.title=${encodeURIComponent(title || 'video')};end`;
  }

  function markVlcAnchor(anchor, rawUrl, targetPath) {
    const title = fileTitleFromPath(targetPath);
    const fixedHref = toVlcUrl(rawUrl, title);
    anchor.setAttribute('href', fixedHref);
    anchor.dataset.acgdbVlcFixed = '1';
    anchor.dataset.acgdbTargetPath = targetPath || '';
    anchor.dataset.acgdbRawUrl = rawUrl;
    anchor.title = 'VLC fixed to OpenList raw_url';

    const img = anchor.querySelector('img');
    if (img) {
      img.title = anchor.title;
      img.alt = img.alt || 'VLC';
    }
  }

  function markMxAnchor(anchor, rawUrl, targetPath) {
    const title = fileTitleFromPath(targetPath);
    const fixedHref = toMxUrl(rawUrl, title, mxPackageFromAnchor(anchor));
    anchor.setAttribute('href', fixedHref);
    anchor.dataset.acgdbMxFixed = '1';
    anchor.dataset.acgdbTargetPath = targetPath || '';
    anchor.dataset.acgdbRawUrl = rawUrl;
    anchor.title = 'MX Player fixed to OpenList raw_url';

    const img = anchor.querySelector('img');
    if (img) {
      img.title = anchor.title;
      img.alt = img.alt || 'MX Player';
    }
  }

  async function openVlcForPath(path) {
    const rawUrl = await getRawUrl(path);
    location.href = toVlcUrl(rawUrl, fileTitleFromPath(path));
  }

  async function openMxForPath(path) {
    const rawUrl = await getRawUrl(path);
    location.href = toMxUrl(rawUrl, fileTitleFromPath(path));
  }

  function prefetchPath(path) {
    getRawUrl(path).catch((error) => {
      console.warn('[ACGDB Mobile VLC] prefetch failed:', error);
    });
  }

  function injectFolderQuickButtons() {
    for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
      if (anchor.dataset.acgdbVlcButtonInjected === '1') continue;

      const path = pathFromSameOriginMediaLink(anchor.getAttribute('href') || '');
      if (!path) continue;

      anchor.dataset.acgdbVlcButtonInjected = '1';

      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'VLC';
      button.title = 'Open this file in VLC';
      button.style.cssText = [
        'margin-left:auto',
        'padding:4px 9px',
        'border:1px solid rgba(249,115,22,.9)',
        'border-radius:999px',
        'background:rgba(249,115,22,.16)',
        'color:#fb923c',
        'font-size:12px',
        'font-weight:800',
        'line-height:18px',
        'cursor:pointer',
        'touch-action:manipulation',
      ].join(';');

      button.addEventListener('pointerdown', () => prefetchPath(path), true);
      button.addEventListener('touchstart', () => prefetchPath(path), { capture: true, passive: true });

      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        openVlcForPath(path).catch((error) => {
          console.warn('[ACGDB Mobile VLC] folder quick button failed:', error);
          alert(`VLC link failed: ${error.message || error}`);
        });
      }, true);

      anchor.appendChild(button);

      const mxButton = document.createElement('button');
      mxButton.type = 'button';
      mxButton.textContent = 'MX';
      mxButton.title = 'Open this file in MX Player';
      mxButton.style.cssText = [
        'margin-left:6px',
        'padding:4px 9px',
        'border:1px solid rgba(14,165,233,.9)',
        'border-radius:999px',
        'background:rgba(14,165,233,.16)',
        'color:#38bdf8',
        'font-size:12px',
        'font-weight:800',
        'line-height:18px',
        'cursor:pointer',
        'touch-action:manipulation',
      ].join(';');

      mxButton.addEventListener('pointerdown', () => prefetchPath(path), true);
      mxButton.addEventListener('touchstart', () => prefetchPath(path), { capture: true, passive: true });

      mxButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        openMxForPath(path).catch((error) => {
          console.warn('[ACGDB Mobile MX] folder quick button failed:', error);
          alert(`MX Player link failed: ${error.message || error}`);
        });
      }, true);

      anchor.appendChild(mxButton);
    }
  }

  async function applyFix() {
    injectFolderQuickButtons();

    const vlcAnchors = findVlcAnchors();
    await Promise.all(vlcAnchors.map(async (anchor) => {
      const path = targetPathFromVlcAnchor(anchor);
      if (!path) return;

      if (anchor.dataset.acgdbVlcFixed === '1' && anchor.dataset.acgdbTargetPath === path) {
        return;
      }

      try {
        const rawUrl = await getRawUrl(path);
        markVlcAnchor(anchor, rawUrl, path);
        console.info('[ACGDB Mobile VLC] updated VLC link:', rawUrl);
      } catch (error) {
        console.warn('[ACGDB Mobile VLC] failed:', error);
      }
    }));

    const mxAnchors = findMxAnchors();
    await Promise.all(mxAnchors.map(async (anchor) => {
      const path = targetPathFromMxAnchor(anchor);
      if (!path) return;

      if (anchor.dataset.acgdbMxFixed === '1' && anchor.dataset.acgdbTargetPath === path) {
        return;
      }

      try {
        const rawUrl = await getRawUrl(path);
        markMxAnchor(anchor, rawUrl, path);
        console.info('[ACGDB Mobile MX] updated MX Player link:', rawUrl);
      } catch (error) {
        console.warn('[ACGDB Mobile MX] failed:', error);
      }
    }));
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
    if (!isVlcAnchor(anchor)) return;

    const path = targetPathFromVlcAnchor(anchor);
    if (!path) return;

    if (anchor.dataset.acgdbVlcFixed === '1' && anchor.dataset.acgdbTargetPath === path) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    getRawUrl(path).then((rawUrl) => {
      markVlcAnchor(anchor, rawUrl, path);
      location.href = toVlcUrl(rawUrl, fileTitleFromPath(path));
    }).catch((error) => {
      console.warn('[ACGDB Mobile VLC] click fallback failed:', error);
      alert(`VLC link failed: ${error.message || error}`);
    });
  }, true);

  document.addEventListener('click', (event) => {
    const anchor = event.target && event.target.closest ? event.target.closest('a') : null;
    if (!isMxAnchor(anchor)) return;

    const path = targetPathFromMxAnchor(anchor);
    if (!path) return;

    if (anchor.dataset.acgdbMxFixed === '1' && anchor.dataset.acgdbTargetPath === path) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    getRawUrl(path).then((rawUrl) => {
      markMxAnchor(anchor, rawUrl, path);
      location.href = toMxUrl(rawUrl, fileTitleFromPath(path), mxPackageFromAnchor(anchor));
    }).catch((error) => {
      console.warn('[ACGDB Mobile MX] click fallback failed:', error);
      alert(`MX Player link failed: ${error.message || error}`);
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
