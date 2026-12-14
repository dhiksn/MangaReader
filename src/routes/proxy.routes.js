const express = require('express');
const { validateTargetUrl } = require('../middlewares/security');
const { createNotFound, createBadGateway } = require('../utils/errors');

const router = express.Router();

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

    // Auto-attach Softkomik imageToken (?id=T4Kmwztku) if missing or separated in query
    if (targetUrl.hostname.includes('komik.im') || targetUrl.hostname.includes('softkomik')) {
      if (!targetUrl.searchParams.has('id')) {
        targetUrl.searchParams.set('id', req.query.id || 'T4Kmwztku');
      }
    }

    let referer = req.query.referer;

    // If img.komiku.org and Worker proxy configured, route through Worker to bypass WAF
    const komikuProxy = process.env.KOMIKU_PROXY_URL;
    if (komikuProxy && targetUrl.hostname.includes('img.komiku')) {
      const proxyBase = komikuProxy.replace(/\/+$/, '');
      const rewrittenUrl = `${proxyBase}/img${targetUrl.pathname}${targetUrl.search}`;
      let workerRes;
      try {
        workerRes = await fetch(rewrittenUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
            'Referer': 'https://komiku.org/',
          },
          signal: AbortSignal.timeout(15000),
        });
      } catch (err) {
        return next(createBadGateway(`Komiku Worker proxy gagal: ${err.message}`, 'UPSTREAM_ERROR'));
      }
      if (!workerRes.ok) {
        return next(createBadGateway(`Komiku Worker proxy HTTP ${workerRes.status}`, 'UPSTREAM_ERROR'));
      }
      const ct = workerRes.headers.get('content-type') || 'image/jpeg';
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.send(Buffer.from(await workerRes.arrayBuffer()));
    }

    if (!referer) {
      if (
        targetUrl.hostname.includes('komik.im') ||
        targetUrl.hostname.includes('softkomik') ||
        targetUrl.hostname.includes('softdevices') ||
        targetUrl.hostname.includes('psy1.komik')
      ) {
        referer = 'https://softkomik.app/';
      } else if (targetUrl.hostname.includes('komiku') || targetUrl.hostname.includes('thumbnail.komiku')) {
        referer = 'https://komiku.org/';
      } else if (targetUrl.hostname.includes('ikiru')) {
        referer = 'https://v1.ikiru.ws/';
      } else if (targetUrl.hostname.includes('bacakomik') || targetUrl.hostname.includes('amatipolanya')) {
        referer = 'https://bacakomik.my/';
      } else if (
        targetUrl.hostname.includes('holo.') ||
        targetUrl.hostname.includes('holodek') ||
        targetUrl.hostname.includes('holotoon')
      ) {
        referer = 'https://holodek.run/';
      } else if (targetUrl.hostname.includes('hwago') || targetUrl.hostname.includes('imgsvr.my.id') || targetUrl.hostname.includes('hwg')) {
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
        referer = 'https://s1.shinigami.mx/';
      } else if (targetUrl.hostname.includes('kiryuu')) {
        referer = 'https://v7.kiryuu.to/';
      } else if (
        targetUrl.hostname.includes('komiktap') ||
        targetUrl.hostname.includes('uqni.net') ||
        targetUrl.hostname.includes('cdnasu')
      ) {
        referer = 'https://komiktap.info/';
      } else if (targetUrl.hostname.includes('westmanga')) {
        referer = 'https://v1.westmanga.my/';
      } else if (
        targetUrl.hostname.includes('fajarsumatera') ||
        targetUrl.hostname.includes('linksaya') ||
        targetUrl.hostname.includes('komikindo.click') ||
        targetUrl.hostname.includes('komikindo.id')
      ) {
        referer = 'https://komikindo.click/';
      } else if (targetUrl.hostname.includes('komikindo.ch')) {
        referer = 'https://komikindo.ch/';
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
      } else if (
        targetUrl.hostname.includes('csmcscns') ||
        targetUrl.hostname.includes('cosmicscans')
      ) {
        referer = 'https://04.cosmicscans.to/';
      } else if (targetUrl.hostname.includes('voratoon')) {
        referer = 'https://v10.voratoon.com/';
      } else if (targetUrl.hostname.includes('luvyaa')) {
        referer = 'https://v6.luvyaa.co/';
      } else if (targetUrl.hostname.includes('pixhentai') || targetUrl.hostname.includes('openhentai')) {
        referer = 'https://pixhentai.com/';
      } else if (targetUrl.hostname.includes('hentaicrot')) {
        referer = 'https://hentaicrot.com/';
      } else if (targetUrl.hostname.includes('mihentai')) {
        referer = 'https://mihentai.net/';
      } else if (targetUrl.hostname.includes('apkomik') || targetUrl.hostname.includes('cdnap')) {
        referer = 'https://01.apkomik.com/';
      } else if (targetUrl.hostname.includes('lumos') || targetUrl.hostname.includes('lumosgg')) {
        referer = 'https://03.lumosgg.com/';
      } else if (targetUrl.hostname.includes('komikstation')) {
        referer = 'https://komikstation.org/';
      } else if (targetUrl.hostname.includes('sasangeyou')) {
        referer = 'https://sasangeyou.net/';
      } else if (targetUrl.hostname.includes('kanzenin')) {
        referer = 'https://kanzenin.info/';
      } else if (targetUrl.hostname.includes('mangasusuku')) {
        referer = 'https://mangasusuku.com/';
      } else if (targetUrl.hostname.includes('izanamiscans')) {
        referer = 'https://izanamiscans.my.id/';
      } else if (targetUrl.hostname.includes('cgbum')) {
        referer = 'https://cgbum.com/';
      } else if (targetUrl.hostname.includes('lepoytl')) {
        referer = 'https://www.lepoytl.my.id/';
      } else if (targetUrl.hostname.includes('yurilab')) {
        referer = 'https://yurilab.top/';
      } else if (targetUrl.hostname.includes('maid.my.id')) {
        referer = 'https://www.maid.my.id/';
      } else if (targetUrl.hostname.includes('natsu.one')) {
        referer = 'https://natsu.one/';
      } else if (targetUrl.hostname.includes('komikremaja')) {
        referer = 'https://komikremaja.art/';
      } else if (targetUrl.hostname.includes('shirodoujin')) {
        referer = 'https://shirodoujin.com/';
      } else if (targetUrl.hostname.includes('fanfox') || targetUrl.hostname.includes('mfcdn.net') || targetUrl.hostname.includes('mangafox')) {
        referer = 'https://fanfox.net/';
      } else if (targetUrl.hostname.includes('mangapill') || targetUrl.hostname.includes('mpcdn')) {
        referer = 'https://mangapill.com/';
      } else if (targetUrl.hostname.includes('komikapk') || targetUrl.hostname.includes('cdn-guard.com')) {
        referer = 'https://komikapk.app/';
      } else if (targetUrl.hostname.includes('dojing')) {
        referer = 'https://dojing.net/';
      } else if (targetUrl.hostname.includes('manhwaland') || targetUrl.hostname.includes('imgx-land') || targetUrl.hostname.includes('gmbr.pro')) {
        referer = 'https://link.manhwaland.land/';
      } else if (targetUrl.hostname.includes('sxkomik')) {
        referer = 'https://www.sxkomik.art/';
      } else if (targetUrl.hostname.includes('doujinku')) {
        referer = 'https://doujinku.org/';
      } else if (targetUrl.hostname.includes('komikmu')) {
        referer = 'https://komikmu.top/';
      } else {
        referer = `${targetUrl.protocol}//${targetUrl.hostname}/`;
      }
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
