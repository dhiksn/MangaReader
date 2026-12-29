const cheerio = require('cheerio');
const BaseSource = require('../BaseSource');
const { getHtml } = require('../../utils/httpClient');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');
const { formatRelativeTime } = require('../../utils/date');

const BASE = 'https://one.mgkomik.to';

class MgKomikSource extends BaseSource {
  constructor() {
    super('mgkomik', 'MgKomik');
    this.baseUrl = BASE;
    this.icon    = `https://one.mgkomik.to/wp-content/uploads/2021/04/cropped-Retina-Logo-e1667188792992-1-192x192.png`;

    this._cachedGenres          = null;
    this._cachedGenresExpiresAt = 0;
  }

  getSupportedSorts() {
    return [
      { id: 'latest',   name: 'Terbaru' },
      { id: 'newest',   name: 'Diperbarui' },
      { id: 'popular',  name: 'Populer' },
      { id: 'trending', name: 'Trending' },
      { id: 'az',       name: 'A-Z' },
      { id: 'za',       name: 'Z-A' },
    ];
  }

  get _headers() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Referer'   : `${BASE}/`,
      'Accept'    : 'text/html,*/*',
    };
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  _resolveOrder(raw) {
    const map = {
      latest: 'latest', update: 'latest', terbaru: 'latest',
      popular: 'views', popularity: 'views', views: 'views',
      trending: 'trending', hot: 'trending',
      newest: 'new', new: 'new',
      az: 'alphabet', title: 'alphabet', alphabetical: 'alphabet',
      za: 'za',
    };
    return map[String(raw || '').toLowerCase()] || 'latest';
  }

  _searchUrl(pageNum, params = {}) {
    const url = new URL(`${BASE}/search/`);
    if (params.order)  url.searchParams.set('order',  params.order);
    if (params.q)      url.searchParams.set('q',      params.q);
    if (params.status) url.searchParams.set('status', params.status);
    if (params.type)   url.searchParams.append('types[]', params.type);
    if (params.genre)  url.searchParams.set('genre',  params.genre);
    if (params.tag)    url.searchParams.set('tag',    params.tag);
    if (pageNum > 1)   url.searchParams.set('page',   String(pageNum));
    return url.toString();
  }

  _parseCards(html) {
    const $ = cheerio.load(html);
    const items = [];
    const seen  = new Set();

    $('article.card').each((_, el) => {
      const slug = $(el).attr('data-slug') || '';
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const title = $(el).find('.card-title').attr('title') ||
                    $(el).find('.card-title a').text().trim();
      if (!title) return;

      const cover  = $(el).find('.card-cover img').first().attr('src') || null;

      // Status
      const badge  = $(el).find('.badge').first().text().trim().toLowerCase();
      const status = badge.includes('ongoing') ? 'ongoing'
                   : badge.includes('completed') ? 'completed'
                   : badge.includes('hiatus') ? 'hiatus' : null;

      // Type
      const flagAlt  = $(el).find('.card-flag img').first().attr('alt') || '';
      const metaText = $(el).find('.card-meta').text().toLowerCase();
      let type = null;
      if (/manhwa/i.test(flagAlt) || metaText.includes('manhwa')) type = 'manhwa';
      else if (/manhua/i.test(flagAlt) || metaText.includes('manhua')) type = 'manhua';
      else if (/manga/i.test(flagAlt) || metaText.includes('manga')) type = 'manga';

      // Rating
      const ratingRaw = $(el).find('.card-rating').text().replace(/[^\d.]/g, '').trim();
      const rating    = ratingRaw && !isNaN(parseFloat(ratingRaw)) ? parseFloat(ratingRaw) : null;

      // Latest chapter
      const chText    = $(el).find('.ch-pill').first().text().trim();
      const chMatch   = chText.match(/Chapter\s+([\d.]+)/i);
      const latestChapter = chMatch ? chMatch[1] : chText || null;

      // Updated at
      const timeEl    = $(el).find('.card-chapters .ch-row time').first();
      const updatedAt = timeEl.attr('datetime')
        ? formatRelativeTime(timeEl.attr('datetime'))
        : (timeEl.text().trim() || null);

      items.push({ title, slug, cover, type, status, rating, latestChapter, updatedAt });
    });

    return items;
  }

  _parsePagination($, pageNum) {
    let maxPage = pageNum;
    $('nav.pager a[href*="page="]').each((_, el) => {
      const m = ($(el).attr('href') || '').match(/page=(\d+)/);
      if (m) { const n = parseInt(m[1], 10); if (n > maxPage) maxPage = n; }
    });
    const hasNextPage = $('nav.pager a[href*="page="]').filter((_, el) => {
      const m = ($(el).attr('href') || '').match(/page=(\d+)/);
      return m && parseInt(m[1], 10) === pageNum + 1;
    }).length > 0 || maxPage > pageNum;
    return { maxPage: maxPage > pageNum ? maxPage : null, hasNextPage };
  }

  async _fetchListing(pageNum, params = {}) {
    const url  = this._searchUrl(pageNum, params);
    const html = await getHtml(url, { headers: this._headers });
    const $    = cheerio.load(html);
    const data = this._parseCards(html);
    const { maxPage, hasNextPage } = this._parsePagination($, pageNum);
    return { data, maxPage, hasNextPage };
  }

  // ── Endpoints ─────────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { order: 'latest' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { order: 'views' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getTrending(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { order: 'trending' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getNewest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { order: 'new' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { order: 'alphabet' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getZa(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { order: 'za' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const order   = this._resolveOrder(options.sort || options.order || 'latest');
    const params  = { order };
    if (options.status) params.status = String(options.status).toLowerCase();
    if (options.type)   params.type   = String(options.type).toLowerCase();
    if (options.genre)  params.genre  = String(options.genre).toLowerCase();
    if (options.q || options.query) params.q = options.q || options.query;
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, params);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async search(query, page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const q = String(query || '').trim();
    if (!q) throw createBadRequest("Parameter 'q' wajib diisi", 'INVALID_PARAMETER');
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { q });
    return { source: this.name, query: q, page: pageNum, maxPage, hasNextPage, data };
  }

  async getGenres() {
    if (this._cachedGenres && Date.now() < this._cachedGenresExpiresAt) return this._cachedGenres;

    const html = await getHtml(`${BASE}/search/?genres[]=action`, { headers: this._headers });
    const $    = cheerio.load(html);
    const genres = [];
    const seen   = new Set();

    // Genre dari button.gp[data-g] di filter panel
    $('button.gp[data-g]').each((_, el) => {
      const slug = $(el).attr('data-g') || '';
      const name = $(el).clone().find('small').remove().end().text().trim();
      if (!slug || !name || seen.has(slug)) return;
      seen.add(slug);
      genres.push({ name, slug });
    });

    if (genres.length) {
      genres.sort((a, b) => a.name.localeCompare(b.name, 'id'));
      this._cachedGenres          = genres;
      this._cachedGenresExpiresAt = Date.now() + 24 * 60 * 60 * 1000;
    }
    return genres;
  }

  async getByGenre(genre, page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const rawGenres = Array.isArray(genre)
      ? genre
      : String(genre || '').split(',').map(g => g.trim()).filter(Boolean);
    if (!rawGenres.length) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');

    const order = this._resolveOrder(options.sort || 'latest');

    const url = new URL(`${BASE}/search/`);
    url.searchParams.set('order', order);
    for (const g of rawGenres) url.searchParams.append('genres[]', g.toLowerCase().replace(/\s+/g, '-'));
    if (rawGenres.length > 1) url.searchParams.set('op', 'and');
    if (pageNum > 1) url.searchParams.set('page', String(pageNum));

    const html = await getHtml(url.toString(), { headers: this._headers });
    const $    = cheerio.load(html);
    const data = this._parseCards(html);
    const { maxPage, hasNextPage } = this._parsePagination($, pageNum);

    if (!data.length && pageNum === 1) throw createNotFound(`Genre '${rawGenres.join(', ')}' tidak ditemukan di MgKomik`, 'NOT_FOUND');
    return { source: this.name, genre: rawGenres.join(', '), page: pageNum, maxPage, hasNextPage, data };
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua'];
  }

  async getByType(type, page = 1, options = {}) {
    const pageNum   = Math.max(1, parseInt(page, 10) || 1);
    const cleanType = String(type || '').trim().toLowerCase();
    if (!cleanType) throw createBadRequest("Parameter 'type' wajib diisi", 'INVALID_PARAMETER');
    const order = this._resolveOrder(options.sort || 'latest');
    const { data, maxPage, hasNextPage } = await this._fetchListing(pageNum, { order, type: cleanType });
    return { source: this.name, type: cleanType, page: pageNum, maxPage, hasNextPage, data };
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').split('/').pop();
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let html;
    try {
      html = await getHtml(`${BASE}/komik/${cleanSlug}/`, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di MgKomik`, 'NOT_FOUND');
      throw err;
    }

    const $ = cheerio.load(html);

    const title    = $('h1.d-title').first().text().trim() || cleanSlug;
    const cover    = $('#dCover').attr('src') || $('meta[property="og:image"]').attr('content') || null;
    const synopsis = $('.syn-body').first().text().trim() || null;

    // Status & type
    let status = null, type = null, author = null, artist = null;

    // Status dari span.badge (st-ongoing / st-completed / st-hiatus)
    $('span.badge').first().each((_, el) => {
      const cls = $(el).attr('class') || '';
      const val = $(el).text().trim().toLowerCase();
      if (cls.includes('st-ongoing') || val === 'ongoing') status = 'ongoing';
      else if (cls.includes('st-completed') || val === 'completed') status = 'completed';
      else if (cls.includes('st-hiatus') || val === 'hiatus') status = 'hiatus';
    });

    // Type & metadata dari dt/dd — "Tipe" bukan "type"
    $('dt').each((_, el) => {
      const key = $(el).text().trim().toLowerCase();
      const val = $(el).next('dd').text().trim();
      const low = val.toLowerCase();
      if (key === 'tipe' || key === 'type' || key === 'format') {
        type = low.includes('manhwa') ? 'manhwa'
             : low.includes('manhua') ? 'manhua'
             : low.includes('manga') ? 'manga' : null;
      }
      if (key === 'author' || key === 'penulis') author = val || null;
      if (key === 'artist' || key === 'ilustrator') artist = val || null;
    });

    // Rating
    const ratingRaw = $('#rateAvg').text().trim();
    const rating    = ratingRaw && !isNaN(parseFloat(ratingRaw)) ? parseFloat(ratingRaw) : null;

    // Genres — hanya a.chip yang href ke /genre/, skip more-link
    const genres = [];
    const seenG  = new Set();
    $('a.chip[href*="/genre/"]').each((_, el) => {
      if ($(el).hasClass('more-link')) return;
      const name = $(el).text().trim();
      if (!name || seenG.has(name)) return;
      seenG.add(name);
      const m = ($(el).attr('href') || '').match(/\/genre\/([^/?#]+)/);
      genres.push({ name, slug: m ? m[1] : name.toLowerCase().replace(/\s+/g, '-') });
    });

    // Chapters dari #chList li — HTML sudah newest first
    const chapters = [];
    const seenCh   = new Set();
    $('#chList li').each((_, el) => {
      const a    = $(el).find('a').first();
      const href = a.attr('href') || '';
      if (!href || seenCh.has(href)) return;
      seenCh.add(href);

      const chNum   = $(el).attr('data-n') || '';
      const chTitle = $(el).find('.ch-name').text().trim() || `Chapter ${chNum}`;
      const timeEl  = $(el).find('time');
      const date    = timeEl.attr('datetime')
        ? formatRelativeTime(timeEl.attr('datetime'))
        : (timeEl.text().trim() || null);

      chapters.push({
        title    : chTitle,
        slug     : `${BASE}${href}`,
        endpoint : `/api/sources/${this.name}/chapter/${encodeURIComponent(cleanSlug)}/${chNum || chTitle.replace(/\s+/g, '-').toLowerCase()}`,
        date,
      });
    });

    // Related
    const related = [];
    const seenR   = new Set();
    $('article.card').each((_, el) => {
      const rSlug = $(el).attr('data-slug') || '';
      if (!rSlug || seenR.has(rSlug) || rSlug === cleanSlug) return;
      seenR.add(rSlug);
      const rTitle = $(el).find('.card-title').attr('title') || $(el).find('.card-title a').text().trim();
      const rCover = $(el).find('.card-cover img').attr('src') || null;
      if (rTitle) related.push({ title: rTitle, slug: rSlug, cover: rCover });
    });

    return {
      source: this.name,
      title, cover, synopsis, status, type, author, artist, rating,
      genres, totalChapters: chapters.length, chapters, related,
    };
  }

  async getPages(slug, chapter) {
    const rawSlug = String(slug || '').trim();
    if (!rawSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let chapterUrl;
    if (rawSlug.startsWith('http')) {
      chapterUrl = rawSlug;
    } else {
      const chNum = String(chapter || '').replace(/^chapter-?/i, '').trim();
      chapterUrl  = `${BASE}/komik/${rawSlug}/chapter-${chNum}/`;
    }

    let html;
    try {
      html = await getHtml(chapterUrl, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound('Chapter tidak ditemukan di MgKomik', 'NOT_FOUND');
      throw err;
    }

    const $ = cheerio.load(html);
    const images = [];
    const seen   = new Set();

    $('figure.rd-page img').each((_, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || '';
      if (src && !src.startsWith('data:') && !seen.has(src)) { seen.add(src); images.push(src); }
    });

    if (!images.length) {
      $('img[src*="/manga/"], img[src*="/chapter"]').each((_, el) => {
        const src = $(el).attr('src') || '';
        if (src && !src.startsWith('data:') && !seen.has(src)) { seen.add(src); images.push(src); }
      });
    }

    if (!images.length) throw createBadGateway('Tidak ada gambar untuk chapter ini', 'UPSTREAM_ERROR');

    return {
      source    : this.name,
      totalPages: images.length,
      pages     : images.map((url, i) => ({
        page: i + 1, url, directUrl: url,
        proxyUrl: `/api/proxy/image?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(`${BASE}/`)}`,
      })),
    };
  }
}

module.exports = MgKomikSource;
