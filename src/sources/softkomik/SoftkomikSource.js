const crypto = require('crypto');
const BaseSource = require('../BaseSource');
const { getHtml, getJson, fetchWithHeaders } = require('../../utils/httpClient');
const { decryptCryptoJS } = require('../../utils/crypto');
const { formatRelativeTime } = require('../../utils/date');
const { formatPagination } = require('../../utils/responseHelper');
const { createNotFound, createBadGateway } = require('../../utils/errors');

class SoftkomikSource extends BaseSource {
  constructor() {
    super('softkomik', 'Softkomik');
    this.domain = 'softkomik.app';
    this.baseUrl = `https://${this.domain}`;
    this.icon = 'https://softkomik.app/icon-192.png';
    this.coverUrl = 'https://cover.softdevices.my.id/softkomik-cover';
    this.cdnUrl = 'https://image.komik.im/softkomik';
    this.cdnServers = {
      cdn1: 'https://image.komik.im/softkomik',
      cdn2: 'https://psy1.komik.im',
      cdn3: 'https://image.komik.im/softkomik',
    };
    this.encryptionKey = '3fb17a22f90642404340eb23cad5b4c221734d95c22b8de084fb1cf6b72d2409';
    this.imageToken = 'T4Kmwztku';

    // Session cache for authenticated requests
    this._authCookies = null;
    this._authExpiresAt = 0;

    // Genres cache
    this._cachedGenres = null;
    this._cachedGenresExpiresAt = 0;

    // Recommendations cache
    this._cachedRecommendations = null;
    this._cachedRecommendationsExpiresAt = 0;

    // Chapter mapping cache for unpadded to padded chapter resolution
    this._chapterCache = new Map();
  }

