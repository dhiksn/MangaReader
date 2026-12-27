const crypto = require('crypto');
const cheerio = require('cheerio');
const BaseSource = require('../BaseSource');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');
const { formatPagination } = require('../../utils/responseHelper');
const { formatRelativeTime } = require('../../utils/date');

const CURATED_GENRES = [
  { slug: 'action', name: 'Action' },
  { slug: 'adventure', name: 'Adventure' },
  { slug: 'alchemy', name: 'Alchemy' },
  { slug: 'animals', name: 'Animals' },
  { slug: 'body-swap', name: 'Body Swap' },
  { slug: 'comedy', name: 'Comedy' },
  { slug: 'crime', name: 'Crime' },
  { slug: 'cultivation', name: 'Cultivation' },
  { slug: 'cyberpunk', name: 'Cyberpunk' },
  { slug: 'delinquents', name: 'Delinquents' },
  { slug: 'demons', name: 'Demons' },
  { slug: 'detective', name: 'Detective' },
  { slug: 'drama', name: 'Drama' },
  { slug: 'dungeon', name: 'Dungeon' },
  { slug: 'family', name: 'Family' },
  { slug: 'fantasy', name: 'Fantasy' },
  { slug: 'cooking', name: 'Food & Cooking' },
  { slug: 'gaming', name: 'Gaming' },
  { slug: 'historical', name: 'Historical' },
  { slug: 'horror', name: 'Horror' },
  { slug: 'isekai', name: 'Isekai' },
  { slug: 'josei', name: 'Josei' },
  { slug: 'magic', name: 'Magic' },
  { slug: 'martial-arts', name: 'Martial Arts' },
  { slug: 'mecha', name: 'Mecha' },
  { slug: 'medical', name: 'Medical' },
  { slug: 'military', name: 'Military' },
  { slug: 'music', name: 'Music' },
  { slug: 'mystery', name: 'Mystery' },
  { slug: 'mythology', name: 'Mythology' },
  { slug: 'post-apocalyptic', name: 'Post-Apocalyptic' },
  { slug: 'psychological', name: 'Psychological' },
  { slug: 'reincarnation', name: 'Reincarnation' },
  { slug: 'romance', name: 'Romance' },
  { slug: 'school-life', name: 'School Life' },
  { slug: 'sci-fi', name: 'Sci-Fi' },
  { slug: 'seinen', name: 'Seinen' },
  { slug: 'shoujo', name: 'Shoujo' },
  { slug: 'shounen', name: 'Shounen' },
  { slug: 'slice-of-life', name: 'Slice of Life' },
  { slug: 'space', name: 'Space' },
  { slug: 'sports', name: 'Sports' },
  { slug: 'steampunk', name: 'Steampunk' },
  { slug: 'superhero', name: 'Superhero' },
  { slug: 'supernatural', name: 'Supernatural' },
  { slug: 'survival', name: 'Survival' },
  { slug: 'system', name: 'System' },
  { slug: 'thriller', name: 'Thriller' },
  { slug: 'time-travel', name: 'Time Travel' },
  { slug: 'tragedy', name: 'Tragedy' },
  { slug: 'vampires', name: 'Vampires' },
];

class CosmicScansSource extends BaseSource {
  constructor() {
    super('cosmicscans', 'CosmicScans');
    this.baseUrl   = 'https://05.cosmicscans.to';
    this.apiBase   = 'https://cdncid.csmcscns.id/v1';
    this.icon      = 'https://raw.githubusercontent.com/keiyoushi/extensions-source/main/src/id/cosmicscansid/res/mipmap-xxxhdpi/ic_launcher.png';
    this.pageSize  = 24;
    this._cursors  = new Map();
  }

