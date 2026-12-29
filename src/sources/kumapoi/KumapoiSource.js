const BaseSource = require('../BaseSource');
const { getJson } = require('../../utils/httpClient');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');
const { formatRelativeTime } = require('../../utils/date');

const BASE     = 'https://kumapoi.cc';
const API      = `${BASE}/api`;
const CDN      = BASE;
const PER_PAGE = 24;

class KumapoiSource extends BaseSource {
  constructor() {
    super('kumapoi', 'Kumapoi');
    this.baseUrl = BASE;
    this.icon    = `https://kumapoi.cc/uploads/branding/favicon-1796631158148-34d3388de543.png`;

    this._cachedGenres          = null;
    this._cachedGenresExpiresAt = 0;
  }

  getSupportedSorts() {
    return [
      { id: 'latest', name: 'Terbaru' },
    ];
  }

  get _headers() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Referer'   : `${BASE}/`,
      'Accept'    : 'application/json',
    };
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  _cover(path) {
    if (!path) return null;
    return path.startsWith('http') ? path : `${CDN}${path}`;
  }

  _parseStatus(raw) {
    const s = (raw || '').toLowerCase();
    if (s === 'completed') return 'completed';
    if (s === 'hiatus')    return 'hiatus';
    return 'ongoing';
  }

  _mapListItem(item) {
    return {
      title        : item.title,
      slug         : item.slug,
      cover        : this._cover(item.cover_image),
      type         : item.type?.toLowerCase() || null,
      status       : this._parseStatus(item.status),
      rating       : item.rating ?? null,
      views        : item.views ?? null,
      latestChapter: item.latest_chapter
        ? String(item.latest_chapter).replace(/^chapter\s*/i, '')
        : null,
      updatedAt    : item.updated_at ? formatRelativeTime(item.updated_at) : null,
      genres       : item.genres
        ? item.genres.split(',').map(g => g.trim()).filter(Boolean)
        : [],
    };
  }

  async _fetchLatest(params = {}) {
    const url = new URL(`${API}/latest`);
    url.searchParams.set('page',  params.page  || 1);
    url.searchParams.set('limit', params.limit || PER_PAGE);
    if (params.q)      url.searchParams.set('q',      params.q);
    if (params.status) url.searchParams.set('status', params.status);
    if (params.type)   url.searchParams.set('type',   params.type);
    if (params.genre)  url.searchParams.set('genre',  params.genre);

    const json  = await getJson(url.toString(), { headers: this._headers });
    const items = json?.items || [];
    const total = json?.total  || 0;
    const page  = parseInt(params.page || 1, 10);
    const maxPage     = total > 0 ? Math.ceil(total / PER_PAGE) : 1;
    const hasNextPage = page < maxPage;

    return { data: items.map(m => this._mapListItem(m)), hasNextPage, maxPage, total };
  }

  // ── Endpoints ─────────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchLatest({ page: pageNum });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const params  = { page: pageNum };
    if (options.status) params.status = String(options.status);
    if (options.type)   params.type   = String(options.type);
    if (options.genre)  params.genre  = String(options.genre);
    if (options.q || options.query) params.q = options.q || options.query;
    const { data, maxPage, hasNextPage } = await this._fetchLatest(params);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async search(query, page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const q = String(query || '').trim();
    if (!q) throw createBadRequest("Parameter 'q' wajib diisi", 'INVALID_PARAMETER');

    // Gunakan /api/search untuk autocomplete (limit 8) atau /api/latest?q= untuk full
    const json = await getJson(
      `${API}/latest?q=${encodeURIComponent(q)}&page=${pageNum}&limit=${PER_PAGE}`,
      { headers: this._headers }
    );
    const items = json?.items || [];
    const total = json?.total  || 0;
    const maxPage     = total > 0 ? Math.ceil(total / PER_PAGE) : 1;
    const hasNextPage = pageNum < maxPage;

    return {
      source: this.name, query: q, page: pageNum, maxPage, hasNextPage,
      data: items.map(m => this._mapListItem(m)),
    };
  }

  async getGenres() {
    if (this._cachedGenres && Date.now() < this._cachedGenresExpiresAt) return this._cachedGenres;

    // Genre dari bootstrap atau ambil dari item pertama dan kumpulkan
    // Kumapoi tidak punya endpoint khusus genre, ambil dari banyak item
    const json = await getJson(`${API}/latest?page=1&limit=50`, { headers: this._headers });
    const genreSet = new Set();
    for (const item of (json?.items || [])) {
      if (item.genres) item.genres.split(',').map(g => g.trim()).filter(Boolean).forEach(g => genreSet.add(g));
    }

    const genres = [...genreSet]
      .map(name => ({ name, slug: name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));

    if (genres.length) {
      this._cachedGenres          = genres;
      this._cachedGenresExpiresAt = Date.now() + 12 * 60 * 60 * 1000;
    }
    return genres;
  }

  async getByGenre(genre, page = 1, options = {}) {
    const pageNum    = Math.max(1, parseInt(page, 10) || 1);
    const cleanGenre = String(genre || '').trim();
    if (!cleanGenre) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');

    const { data, maxPage, hasNextPage } = await this._fetchLatest({ page: pageNum, genre: cleanGenre });
    if (!data.length && pageNum === 1) throw createNotFound(`Genre '${genre}' tidak ditemukan di Kumapoi`, 'NOT_FOUND');
    return { source: this.name, genre: cleanGenre, page: pageNum, maxPage, hasNextPage, data };
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua', 'doujinshi'];
  }

  async getByType(type, page = 1) {
    const pageNum   = Math.max(1, parseInt(page, 10) || 1);
    const cleanType = String(type || '').trim();
    if (!cleanType) throw createBadRequest("Parameter 'type' wajib diisi", 'INVALID_PARAMETER');
    const { data, maxPage, hasNextPage } = await this._fetchLatest({ page: pageNum, type: cleanType });
    return { source: this.name, type: cleanType, page: pageNum, maxPage, hasNextPage, data };
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').split('/')[0];
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let json;
    try {
      json = await getJson(`${API}/series/${encodeURIComponent(cleanSlug)}`, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di Kumapoi`, 'NOT_FOUND');
      throw err;
    }

    const s = json?.series || json;

    const genres = s.genres
      ? s.genres.split(',').map(g => ({
          name: g.trim(),
          slug: g.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''),
        })).filter(g => g.name)
      : [];

    // Chapters — newest first (dari API sudah desc)
    const chapters = (json?.chapters || []).map(ch => ({
      title    : ch.title || `Chapter ${ch.chapter_number}`,
      slug     : ch.slug,
      number   : ch.chapter_number,
      endpoint : `/api/sources/${this.name}/chapter/${cleanSlug}/${ch.chapter_number}`,
      date     : ch.published_at ? formatRelativeTime(ch.published_at) : null,
    }));

    // Related
    const related = (json?.related || []).map(r => ({
      title : r.title,
      slug  : r.slug,
      cover : this._cover(r.cover_image),
      type  : r.type?.toLowerCase() || null,
      status: this._parseStatus(r.status),
      rating: r.rating ?? null,
    }));

    return {
      source       : this.name,
      title        : s.title,
      altTitle     : s.alt_title || null,
      cover        : this._cover(s.cover_image),
      synopsis     : s.synopsis || null,
      status       : this._parseStatus(s.status),
      type         : s.type?.toLowerCase() || null,
      author       : s.author || null,
      artist       : s.artist || null,
      released     : s.released || null,
      rating       : s.rating ?? null,
      views        : s.views ?? null,
      genres,
      totalChapters: chapters.length,
      chapters,
      related,
    };
  }

  async getPages(slug, chapter) {
    const mangaSlug = String(slug || '').trim().split('/')[0];
    const chNum     = String(chapter || '').replace(/^chapter-?/i, '').trim();
    if (!mangaSlug || !chNum) throw createBadRequest("Parameter 'slug' dan 'chapter' wajib diisi", 'INVALID_PARAMETER');

    let json;
    try {
      json = await getJson(
        `${API}/read/${encodeURIComponent(mangaSlug)}/${encodeURIComponent(chNum)}`,
        { headers: this._headers }
      );
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Chapter ${chNum} tidak ditemukan untuk '${mangaSlug}'`, 'NOT_FOUND');
      throw err;
    }

    const images = json?.chapter?.images || [];
    if (!images.length) throw createBadGateway('Tidak ada gambar untuk chapter ini', 'UPSTREAM_ERROR');

    return {
      source    : this.name,
      title     : json?.chapter?.title || `Chapter ${chNum}`,
      prev      : json?.prevChapter?.chapter_number ? String(json.prevChapter.chapter_number) : null,
      next      : json?.nextChapter?.chapter_number ? String(json.nextChapter.chapter_number) : null,
      totalPages: images.length,
      pages     : images.map((url, i) => ({
        page     : i + 1,
        url,
        directUrl: url,
        proxyUrl : `/api/proxy/image?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(`${BASE}/`)}`,
      })),
    };
  }
}

module.exports = KumapoiSource;
