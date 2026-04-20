// ==UserScript==
// @name         ACGDB Page Dumper
// @namespace    https://acgdb.de/
// @version      0.2.0
// @description  Dump ACGDB/OpenList page structure, PotPlayer links, media URLs, and API responses for debugging.
// @match        https://acgdb.de/*
// @match        https://*.acgdb.de/*
// @run-at       document-start
// @grant        GM_setClipboard
// ==/UserScript==

(function () {
  'use strict';

  const MAX_TEXT = 30000;
  const MAX_HTML = 900000;
  const networkLogs = [];
  const seenNetworkKeys = new Set();

  const now = () => new Date().toISOString();

  function clip(text, limit = MAX_TEXT) {
    if (typeof text !== 'string') return text;
    if (text.length <= limit) return text;
    return `${text.slice(0, limit)}\n... [clipped ${text.length - limit} chars]`;
  }

  function safeUrl(value) {
    try {
      return new URL(value, location.href).href;
    } catch {
      return String(value || '');
    }
  }

  function looksInteresting(url) {
    return /potplayer|\/d\/|sign=|900066\.xyz|api\/fs\/|\.m3u8|\.mp4|\.m4a|\.mp3|\.flac|\.wav|\.webm/i.test(String(url));
  }

  function looksTextual(contentType, url) {
    const ct = String(contentType || '').toLowerCase();
    if (/video|audio|octet-stream|zip|rar|7z|image\//i.test(ct)) return false;
    if (/\.mp4|\.m4a|\.mp3|\.flac|\.wav|\.webm/i.test(String(url))) return false;
    return !ct || /json|text|html|xml|javascript|x-www-form-urlencoded/i.test(ct);
  }

  function pushNetwork(log) {
    const key = `${log.kind}|${log.method}|${log.url}|${log.status}|${log.time}`;
    if (seenNetworkKeys.has(key)) return;
    seenNetworkKeys.add(key);
    networkLogs.push(log);
    if (looksInteresting(log.url) || looksInteresting(log.responseUrl)) {
      console.info('[ACGDB Dumper] interesting network:', log);
    }
  }

  function patchFetch() {
    if (!window.fetch) return;
    const originalFetch = window.fetch;
    window.fetch = async function patchedFetch(input, init) {
      const method = String(init?.method || input?.method || 'GET').toUpperCase();
      const requestUrl = safeUrl(typeof input === 'string' ? input : input?.url);
      const startedAt = now();
      const response = await originalFetch.apply(this, arguments);

      const log = {
        kind: 'fetch',
        time: startedAt,
        method,
        url: requestUrl,
        responseUrl: response.url,
        status: response.status,
        contentType: response.headers.get('content-type') || '',
      };

      if (looksInteresting(requestUrl) || looksTextual(log.contentType, response.url || requestUrl)) {
        response.clone().text().then((text) => {
          log.bodyPreview = clip(text);
          pushNetwork(log);
        }).catch((error) => {
          log.bodyError = String(error);
          pushNetwork(log);
        });
      } else {
        pushNetwork(log);
      }

      return response;
    };
  }

  function patchXhr() {
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function patchedOpen(method, url) {
      this.__acgdbDump = {
        kind: 'xhr',
        method: String(method || 'GET').toUpperCase(),
        url: safeUrl(url),
        time: now(),
      };
      return originalOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function patchedSend() {
      this.addEventListener('loadend', () => {
        const base = this.__acgdbDump || { kind: 'xhr', method: 'GET', url: '', time: now() };
        const contentType = this.getResponseHeader('content-type') || '';
        const log = {
          ...base,
          responseUrl: this.responseURL || '',
          status: this.status,
          contentType,
        };

        if (typeof this.responseText === 'string' && (looksInteresting(base.url) || looksTextual(contentType, this.responseURL || base.url))) {
          log.bodyPreview = clip(this.responseText);
        }
        pushNetwork(log);
      });

      return originalSend.apply(this, arguments);
    };
  }

  function textOf(node) {
    return clip(String(node?.innerText || node?.textContent || '').replace(/\s+/g, ' ').trim(), 500);
  }

  function attrsOf(element) {
    const attrs = {};
    for (const attr of Array.from(element.attributes || [])) {
      if (/^(href|src|alt|title|aria-label|data-|class|id|target|rel)$/i.test(attr.name)) {
        attrs[attr.name] = clip(attr.value, 2000);
      }
    }
    return attrs;
  }

  function elementPath(element) {
    const parts = [];
    let node = element;
    while (node && node.nodeType === Node.ELEMENT_NODE && parts.length < 8) {
      let part = node.tagName.toLowerCase();
      if (node.id) part += `#${node.id}`;
      const cls = String(node.className || '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
      if (cls.length) part += `.${cls.join('.')}`;
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  function collectElements() {
    const all = Array.from(document.querySelectorAll('a, button, img, video, audio, source, [role="button"], [onclick], [data-tooltip], [title], [aria-label]'));
    return all.map((element, index) => {
      const href = element.href || element.getAttribute('href') || '';
      const src = element.currentSrc || element.src || element.getAttribute('src') || '';
      const parentLink = element.closest('a');
      const parentHref = parentLink ? parentLink.href || parentLink.getAttribute('href') || '' : '';
      return {
        index,
        tag: element.tagName.toLowerCase(),
        path: elementPath(element),
        text: textOf(element),
        href: href ? safeUrl(href) : '',
        src: src ? safeUrl(src) : '',
        parentHref: parentHref ? safeUrl(parentHref) : '',
        attrs: attrsOf(element),
        interesting: looksInteresting(href) || looksInteresting(src) || looksInteresting(parentHref) || /potplayer|播放|播放器|open|player/i.test(textOf(element)),
      };
    }).filter((item) => item.interesting || item.tag === 'video' || item.tag === 'audio' || item.tag === 'source');
  }

  function collectLinks() {
    return Array.from(document.querySelectorAll('a[href]')).map((anchor, index) => {
      const href = anchor.href || anchor.getAttribute('href') || '';
      const row = anchor.closest('[role="row"], li, tr, .grid, .item, .file, .list, .row') || anchor.parentElement;
      const text = textOf(anchor);
      const rowText = textOf(row);
      const absoluteHref = safeUrl(href);

      return {
        index,
        href: absoluteHref,
        rawHref: anchor.getAttribute('href') || '',
        text,
        rowText,
        path: elementPath(anchor),
        attrs: attrsOf(anchor),
        looksLikeMedia: /\.(mp4|m4a|mp3|flac|wav|webm|m3u8)(?:[?#]|$)/i.test(absoluteHref) || /\.(mp4|m4a|mp3|flac|wav|webm|m3u8)$/i.test(text),
        looksLikeOpenListDownload: /\/d\/|sign=/i.test(absoluteHref),
        looksLikeSameFolderFile: absoluteHref.startsWith(location.origin) && absoluteHref !== location.href && !/\/d\//i.test(absoluteHref),
      };
    });
  }

  function collectResourceEntries() {
    return performance.getEntriesByType('resource').map((entry) => ({
      name: entry.name,
      initiatorType: entry.initiatorType,
      transferSize: entry.transferSize,
      encodedBodySize: entry.encodedBodySize,
      decodedBodySize: entry.decodedBodySize,
      duration: Math.round(entry.duration),
    })).filter((entry) => looksInteresting(entry.name));
  }

  function collectStorageKeys(storage) {
    try {
      return Array.from({ length: storage.length }, (_, index) => storage.key(index));
    } catch (error) {
      return [`[error: ${error}]`];
    }
  }

  function buildDump() {
    const html = document.documentElement ? document.documentElement.outerHTML : '';
    const cleanHtml = html.replace(/data:image\/[^"')\s]+/gi, '[data-image-omitted]');

    return {
      dumpedAt: now(),
      location: location.href,
      title: document.title,
      userAgent: navigator.userAgent,
      suspectedOpenList: {
        hasApiFsInHtml: /\/api\/fs\//i.test(html),
        hasOpenListInHtml: /openlist/i.test(html),
        hasAlistInHtml: /alist/i.test(html),
        hasDownloadEndpoint: /\/d\//i.test(html),
      },
      storageKeys: {
        localStorage: collectStorageKeys(localStorage),
        sessionStorage: collectStorageKeys(sessionStorage),
      },
      allLinks: collectLinks(),
      interestingElements: collectElements(),
      networkLogs,
      resourceEntries: collectResourceEntries(),
      htmlPreview: clip(cleanHtml, MAX_HTML),
      htmlLength: cleanHtml.length,
    };
  }

  async function copyText(text) {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(text, 'text');
      return;
    }
    await navigator.clipboard.writeText(text);
  }

  function downloadText(filename, text) {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function dumpPage() {
    const dump = buildDump();
    const text = JSON.stringify(dump, null, 2);
    console.info('[ACGDB Dumper] dump:', dump);
    downloadText(`acgdb-dump-${Date.now()}.json`, text);
    await copyText(text);
    alert(`ACGDB dump copied and downloaded as JSON.\n\nAll links: ${dump.allLinks.length}\nInteresting elements: ${dump.interestingElements.length}\nNetwork logs: ${dump.networkLogs.length}\nResource logs: ${dump.resourceEntries.length}\nHTML length: ${dump.htmlLength}`);
  }

  function mountButton() {
    if (document.getElementById('acgdb-dumper-button')) return;

    const button = document.createElement('button');
    button.id = 'acgdb-dumper-button';
    button.type = 'button';
    button.textContent = 'Dump ACGDB';
    button.style.cssText = [
      'position:fixed',
      'z-index:2147483647',
      'right:16px',
      'bottom:16px',
      'padding:10px 14px',
      'border:0',
      'border-radius:999px',
      'background:#111827',
      'color:#fff',
      'font-size:14px',
      'font-weight:700',
      'box-shadow:0 8px 24px rgba(0,0,0,.25)',
      'cursor:pointer',
    ].join(';');
    button.addEventListener('click', dumpPage);
    document.body.appendChild(button);
  }

  patchFetch();
  patchXhr();

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey && event.shiftKey && event.code === 'KeyY') {
      event.preventDefault();
      dumpPage();
    }
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountButton, { once: true });
  } else {
    mountButton();
  }

  setTimeout(mountButton, 3000);
})();