  getSupportedSorts() {
    return [
      { id: 'update',  name: 'Terbaru' },
      { id: 'popular', name: 'Populer' },
      { id: 'added',   name: 'Diperbarui' },
      { id: 'az',      name: 'A-Z' },
      { id: 'za',      name: 'Z-A' },
    ];
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  _headers() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'application/json',
      Origin: this.baseUrl,
      Referer: `${this.baseUrl}/`,
    };
  }

  _resolveSort(raw) {
    const map = {
      update:  'update',
      latest:  'update',
      popular: 'popular',
      popularity: 'popular',
      added:   'added',
      newest:  'added',
      new:     'added',
      az:      'az',
      title:   'az',
      alphabetical: 'az',
      za:      'za',
    };
    return map[String(raw || '').toLowerCase()] || 'update';
  }

  async _fetchApi(path, fetchOptions = {}) {
    let res;
    try {
      res = await fetch(`${this.apiBase}${path}`, {
        method: fetchOptions.method || 'GET',
        headers: {
          ...this._headers(),
          ...(fetchOptions.headers || {}),
        },
        body: fetchOptions.body,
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
    if (!item || !item.slug) return null;
    const latestCh = item.chapters?.[0];
    const genres = Array.isArray(item.genres)
      ? item.genres
      : (Array.isArray(item.genre) ? item.genre : []);

    return {
      title: item.title || null,
      slug: item.slug,
      cover: item.cover || item.big_cover || null,
      type: item.type ? item.type.toLowerCase() : null,
      status: item.status ? item.status.toLowerCase() : null,
      rating: item.rating ? parseFloat(item.rating) : null,
      badge: item.badge || null,
      genres,
      latestChapter: latestCh ? `Chapter ${latestCh.chapterNum}` : null,
      updatedAt: latestCh?.time ? formatRelativeTime(latestCh.time) : null,
    };
  }

  async _fetchList({ order_by = 'update', page = 1, limit = this.pageSize, genresSlug = [] } = {}) {
    const searchParams = new URLSearchParams();
    for (const gs of genresSlug) {
      if (gs) searchParams.append('genres_slug', gs);
    }
    searchParams.set('order_by', order_by);
    searchParams.set('limit', String(limit));

    if (genresSlug.length > 0) {
      searchParams.set('page', String(page));
    } else if (page > 1) {
      const cursorKey = `${order_by}:${page}`;
      const cachedCursor = this._cursors.get(cursorKey);
      if (cachedCursor) {
        searchParams.set('after', cachedCursor);
      } else {
        searchParams.set('page', String(page));
      }
    }

    const json = await this._fetchApi(`/manga/filter?${searchParams.toString()}`);
    const data = (json.data || []).map((i) => this._mapItem(i)).filter(Boolean);
    const cursor = json.cursor || {};
    const hasNextPage = Boolean(cursor.hasNext);
    if (cursor.nextCursor && genresSlug.length === 0) {
      this._cursors.set(`${order_by}:${page + 1}`, cursor.nextCursor);
    }

    return { data, totalPages: null, hasNextPage };
  }

  _resolveGenreSlugs(rawGenre) {
    return String(rawGenre || '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)
      .map((key) => {
        const lower = key.toLowerCase();
        const found = CURATED_GENRES.find(
          (g) => g.slug === lower || g.name.toLowerCase() === lower
        );
        return found ? found.slug : lower.replace(/\s+/g, '-');
      });
  }

  /**
   * Fetch filtered items client-side because /manga/filter ignores type/status params.
   */
  async _fetchFilteredList({ orderBy = 'update', page = 1, genresSlug = [], predicate }) {
    const collected = [];
    let currentApiPage = 1;
    const targetStart = (page - 1) * this.pageSize;
    const targetEnd = targetStart + this.pageSize;
    let cursor = null;
    let hasMoreUpstream = true;
    const MAX_REQUESTS = 8;
    let requests = 0;

    while (collected.length < targetEnd && hasMoreUpstream && requests < MAX_REQUESTS) {
      const sp = new URLSearchParams();
      for (const gs of genresSlug) {
        if (gs) sp.append('genres_slug', gs);
      }
      sp.set('order_by', orderBy);
      sp.set('limit', String(this.pageSize));
      if (cursor && genresSlug.length === 0) sp.set('after', cursor);
      else sp.set('page', String(currentApiPage));

      const json = await this._fetchApi(`/manga/filter?${sp.toString()}`);
      const items = (json.data || []).map((i) => this._mapItem(i)).filter(Boolean);
      for (const item of items) {
        if (predicate(item)) collected.push(item);
      }

      cursor = json.cursor?.nextCursor || null;
      hasMoreUpstream = Boolean(json.cursor?.hasNext && (genresSlug.length > 0 || cursor));
      currentApiPage++;
      requests++;
    }

    const data = collected.slice(targetStart, targetEnd);
    const hasNextPage = collected.length > targetEnd || (hasMoreUpstream && data.length > 0);
    return { data, totalPages: null, hasNextPage };
  }

  _xorBytes(buf, key) {
    const out = Buffer.allocUnsafe(buf.length);
    for (let i = 0; i < buf.length; i++) {
      out[i] = buf[i] ^ key[i % key.length];
    }
    return out;
  }

  _toBase64Url(buf) {
    return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // ─── Endpoints ───────────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'update', page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return {
      source: this.name,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'popular', page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return {
      source: this.name,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
  }

  async getNewest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'added', page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return {
      source: this.name,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'az', page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return {
      source: this.name,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
  }

  async getZa(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: 'za', page: pageNum });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return {
      source: this.name,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    if (options.search || options.q || options.query) {
      return this.search(options.search || options.q || options.query, pageNum);
    }
    const orderBy = this._resolveSort(options.sort || options.order || 'update');
    const genresSlug = options.genre ? this._resolveGenreSlugs(options.genre) : [];

    if (options.type || options.status) {
      const wantedType = options.type ? String(options.type).trim().toLowerCase() : null;
      const wantedStatus = options.status ? String(options.status).trim().toLowerCase() : null;

      const { data, totalPages, hasNextPage } = await this._fetchFilteredList({
        orderBy,
        page: pageNum,
        genresSlug,
        predicate: (item) => {
          if (wantedType && item.type !== wantedType) return false;
          if (wantedStatus && item.status !== wantedStatus) return false;
          return true;
        },
      });
      if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
      return {
        source: this.name,
        page: pageNum,
        maxPage: totalPages,
        hasNextPage,
        data,
        pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
      };
    }

    const { data, totalPages, hasNextPage } = await this._fetchList({ order_by: orderBy, page: pageNum, genresSlug });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan`, 'NOT_FOUND');
    return {
      source: this.name,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
  }

  async search(query, page = 1) {
    const rawQuery = String(query || '').trim();
    if (!rawQuery) throw createBadRequest('Parameter query wajib diisi', 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    if (pageNum > 1) {
      throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk '${rawQuery}'`, 'NOT_FOUND');
    }

    const qs = new URLSearchParams({ limit: this.pageSize, q: rawQuery }).toString();
    const json = await this._fetchApi(`/manga/search?${qs}`);
    const data = (json.data || []).map((i) => this._mapItem(i)).filter(Boolean);

    return {
      source: this.name,
      query: rawQuery,
      page: pageNum,
      maxPage: 1,
      hasNextPage: false,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: 1, hasNextPage: false }),
    };
  }

  async getGenres() {
    return CURATED_GENRES.map((g) => ({
      name: g.name,
      slug: g.slug,
    }));
  }

  async getByGenre(genre, page = 1, options = {}) {
    const cleanGenre = String(genre || '').trim();
    if (!cleanGenre) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const orderBy = this._resolveSort(options.sort || 'update');
    const genresSlug = this._resolveGenreSlugs(cleanGenre);

    const { data, totalPages, hasNextPage } = await this._fetchList({
      order_by: orderBy,
      page: pageNum,
      genresSlug,
    });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk genre '${cleanGenre}'`, 'NOT_FOUND');
    return {
      source: this.name,
      genre: cleanGenre,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
  }

  async getByType(type, page = 1, options = {}) {
    const cleanType = String(type || '').trim().toLowerCase();
    if (!cleanType) throw createBadRequest("Parameter 'type' wajib diisi", 'INVALID_PARAMETER');
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const orderBy = this._resolveSort(options.sort || 'update');

    const { data, totalPages, hasNextPage } = await this._fetchFilteredList({
      orderBy,
      page: pageNum,
      predicate: (item) => item.type === cleanType,
    });
    if (pageNum > 1 && data.length === 0) throw createNotFound(`Halaman ${pageNum} tidak ditemukan untuk tipe '${cleanType}'`, 'NOT_FOUND');
    return {
      source: this.name,
      type: cleanType,
      page: pageNum,
      maxPage: totalPages,
      hasNextPage,
      data,
      pagination: formatPagination({ page: pageNum, maxPage: totalPages, hasNextPage }),
    };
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
        this._fetchApi(`/manga/mangaDetail/${encodeURIComponent(cleanSlug)}`),
        this._fetchApi(`/manga/related/${encodeURIComponent(cleanSlug)}?limit=10`).catch(() => ({ data: [] })),
      ]);
    } catch (err) {
      if (err.statusCode === 404 || err.message?.includes('tidak ditemukan')) {
        throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di CosmicScans`, 'NOT_FOUND');
      }
      throw err;
    }

    const d = detail.data;
    if (!d || !d.title) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di CosmicScans`, 'NOT_FOUND');

    // Chapters — deduplicate by slug & skip external redirects (matches CosmicScans.kt)
    const seenSlugs = new Set();
    const chapters = [];
    for (const ch of (d.chapters || [])) {
      if (!ch.slug || ch.redirect_link != null) continue;
      if (seenSlugs.has(ch.slug)) continue;
      seenSlugs.add(ch.slug);

      const chNum = ch.chapterNum != null ? String(ch.chapterNum) : '';
      const numMatch = chNum.match(/^\s*(\d+(?:\.\d+)?)/);
      chapters.push({
        title: chNum ? `Chapter ${chNum}` : ch.slug,
        slug: ch.slug,
        chapterNumber: numMatch ? parseFloat(numMatch[1]) : 0,
        endpoint: `/api/sources/${this.name}/chapter/${encodeURIComponent(cleanSlug)}/${encodeURIComponent(ch.slug)}`,
        date: ch.time ? formatRelativeTime(ch.time) : null,
      });
    }

    // Related
    const similar = (related.data || []).map((r) => ({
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
      cover: d.cover || d.big_cover || null,
      synopsis: d.sinopsis || null,
      status: d.status ? d.status.toLowerCase() : null,
      type: d.type ? d.type.toLowerCase() : null,
      author: d.author || null,
      artist: d.artist || null,
      year: d.published || null,
      rating: d.rating ? parseFloat(d.rating) : null,
      genres: Array.isArray(d.genre) ? d.genre.map((g) => ({ name: g, slug: g.toLowerCase().replace(/\s+/g, '-') })) : [],
      totalChapters: chapters.length,
      chapters,
      similar,
    };
  }

  async getPages(slug, chapter) {
    const rawSlug = String(slug || '').trim();
    if (!rawSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let chapterSlug;
    const rawChapter = String(chapter || '').trim();
    if (rawSlug.includes('-chapter-') && !rawChapter) {
      chapterSlug = rawSlug;
    } else if (rawChapter) {
      if (rawChapter.startsWith(`${rawSlug}-`) || rawChapter.includes('-chapter-')) {
        chapterSlug = rawChapter;
      } else {
        const chNum = rawChapter.replace(/^chapter-?/i, '').trim();
        if (!chNum) throw createBadRequest("Parameter 'chapter' wajib diisi", 'INVALID_PARAMETER');
        chapterSlug = rawSlug.includes('-chapter-') ? rawSlug : `${rawSlug}-chapter-${chNum}`;
      }
    } else {
      chapterSlug = rawSlug;
    }

    let rpData;
    try {
      const rp = await this._fetchApi(`/manga/readingPage/${encodeURIComponent(chapterSlug)}`);
      rpData = rp.data;
    } catch (err) {
      // Fallback: if constructed chapterSlug 404'd and we have (mangaSlug, chapter), resolve exact slug via getDetails
      if (err.statusCode === 404 && chapter && !rawSlug.includes('-chapter-')) {
        const cleanCh = String(chapter).replace(/^chapter-?/i, '').trim();
        const details = await this.getDetails(rawSlug);
        const target = details.chapters.find((ch) => {
          if (ch.slug === chapterSlug) return true;
          if (String(ch.chapterNumber) === cleanCh) return true;
          const m = ch.title.match(/Chapter\s+([0-9.]+)/i);
          return m && parseFloat(m[1]) === parseFloat(cleanCh);
        });
        if (!target) throw createNotFound(`Chapter '${cleanCh}' tidak ditemukan untuk '${rawSlug}'`, 'NOT_FOUND');
        chapterSlug = target.slug;
        const rp = await this._fetchApi(`/manga/readingPage/${encodeURIComponent(chapterSlug)}`);
        rpData = rp.data;
      } else {
        throw err;
      }
    }

    if (!rpData) throw createNotFound(`Chapter '${chapterSlug}' tidak ditemukan di CosmicScans`, 'NOT_FOUND');
    if (rpData.redirect_link != null) {
      throw createBadGateway('Chapter ini mengarah ke link eksternal dan tidak tersedia di CosmicScans API', 'UPSTREAM_ERROR');
    }

    const fallbackPageCount = rpData.pageCount || (Array.isArray(rpData.chapters) ? rpData.chapters.length : 0);
    let imgUrls = [];

    // 1. Primary: Mint signed /v1/manga/img/r/... URLs via /v1/manga/img/session (ECDH sealed + v1/v2/v3)
    if (rpData.hasPages || fallbackPageCount > 0) {
      try {
        const subtle = crypto.webcrypto.subtle;
        const [ecdhPair, ecdsaPair] = await Promise.all([
          subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
          subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']),
        ]);
        const [rawPub, spkiDev] = await Promise.all([
          subtle.exportKey('raw', ecdhPair.publicKey),
          subtle.exportKey('spki', ecdsaPair.publicKey),
        ]);
        const pub = this._toBase64Url(new Uint8Array(rawPub));
        const dev = this._toBase64Url(new Uint8Array(spkiDev));

        const sess = await this._fetchApi('/manga/img/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ turnstile_token: 'dev-bypass', chapter_slug: chapterSlug, pub, dev }),
        });

        const sessData = sess?.data || {};
        const sessionId = sessData.sessionId;
        let axisKeys = sessData.axisKeys;
        let sealedPageCount = null;

        if (sessData.sealed && sessionId) {
          const fromB64Url = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
          const srvPub = await subtle.importKey('raw', fromB64Url(sessData.sealed.pub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
          const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: srvPub }, ecdhPair.privateKey, 256);
          const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
          const enc = new TextEncoder();
          const aesKey = await subtle.deriveKey(
            { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(sessionId), info: enc.encode('cosmic-img-axis') },
            hkdfKey,
            { name: 'AES-GCM', length: 256 },
            false,
            ['decrypt']
          );
          const plainBuf = await subtle.decrypt(
            { name: 'AES-GCM', iv: fromB64Url(sessData.sealed.iv), additionalData: enc.encode(sessionId) },
            aesKey,
            fromB64Url(sessData.sealed.ct)
          );
          const sBytes = new Uint8Array(plainBuf);
          if (sBytes.length === 64 || sBytes.length === 66) {
            axisKeys = [
              Buffer.from(sBytes.subarray(0, 32)).toString('hex'),
              Buffer.from(sBytes.subarray(32, 64)).toString('hex'),
            ];
            if (sBytes.length === 66) {
              sealedPageCount = (sBytes[64] << 8) | sBytes[65];
            }
          }
        }

        const pageCount = sealedPageCount || fallbackPageCount;
        if (sessionId && Array.isArray(axisKeys) && axisKeys.length >= 2 && pageCount > 0) {
          const key0 = Buffer.from(axisKeys[0], 'hex');
          const key1 = Buffer.from(axisKeys[1], 'hex');
          const v = sessData.v ?? 1;

          // v >= 2: compute trap indices to skip
          let trapIndices = [];
          if (v >= 2 && pageCount >= 3) {
            const trapHmac = crypto.createHmac('sha256', key0).update('trap').digest();
            const count = 1 + (trapHmac[0] % 2);
            const set = new Set();
            for (let k = 0; k < count; k++) {
              set.add(1 + (((trapHmac[1 + 2 * k] << 8) | trapHmac[2 + 2 * k]) % (pageCount - 1)));
            }
            trapIndices = [...set].sort((a, b) => a - b);
          }

          // v === 3: compute shuffle permutation inverse
          let invPerm = null;
          if (v === 3) {
            const stream = [];
            for (let blk = 0; stream.length < 2 * pageCount; blk++) {
              stream.push(...crypto.createHmac('sha256', key0).update(`shuf|${blk}`).digest());
            }
            const perm = Array.from({ length: pageCount }, (_, idx) => idx);
            for (let i = pageCount - 1; i > 0; i--) {
              const j = ((stream[2 * i] << 8) | stream[2 * i + 1]) % (i + 1);
              [perm[i], perm[j]] = [perm[j], perm[i]];
            }
            invPerm = [];
            perm.forEach((p, idx) => { invPerm[p] = idx; });
          }

          const now = Date.now();
          for (let i = 0; i < pageCount; i++) {
            let realIdx = invPerm ? invPerm[i] : i;
            for (const tIdx of trapIndices) {
              if (tIdx <= realIdx) realIdx++;
            }
            const payload = Buffer.from(`${chapterSlug}:${realIdx}:${now}`, 'utf8');
            const masked = this._xorBytes(payload, key1);
            const sig = crypto.createHmac('sha256', key0).update(masked).digest();
            let token = `${sessionId}.${this._toBase64Url(sig)}.${this._toBase64Url(masked)}`;
            if (v === 3) {
              const ecdsaSig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ecdsaPair.privateKey, masked);
              token += `.${this._toBase64Url(new Uint8Array(ecdsaSig))}`;
            }
            imgUrls.push(`${this.apiBase}/manga/img/r/${token}`);
          }
        }
      } catch (err) {
        console.warn('[CosmicScans img/session warning]:', err.message);
      }
    }

    // 2. Fallback: parse HTML <img> tags from rpData.chapters if not trap URLs
    if (imgUrls.length === 0 && Array.isArray(rpData.chapters)) {
      for (const entry of rpData.chapters) {
        if (!entry || typeof entry !== 'string') continue;
        if (entry.includes('/img/trap/')) continue;
        if (entry.startsWith('http')) {
          imgUrls.push(entry.trim());
        } else {
          const $ = cheerio.load(entry);
          const src = $('img').first().attr('src')?.trim();
          if (src && !src.includes('/img/trap/')) imgUrls.push(src);
        }
      }
    }

    if (!imgUrls.length) {
      throw createBadGateway(
        'Tidak ada gambar yang berhasil dimuat dari chapter ini di CosmicScans.',
        'UPSTREAM_ERROR'
      );
    }

    const chNum = rpData.chapterNum || chapterSlug.match(/-chapter-([^/]+)/)?.[1] || '';

    return {
      source: this.name,
      title: chNum ? `Chapter ${chNum}` : chapterSlug,
      totalPages: imgUrls.length,
      pages: imgUrls.map((imgUrl, index) => ({
        page: index + 1,
        url: imgUrl,
        directUrl: imgUrl,
        proxyUrl: `/api/proxy/image?url=${encodeURIComponent(imgUrl)}&referer=${encodeURIComponent(`${this.baseUrl}/`)}`,
      })),
    };
  }
}

module.exports = CosmicScansSource;
