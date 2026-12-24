const BaseSource = require('../BaseSource');
const { getJson } = require('../../utils/httpClient');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');
const { formatRelativeTime } = require('../../utils/date');

const BASE    = 'https://new.hatsu.to';
const API     = `${BASE}/api/public`;
const PER_PAGE = 21;

class HatsuSource extends BaseSource {
  constructor() {
    super('hatsu', 'Hatsu');
    this.baseUrl = BASE;
    this.icon    = `https://new.hatsu.to/favicon.ico`;

    this._cachedGenres          = null;
    this._cachedGenresExpiresAt = 0;
  }

  get _headers() {
    return {
      Referer : `${BASE}/`,
      Origin  : BASE,
      'Accept': 'application/json',
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  _parseStatus(raw) {
    switch ((raw || '').toUpperCase()) {
      case 'ONGOING':   return 'ongoing';
      case 'COMPLETED': return 'completed';
      case 'HIATUS':    return 'hiatus';
      default:          return raw ? raw.toLowerCase() : null;
    }
  }

  _parseType(raw) {
    return raw ? raw.toLowerCase() : null;
  }

  _formatDate(iso) {
    if (!iso) return null;
    try { return formatRelativeTime(iso); } catch { return iso.split('T')[0]; }
  }

  _mapListItem(item) {
    const latestCh = item.chapter?.[0]?.number ?? item.latestChapter ?? null;
    return {
      title         : item.title,
      slug          : item.slug,
      cover         : item.featuredImage || null,
      type          : this._parseType(item.type),
      status        : this._parseStatus(item.status),
      rating        : item.metadata?.score ?? null,
      latestChapter : latestCh ? String(latestCh) : null,
      updatedAt     : this._formatDate(item.chapter?.[0]?.updatedAt || item.updatedAt),
      genres        : (item.metadata?.genre || []).map((g) => g.name),
    };
  }

  async _fetchList(params = {}) {
    const url = new URL(`${API}/library/search`);
    url.searchParams.set('page', params.page || 1);
    if (params.sortBy) url.searchParams.set('sortBy', params.sortBy);
    if (params.sort)   url.searchParams.set('sort',   params.sort);
    if (params.type)   url.searchParams.set('type',   params.type.toUpperCase());
    if (params.status) url.searchParams.set('status', params.status.toUpperCase());
    if (params.query)  url.searchParams.set('query',  params.query);
    // genre support multiple — append each separately
    if (params.genre) {
      const genres = Array.isArray(params.genre) ? params.genre : [params.genre];
      for (const g of genres) url.searchParams.append('genre', g);
    }

    const json  = await getJson(url.toString(), { headers: this._headers });
    const data  = json?.data?.mangas || [];
    const total = json?.data?.total  || 0;
    const page  = parseInt(params.page || 1, 10);
    const maxPage    = total > 0 ? Math.ceil(total / PER_PAGE) : 1;
    const hasNextPage = page < maxPage;

    return { data: data.map((m) => this._mapListItem(m)), hasNextPage, maxPage, total };
  }

  // ── Public endpoints ──────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sortBy: 'updated', sort: 'desc' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sortBy: 'popular', sort: 'desc' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getRating(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sortBy: 'rating', sort: 'desc' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sortBy: 'title', sort: 'asc' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getZa(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sortBy: 'title', sort: 'desc' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);

    const sortMap = { popular: 'popular', views: 'popular', latest: 'updated', update: 'updated', az: 'title', za: 'title', rating: 'rating' };
    const sortBy  = sortMap[String(options.sort || 'updated').toLowerCase()] || 'updated';
    const sort    = String(options.sort || '').toLowerCase() === 'za' ? 'desc' : (options.order || (sortBy === 'title' ? 'asc' : 'desc'));

    const params = { page: pageNum, sortBy, sort };
    if (options.type)   params.type   = options.type;
    if (options.status) params.status = options.status;
    if (options.q || options.query) params.query = options.q || options.query;
    if (options.genre) {
      // Resolve genre name → genre ID
      const resolved = await this._resolveGenreIds(
        Array.isArray(options.genre) ? options.genre : String(options.genre).split(',').map(g => g.trim()).filter(Boolean)
      );
      if (resolved.length) params.genre = resolved;
    }

    const { data, hasNextPage, maxPage } = await this._fetchList(params);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async search(query, page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const q = String(query || '').trim();
    if (!q) throw createBadRequest("Parameter 'q' wajib diisi", 'INVALID_PARAMETER');

    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sortBy: 'popular', sort: 'desc', query: q });
    return { source: this.name, query: q, page: pageNum, maxPage, hasNextPage, data };
  }