  /**
   * Helper to extract and parse Next.js __NEXT_DATA__ JSON from HTML.
   */
  _extractNextData(html) {
    const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]+?)<\/script>/);
    if (!match) {
      throw new Error('Failed to find __NEXT_DATA__ in page HTML');
    }
    try {
      return JSON.parse(match[1]);
    } catch (err) {
      throw new Error(`Failed to parse __NEXT_DATA__ JSON: ${err.message}`);
    }
  }

  /**
   * Helper to decrypt _stk payload if present in pageProps.
   * Supports the new AES-256-GCM format (SHA-256 key, 12-byte IV, 16-byte tag)
   * as well as the legacy CryptoJS AES Salted__ format.
   */
  _decryptPayload(stk) {
    if (!stk) return null;
    try {
      const buf = Buffer.from(stk, 'base64');
      // New format: AES-256-GCM (does not start with "Salted__")
      if (buf.subarray(0, 8).toString('utf8') !== 'Salted__' && buf.length >= 29) {
        const key = crypto.createHash('sha256').update(this.encryptionKey, 'utf8').digest();
        const iv = buf.subarray(0, 12);
        const tag = buf.subarray(buf.length - 16);
        const ciphertext = buf.subarray(12, buf.length - 16);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const decryptedStr = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        return JSON.parse(decryptedStr);
      }
      const decryptedStr = decryptCryptoJS(stk, this.encryptionKey);
      return JSON.parse(decryptedStr);
    } catch (err) {
      console.error('[Softkomik] Decryption error:', err.message);
      return null;
    }
  }

  /**
   * Auto-extract the rotated AES-GCM key from the page's Next.js JS chunk.
   */
  async _refreshEncryptionKey(html) {
    const jsChunks = [...new Set(html.match(/\/_next\/static\/chunks\/pages\/[^"'\s]+\.js/g) || [])];
    const targetChunks = jsChunks.filter((c) => /title_slug|chapter/i.test(c));
    const orderedChunks = targetChunks.length ? targetChunks : jsChunks;

    for (const chunk of orderedChunks) {
      try {
        const js = await getHtml(`${this.baseUrl}${chunk}`, {
          headers: { Referer: `${this.baseUrl}/` },
        });
        const m = js.match(/AES-GCM[\s\S]{0,250}?"([0-9a-f]{64})"/i)
               || js.match(/crypto\.subtle\.digest\("SHA-256"[\s\S]{0,400}?"([0-9a-f]{64})"/i);
        if (m && m[1]) {
          this.encryptionKey = m[1];
          console.log('[Softkomik] Auto-updated encryption key from', chunk);
          return m[1];
        }
      } catch (_) {}
    }
    return null;
  }

  /**
   * Decrypt _stk payload, automatically refreshing the key from JS chunks on failure.
   */
  async _decryptPayloadWithRefresh(stk, html) {
    if (!stk) return null;
    const firstTry = this._decryptPayload(stk);
    if (firstTry) return firstTry;

    const refreshedKey = await this._refreshEncryptionKey(html);
    if (!refreshedKey) return null;
    return this._decryptPayload(stk);
  }

  /**
   * Authenticate with Softkomik using credentials from .env
   */
  async login() {
    const email = process.env.SOFTKOMIK_EMAIL;
    const password = process.env.SOFTKOMIK_PASSWORD;

    if (!email || !password) {
      throw new Error(
        'Untuk mengakses kategori NSFW, harap atur SOFTKOMIK_EMAIL dan SOFTKOMIK_PASSWORD di file .env'
      );
    }

    try {
      const res = await fetch(`${this.baseUrl}/api/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Referer: `${this.baseUrl}/akun/login`,
          Origin: this.baseUrl,
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({ email, password }),
      });

      const bodyText = await res.text();
      let json = {};
      try {
        json = JSON.parse(bodyText);
      } catch (_) {}

      if (!res.ok || json.code) {
        throw new Error(json.message || `Login gagal dengan status HTTP ${res.status}`);
      }

      // Extract set-cookie headers
      const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      const parsedCookies = setCookies.map((c) => c.split(';')[0].trim());

      // Ensure showAdultContent=true cookie is present
      parsedCookies.push('showAdultContent=true');

      this._authCookies = parsedCookies.join('; ');
      this._authExpiresAt = Date.now() + 12 * 60 * 60 * 1000; // cache for 12 hours
      console.log('[Softkomik] Login berhasil sebagai:', email);
      return this._authCookies;
    } catch (err) {
      console.error('[Softkomik Login Error]:', err.message);
      throw err;
    }
  }

  /**
   * Ensure active authentication cookies exist if required.
   */
  async _ensureAuthenticated() {
    if (!this._authCookies || Date.now() > this._authExpiresAt) {
      await this.login();
    }
    return this._authCookies;
  }

  /**
   * Get latest updated comics from https://softkomik.app/komik/update
   * Supports categories: 'all', 'normal', 'sensitive', 'nsfw'
   * When 'all' is selected (default), it merges and sorts items by newest update (updatedAt descending).
   */
  async getLatest(page = 1, category = 'all') {
    const pageNum = parseInt(page, 10) || 1;
    const cleanCategory = String(category || 'all').toLowerCase().replace(/\s+/g, '+');

    if (!['all', 'normal', 'sensitive', 'nsfw', 'sensitive+nsfw'].includes(cleanCategory)) {
      throw new Error(`Kategori '${category}' tidak valid. Pilihan yang tersedia: 'all', 'normal', 'sensitive', 'nsfw', 'sensitive+nsfw'`);
    }

    if (cleanCategory === 'all') {
      const fetchTasks = [
        this._fetchLatestCategory(pageNum, 'normal'),
        this._fetchLatestCategory(pageNum, 'sensitive'),
      ];

      // If credentials exist, also include nsfw
      if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
        fetchTasks.push(
          this._fetchLatestCategory(pageNum, 'nsfw').catch((err) => {
            console.warn('[Softkomik] NSFW fetch skipped or failed in category=all:', err.message);
            return { data: [], maxPage: 1 };
          })
        );
      }

      const results = await Promise.all(fetchTasks);
      const combined = [];
      const seenSlugs = new Set();
      let maxPage = 1;

      for (const res of results) {
        if (res.maxPage && res.maxPage > maxPage) maxPage = res.maxPage;
        for (const item of (res.data || [])) {
          if (!seenSlugs.has(item.slug)) {
            seenSlugs.add(item.slug);
            combined.push(item);
          }
        }
      }

      if (pageNum > 1 && (pageNum > maxPage || combined.length === 0)) {
        throw createNotFound(
          `Halaman ${pageNum} tidak ditemukan (maksimal halaman ${maxPage})`,
          'NOT_FOUND'
        );
      }

      // Sort by newest update at the top using raw timestamp
      combined.sort((a, b) => {
        const timeA = a._rawUpdatedAt ? new Date(a._rawUpdatedAt).getTime() : 0;
        const timeB = b._rawUpdatedAt ? new Date(b._rawUpdatedAt).getTime() : 0;
        return timeB - timeA;
      });

      // Format updatedAt into clean relative time (e.g. '2 jam yang lalu')
      combined.forEach((item) => {
        item.updatedAt = formatRelativeTime(item._rawUpdatedAt);
        delete item._rawUpdatedAt;
      });

      return {
        source: this.name,
        category: 'all',
        data: combined,
        pagination: formatPagination({
          page: pageNum,
          maxPage,
          hasNextPage: pageNum < maxPage,
        }),
        maxPage,
        page: pageNum,
        hasNextPage: pageNum < maxPage,
      };
    }

    // sensitive+nsfw: gabungkan sensitive dan nsfw (requires credentials)
    if (cleanCategory === 'sensitive+nsfw') {
      const fetchTasks = [
        this._fetchLatestCategory(pageNum, 'sensitive'),
      ];

      if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
        fetchTasks.push(
          this._fetchLatestCategory(pageNum, 'nsfw').catch((err) => {
            console.warn('[Softkomik] NSFW fetch skipped or failed in category=sensitive+nsfw:', err.message);
            return { data: [], maxPage: 1 };
          })
        );
      }

      const results = await Promise.all(fetchTasks);
      const combined = [];
      const seenSlugs = new Set();
      let maxPage = 1;

      for (const res of results) {
        if (res.maxPage && res.maxPage > maxPage) maxPage = res.maxPage;
        for (const item of (res.data || [])) {
          if (!seenSlugs.has(item.slug)) {
            seenSlugs.add(item.slug);
            combined.push(item);
          }
        }
      }

      if (pageNum > 1 && (pageNum > maxPage || combined.length === 0)) {
        throw createNotFound(
          `Halaman ${pageNum} tidak ditemukan (maksimal halaman ${maxPage})`,
          'NOT_FOUND'
        );
      }

      combined.sort((a, b) => {
        const timeA = a._rawUpdatedAt ? new Date(a._rawUpdatedAt).getTime() : 0;
        const timeB = b._rawUpdatedAt ? new Date(b._rawUpdatedAt).getTime() : 0;
        return timeB - timeA;
      });

      combined.forEach((item) => {
        item.updatedAt = formatRelativeTime(item._rawUpdatedAt);
        delete item._rawUpdatedAt;
      });

      return {
        source: this.name,
        category: 'sensitive+nsfw',
        data: combined,
        pagination: formatPagination({
          page: pageNum,
          maxPage,
          hasNextPage: pageNum < maxPage,
        }),
        maxPage,
        page: pageNum,
        hasNextPage: pageNum < maxPage,
      };
    }

    const singleResult = await this._fetchLatestCategory(pageNum, cleanCategory);
    singleResult.data.forEach((item) => {
      item.updatedAt = formatRelativeTime(item._rawUpdatedAt);
      delete item._rawUpdatedAt;
    });
    return singleResult;
  }

  /**
   * Fetch single category from /komik/update
   * @private
   */
  async _fetchLatestCategory(pageNum, cleanCategory) {
    const headers = {
      Referer: `${this.baseUrl}/komik/update`,
    };

    // If requesting NSFW, authenticate first and attach cookies
    if (cleanCategory === 'nsfw') {
      const cookies = await this._ensureAuthenticated();
      headers['Cookie'] = cookies;
    } else if (this._authCookies) {
      headers['Cookie'] = this._authCookies;
    }

    const url =
      cleanCategory === 'normal'
        ? `${this.baseUrl}/komik/update?page=${pageNum}`
        : `${this.baseUrl}/komik/update?category=${cleanCategory}&page=${pageNum}`;

    const html = await getHtml(url, { headers });
    const nextData = this._extractNextData(html);
    const pageProps = nextData?.props?.pageProps;
    const initialData = pageProps?.initialData || {};
    const rawList = initialData.data || [];
    const maxPage = initialData.maxPage || 1;

    if (pageNum > 1 && (pageNum > maxPage || rawList.length === 0)) {
      throw createNotFound(
        `Halaman ${pageNum} tidak ditemukan (maksimal halaman ${maxPage})`,
        'NOT_FOUND'
      );
    }

    const data = rawList.map((item) => {
      const slug = item.title_slug || item._id;
      const gambar = (item.gambar || '').replace(/^\//, '');
      return {
        title: item.title,
        slug: slug,
        cover: gambar ? `${this.coverUrl}/${gambar}` : null,
        status: this._normalizeStatus(item.status),
        type: item.type,
        latestChapter: item.latest_chapter || item.latestChapter,
        _rawUpdatedAt: item.updated_at,
        updatedAt: item.updated_at,
        contentRating: item.contentRating || cleanCategory,
      };
    });

    return {
      source: this.name,
      category: cleanCategory,
      data,
      pagination: formatPagination({
        page: pageNum,
        maxPage,
        hasNextPage: pageNum < maxPage,
      }),
      maxPage,
      page: pageNum,
      hasNextPage: pageNum < maxPage,
    };
  }

  /**
   * Normalize raw status strings to standard 'completed' or 'ongoing'
   * @private
   */
  _normalizeStatus(rawStatus) {
    if (!rawStatus) return rawStatus;
    const s = String(rawStatus).toLowerCase();
    if (['tamat', 'completed', 'finished', 'end'].includes(s)) return 'completed';
    if (['ongoing', 'berjalan'].includes(s)) return 'ongoing';
    return rawStatus;
  }

  /**
   * Get filtered list / directory of manga from Softkomik library.
   * @param {number} [page=1] Page number
   * @param {Object} [options={}] Filter options (status, type, genre, sort, category)
   */
  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const resolvedStatus = (() => {
      const s = String(options.status || '').toLowerCase();
      if (['tamat', 'completed', 'finished', 'end'].includes(s)) return 'tamat';
      if (['ongoing', 'berjalan'].includes(s)) return 'ongoing';
      return null;
    })();

    // If purely latest with no status, genre, or type filter, delegate to getLatest
    const isPureLatest =
      (!options.sort || String(options.sort).toLowerCase() === 'latest' || String(options.sort).toLowerCase() === 'terbaru') &&
      !resolvedStatus &&
      !options.genre &&
      !options.type;

    if (isPureLatest) {
      return this.getLatest(pageNum, options.category || 'all');
    }

    const queryParams = [`page=${pageNum}`];
    const sortBy = String(options.sort || '').toLowerCase() === 'popular' ? 'popular' : 'terbaru';
    queryParams.push(`sortBy=${sortBy}`);

    if (resolvedStatus) {
      queryParams.push(`status=${resolvedStatus}`);
    }
    if (options.type) {
      queryParams.push(`type=${encodeURIComponent(String(options.type).toLowerCase())}`);
    }
    if (options.genre) {
      const rawGenres = Array.isArray(options.genre)
        ? options.genre
        : String(options.genre).split(',').map((g) => g.trim()).filter(Boolean);
      for (const g of rawGenres) {
        const resolved = await this._resolveGenreName(g);
        if (resolved) queryParams.push(`genreInclude=${encodeURIComponent(resolved)}`);
      }
    }

    const headers = { Referer: `${this.baseUrl}/` };
    if (this._authCookies) {
      headers['Cookie'] = this._authCookies;
    } else if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        const cookies = await this._ensureAuthenticated();
        if (cookies) headers['Cookie'] = cookies;
      } catch (_) {}
    }

    const url = `${this.baseUrl}/komik/library?${queryParams.join('&')}`;
    const html = await getHtml(url, { headers });
    const nextData = this._extractNextData(html);
    const pageProps = nextData?.props?.pageProps;
    const libData = pageProps?.libData || pageProps?.data || {};
    const rawList = libData.data || [];
    const maxPage = libData.maxPage || 1;

    if (pageNum > 1 && (pageNum > maxPage || rawList.length === 0)) {
      throw createNotFound(
        `Halaman ${pageNum} tidak ditemukan (maksimal halaman ${maxPage})`,
        'NOT_FOUND'
      );
    }

    const data = rawList.map((item) => {
      const slug = item.title_slug || item._id;
      const gambar = (item.gambar || '').replace(/^\//, '');
      return {
        title: item.title,
        slug: slug,
        cover: gambar ? `${this.coverUrl}/${gambar}` : null,
        status: this._normalizeStatus(item.status),
        type: item.type,
        latestChapter: item.latest_chapter || (item.latestChapter ? String(item.latestChapter) : null),
        rating: item.rating ? (typeof item.rating === 'object' ? item.rating.value : item.rating) : null,
        updatedAt: formatRelativeTime(item.updated_at),
        contentRating: item.contentRating || 'normal',
      };
    });

    return {
      source: this.name,
      data,
      pagination: formatPagination({
        page: pageNum,
        maxPage,
        hasNextPage: pageNum < maxPage,
      }),
      maxPage,
      page: pageNum,
      hasNextPage: pageNum < maxPage,
    };
  }

  /**
   * Get popular manga list from library.
   */
  async getPopular(page = 1) {
    return this.getList(page, { sort: 'popular' });
  }

  async search(query, page = 1) {
    const pageNum = parseInt(page, 10) || 1;

    const headers = {
      Referer: `${this.baseUrl}/komik/list`,
    };

    // Attach session cookies if credentials exist so Softkomik includes 18+/uncensored/adult results
    if (this._authCookies) {
      headers['Cookie'] = this._authCookies;
    } else if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        const cookies = await this._ensureAuthenticated();
        if (cookies) headers['Cookie'] = cookies;
      } catch (err) {
        console.warn('[Softkomik] Auth skipped during search, proceeding as guest:', err.message);
      }
    }

    // Use full search list page (https://softkomik.app/komik/list?name=...) which includes full metadata: covers, status, chapters, and server pagination
    const url = `${this.baseUrl}/komik/list?name=${encodeURIComponent(query)}&page=${pageNum}`;
    const html = await getHtml(url, { headers });
    const nextData = this._extractNextData(html);
    const initialData = nextData?.props?.pageProps?.initialData || {};
    let rawList = initialData?.data || [];
    let maxPage = initialData?.maxPage || 1;

    // Fallback to lightweight autocomplete API if nextData was missing
    if (!rawList.length && !nextData) {
      const fallbackUrl = `${this.baseUrl}/api/content/search?name=${encodeURIComponent(query)}`;
      const json = await getJson(fallbackUrl, { headers }).catch(() => null);
      if (json?.data) {
        rawList = json.data;
        maxPage = 1;
      }
    }

    if (pageNum > 1 && (pageNum > maxPage || rawList.length === 0)) {
      throw createNotFound(
        `Halaman ${pageNum} tidak ditemukan untuk pencarian '${query}' (maksimal halaman ${maxPage})`,
        'NOT_FOUND'
      );
    }

    const data = rawList.map((item) => {
      const slug = item.title_slug || item._id;
      const gambar = (item.gambar || '').replace(/^\//, '');
      return {
        title: item.title,
        slug: slug,
        cover: gambar ? `${this.coverUrl}/${gambar}` : null,
        status: this._normalizeStatus(item.status),
        type: item.type || null,
        latestChapter: item.latest_chapter || (item.latestChapter ? String(item.latestChapter) : null),
        updatedAt: formatRelativeTime(item.updated_at),
        contentRating: item.contentRating || 'normal',
        isAdult: item.contentRating === 'adult' || item.contentRating === 'adult_plus',
      };
    });

    return {
      source: this.name,
      query,
      data,
      pagination: formatPagination({
        page: pageNum,
        maxPage,
        hasNextPage: pageNum < maxPage,
      }),
      maxPage,
      page: pageNum,
      hasNextPage: pageNum < maxPage,
    };
  }

  /**
   * Get list of all available genres in Softkomik.
   */
  async getGenres() {
    if (this._cachedGenres && Date.now() < this._cachedGenresExpiresAt) {
      return this._cachedGenres;
    }

    const headers = { Referer: `${this.baseUrl}/` };
    if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        const cookies = await this._ensureAuthenticated();
        if (cookies) headers['Cookie'] = cookies;
      } catch (_) {}
    } else if (this._authCookies) {
      headers['Cookie'] = this._authCookies;
    }

    const html = await getHtml(`${this.baseUrl}/komik/library`, { headers });
    const nextData = this._extractNextData(html);
    const rawGenres = nextData?.props?.pageProps?.genres || [];

    const genres = rawGenres
      .map((g) => {
        const name  = g.label || g.name  || g.value || '';
        const value = g.value || g.label || g.name  || '';
        const slug  = (g.key  || g.slug  || name).toLowerCase().replace(/\s+/g, '-');
        return { name, value, slug, contentRating: g.contentRating || 'normal' };
      })
      .filter((g) => g.name && g.value)
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));

    this._cachedGenres = genres;
    this._cachedGenresExpiresAt = Date.now() + 24 * 60 * 60 * 1000;
    return genres;
  }

  /**
   * Resolve and normalize genre input to match Softkomik's exact case-sensitive genre label.
   * Handles lowercase, uppercase, and kebab-case inputs (e.g. 'ecchi' -> 'Ecchi', 'martial-arts' -> 'Martial Arts').
   * @param {string} inputGenre
   * @returns {Promise<string>}
   */
  async _resolveGenreName(inputGenre) {
    if (!inputGenre || typeof inputGenre !== 'string') return inputGenre;
    const raw = inputGenre.trim();
    const cleanLower = raw.toLowerCase().replace(/[\s\-_()]+/g, '');

    try {
      const genres = await this.getGenres();
      const match = genres.find((g) => {
        const gNameClean = (g.name || '').toLowerCase().replace(/[\s\-_()]+/g, '');
        const gSlugClean = (g.slug || '').toLowerCase().replace(/[\s\-_()]+/g, '');
        return (
          gNameClean === cleanLower ||
          gSlugClean === cleanLower ||
          (g.name && g.name.toLowerCase() === raw.toLowerCase()) ||
          (g.slug && g.slug.toLowerCase() === raw.toLowerCase())
        );
      });
      if (match) {
        return match.value || match.name;
      }    } catch (_) {}

    return raw;
  }

  /**
   * Get comics list filtered by genre(s) from https://softkomik.app/komik/library
   * Supports single genre (string) or multiple genres (comma-separated string or array).
   * Multi-genre uses genreInclude query params: ?genreInclude=Action&genreInclude=Adult
   *
   * @param {string|string[]} genre  Single genre or comma-separated / array of genres
   * @param {number} [page=1]        Page number
   * @param {object} [options={}]    Extra options: sort, status, type, exclude
   */
  async getByGenre(genre, page = 1, options = {}) {
    const pageNum = parseInt(page, 10) || 1;

    // Normalise input → array of raw genre strings
    const rawGenres = Array.isArray(genre)
      ? genre
      : String(genre || '').split(',').map((g) => g.trim()).filter(Boolean);

    if (!rawGenres.length) throw new Error("Parameter 'genre' wajib diisi");

    // Resolve each genre name to Softkomik's exact label
    const resolvedGenres = await Promise.all(rawGenres.map((g) => this._resolveGenreName(g)));



    const headers = { Referer: `${this.baseUrl}/` };
    if (this._authCookies) {
      headers['Cookie'] = this._authCookies;
    } else if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        const cookies = await this._ensureAuthenticated();
        if (cookies) headers['Cookie'] = cookies;
      } catch (_) {}
    }

    // Selalu pakai library endpoint dengan genreInclude (konsisten dengan web app)
    const sortBy = String(options.sort || '').toLowerCase() === 'popular' ? 'popular' : 'newKomik';
    const params = [`page=${pageNum}`, `sortBy=${sortBy}`];
    for (const g of resolvedGenres) params.push(`genreInclude=${encodeURIComponent(g)}`);
    if (options.status) {
      const s = String(options.status).toLowerCase();
      const resolved = ['tamat', 'completed', 'finished', 'end'].includes(s) ? 'tamat' : 'ongoing';
      params.push(`status=${resolved}`);
    }
    if (options.type) params.push(`type=${encodeURIComponent(String(options.type).toLowerCase())}`);
    const url = `${this.baseUrl}/komik/library?${params.join('&')}`;

    const html = await getHtml(url, { headers });
    const nextData = this._extractNextData(html);
    const pageProps = nextData?.props?.pageProps || {};
    const genreData = pageProps.libData || pageProps.data || {};
    const rawList = genreData?.data || [];
    const maxPage = genreData?.maxPage || 1;
    const resolvedGenreLabel = resolvedGenres.length === 1
      ? (pageProps.genre || resolvedGenres[0])
      : resolvedGenres.join(', ');

    if (pageNum > 1 && (pageNum > maxPage || rawList.length === 0)) {
      throw createNotFound(
        `Halaman ${pageNum} tidak ditemukan untuk genre '${rawGenres.join(', ')}' (maksimal halaman ${maxPage})`,
        'NOT_FOUND'
      );
    }

    const data = rawList.map((item) => {
      const slug = item.title_slug || item._id;
      const gambar = (item.gambar || '').replace(/^\//, '');
      return {
        title: item.title,
        slug,
        cover: gambar ? `${this.coverUrl}/${gambar}` : null,
        status: this._normalizeStatus(item.status),
        type: item.type,
        latestChapter: item.latest_chapter || (item.latestChapter ? String(item.latestChapter) : null),
        updatedAt: formatRelativeTime(item.updated_at),
        contentRating: item.contentRating || 'normal',
      };
    });

    return {
      source: this.name,
      genre: resolvedGenreLabel,
      genres: resolvedGenres,
      data,
      pagination: formatPagination({ page: pageNum, maxPage, hasNextPage: pageNum < maxPage }),
      maxPage,
      page: pageNum,
      hasNextPage: pageNum < maxPage,
    };
  }

  /**
   * Get comics list filtered by type from https://softkomik.app/komik/type/:type
   * @param {string} type Manga type ('manga', 'manhwa', 'manhua')
   * @param {number} [page=1] Page number
   */
  async getByType(type, page = 1) {
    const pageNum = parseInt(page, 10) || 1;
    const cleanType = String(type || '').trim().toLowerCase();
    if (!cleanType) {
      throw new Error("Parameter 'type' wajib diisi");
    }

    const headers = { Referer: `${this.baseUrl}/` };
    if (this._authCookies) {
      headers['Cookie'] = this._authCookies;
    } else if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        const cookies = await this._ensureAuthenticated();
        if (cookies) headers['Cookie'] = cookies;
      } catch (_) {}
    }

    const url = `${this.baseUrl}/komik/type/${encodeURIComponent(cleanType)}?page=${pageNum}`;
    const html = await getHtml(url, { headers });
    const nextData = this._extractNextData(html);
    const typeData = nextData?.props?.pageProps?.data || {};
    const rawList = typeData?.data || [];
    const maxPage = typeData?.maxPage || 1;
    const resolvedType = nextData?.props?.pageProps?.type || cleanType;

    if (pageNum > 1 && (pageNum > maxPage || rawList.length === 0)) {
      throw createNotFound(
        `Halaman ${pageNum} tidak ditemukan untuk tipe '${cleanType}' (maksimal halaman ${maxPage})`,
        'NOT_FOUND'
      );
    }

    const data = rawList.map((item) => {
      const slug = item.title_slug || item._id;
      const gambar = (item.gambar || '').replace(/^\//, '');
      return {
        title: item.title,
        slug: slug,
        cover: gambar ? `${this.coverUrl}/${gambar}` : null,
        status: this._normalizeStatus(item.status),
        type: item.type,
        latestChapter: item.latest_chapter || (item.latestChapter ? String(item.latestChapter) : null),
        updatedAt: formatRelativeTime(item.updated_at),
        contentRating: item.contentRating || 'normal',
      };
    });

    return {
      source: this.name,
      type: resolvedType,
      data,
      pagination: formatPagination({
        page: pageNum,
        maxPage,
        hasNextPage: pageNum < maxPage,
      }),
      maxPage,
      page: pageNum,
      hasNextPage: pageNum < maxPage,
    };
  }

  async getDetails(slug) {
    const cleanSlug = slug.replace(/^\/+|\/+$/g, '').split('/')[0];
    const url = `${this.baseUrl}/${cleanSlug}`;

    const headers = { Referer: `${this.baseUrl}/` };
    if (this._authCookies && Date.now() < this._authExpiresAt) {
      headers['Cookie'] = this._authCookies;
    } else if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        const cookies = await this._ensureAuthenticated();
        if (cookies) headers['Cookie'] = cookies;
      } catch (_) {}
    }

    const html = await getHtml(url, { headers });

    const nextData = this._extractNextData(html);
    const pageProps = nextData?.props?.pageProps;
    const stk = pageProps?._stk;
    const decrypted = await this._decryptPayloadWithRefresh(stk, html);

    const data = decrypted?.data || pageProps?.data || {};
    const chapterData = decrypted?.chapterData || {};

    const rawChapters = chapterData?.chapter || [];
    const chapterMap = new Map();
    const seenChapters = new Set();
    const chapters = [];

    for (const ch of rawChapters) {
      const rawCh = ch.chapter || '';
      if (!rawCh) continue;
      const displayNum = rawCh.replace(/^0+(?=\d)/, '');
      const cleanCh = displayNum || rawCh;

      if (!chapterMap.has(cleanCh)) {
        chapterMap.set(cleanCh, rawCh);
        chapterMap.set(rawCh, rawCh);
        chapterMap.set(`chapter-${cleanCh}`, rawCh);
        chapterMap.set(`chapter-${rawCh}`, rawCh);
      }

      if (seenChapters.has(cleanCh)) continue;
      seenChapters.add(cleanCh);

      chapters.push({
        chapter: cleanCh,
        title: `Chapter ${cleanCh}`,
        slug: `${cleanSlug}/${cleanCh}`,
      });
    }

    this._chapterCache.set(cleanSlug, chapterMap);

    const gambar = (data.gambar || '').replace(/^\//, '');
    const similar = await this._getRecommendations(cleanSlug, data.type, data.Genre);

    return {
      source: this.name,
      title: data.title,
      altTitle: data.title_alt,
      cover: gambar ? `${this.coverUrl}/${gambar}` : null,
      synopsis: data.sinopsis,
      author: data.author,
      year: data.tahun,
      status: this._normalizeStatus(data.status),
      type: data.type,
      genres: (data.Genre || []).map((g) => {
        const name = typeof g === 'string' ? g.trim() : String(g?.name || g?.label || '').trim();
        const slug = typeof g === 'object' && g?.slug
          ? String(g.slug).trim().toLowerCase()
          : name.toLowerCase().replace(/\s+/g, '-');
        return { name, slug };
      }).filter((g) => g.name),
      rating: data.rating ? Math.round(data.rating.value * 100) / 100 : null,
      totalChapters: chapters.length,
      chapters,
      similar,
    };
  }

  /**
   * Fetch recommended / similar comics from Softkomik.
   * Scrapes from official endpoint v2.softkomik.org/komik/rekomendasi
   * and ranks them by genre and type match.
   * @private
   */
  async _getRecommendations(currentSlug, currentType, currentGenres = []) {
    try {
      if (!this._cachedRecommendations || Date.now() >= this._cachedRecommendationsExpiresAt) {
        const items = await getJson('https://v2.softkomik.org/komik/rekomendasi', {
          headers: {
            Origin: 'https://softkomik.app',
            Referer: 'https://softkomik.app/',
          },
        });
        if (Array.isArray(items)) {
          this._cachedRecommendations = items;
          this._cachedRecommendationsExpiresAt = Date.now() + 10 * 60 * 1000;
        }
      }

      const list = this._cachedRecommendations || [];
      const genreSet = new Set((currentGenres || []).map((g) => String(g).toLowerCase()));
      const targetType = String(currentType || '').toLowerCase();

      return list
        .filter((item) => {
          const s = item?.title_slug || '';
          return s && s !== currentSlug && item?.title && item?.gambar;
        })
        .map((item) => {
          const gambar = (item.gambar || '').replace(/^\//, '');
          const itemType = String(item.type || '').toLowerCase();
          const itemGenres = Array.isArray(item.Genre) ? item.Genre : [];
          const matchGenres = itemGenres.filter((g) => genreSet.has(String(g).toLowerCase())).length;
          const matchType = targetType && itemType === targetType ? 1 : 0;
          const score = 3 * matchGenres + 2 * matchType;

          return {
            title: item.title,
            slug: item.title_slug,
            cover: gambar ? `${this.coverUrl}/${gambar}` : null,
            status: item.status || null,
            type: item.type || null,
            latestChapter: item.latest_chapter || null,
            contentRating: item.contentRating || 'normal',
            _score: score,
          };
        })
        .sort((a, b) => b._score - a._score)
        .map(({ _score, ...item }) => item);
    } catch {
      return [];
    }
  }

  async getPages(slug, chapter, cdn = 'cdn1') {
    const cleanSlug = slug.replace(/^\/+|\/+$/g, '').split('/')[0];
    const rawChapter = String(chapter).replace(/^\/+|\/+$/g, '').split('/').pop();
    const cleanCdn = String(cdn || 'cdn1').toLowerCase();
    const activeCdnBase = this.cdnServers[cleanCdn] || this.cdnServers.cdn1;

    let targetChapter = rawChapter;
    let chapterMap = this._chapterCache.get(cleanSlug);

    if (!chapterMap) {
      try {
        await this.getDetails(cleanSlug);
        chapterMap = this._chapterCache.get(cleanSlug);
      } catch (_) {}
    }

    if (chapterMap && chapterMap.has(rawChapter)) {
      targetChapter = chapterMap.get(rawChapter);
    } else {
      const numMatch = rawChapter.match(/^([0-9]+)(\.[0-9]+)?$/);
      if (numMatch) {
        const intPart = numMatch[1];
        const decPart = numMatch[2] || '';
        const padded3 = `${intPart.padStart(3, '0')}${decPart}`;
        if (chapterMap && chapterMap.has(padded3)) {
          targetChapter = chapterMap.get(padded3);
        } else {
          targetChapter = padded3;
        }
      }
    }

    const url = `${this.baseUrl}/${cleanSlug}/chapter/${targetChapter}`;

    const headers = { Referer: `${this.baseUrl}/` };
    if (this._authCookies && Date.now() < this._authExpiresAt) {
      headers['Cookie'] = this._authCookies;
    } else if (process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        const cookies = await this._ensureAuthenticated();
        if (cookies) headers['Cookie'] = cookies;
      } catch (err) {
        console.warn('[Softkomik] Auth skipped during getPages, proceeding as guest:', err.message);
      }
    }

    let html = await getHtml(url, { headers });
    let nextData = this._extractNextData(html);

    // If redirected to login and credentials exist, force re-login and retry once
    if (nextData?.page === '/akun/login' && process.env.SOFTKOMIK_EMAIL && process.env.SOFTKOMIK_PASSWORD) {
      try {
        this._authCookies = null;
        this._authExpiresAt = 0;
        const cookies = await this.login();
        if (cookies) {
          headers['Cookie'] = cookies;
          html = await getHtml(url, { headers });
          nextData = this._extractNextData(html);
        }
      } catch (e) {
        console.warn('[Softkomik] Re-login failed during getPages:', e.message);
      }
    }

    const pageProps = nextData?.props?.pageProps;
    const stk = pageProps?._stk;
    const decrypted = await this._decryptPayloadWithRefresh(stk, html);

    const imgList =
      decrypted?.imgList ||
      decrypted?.data?.data?.imageSrc ||
      pageProps?.data?.data?.imageSrc ||
      [];

    // Convert slug to readable manga title (remove -bahasa-indonesia suffix, capitalize words)
    const mangaTitle = cleanSlug
      .replace(/-bahasa-indonesia$/, '')
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');

    const displayChapter = rawChapter.replace(/^0+(?=\d)/, '') || rawChapter;

    const pages = imgList.map((rawPath, index) => {
      const cleanPath = String(rawPath).trim().replace(/^\/+/, '').replace(/\/{2,}/g, '/');
      const directUrl = `${activeCdnBase}/${cleanPath}?id=${this.imageToken}`;
      const proxyPath = `/api/proxy/image?url=${encodeURIComponent(directUrl)}`;
      return {
        page: index + 1,
        url: directUrl,
        directUrl,
        proxyUrl: proxyPath,
      };
    });

    if (pages.length === 0) {
      if (nextData?.page === '/akun/login') {
        throw createBadGateway(
          'Chapter ini memerlukan login akun Softkomik. Silakan periksa kredensial SOFTKOMIK_EMAIL dan SOFTKOMIK_PASSWORD di file .env',
          'UPSTREAM_ERROR'
        );
      }
      throw createBadGateway(
        'Tidak ada gambar yang tersedia untuk chapter ini di Softkomik',
        'UPSTREAM_ERROR'
      );
    }

    return {
      source: this.name,
      title: `${mangaTitle} Chapter ${displayChapter}`,
      slug: cleanSlug,
      chapter: displayChapter,
      currentCdn: cleanCdn in this.cdnServers ? cleanCdn : 'cdn1',
      availableCdns: [
        { id: 'cdn1', name: 'CDN 1 (image.komik.im)' },
        { id: 'cdn2', name: 'CDN 2 (psy1.komik.im)' },
        { id: 'cdn3', name: 'CDN 3 (image.komik.im Backup)' },
      ],
      totalPages: pages.length,
      headers: {
        Referer: `${this.baseUrl}/`,
      },
      pages,
    };
  }
}

module.exports = SoftkomikSource;
