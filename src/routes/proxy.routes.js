const express = require('express');
const { validateTargetUrl } = require('../middlewares/security');
const { createNotFound, createBadGateway } = require('../utils/errors');

const router = express.Router();

// ─── Puppeteer image fetcher for Cloudflare-protected CDNs ───────────────────
// Domains that require a real browser session to fetch images
const PUPPETEER_CDN_DOMAINS = ['imgx-land.gmbr.pro', 'imgx-land.gmbr.pro'];

// In-memory browser page pool — reuse one page per domain to keep cookies alive
const _cdnPagePool = new Map(); // domain → { page, lastUsed }

async function fetchImageViaBrowser(imageUrl) {
  const { getBrowser } = require('../utils/browserClient');

  const urlObj = new URL(imageUrl);
  const domain = urlObj.hostname;
  const poolKey = domain;

  // Reuse existing page if available and not stale (< 10 min)
  let entry = _cdnPagePool.get(poolKey);
  if (entry && (Date.now() - entry.lastUsed) > 10 * 60 * 1000) {
    try { await entry.page.close(); } catch (_) {}
    _cdnPagePool.delete(poolKey);
    entry = null;
  }

  const browser = await getBrowser();

  if (!entry) {
    // Open a fresh page and visit the CDN origin to get Cloudflare cookies
    const page = await browser.newPage();
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );
    // Visit the CDN root so CF sets clearance cookies
    try {
      await page.goto(`${urlObj.protocol}//${domain}/`, {
        waitUntil: 'domcontentloaded',
        timeout: 20000,
      });
    } catch (_) {}
    entry = { page, lastUsed: Date.now() };
    _cdnPagePool.set(poolKey, entry);
  }

  // Fetch the image using browser's fetch (inherits all cookies)
  const result = await entry.page.evaluate(async (url) => {
    try {
      const r = await fetch(url, { credentials: 'include' });
      if (!r.ok) return { ok: false, status: r.status };
      const ab = await r.arrayBuffer();
      const bytes = Array.from(new Uint8Array(ab));
      const ct = r.headers.get('content-type') || 'image/jpeg';
      return { ok: true, bytes, contentType: ct };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }, imageUrl);

  entry.lastUsed = Date.now();

  if (!result.ok) {
    throw createBadGateway(
      `Gagal mengambil gambar dari CDN (${result.status || result.error})`,
      'UPSTREAM_ERROR'
    );
  }

  return {
    buffer: Buffer.from(result.bytes),
    contentType: result.contentType,
  };
}

/**
 * GET /api/proxy/image?url=https://...
 * Proxies image requests with URL validation, SSRF protection,
 * correct Referer headers, and automatic CDN failover.
 */