  async getGenres() {
    if (this._cachedGenres && Date.now() < this._cachedGenresExpiresAt) {
      return this._cachedGenres;
    }

    const json   = await getJson(`${BASE}/api/user/genres`, { headers: this._headers });
    const raw    = Array.isArray(json) ? json : (json?.data || json?.genres || []);

    const genres = raw
      .filter((g) => g.name && g.slug)
      .map((g) => ({ id: g.id, name: g.name, slug: g.slug, count: g._count?.manga || 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));

    this._cachedGenres          = genres;
    this._cachedGenresExpiresAt = Date.now() + 12 * 60 * 60 * 1000; // 12 jam
    return genres;
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua'];
  }

  /**
   * Resolve genre name/slug → genre UUID(s) for API filtering.
   * @private
   */
  async _resolveGenreIds(inputs) {
    const genres = await this.getGenres();
    const ids = [];
    for (const input of inputs) {
      const clean = String(input).toLowerCase().replace(/[\s_]+/g, '-');
      const found = genres.find((g) =>
        g.slug === clean ||
        g.slug === input ||
        g.name.toLowerCase() === input.toLowerCase()
      );
      if (found?.id) ids.push(found.id);
    }
    return ids;
  }

  async getByGenre(genre, page = 1, options = {}) {
    const pageNum  = Math.max(1, parseInt(page, 10) || 1);
    const rawGenres = Array.isArray(genre)
      ? genre
      : String(genre || '').split(',').map(g => g.trim()).filter(Boolean);

    if (!rawGenres.length) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');

    const ids = await this._resolveGenreIds(rawGenres);
    if (!ids.length) throw createNotFound(`Genre '${rawGenres.join(', ')}' tidak ditemukan di Hatsu`, 'NOT_FOUND');

    const sortBy = String(options.sort || '').toLowerCase() === 'popular' ? 'popular' : 'updated';
    const { data, hasNextPage, maxPage } = await this._fetchList({
      page: pageNum, sortBy, sort: 'desc', genre: ids,
    });

    return { source: this.name, genre: rawGenres.join(', '), page: pageNum, maxPage, hasNextPage, data };
  }

  async getByType(type, page = 1, options = {}) {
    const pageNum   = Math.max(1, parseInt(page, 10) || 1);
    const cleanType = String(type || '').trim().toUpperCase();
    if (!['MANGA', 'MANHWA', 'MANHUA'].includes(cleanType)) {
      throw createBadRequest(`Tipe '${type}' tidak valid. Pilihan: manga, manhwa, manhua`, 'INVALID_PARAMETER');
    }
    const { data, hasNextPage, maxPage } = await this._fetchList({
      page: pageNum, sortBy: 'updated', sort: 'desc', type: cleanType,
    });
    return { source: this.name, type: cleanType.toLowerCase(), page: pageNum, maxPage, hasNextPage, data };
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').trim().replace(/^\/+|\/+$/g, '').split('/')[0];
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let json;
    try {
      json = await getJson(`${API}/manga/${cleanSlug}`, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di Hatsu`, 'NOT_FOUND');
      throw err;
    }

    const d = json?.data || json;
    const meta = d.metadata || {};

    // Chapters — d.chapters adalah object { chapters: [...], hasMore, count, lastIndex }
    const rawChapters = d.chapters?.chapters || [];
    const chapters = rawChapters
      .map((ch) => ({
        title    : ch.label ? `Chapter ${ch.number} - ${ch.label}` : `Chapter ${ch.number}`,
        slug     : String(ch.number),
        number   : ch.number,
        endpoint : `/api/sources/${this.name}/chapter/${cleanSlug}/${ch.number}`,
        date     : this._formatDate(ch.createdAt),
      }))
      .sort((a, b) => b.number - a.number); // newest first

    const hasMoreChapters = d.chapters?.hasMore || false;

    return {
      source       : this.name,
      title        : d.title,
      altTitle     : Array.isArray(d.altTitle) ? d.altTitle.join('; ') : (meta.alternateTitles || null),
      cover        : d.featuredImage || null,
      synopsis     : d.description ? d.description.replace(/<[^>]+>/g, '').trim() : null,
      status       : this._parseStatus(d.status),
      type         : this._parseType(d.type),
      author       : Array.isArray(d.author) ? d.author.map(a => a.name).filter(Boolean).join(', ') : (meta.author || null),
      artist       : Array.isArray(d.artist) ? d.artist.map(a => a.name).filter(Boolean).join(', ') : (meta.artist || null),
      rating       : meta.score ?? null,
      views        : meta.views ?? null,
      isAdult      : d.isAdult || false,
      genres       : (meta.genre || []).map((g) => g.name),
      totalChapters: d.chaptersCount || chapters.length,
      hasMoreChapters,
      chapters,
    };
  }

  async getPages(slug, chapter) {
    const mangaSlug = String(slug || '').trim().split('/')[0];
    const chNum     = String(chapter || '').replace(/^chapter-/i, '').trim();
    if (!mangaSlug || !chNum) throw createBadRequest("Parameter 'slug' dan 'chapter' wajib diisi", 'INVALID_PARAMETER');
    if (isNaN(parseFloat(chNum))) throw createBadRequest(`Chapter '${chNum}' harus berupa angka`, 'INVALID_PARAMETER');

    let json;
    try {
      json = await getJson(
        `${API}/chapter/${chNum}?mangaSlug=${encodeURIComponent(mangaSlug)}`,
        { headers: this._headers }
      );
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Chapter ${chNum} tidak ditemukan untuk '${mangaSlug}'`, 'NOT_FOUND');
      throw err;
    }

    const d      = json?.data || json;
    const medias = d.medias || [];
    if (!medias.length) throw createBadGateway('Tidak ada gambar untuk chapter ini', 'UPSTREAM_ERROR');

    const pages = medias
      .sort((a, b) => a.pageNumber - b.pageNumber)
      .map((m) => ({
        page     : m.pageNumber,
        url      : m.filePath,
        directUrl: m.filePath,
        proxyUrl : `/api/proxy/image?url=${encodeURIComponent(m.filePath)}&referer=${encodeURIComponent(`${BASE}/`)}`,
      }));

    return {
      source    : this.name,
      title     : d.title || `${mangaSlug} Chapter ${chNum}`,
      chapter   : chNum,
      prev      : d.prevChapter?.number ? String(d.prevChapter.number) : null,
      next      : d.nextChapter?.number ? String(d.nextChapter.number) : null,
      totalPages: pages.length,
      pages,
    };
  }
}

module.exports = HatsuSource;
