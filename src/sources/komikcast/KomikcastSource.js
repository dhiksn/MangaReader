const cheerio = require('cheerio');
const BaseSource = require('../BaseSource');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');
const { formatPagination } = require('../../utils/responseHelper');
const { formatRelativeTime } = require('../../utils/date');

class KomikcastSource extends BaseSource {
  constructor() {
    super('komikcast', 'Komikcast');
    this.baseUrl  = 'https://v1.komikcast.ac';
    this.icon     = `https://v1.komikcast.ac/icon-192.png`;
    this.pageSize = 42; // from RSC analysis (~42 cards per page)
    this._statusCache = new Map();
  }

  getSupportedSorts() {
    return [
      { id: 'latest',       name: 'Terbaru' },
      { id: 'newest',       name: 'Diperbarui' },
      { id: 'popular',      name: 'Populer' },
      { id: 'az',           name: 'A-Z' },
    ];
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  _headers(accept = 'text/html,*/*') {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': accept,
      'Referer': `${this.baseUrl}/`,
    };
  }

  _rscHeaders() {
    return { ...this._headers('text/x-component'), 'RSC': '1' };
  }

  _resolveOrder(raw) {
    const map = {
      latest:       'update',
      update:       'update',
      newest:       'latest',
      new:          'latest',
      popular:      'popular',
      az:           'title',
      title:        'title',
    };
    return map[String(raw || '').toLowerCase()] || 'update';
  }

