const cheerio = require('cheerio');
const BaseSource = require('../BaseSource');
const { getHtml } = require('../../utils/httpClient');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');

class AsmoriSource extends BaseSource {
  constructor() {
    super('asmori', 'Asmori');
    this.baseUrl = 'https://asmori.my.id';
    this.icon    = `https://asmori.my.id/wp-content/uploads/2026/12/logo_512x512-150x150.png`;

    this._cachedGenres          = null;
    this._cachedGenresExpiresAt = 0;
  }

  getSupportedSorts() {
    return [
      { id: 'latest',   name: 'Terbaru' },
      { id: 'popular',  name: 'Populer' },
      { id: 'az',       name: 'A-Z' },
      { id: 'newest',   name: 'Diperbarui' },
    ];
  }

  get _headers() {
    return { Referer: `${this.baseUrl}/`, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  _slugFromUrl(href) {
    if (!href) return null;
    const m = href.match(/\/komik\/([^/?#]+)/);
    return m ? m[1] : null;
  }

  _resolveSort(raw) {
    const map = {
      latest: 'latest_update', update: 'latest_update', terbaru: 'latest_update',
      popular: 'popular', popularity: 'popular',
      az: 'az', title: 'az', alphabetical: 'az',
      newest: 'new_series', new: 'new_series',
      rating: 'rating',
    };
    return map[String(raw || '').toLowerCase()] || 'latest_update';
  }

  _listUrl(pageNum, params = {}) {
    const sort   = params.sort   || 'latest_update';
    const type   = params.type   || 'all';
    const status = params.status || '';
    const search = params.search || '';
    const genres = Array.isArray(params.genres) && params.genres.length
      ? params.genres.map((g) => `&browse_genres[]=${encodeURIComponent(g)}`).join('')
      : '';
    const page   = pageNum > 1 ? `&browse_page=${pageNum}` : '';
    return `${this.baseUrl}/komik/?browse_sort=${sort}&browse_type=${type}&browse_status=${status}&browse_search=${search}&browse_format=&min_chapters=${genres}${page}`;
  }

  _parseCardList($) {
    const items = [];
    const seen  = new Set();

    $('article.series-card').each((_, el) => {
      const a    = $(el).find('a').first();
      const href = a.attr('href') || '';
      const slug = this._slugFromUrl(href);
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const title  = a.attr('aria-label') || $(el).find('.card-title').text().trim();
      if (!title) return;

      const cover  = $(el).find('img').first().attr('src') || null;
      const type   = $(el).find('.tag').first().text().trim().toLowerCase() || null;

      // .card-meta: "Ongoing · ★ 6.2"
      const metaText = $(el).find('.card-meta').text().trim();
      const statusRaw = metaText.split('·')[0].trim().toLowerCase();
      const status = statusRaw.includes('ongoing') ? 'ongoing'
                   : statusRaw.includes('completed') ? 'completed'
                   : statusRaw.includes('hiatus') ? 'hiatus' : null;
      const ratingMatch = metaText.match(/★\s*([\d.]+)/);
      const rating = ratingMatch ? parseFloat(ratingMatch[1]) : null;

      // .chapter-line: "Chapter 149"
      const chText = $(el).find('.chapter-line').text().trim();
      const chMatch = chText.match(/Chapter\s+([0-9.]+)/i);
      const latestChapter = chMatch ? chMatch[1] : chText || null;

      items.push({ title, slug, cover, type, status, rating, latestChapter });
    });

    return items;
  }

  _parsePagination($) {
    let maxPage = null;
    let hasNextPage = false;
    $('a[href*="browse_page="]').each((_, el) => {
      const m = ($(el).attr('href') || '').match(/browse_page=(\d+)/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n) && (maxPage === null || n > maxPage)) maxPage = n;
      }
      const text = $(el).text().trim().toLowerCase();
      if (text.includes('berikutnya') || text.includes('next') || text === '>') hasNextPage = true;
    });
    if (maxPage && !hasNextPage) hasNextPage = false;
    return { maxPage, hasNextPage };
  }

  async _fetchListing(url, pageNum) {
    const html = await getHtml(url, { headers: this._headers });
    const $    = cheerio.load(html);
    const data = this._parseCardList($);
    const { maxPage, hasNextPage } = this._parsePagination($);
    return { data, maxPage, hasNextPage };
  }

  // ── Endpoints ─────────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._listUrl(pageNum, { sort: 'latest_update' }), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._listUrl(pageNum, { sort: 'popular' }), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getNewest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._listUrl(pageNum, { sort: 'new_series' }), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._listUrl(pageNum, { sort: 'az' }), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const sort    = this._resolveSort(options.sort || options.order || 'latest_update');
    const params  = { sort };
    if (options.type)   params.type   = String(options.type).toLowerCase();
    if (options.status) params.status = String(options.status).toLowerCase();
    if (options.genre) {
      params.genres = String(options.genre).split(',').map((g) => g.trim().toLowerCase()).filter(Boolean);
    }
    if (options.q || options.query) params.search = encodeURIComponent(options.q || options.query);
    const { data, maxPage, hasNextPage } = await this._fetchListing(this._listUrl(pageNum, params), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async search(query, page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const q = encodeURIComponent(String(query || '').trim());
    const { data, maxPage, hasNextPage } = await this._fetchListing(
      this._listUrl(pageNum, { sort: 'latest_update', search: q }), pageNum
    );
    return { source: this.name, query: String(query || '').trim(), page: pageNum, maxPage, hasNextPage, data };
  }

  async getGenres() {
    if (this._cachedGenres && Date.now() < this._cachedGenresExpiresAt) return this._cachedGenres;

    // Ambil dari halaman listing — genre ada di sidebar atau dari genre list page
    const html = await getHtml(`${this.baseUrl}/genre-komik/`, { headers: this._headers });
    const $    = cheerio.load(html);

    const genres = [];
    const seen   = new Set();

    $('a[href*="/genre-komik/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      // Ambil hanya teks langsung, bukan dari child nodes (strip jumlah komik)
      const name = $(el).contents().filter((__, n) => n.type === 'text').text().trim()
                || $(el).find('.genre-name, span:first-child').text().trim()
                || $(el).text().trim().replace(/\s+\d+\s+komik.*/i, '').trim();
      if (!name || seen.has(name)) return;
      const m = href.match(/\/genre-komik\/([^/?#]+)/);
      if (!m) return;
      seen.add(name);
      genres.push({ name, slug: m[1] });
    });

    if (genres.length) {
      genres.sort((a, b) => a.name.localeCompare(b.name, 'id'));
      this._cachedGenres          = genres;
      this._cachedGenresExpiresAt = Date.now() + 24 * 60 * 60 * 1000;
    }
    return genres;
  }

  async getByGenre(genre, page = 1, options = {}) {
    const pageNum    = Math.max(1, parseInt(page, 10) || 1);
    const cleanGenre = String(genre || '').trim().toLowerCase();
    if (!cleanGenre) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');

    const genreList = cleanGenre.split(',').map((g) => g.trim()).filter(Boolean);
    let url;
    if (genreList.length > 1 || options.sort || options.type || options.status) {
      url = this._listUrl(pageNum, {
        sort  : this._resolveSort(options.sort || options.order || 'latest_update'),
        type  : options.type ? String(options.type).toLowerCase() : 'all',
        status: options.status ? String(options.status).toLowerCase() : '',
        genres: genreList,
      });
    } else {
      // asmori single genre URL: /genre-komik/{slug}/
      const pagePart = pageNum > 1 ? `page/${pageNum}/` : '';
      url = `${this.baseUrl}/genre-komik/${genreList[0]}/${pagePart}`;
    }

    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);

    if (!data.length && pageNum === 1) {
      throw createNotFound(`Genre '${genre}' tidak ditemukan di AsMori`, 'NOT_FOUND');
    }

    return { source: this.name, genre: cleanGenre, page: pageNum, maxPage, hasNextPage, data };
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua'];
  }

  async getByType(type, page = 1, options = {}) {
    const pageNum   = Math.max(1, parseInt(page, 10) || 1);
    const cleanType = String(type || '').trim().toLowerCase();
    if (!cleanType) throw createBadRequest("Parameter 'type' wajib diisi", 'INVALID_PARAMETER');
    const sort = this._resolveSort(options.sort || 'latest_update');
    const { data, maxPage, hasNextPage } = await this._fetchListing(
      this._listUrl(pageNum, { sort, type: cleanType }), pageNum
    );
    return { source: this.name, type: cleanType, page: pageNum, maxPage, hasNextPage, data };
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').split('/')[0];
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    let html;
    try {
      html = await getHtml(`${this.baseUrl}/komik/${cleanSlug}/`, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di AsMori`, 'NOT_FOUND');
      throw err;
    }

    const $ = cheerio.load(html);

    const title  = $('h1.series-detail-title, h1').first().text().trim() || cleanSlug;
    const cover  = $('.series-detail-poster img').first().attr('src') || null;
    const synopsis = $('.series-synopsis').first().text().trim() || null;

    // Type & status dari badge
    const type   = $('.series-type-badge').first().text().trim().toLowerCase() || null;
    const statusRaw = $('.series-status-badge').first().text().trim().toLowerCase();
    const status = statusRaw.includes('ongoing') ? 'ongoing'
                 : statusRaw.includes('completed') ? 'completed'
                 : statusRaw.includes('hiatus') ? 'hiatus' : null;

    // Rating dari .series-stat
    let rating = null, totalChapters = null;
    $('.series-stat').each((_, el) => {
      const text = $(el).text().trim();
      const rMatch = text.match(/★\s*([\d.]+)/);
      if (rMatch) rating = parseFloat(rMatch[1]);
      const chMatch = text.match(/([\d]+)\s*Chapter/i);
      if (chMatch) totalChapters = parseInt(chMatch[1], 10);
    });

    // Author & year dari .series-fact
    let author = null, year = null;
    $('.series-fact').each((_, el) => {
      const text = $(el).text().trim();
      if (/^(Author|Penulis)/i.test(text)) {
        author = text.replace(/^(Author|Penulis)\s*/i, '').trim() || null;
      }
      if (/^Tahun/i.test(text)) {
        const m = text.match(/\d{4}/);
        if (m) year = m[0];
      }
    });

    // Genres dari .series-genre-list a — dedupe karena muncul 2x di modal
    const genres = [];
    const seenG  = new Set();
    $('.series-genre-list a').each((_, el) => {
      const name = $(el).text().trim();
      if (!name || seenG.has(name)) return;
      seenG.add(name);
      const href = $(el).attr('href') || '';
      const m    = href.match(/\/genre-komik\/([^/?#]+)/);
      genres.push({ name, slug: m ? m[1] : name.toLowerCase().replace(/\s+/g, '-') });
    });

    // Alt title dari .series-alternative-title
    const altTitle = $('.series-alternative-title').text().trim() || null;

    // Chapters dari .series-chapter-row — dedupe karena ada 2x (modal + inline)
    const chapters = [];
    const seenCh   = new Set();
    $('.series-chapter-row').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (!href || seenCh.has(href)) return;
      seenCh.add(href);
      const nameEl = $(el).find('.series-chapter-name');
      const chTitle = nameEl.find('strong').text().trim() || $(el).attr('data-label') || '';
      const date    = nameEl.find('small').text().trim() || null;
      const chSlug  = href.replace(/\/+$/, '').split('/').pop() || chTitle;
      chapters.push({
        title    : chTitle,
        slug     : href,
        endpoint : `/api/sources/${this.name}/chapter/${encodeURIComponent(cleanSlug)}/${encodeURIComponent(chSlug)}`,
        date,
      });
    });

    return {
      source       : this.name,
      title,
      altTitle,
      cover,
      synopsis,
      status,
      type,
      author,
      year,
      rating,
      genres,
      totalChapters: totalChapters || chapters.length,
      chapters,
    };
  }

  async getPages(slug, chapter) {
    const rawSlug = String(slug || '').trim();
    if (!rawSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    const rawChapter = String(chapter || '').trim();
    const chNum = rawChapter.replace(/^chapter-?/i, '').trim();

    let chapterUrl;
    if (rawSlug.startsWith('http')) {
      chapterUrl = rawSlug;
    } else if (rawChapter.startsWith('http')) {
      chapterUrl = rawChapter;
    } else if (rawChapter.startsWith('/baca/')) {
      chapterUrl = `${this.baseUrl}${rawChapter}`;
    } else if (rawChapter.toLowerCase().startsWith(`${rawSlug.toLowerCase()}-`)) {
      chapterUrl = `${this.baseUrl}/baca/${rawChapter.replace(/^\/+|\/+$/g, '')}/`;
    } else {
      // Build URL: /baca/{slug}-chapter-{n}/
      chapterUrl = `${this.baseUrl}/baca/${rawSlug}-chapter-${chNum}/`;
    }

    let html;
    try {
      html = await getHtml(chapterUrl, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404 && !rawSlug.startsWith('http') && rawChapter) {
        // Fallback: resolve zero-padded or custom chapter URL (e.g. chapter-01) from getDetails
        try {
          const details = await this.getDetails(rawSlug);
          const targetNum = parseFloat(chNum);
          const target = (details.chapters || []).find((ch) => {
            const chHref = String(ch.slug || '').replace(/\/+$/, '');
            const lastSeg = chHref.split('/').pop() || '';
            if (lastSeg === rawChapter || chHref === rawChapter.replace(/\/+$/, '')) return true;
            const m = String(ch.title || '').match(/Chapter\s+([0-9.]+)/i) || lastSeg.match(/chapter-([0-9.]+)/i);
            return m && !Number.isNaN(targetNum) && parseFloat(m[1]) === targetNum;
          });
          if (target?.slug) {
            const resolvedUrl = target.slug.startsWith('http')
              ? target.slug
              : `${this.baseUrl}${target.slug.startsWith('/') ? '' : '/'}${target.slug}`;
            html = await getHtml(resolvedUrl, { headers: this._headers });
          }
        } catch (_) {}
      }
      if (!html) {
        if (err.statusCode === 404) throw createNotFound('Chapter tidak ditemukan di AsMori', 'NOT_FOUND');
        throw err;
      }
    }

    // Try ts_reader.run first
    const tsMatch = html.match(/ts_reader\.run\s*\(\s*(\{[\s\S]*?\})\s*\)\s*;/);
    if (tsMatch) {
      let tsData;
      try { tsData = JSON.parse(tsMatch[1]); } catch (e) {
        throw createBadGateway(`Gagal memproses data gambar: ${e.message}`, 'UPSTREAM_ERROR');
      }
      const images = tsData.sources?.[0]?.images || [];
      if (images.length) {
        return {
          source    : this.name,
          totalPages: images.length,
          pages     : images.map((imgUrl, i) => ({
            page     : i + 1,
            url      : imgUrl,
            directUrl: imgUrl,
            proxyUrl : `/api/proxy/image?url=${encodeURIComponent(imgUrl)}&referer=${encodeURIComponent(`${this.baseUrl}/`)}`,
          })),
        };
      }
    }

    // Fallback: scrape img tags dari reader area (#comic-reader-content menggunakan data-reader-src)
    const $ = cheerio.load(html);
    const images = [];
    const seenImgs = new Set();
    $('#comic-reader-content img, article.reader-content img, .reader-content img, .reader-area img, #readerarea img, .chapter-container img').each((_, el) => {
      const src = $(el).attr('data-reader-src') || $(el).attr('data-src') || $(el).attr('data-lazy-src') || $(el).attr('src') || '';
      if (src && !src.startsWith('data:') && !seenImgs.has(src)) {
        seenImgs.add(src);
        images.push(src);
      }
    });

    if (!images.length) throw createBadGateway('Tidak ada gambar untuk chapter ini', 'UPSTREAM_ERROR');

    return {
      source    : this.name,
      totalPages: images.length,
      pages     : images.map((url, i) => ({
        page     : i + 1,
        url,
        directUrl: url,
        proxyUrl : `/api/proxy/image?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(`${this.baseUrl}/`)}`,
      })),
    };
  }
}

module.exports = AsmoriSource;
