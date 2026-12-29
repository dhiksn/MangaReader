const BaseSource = require('../BaseSource');
const { getJson } = require('../../utils/httpClient');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');
const { formatRelativeTime } = require('../../utils/date');

const BASE    = 'https://komiku.to';
const API     = `${BASE}/api`;
const PER_PAGE = 24;

class KomikuSource extends BaseSource {
  constructor() {
    super('komiku', 'Komiku');
    this.baseUrl = BASE;
    this.icon    = 'https://thumbnail.komiku.to/pub/site/0/01MAKA5PZN2AVXN6883K4DMQ35/w183.webp?w=96';

    this._cachedGenres          = null;
    this._cachedGenresExpiresAt = 0;
  }

  getSupportedSorts() {
    return [
      { id: 'latest',   name: 'Terbaru' },
      { id: 'new',      name: 'Diperbarui' },
      { id: 'popular',  name: 'Populer' },
      { id: 'trending', name: 'Trending' },
      { id: 'az',       name: 'A-Z' },
    ];
  }

  get _headers() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept'    : 'application/json',
      'Referer'   : `${BASE}/`,
    };
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  _parseStatus(raw) {
    const s = (raw?.slug || raw?.name || raw || '').toLowerCase();
    if (s === 'completed') return 'completed';
    if (s === 'hiatus')    return 'hiatus';
    return 'ongoing';
  }

  _parseType(raw) {
    return (raw?.slug || raw?.name || raw || '').toLowerCase() || null;
  }

  _cover(item) {
    const variants = item?.thumbnail?.variants;
    if (variants) {
      // Key dinamis sesuai lebar (w128, w281, w288, dst) — ambil value pertama yang ada
      const first = Object.values(variants).find(Boolean);
      if (first) return first;
    }
    return item?.cover_photo || null;
  }

  _mapListItem(item) {
    return {
      title        : item.title,
      slug         : item.slug,
      cover        : this._cover(item),
      type         : this._parseType(item.type),
      status       : this._parseStatus(item.status),
      rating       : item.stats?.rating_avg ?? null,
      latestChapter: item.latest_chapter?.number ? String(item.latest_chapter.number) : null,
      updatedAt    : this._fmtDate(item.latest_chapter?.published_at || item.updated_at),
      genres       : (item.genres || []).map(g => g.name),
    };
  }

  _fmtDate(iso) {
    if (!iso) return null;
    try { return formatRelativeTime(iso); } catch { return iso.split('T')[0]; }
  }

  _resolveSort(raw) {
    const map = { latest: 'latest', update: 'latest', terbaru: 'latest',
                  new: 'new', newest: 'new', baru: 'new',
                  popular: 'popular', popularity: 'popular', views: 'popular',
                  trending: 'trending', hot: 'trending',
                  title: 'title', az: 'title', alphabetical: 'title' };
    return map[String(raw || '').toLowerCase()] || 'latest';
  }

  async _fetchList(params = {}) {
    const url = new URL(`${API}/comics`);
    url.searchParams.set('page', params.page || 1);
    if (params.sort)   url.searchParams.set('sort',   params.sort);
    if (params.type)   url.searchParams.set('type',   params.type);
    if (params.status) url.searchParams.set('status', params.status);
    if (params.query)  url.searchParams.set('search', params.query);
    if (params.genre) {
      const genres = Array.isArray(params.genre) ? params.genre : [params.genre];
      for (const g of genres) url.searchParams.append('genre', g);
    }

    const json  = await getJson(url.toString(), { headers: this._headers });
    const items = json?.items || [];
    const total = json?.total || 0;
    const page  = parseInt(params.page || 1, 10);
    const maxPage     = total > 0 ? Math.ceil(total / PER_PAGE) : 1;
    const hasNextPage = page < maxPage;

    // Cache genres dari filters kalau belum ada
    if (!this._cachedGenres && json?.filters?.genres?.length) {
      this._cachedGenres = json.filters.genres.map(g => ({
        id: g.id, name: g.name, slug: g.slug,
      })).sort((a, b) => a.name.localeCompare(b.name, 'id'));
      this._cachedGenresExpiresAt = Date.now() + 24 * 60 * 60 * 1000;
    }

    return { data: items.map(m => this._mapListItem(m)), hasNextPage, maxPage, total };
  }

  // ── Public endpoints ──────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sort: 'latest' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sort: 'popular' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getNewest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sort: 'new' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getTrending(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sort: 'trending' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sort: 'title' });
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const searchQuery = options.q || options.query;
    if (searchQuery && String(searchQuery).trim()) {
      return this.search(searchQuery, pageNum);
    }

    const sort    = this._resolveSort(options.sort || options.order || 'latest');
    const params  = { page: pageNum, sort };

    if (options.type)   params.type   = String(options.type).toLowerCase();
    if (options.status) params.status = String(options.status).toLowerCase();
    if (options.genre) {
      const ids = await this._resolveGenreIds(
        Array.isArray(options.genre) ? options.genre : String(options.genre).split(',').map(g => g.trim()).filter(Boolean)
      );
      if (ids.length) params.genre = ids;
    }

    const { data, hasNextPage, maxPage } = await this._fetchList(params);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async search(query, page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const q = String(query || '').trim();
    if (!q) throw createBadRequest("Parameter 'q' wajib diisi", 'INVALID_PARAMETER');
    if (q.length < 2) throw createBadRequest('Ketik minimal 2 karakter', 'INVALID_PARAMETER');

    const url = new URL(`${API}/search`);
    url.searchParams.set('q', q);
    url.searchParams.set('page', pageNum);

    const json = await getJson(url.toString(), { headers: this._headers });
    const items = json?.items || [];
    const total = json?.total || 0;
    const perPage = json?.per_page || PER_PAGE;
    const maxPage = total > 0 ? Math.ceil(total / perPage) : 1;
    const hasNextPage = pageNum < maxPage;

    return {
      source: this.name,
      query: q,
      page: pageNum,
      maxPage,
      hasNextPage,
      data: items.map(m => this._mapListItem(m)),
    };
  }

  async getGenres() {
    if (this._cachedGenres && Date.now() < this._cachedGenresExpiresAt) {
      return this._cachedGenres;
    }
    // Fetch genres dari filters di API list
    await this._fetchList({ page: 1 });
    return this._cachedGenres || [];
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua'];
  }

  async _resolveGenreIds(inputs) {
    const genres = await this.getGenres();
    return inputs.map(input => {
      const clean = String(input).toLowerCase().replace(/\s+/g, '-');
      const found = genres.find(g =>
        g.slug === clean || g.slug === input ||
        g.name.toLowerCase() === input.toLowerCase()
      );
      return found?.slug || input;
    });
  }

  async getByGenre(genre, page = 1, options = {}) {
    const pageNum   = Math.max(1, parseInt(page, 10) || 1);
    const rawGenres = Array.isArray(genre)
      ? genre
      : String(genre || '').split(',').map(g => g.trim()).filter(Boolean);
    if (!rawGenres.length) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');

    const slugs = await this._resolveGenreIds(rawGenres);
    const sort  = this._resolveSort(options.sort || 'latest');
    const { data, hasNextPage, maxPage } = await this._fetchList({
      page: pageNum, sort, genre: slugs,
    });
    return { source: this.name, genre: rawGenres.join(', '), page: pageNum, maxPage, hasNextPage, data };
  }

  async getByType(type, page = 1, options = {}) {
    const pageNum   = Math.max(1, parseInt(page, 10) || 1);
    const cleanType = String(type || '').trim().toLowerCase();
    if (!cleanType) throw createBadRequest("Parameter 'type' wajib diisi", 'INVALID_PARAMETER');
    const sort = this._resolveSort(options.sort || 'latest');
    const { data, hasNextPage, maxPage } = await this._fetchList({ page: pageNum, sort, type: cleanType });
    return { source: this.name, type: cleanType, page: pageNum, maxPage, hasNextPage, data };
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').trim().replace(/^\/+|\/+$/g, '').split('/')[0];
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let json;
    try {
      json = await getJson(`${API}/comics/${cleanSlug}`, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di Komiku`, 'NOT_FOUND');
      throw err;
    }

    const d    = json?.comic || json;
    const meta = d.stats || {};

    // Fetch chapter list (all chapters, up to first page)
    let chapters = [];
    try {
      const chJson = await getJson(`${API}/comics/${cleanSlug}/chapters`, { headers: this._headers });
      const rawChs  = chJson?.chapters || [];
      chapters = rawChs
        .map(ch => ({
          title    : ch.label ? `Chapter ${ch.number} - ${ch.label}` : `Chapter ${ch.number}`,
          slug     : String(ch.number),
          number   : ch.number,
          endpoint : `/api/sources/${this.name}/chapter/${cleanSlug}/${ch.number}`,
          date     : this._fmtDate(ch.published_at),
        }))
        .sort((a, b) => b.number - a.number);
    } catch (_) {}

    // Related comics
    let related = [];
    try {
      const relJson = await getJson(`${API}/comics/${cleanSlug}/related`, { headers: this._headers });
      related = (relJson?.items || []).map(m => this._mapListItem(m));
    } catch (_) {}

    return {
      source       : this.name,
      title        : d.title,
      altTitle     : Array.isArray(d.alt_titles) ? d.alt_titles.join('; ') : (d.alt_titles || null),
      cover        : this._cover(d),
      synopsis     : d.synopsis || d.summary || null,
      status       : this._parseStatus(d.status),
      type         : this._parseType(d.type),
      author       : d.creator?.name || null,
      rating       : meta.rating_avg ?? null,
      views        : meta.views_total ?? null,
      totalChapters: d.stats?.chapter_count || chapters.length,
      genres       : (d.genres || d.terms?.genre || []).map(g => g.name),
      chapters,
      related,
    };
  }

  async getPages(slug, chapter) {
    const mangaSlug = String(slug || '').trim().split('/')[0];
    const chNum     = String(chapter || '').replace(/^chapter-?/i, '').trim();
    if (!mangaSlug || !chNum) throw createBadRequest("Parameter 'slug' dan 'chapter' wajib diisi", 'INVALID_PARAMETER');
    if (isNaN(parseFloat(chNum))) throw createBadRequest(`Chapter '${chNum}' harus berupa angka`, 'INVALID_PARAMETER');

    let json;
    try {
      json = await getJson(
        `${API}/comics/${mangaSlug}/chapters/${chNum}/pages`,
        { headers: this._headers }
      );
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Chapter ${chNum} tidak ditemukan untuk '${mangaSlug}'`, 'NOT_FOUND');
      throw err;
    }

    const pages = (json?.pages || [])
      .sort((a, b) => a.page_number - b.page_number || (a.part || 1) - (b.part || 1))
      .map((p, i) => ({
        page     : i + 1,
        pageNumber: p.page_number,
        part     : p.part || 1,
        url      : p.src,
        directUrl: p.src,
        proxyUrl : `/api/proxy/image?url=${encodeURIComponent(p.src)}&referer=${encodeURIComponent(`${BASE}/`)}`,
      }));

    if (!pages.length) throw createBadGateway('Tidak ada gambar untuk chapter ini', 'UPSTREAM_ERROR');

    return {
      source    : this.name,
      title     : `Chapter ${chNum}`,
      chapter   : chNum,
      totalPages: pages.length,
      pages,
    };
  }
}

module.exports = KomikuSource;