router.get('/image', async (req, res, next) => {
  try {
    const rawUrl = req.query.url;
    // URL validation & SSRF protection
    const targetUrl = validateTargetUrl(rawUrl);

    // ── Cloudflare-protected CDN: fetch via headless browser ──────────────
    if (PUPPETEER_CDN_DOMAINS.some(d => targetUrl.hostname.includes(d))) {
      try {
        const { buffer, contentType } = await fetchImageViaBrowser(targetUrl.toString());
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.send(buffer);
      } catch (err) {
        return next(err);
      }
    }

    // Auto-attach Softkomik imageToken (?id=T4Kmwztku) if missing or separated in query
    if (targetUrl.hostname.includes('komik.im') || targetUrl.hostname.includes('softkomik')) {
      if (!targetUrl.searchParams.has('id')) {
        targetUrl.searchParams.set('id', req.query.id || 'T4Kmwztku');
      }
    }

    let referer = req.query.referer;
    if (!referer) {
      if (
        targetUrl.hostname.includes('komik.im') ||
        targetUrl.hostname.includes('softkomik') ||
        targetUrl.hostname.includes('softdevices')
      ) {
        referer = 'https://softkomik.app/';
      } else if (targetUrl.hostname.includes('komiku')) {
        referer = 'https://komiku.org/';
      } else if (targetUrl.hostname.includes('hwago') || targetUrl.hostname.includes('imgsvr.my.id')) {
        referer = 'https://01.hwago.com/';
      } else if (
        targetUrl.hostname.includes('desu') ||
        targetUrl.hostname.includes('doujin') ||
        targetUrl.hostname.includes('amz-ch')
      ) {
        referer = 'https://doujin.desu.xxx/';
      } else if (
        targetUrl.hostname.includes('shngm') ||
        targetUrl.hostname.includes('shinigami')
      ) {
        referer = 'https://11.shinigami.asia/';
      } else if (
        targetUrl.hostname.includes('kiryuu')
      ) {
        referer = 'https://v7.kiryuu.to/';
      } else if (
        targetUrl.hostname.includes('komiktap') ||
        targetUrl.hostname.includes('uqni.net') ||
        targetUrl.hostname.includes('cdnasu')
      ) {
        referer = 'https://komiktap.info/';
      } else if (
        targetUrl.hostname.includes('westmanga')
      ) {
        referer = 'https://v1.westmanga.my/';
      } else if (
        targetUrl.hostname.includes('fajarsumatera') ||
        targetUrl.hostname.includes('linksaya') ||
        targetUrl.hostname.includes('komikindo')
      ) {
        referer = 'https://komikindo.click/';
      } else if (
        targetUrl.hostname.includes('eromanga') ||
        targetUrl.hostname.includes('crotpedia')
      ) {
        referer = 'https://crotpedia.net/';
      } else if (
        targetUrl.hostname.includes('cdnkuma') ||
        targetUrl.hostname.includes('ainzscans') ||
        targetUrl.hostname.includes('cdnainz')
      ) {
        referer = 'https://v3.ainzscans01.com/';
      } else if (
        targetUrl.hostname.includes('soulscans') ||
        targetUrl.hostname.includes('dbms.my.id') ||
        targetUrl.hostname.includes('dbm.my.id')
      ) {
        referer = 'https://s2.soulscans.fit/';
      } else if (targetUrl.hostname.includes('voratoon')) {
        referer = `${targetUrl.protocol}//${targetUrl.hostname}/`;
      } else {
        referer = `${targetUrl.protocol}//${targetUrl.hostname}/`;
      }
    }

    // Ensure trailing slash on origin referers
    if (
      referer.endsWith('.app') ||
      referer.endsWith('.org') ||
      referer.endsWith('.id') ||
      referer.endsWith('.xxx') ||
      referer.endsWith('.asia') ||
      referer.endsWith('.to') ||
      referer.endsWith('.info') ||
      referer.endsWith('.fit')
    ) {
      referer += '/';
    }

    const fetchHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Referer: referer,
      Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    };

    let upstreamRes;
    try {
      upstreamRes = await fetch(targetUrl.toString(), {
        headers: fetchHeaders,
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        throw createBadGateway(
          'Target CDN gagal diakses (waktu tunggu habis setelah 15s)',
          'UPSTREAM_TIMEOUT'
        );
      }
      throw createBadGateway(
        `Target CDN gagal diakses: ${err.message || 'Koneksi terputus'}`,
        'UPSTREAM_ERROR'
      );
    }

    // If redirected to anti-leech / block image (e.g. baca-image.jpeg), auto-fallback to alternate CDN
    if (upstreamRes.url && upstreamRes.url.includes('baca-image')) {
      let alternateUrl = targetUrl.toString();
      if (targetUrl.hostname.includes('image.komik.im')) {
        alternateUrl = targetUrl.toString().replace('https://image.komik.im/softkomik', 'https://psy1.komik.im');
      } else if (targetUrl.hostname.includes('psy1.komik.im')) {
        alternateUrl = targetUrl.toString().replace('https://psy1.komik.im', 'https://image.komik.im/softkomik');
      }

      try {
        upstreamRes = await fetch(alternateUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Referer: 'https://softkomik.app/',
            Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(15000),
        });
      } catch (_) {}
    }

    if (!upstreamRes.ok) {
      if (upstreamRes.status === 404) {
        throw createNotFound('Gambar tidak ditemukan pada server target CDN', 'NOT_FOUND');
      }
      throw createBadGateway(
        `Target server CDN mengembalikan error HTTP ${upstreamRes.status}`,
        'UPSTREAM_ERROR'
      );
    }

    const contentType = upstreamRes.headers.get('content-type') || 'image/webp';
    res.setHeader('Content-Type', contentType);

    // If still blocked, do not let browser cache the error!
    if (upstreamRes.url && upstreamRes.url.includes('baca-image')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }

    const arrayBuffer = await upstreamRes.arrayBuffer();
    res.send(Buffer.from(arrayBuffer));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
