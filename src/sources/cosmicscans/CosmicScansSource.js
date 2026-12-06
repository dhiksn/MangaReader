const BaseSource = require('../BaseSource');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');
const { formatPagination } = require('../../utils/responseHelper');
const { formatRelativeTime } = require('../../utils/date');

class CosmicScansSource extends BaseSource {
  constructor() {
    super('cosmicscans', 'CosmicScans');
    this.baseUrl   = 'https://04.cosmicscans.to';
    this.apiBase   = 'https://cdncid.csmcscns.id/v1';
    this.icon      = 'https://04.cosmicscans.to/favicon.ico';
    this.pageSize  = 24;
  }

  getSupportedSorts() {
    return [
      { id: 'update',  name: 'Terbaru Update' },
      { id: 'popular', name: 'Populer' },
      { id: 'added',   name: 'Manga Baru' },
      { id: 'az',      name: 'A-Z' },
      { id: 'za',      name: 'Z-A' },
    ];
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  _headers() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Referer': `${this.baseUrl}/`,
    };
  }

  _resolveSort(raw) {
    const map = {
      update:  'update',
      latest:  'update',
      popular: 'popular',
      added:   'added',
      newest:  'added',
      new:     'added',
      az:      'az',
      title:   'az',
      za:      'za',
    };
    return map[String(raw || '').toLowerCase()] || 'update';
  }

  async _fetchApi(path) {
    let res;
    try {
      res = await fetch(`${this.apiBase}${path}`, {
        headers: this._headers(),
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        throw createBadGateway('Waktu tunggu habis saat menghubungi CosmicScans', 'UPSTREAM_TIMEOUT');
      }
      throw createBadGateway(`Gagal terhubung ke CosmicScans: ${err.message}`, 'UPSTREAM_ERROR');
    }

    if (!res.ok) {
      if (res.status === 404) throw createNotFound('Data tidak ditemukan di CosmicScans', 'NOT_FOUND');
      throw createBadGateway(`CosmicScans mengembalikan HTTP ${res.status}`, 'UPSTREAM_ERROR');
    }

    const json = await res.json().catch(() => null);
    if (!json) throw createBadGateway('Gagal memproses JSON dari CosmicScans', 'UPSTREAM_ERROR');
    if (json.success === false) {
      throw createBadGateway(`Error dari CosmicScans: ${json.message || 'unknown'}`, 'UPSTREAM_ERROR');
    }
    return json;
  }

  _mapItem(item) {
    if (!item) return null;
    const latestCh = item.chapters?.[0];
    return {
      title: item.title || null,
      slug: item.slug || null,
      cover: item.cover || null,
      type: item.type ? item.type.toLowerCase() : null,
      status: item.status ? item.status.toLowerCase() : null,
      rating: item.rating ? parseFloat(item.rating) : null,
      badge: item.badge || null,
      genres: Array.isArray(item.genres) ? item.genres : [],
      latestChapter: latestCh ? `Chapter ${latestCh.chapterNum}` : null,
      updatedAt: latestCh?.time ? formatRelativeTime(latestCh.time) : null,
    };
  }

  async _fetchList(params) {
    const qs = new URLSearchParams(params).toString();
    const json = await this._fetchApi(`/manga/filter?${qs}`);
    const data = (json.data || []).map(i => this._mapItem(i)).filter(Boolean);
    const pageInfo = json.page || {};
    const totalPages = pageInfo.total_pages || null;
    const currentPage = pageInfo.current || params.page || 1;
    const hasNextPage = currentPage < totalPages;
    return { data, totalPages, hasNextPage };
  }

  // ─── Endpoints ───────────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'update', limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'popular', limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getNewest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'added', limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'az', limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getZa(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'za', limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const orderBy = this._resolveSort(options.sort || options.order || 'update');
    const params = { order_by: orderBy, limit: this.pageSize, page: pageNum };
    if (options.search) params.search = String(options.search).trim();
    if (options.genre) params.genres = String(options.genre).trim();
    if (options.type) params.type = String(options.type).trim();
    if (options.status) params.status = String(options.status).trim();
    const { data, totalPages, hasNextPage } = await this._fetchList(params);
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return { source: this.name, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async search(query, page = 1) {
    const rawQuery = String(query || '').trim();
    if (!rawQuery) throw createBadRequest('Parameter query wajib diisi', 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ search: rawQuery, limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk '${rawQuery}'`, 'NOT_FOUND');
    return { source: this.name, query: rawQuery, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getByGenre(genre, page = 1, options = {}) {
    const cleanGenre = String(genre || '').trim();
    if (!cleanGenre) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const orderBy = this._resolveSort(options.sort || 'update');
    const { data, totalPages, hasNextPage } = await this._fetchList({ genres: cleanGenre, order_by: orderBy, limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk genre '${cleanGenre}'`, 'NOT_FOUND');
    return { source: this.name, genre: cleanGenre, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getByType(type, page = 1, options = {}) {
    const cleanType = String(type || '').trim().toLowerCase();
    if (!cleanType) throw createBadRequest("Parameter 'type' wajib diisi", 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const orderBy = this._resolveSort(options.sort || 'update');
    const { data, totalPages, hasNextPage } = await this._fetchList({ type: cleanType, order_by: orderBy, limit: this.pageSize, page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk tipe '${cleanType}'`, 'NOT_FOUND');
    return { source: this.name, type: cleanType, page: pageNum, maxPage: totalPages, hasNextPage, data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }) };
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua'];
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').split('/')[0];
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let detail, related;
    try {
      [detail, related] = await Promise.all([
        this._fetchApi(`/manga/mangaDetail/${cleanSlug}`),
        this._fetchApi(`/manga/related/${cleanSlug}?limit=10`).catch(() => ({ data: [] })),
      ]);
    } catch (err) {
      if (err.statusCode === 404 || err.message?.includes('tidak ditemukan')) {
        throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di CosmicScans`, 'NOT_FOUND');
      }
      throw err;
    }

    const d = detail.data;
    if (!d || !d.title) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di CosmicScans`, 'NOT_FOUND');

    // Chapters — sorted descending (latest first)
    const chapters = (d.chapters || []).map(ch => {
      const chNum = ch.chapterNum;
      return {
        title: `Chapter ${chNum}`,
        slug: ch.slug,
        chapterNumber: parseFloat(chNum),
        endpoint: `/api/sources/${this.name}/chapter/${encodeURIComponent(ch.slug)}`,
        date: ch.time ? formatRelativeTime(ch.time) : null,
      };
    });

    // Related
    const similar = (related.data || []).map(r => ({
      title: r.title,
      slug: r.slug,
      cover: r.cover || null,
      type: r.type ? r.type.toLowerCase() : null,
      rating: r.rating ? parseFloat(r.rating) : null,
    }));

    return {
      source: this.name,
      title: d.title,
      altTitle: Array.isArray(d.alt_titles) && d.alt_titles.length ? d.alt_titles.join(' | ') : null,
      cover: d.cover || null,
      synopsis: d.sinopsis || null,
      status: d.status ? d.status.toLowerCase() : null,
      type: d.type ? d.type.toLowerCase() : null,
      author: d.author || null,
      artist: d.artist || null,
      year: d.published || null,
      rating: d.rating ? parseFloat(d.rating) : null,
      genres: Array.isArray(d.genre) ? d.genre.map(g => ({ name: g, slug: g.toLowerCase().replace(/\s+/g, '-') })) : [],
      totalChapters: chapters.length,
      chapters,
      similar,
    };
  }

  async getPages(slug, chapter) {
    const rawSlug = String(slug || '').trim();
    if (!rawSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    // chapterSlug can be full slug or manga-slug + chapter number
    let chapterSlug;
    if (rawSlug.includes('-chapter-')) {
      chapterSlug = rawSlug;
    } else {
      const chNum = String(chapter || '').replace(/^chapter-?/i, '').trim();
      if (!chNum) throw createBadRequest("Parameter 'chapter' wajib diisi", 'INVALID_PARAMETER');
      chapterSlug = `${rawSlug}-chapter-${chNum}`;
    }

    const json = await this._fetchApi(`/manga/readingPage/${chapterSlug}`).catch(err => {
      if (err.statusCode === 404) throw createNotFound(`Chapter '${chapterSlug}' tidak ditemukan di CosmicScans`, 'NOT_FOUND');
      throw err;
    });

    const data = json.data;
    if (!data) throw createBadGateway('Data chapter tidak valid dari CosmicScans', 'UPSTREAM_ERROR');

    // chapters field contains trap URLs — these ARE the actual image URLs served as JPEG
    const trapUrls = data.chapters || [];
    if (!trapUrls.length) throw createBadGateway('Tidak ada gambar untuk chapter ini di CosmicScans', 'UPSTREAM_ERROR');

    const title = data.chapterTitle
      ? `Chapter ${data.chapterNum} - ${data.chapterTitle}`
      : `Chapter ${data.chapterNum}`;

    return {
      source: this.name,
      title,
      totalPages: trapUrls.length,
      pages: trapUrls.map((imgUrl, index) => ({
        page: index + 1,
        url: imgUrl,
        directUrl: imgUrl,
        proxyUrl: `/api/proxy/image?url=${encodeURIComponent(imgUrl)}&referer=${encodeURIComponent(`${this.baseUrl}/`)}`,
      })),
    };
  }
}

module.exports = CosmicScansSource;