  async _fetchHtml(url) {
    let r;
    try {
      r = await fetch(url, { headers: this._headers(), signal: AbortSignal.timeout(15000) });
    } catch (err) {
      if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        throw createBadGateway('Waktu tunggu habis saat menghubungi Komikcast', 'UPSTREAM_TIMEOUT');
      }
      throw createBadGateway(`Gagal terhubung ke Komikcast: ${err.message}`, 'UPSTREAM_ERROR');
    }
    if (!r.ok) {
      if (r.status === 404) throw createNotFound('Data tidak ditemukan di Komikcast', 'NOT_FOUND');
      throw createBadGateway(`Komikcast mengembalikan HTTP ${r.status}`, 'UPSTREAM_ERROR');
    }
    return r.text();
  }

  async _fetchRsc(url) {
    let r;
    try {
      r = await fetch(url, { headers: this._rscHeaders(), signal: AbortSignal.timeout(15000) });
    } catch (err) {
      throw createBadGateway(`Gagal terhubung ke Komikcast: ${err.message}`, 'UPSTREAM_ERROR');
    }
    if (!r.ok) {
      if (r.status === 404) throw createNotFound('Data tidak ditemukan di Komikcast', 'NOT_FOUND');
      throw createBadGateway(`Komikcast RSC mengembalikan HTTP ${r.status}`, 'UPSTREAM_ERROR');
    }
    return r.text();
  }

  _parseCardList(html) {
    const $ = cheerio.load(html);
    const items = [];
    const seen = new Set();

    $('a[href^="/manga/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const slug = href.replace('/manga/', '').replace(/\/$/, '');
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const cover = $(el).find('img').first().attr('src') || null;
      const title = $(el).find('img').first().attr('alt') ||
                    $(el).find('h3').first().text().trim() || null;
      if (!title) return;

      // Status badge (Ongoing/Completed/etc)
      const statusText = $(el).find('span').filter((_, s) => {
        const cls = $(s).attr('class') || '';
        return cls.includes('absolute') && cls.includes('top-1.5') && cls.includes('left-1.5');
      }).first().text().trim() || null;

      const status = statusText ? statusText.toLowerCase() : null;
      if (status) {
        this._statusCache.set(slug, status);
      }

      // Latest chapter: "Ch N" span at bottom
      const chText = $(el).find('span').filter((_, s) => {
        const cls = $(s).attr('class') || '';
        return cls.includes('absolute') && cls.includes('bottom-0');
      }).first().text().trim();
      const chMatch = chText.match(/Ch\s+([0-9.]+)/i);
      const latestChapter = chMatch ? chMatch[1] : chText || null;

      items.push({ title, slug, cover, status, latestChapter });
    });

    return items;
  }

  _parsePaginationTotal(rsc) {
    const m = rsc.match(/"total":(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }

  async _fetchListing(url, pageNum) {
    // Fetch HTML for card parsing, RSC for total
    const [html, rsc] = await Promise.all([
      this._fetchHtml(url),
      this._fetchRsc(url),
    ]);

    const data = this._parseCardList(html);
    const total = this._parsePaginationTotal(rsc);
    const maxPage = total ? Math.ceil(total / this.pageSize) : null;
    const hasNextPage = maxPage ? pageNum < maxPage : data.length === this.pageSize;
    return { data, maxPage, hasNextPage };
  }

  _exploreUrl(pageNum, order, extra = '') {
    return `${this.baseUrl}/explore?page=${pageNum}&order=${order}${extra}`;
  }

  // ─── Endpoints ───────────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._exploreUrl(pageNum, 'update'), pageNum);
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage }) };
  }

  async getNewest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._exploreUrl(pageNum, 'latest'), pageNum);
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage }) };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._exploreUrl(pageNum, 'popular'), pageNum);
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage }) };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._exploreUrl(pageNum, 'title'), pageNum);
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage }) };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const order = this._resolveOrder(options.sort || options.order || 'update');
    let extra = '';
    if (options.q || options.search) extra += `&q=${encodeURIComponent(options.q || options.search)}`;
    if (options.genre) extra += `&genre=${encodeURIComponent(options.genre)}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._exploreUrl(pageNum, order, extra), pageNum);
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage }) };
  }

  async search(query, page = 1) {
    const rawQuery = String(query || '').trim();
    if (!rawQuery) throw createBadRequest('Parameter query wajib diisi', 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const url = `${this.baseUrl}/explore?q=${encodeURIComponent(rawQuery)}&page=${pageNum}`;
    const [html, rsc] = await Promise.all([this._fetchHtml(url), this._fetchRsc(url)]);
    const data = this._parseCardList(html);
    const total = this._parsePaginationTotal(rsc);
    const maxPage = total ? Math.ceil(total / this.pageSize) : null;
    const hasNextPage = maxPage ? pageNum < maxPage : data.length === this.pageSize;
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk '${rawQuery}'`, 'NOT_FOUND');
    return { source: this.name, query: rawQuery, page: pageNum, maxPage, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage }) };
  }

  async getGenres() {
    // Genres are in the listing RSC as {"slug":"action","name":"Action","count":N}
    const rsc = await this._fetchRsc(`${this.baseUrl}/explore`);
    const matches = [...rsc.matchAll(/\{"slug":"([^"]+)","name":"([^"]+)","count":(\d+)\}/g)];
    const genres = matches.map(m => ({ slug: m[1], name: m[2], count: parseInt(m[3], 10) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
    return genres;
  }

  async getByGenre(genre, page = 1, options = {}) {
    const cleanGenre = String(genre || '').trim().toLowerCase();
    if (!cleanGenre) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const order = this._resolveOrder(options.sort || 'update');
    const url = `${this.baseUrl}/explore?genre=${encodeURIComponent(cleanGenre)}&order=${order}&page=${pageNum}`;
    const [html, rsc] = await Promise.all([this._fetchHtml(url), this._fetchRsc(url)]);
    const data = this._parseCardList(html);
    const total = this._parsePaginationTotal(rsc);
    const maxPage = total ? Math.ceil(total / this.pageSize) : null;
    const hasNextPage = maxPage ? pageNum < maxPage : data.length === this.pageSize;
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk genre '${cleanGenre}'`, 'NOT_FOUND');
    return { source: this.name, genre: cleanGenre, page: pageNum, maxPage, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage }) };
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua'];
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').split('/')[0];
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    const url = `${this.baseUrl}/manga/${cleanSlug}`;
    const [html, rsc] = await Promise.all([
      this._fetchHtml(url).catch(err => {
        if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di Komikcast`, 'NOT_FOUND');
        throw err;
      }),
      this._fetchRsc(url).catch(() => ''),
    ]);

    // Parse title and cover from RSC (most reliable)
    const extractRsc = (key) => {
      const m = rsc.match(new RegExp(`"${key}":"([^"\\\\]*)"`));
      return m ? m[1] : null;
    };

    const title = extractRsc('title');
    if (!title) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di Komikcast`, 'NOT_FOUND');

    const cover = extractRsc('cover');

    // Parse metadata from HTML (status, type, genres, synopsis, author)
    const $ = cheerio.load(html);

    // Synopsis — look for description/sinopsis sections
    const synopsis = $('[class*="synopsis"], [class*="desc"], [class*="sinopsis"]').first().text().trim() ||
                     $('p').filter((_, el) => $(el).text().length > 50 && $(el).text().length < 2000).first().text().trim() || null;

    // Status/type from badge-like elements or metadata sections
    let status = null, type = null, author = null, artist = null;

    // Look for Ongoing/Completed/etc in page
    const bodyText = $('body').text();
    if (bodyText.includes('Ongoing')) status = 'ongoing';
    else if (bodyText.includes('Completed')) status = 'completed';
    else if (bodyText.includes('Hiatus')) status = 'hiatus';

    // Fallback: ambil status dari cache listing (/explore) atau search jika belum ter-cache
    if (!status) {
      status = this._statusCache.get(cleanSlug) || null;
    }
    if (!status) {
      try {
        const searchHtml = await this._fetchHtml(`${this.baseUrl}/explore?q=${encodeURIComponent(title)}&page=1`);
        this._parseCardList(searchHtml);
        status = this._statusCache.get(cleanSlug) || null;
      } catch (_) {}
    }
    if (!status) {
      try {
        const latestHtml = await this._fetchHtml(this._exploreUrl(1, 'update'));
        this._parseCardList(latestHtml);
        status = this._statusCache.get(cleanSlug) || null;
      } catch (_) {}
    }

    // Type
    if (bodyText.includes('Manhwa')) type = 'manhwa';
    else if (bodyText.includes('Manhua')) type = 'manhua';
    else if (bodyText.includes('Manga')) type = 'manga';

    // Look for author/artist in definition lists or labeled items
    $('dt, [class*="label"], th, b, strong').each((_, el) => {
      const text = $(el).text().trim().toLowerCase();
      const next = $(el).next().text().trim() || $(el).closest('tr, div, li').find('dd, td').last().text().trim();
      if (text.includes('author') || text.includes('penulis')) author = next || author;
      if (text.includes('artist') || text.includes('ilustrator')) artist = next || artist;
    });

    // Genres from RSC pattern
    const genreArr = rsc.match(/"genres?":(\[[^\]]+\])/);
    let genres = [];
    if (genreArr) {
      try {
        const parsed = JSON.parse(genreArr[1]);
        if (Array.isArray(parsed)) {
          genres = parsed.map(g => typeof g === 'string'
            ? { name: g, slug: g.toLowerCase().replace(/\s+/g, '-') }
            : { name: g.name, slug: g.slug || g.name?.toLowerCase().replace(/\s+/g, '-') }
          ).filter(g => g.name);
        }
      } catch (_) {}
    }
    // Fallback: genres from genre list buttons in HTML
    if (!genres.length) {
      $('a[href*="/genre/"], a[href*="?genre="], button[title*=" — "]').each((_, el) => {
        const name = $(el).text().trim().replace(/\s*—.*$/, '').trim();
        if (name && name.length < 30) {
          const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
          if (!genres.find(g => g.slug === slug)) genres.push({ name, slug });
        }
      });
    }

    // Chapters from RSC: {"num":"N","slug":"...","date":"..."}
    const chMatches = [...rsc.matchAll(/\{"num":"([^"]+)","slug":"([^"]+)","date":"([^"]*)"\}/g)];
    const chapters = chMatches.map(m => ({
      title: `Chapter ${m[1]}`,
      slug: `/manga/${cleanSlug}/${m[2]}`,
      chapterNumber: parseFloat(m[1]),
      endpoint: `/api/sources/${this.name}/chapter/${encodeURIComponent(cleanSlug)}/${encodeURIComponent(m[2])}`,
      date: m[3] ? formatRelativeTime(m[3]) : null,
    }));

    return {
      source: this.name,
      title,
      cover: cover || null,
      synopsis: synopsis || null,
      status,
      type,
      author: author || null,
      artist: artist || null,
      genres,
      totalChapters: chapters.length,
      chapters,
    };
  }

  async getPages(slug, chapter) {
    const rawSlug = String(slug || '').trim();
    if (!rawSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    const rawChapter = String(chapter || '').trim();
    let chapterPath;
    if (rawSlug.startsWith('/manga/') || rawSlug.startsWith('http')) {
      chapterPath = rawSlug.startsWith('http') ? new URL(rawSlug).pathname : rawSlug;
    } else if (rawChapter && (rawChapter.startsWith('/manga/') || rawChapter.startsWith('http'))) {
      chapterPath = rawChapter.startsWith('http') ? new URL(rawChapter).pathname : rawChapter;
    } else if (rawChapter && (rawChapter.startsWith(`${rawSlug}-`) || rawChapter.includes('-chapter-'))) {
      chapterPath = `/manga/${rawSlug}/${rawChapter}`;
    } else if (rawSlug.includes('-chapter-') && !rawChapter) {
      const mangaSlug = rawSlug.replace(/-chapter-[\d.]+$/, '');
      chapterPath = `/manga/${mangaSlug}/${rawSlug}`;
    } else {
      const chNum = rawChapter.replace(/^chapter-?/i, '').trim();
      if (!chNum) throw createBadRequest("Parameter 'chapter' wajib diisi", 'INVALID_PARAMETER');
      chapterPath = `/manga/${rawSlug}/${rawSlug}-chapter-${chNum.replace(/\./g, '-')}`;
    }

    const fetchChapterRsc = async (path) => {
      try {
        return await this._fetchRsc(`${this.baseUrl}${path}`);
      } catch (err) {
        if (err.statusCode === 404) return null;
        throw err;
      }
    };

    let rsc = await fetchChapterRsc(chapterPath);

    // Fallback: jika path konstruksi 404 atau tidak punya "images":, cari slug chapter asli via getDetails
    if ((!rsc || !rsc.includes('"images":')) && !rawSlug.startsWith('/') && !rawSlug.startsWith('http') && rawChapter) {
      const chNum = rawChapter.replace(/^chapter-?/i, '').trim();
      try {
        const details = await this.getDetails(rawSlug);
        const target = details.chapters.find((ch) => {
          const lastSeg = ch.slug.split('/').pop() || '';
          if (lastSeg === rawChapter || String(ch.chapterNumber) === chNum) return true;
          const m = ch.title.match(/Chapter\s+([0-9.]+)/i);
          return m && parseFloat(m[1]) === parseFloat(chNum);
        });
        if (target && target.slug !== chapterPath) {
          chapterPath = target.slug;
          rsc = await fetchChapterRsc(chapterPath);
        }
      } catch (_) {}
    }

    if (!rsc) {
      throw createNotFound(`Chapter tidak ditemukan di Komikcast`, 'NOT_FOUND');
    }

    const isInvalidImg = (u) => {
      if (!u || typeof u !== 'string') return true;
      const lower = u.toLowerCase();
      if (lower.includes('logo') || lower.includes('favicon') || lower.includes('icon')) return true;
      if (lower.includes('/asset/img/opening.webp')) return true;
      if (lower.includes('komikcast-logo') || lower.includes('gudang88')) return true;
      if (lower.includes('thumbnail.komiku')) return true;
      return false;
    };

    let images = [];

    // 1. Primary: parse "images":[...] from RSC ch payload
    const imgArrMatch = rsc.match(/"images":(\[[^\]]*\])/);
    if (imgArrMatch) {
      try {
        const parsed = JSON.parse(imgArrMatch[1]);
        if (Array.isArray(parsed)) {
          images = parsed.map((u) => String(u || '').trim()).filter((u) => !isInvalidImg(u));
        }
      } catch (_) {}
    }

    // 2. Fallback: parse HTML if RSC didn't contain "images":[...]
    if (images.length === 0) {
      try {
        const html = await this._fetchHtml(`${this.baseUrl}${chapterPath}`);
        const $ = cheerio.load(html);
        $('main img, article img, div[class*="reader"] img').each((_, el) => {
          const src = ($(el).attr('src') || $(el).attr('data-src') || '').trim();
          if (src && src.startsWith('http') && !isInvalidImg(src)) {
            images.push(src);
          }
        });
      } catch (_) {}
    }

    images = [...new Set(images)];

    if (!images.length) {
      throw createBadGateway('Tidak ada gambar untuk chapter ini di Komikcast', 'UPSTREAM_ERROR');
    }

    // Extract chapter number from path
    const chNumMatch = chapterPath.match(/-chapter-([\d.]+)/);
    const chNum = chNumMatch ? chNumMatch[1] : '';

    return {
      source: this.name,
      title: `Chapter ${chNum}`,
      totalPages: images.length,
      pages: images.map((imgUrl, index) => ({
        page: index + 1,
        url: imgUrl,
        directUrl: imgUrl,
        proxyUrl: `/api/proxy/image?url=${encodeURIComponent(imgUrl)}&referer=${encodeURIComponent(`${this.baseUrl}/`)}`,
      })),
    };
  }
}

module.exports = KomikcastSource;
