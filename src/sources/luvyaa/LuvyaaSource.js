const cheerio = require('cheerio');
const BaseSource = require('../BaseSource');
const { getHtml } = require('../../utils/httpClient');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');

class LuvyaaSource extends BaseSource {
  constructor() {
    super('luvyaa', 'Luvyaa');
    this.baseUrl = 'https://v7.luvyaa.co';
    this.icon = 'https://v7.luvyaa.co/favicon.ico';

    this._cachedGenres = null;
    this._cachedGenresExpiresAt = 0;
  }

  getSupportedSorts() {
    return [
      { id: 'latest', name: 'Terbaru' },
      { id: 'popular', name: 'Terpopuler' },
      { id: 'rating', name: 'Rating' },
      { id: 'chapters', name: 'Chapter Terbanyak' },
      { id: 'az', name: 'A-Z' },
    ];
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  get _headers() {
    return {
      Referer: `${this.baseUrl}/`,
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    };
  }

  _absUrl(url) {
    if (!url) return null;
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return `${this.baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
  }

  _slugFromUrl(href) {
    if (!href) return null;
    const m = href.match(/\/komik\/([^/?#]+)/);
    return m ? m[1] : null;
  }

  _resolveSort(raw) {
    const map = {
      latest: '',
      update: '',
      newest: '',
      new: '',
      popular: 'popular',
      popularity: 'popular',
      rating: 'rating',
      chapters: 'chapters',
      az: 'title',
      title: 'title',
    };
    return map[String(raw || '').toLowerCase()] ?? '';
  }

  _parseTypeFromText(text) {
    const lower = String(text || '').toLowerCase();
    if (lower.includes('manhwa')) return 'manhwa';
    if (lower.includes('manhua')) return 'manhua';
    if (lower.includes('manga')) return 'manga';
    return null;
  }

  _parseStatusFromText(text) {
    const lower = String(text || '').toLowerCase();
    if (lower.includes('ongoing')) return 'ongoing';
    if (lower.includes('completed') || lower.includes('tamat')) return 'completed';
    if (lower.includes('hiatus')) return 'hiatus';
    if (lower.includes('cancelled') || lower.includes('dibatalkan')) return 'cancelled';
    return null;
  }

  _parsePagination($, currentPage) {
    let maxPage = currentPage;
    $('a[href*="page="]').each((_, el) => {
      const m = ($(el).attr('href') || '').match(/[?&]page=(\d+)/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxPage) maxPage = n;
      }
    });
    const hasNextPage =
      $('a[href*="page="]').filter((_, el) => /berikutnya|next/i.test($(el).text())).length > 0 ||
      maxPage > currentPage;
    return { maxPage: maxPage > currentPage ? maxPage : null, hasNextPage };
  }

  _parseCardList($) {
    const items = [];
    const seen = new Set();

    $('article.ui-card').each((_, el) => {
      const link = $(el).find('a[href*="/komik/"]').first();
      const href = link.attr('href') || '';
      const slug = this._slugFromUrl(href);
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const title =
        $(el).find('h3 a').first().text().trim() ||
        $(el).find('img').first().attr('alt')?.trim() ||
        '';
      if (!title) return;

      const rawCover =
        $(el).find('img.ui-card-media, img').first().attr('src') ||
        $(el).find('img').first().attr('data-src') ||
        null;
      const cover = this._absUrl(rawCover);

      const typeLabel = $(el).find('span[title]').first().attr('title') || '';
      const type = this._parseTypeFromText(typeLabel);

      const chText =
        $(el).find('a[href*="/baca/"]').first().text().trim() ||
        $(el).find('span').filter((__, s) => /\d+\s*Ch\b/i.test($(s).text())).first().text().trim();
      const chMatch = chText.match(/(?:Ch\.?\s*)?([0-9]+(?:\.[0-9]+)?)/i);
      const latestChapter = chMatch ? chMatch[1] : null;

      items.push({ title, slug, cover, type, latestChapter });
    });

    return items;
  }

  async _fetchListing(url, pageNum) {
    const html = await getHtml(url, { headers: this._headers });
    const $ = cheerio.load(html);
    const data = this._parseCardList($);
    const { maxPage, hasNextPage } = this._parsePagination($, pageNum);
    return { data, maxPage, hasNextPage };
  }

  // ─── Public endpoints ────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const url = `${this.baseUrl}/komik?isNsfw=true${pageNum > 1 ? `&page=${pageNum}` : ''}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getNewest(page = 1) {
    return this.getLatest(page);
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const url = `${this.baseUrl}/komik?isNsfw=true&sort=popular${pageNum > 1 ? `&page=${pageNum}` : ''}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getRating(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const url = `${this.baseUrl}/komik?isNsfw=true&sort=rating${pageNum > 1 ? `&page=${pageNum}` : ''}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getChapters(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const url = `${this.baseUrl}/komik?isNsfw=true&sort=chapters${pageNum > 1 ? `&page=${pageNum}` : ''}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getAz(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const url = `${this.baseUrl}/komik?isNsfw=true&sort=title${pageNum > 1 ? `&page=${pageNum}` : ''}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getList(page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const params = new URLSearchParams({ isNsfw: 'true' });
    const sort = this._resolveSort(options.sort || options.order);
    if (sort) params.set('sort', sort);
    if (options.status) params.set('status', String(options.status).toLowerCase());
    if (options.type) params.set('type', String(options.type).toLowerCase());
    if (options.q || options.query) params.set('q', String(options.q || options.query).trim());
    if (options.genre) {
      const firstGenre = String(options.genre).split(',')[0].trim().toLowerCase();
      if (firstGenre) params.set('genre', firstGenre);
    }
    if (pageNum > 1) params.set('page', String(pageNum));

    const url = `${this.baseUrl}/komik?${params.toString()}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async search(query, page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const q = String(query || '').trim();
    const params = new URLSearchParams({
      search: q,
      isNsfw: 'true',
      page: String(pageNum),
      limit: '24',
    });
    const apiUrl = `${this.baseUrl}/api/v1/comics?${params.toString()}`;
    const res = await fetch(apiUrl, {
      headers: this._headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw createBadGateway(`Gagal mencari komik di Luvyaa (HTTP ${res.status})`, 'UPSTREAM_ERROR');
    }
    const json = await res.json().catch(() => null);
    const items = json?.data || [];
    const data = items.map((item) => ({
      title: item.title || item.publicId,
      slug: item.publicId,
      cover: this._absUrl(item.coverPath),
      type: item.type ? String(item.type).toLowerCase() : null,
      status: item.status ? String(item.status).toLowerCase() : null,
      latestChapter: item.latestChapter?.chapterNumber != null
        ? String(parseFloat(item.latestChapter.chapterNumber))
        : null,
    }));
    const totalPages = json?.pagination?.totalPages ?? null;
    const maxPage = totalPages && totalPages > pageNum ? totalPages : null;
    const hasNextPage = totalPages ? pageNum < totalPages : false;
    return { source: this.name, query: q, page: pageNum, maxPage, hasNextPage, data };
  }

  async getGenres() {
    if (this._cachedGenres && Date.now() < this._cachedGenresExpiresAt) {
      return this._cachedGenres;
    }

    const html = await getHtml(`${this.baseUrl}/komik?isNsfw=true`, { headers: this._headers });
    const $ = cheerio.load(html);
    const genres = [];
    const seen = new Set();

    $('a[href*="/komik?genre="]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const m = href.match(/genre=([^&]+)/);
      const slug = m ? decodeURIComponent(m[1]).trim().toLowerCase() : '';
      const name = $(el).text().trim();
      if (!slug || !name || seen.has(slug)) return;
      seen.add(slug);
      genres.push({ name, slug });
    });

    genres.sort((a, b) => a.name.localeCompare(b.name, 'id'));
    if (genres.length) {
      this._cachedGenres = genres;
      this._cachedGenresExpiresAt = Date.now() + 24 * 60 * 60 * 1000;
    }
    return genres;
  }

  async getByGenre(genre, page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const cleanGenre = String(genre || '').split(',')[0].trim().toLowerCase();
    if (!cleanGenre) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');

    const params = new URLSearchParams({ isNsfw: 'true', genre: cleanGenre });
    const sort = this._resolveSort(options.sort || options.order);
    if (sort) params.set('sort', sort);
    if (options.status) params.set('status', String(options.status).toLowerCase());
    if (options.type) params.set('type', String(options.type).toLowerCase());
    if (pageNum > 1) params.set('page', String(pageNum));

    const url = `${this.baseUrl}/komik?${params.toString()}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return {
      source: this.name,
      genre: cleanGenre,
      page: pageNum,
      maxPage,
      hasNextPage,
      data,
    };
  }

  async getTypes() {
    return ['manga', 'manhwa', 'manhua'];
  }

  async getByType(type, page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const cleanType = String(type || '').trim().toLowerCase();
    if (!cleanType) throw createBadRequest("Parameter 'type' wajib diisi", 'INVALID_PARAMETER');
    const params = new URLSearchParams({ isNsfw: 'true', type: cleanType });
    const sort = this._resolveSort(options.sort || options.order);
    if (sort) params.set('sort', sort);
    if (pageNum > 1) params.set('page', String(pageNum));

    const url = `${this.baseUrl}/komik?${params.toString()}`;
    const { data, maxPage, hasNextPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, type: cleanType, page: pageNum, maxPage, hasNextPage, data };
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').split('/').pop();
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    const url = `${this.baseUrl}/komik/${encodeURIComponent(cleanSlug)}`;
    let html;
    try {
      html = await getHtml(url, { headers: this._headers });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di Luvyaa`, 'NOT_FOUND');
      throw err;
    }

    const $ = cheerio.load(html);

    const title = $('h1').first().text().trim() || cleanSlug;
    const altTitleEl = $('h1').first().next('p');
    const altTitle = altTitleEl.text().replace(/\s+/g, ' ').trim() || null;
    const cover = this._absUrl(
      $('.ui-detail-poster img').first().attr('src') ||
      $(`img[alt="${title}"]`).first().attr('src') ||
      null
    );

    const synopsis = $('p.whitespace-pre-line').first().text().replace(/\s+/g, ' ').trim() ||
      $('p')
        .filter((_, el) => {
          if (altTitleEl.length && el === altTitleEl[0]) return false;
          const t = $(el).text().trim();
          return t.length > 40 && !$(el).hasClass('hidden') && !t.startsWith('Baca Komik Manga');
        })
        .first()
        .text()
        .replace(/\s+/g, ' ')
        .trim() || null;

    let type = this._parseTypeFromText($('span[title]').first().attr('title'));
    let status = null;
    let author = null;
    let artist = null;
    let year = null;

    $('dt').each((_, el) => {
      const label = $(el).text().trim().toLowerCase();
      const val = $(el).next('dd').text().replace(/\s+/g, ' ').trim();
      if (!val || val === '-') return;
      if (label === 'tipe' || label === 'type') type = this._parseTypeFromText(val) || val.toLowerCase();
      else if (label === 'status') status = this._parseStatusFromText(val);
      else if (label === 'penulis' || label === 'author') author = val;
      else if (label === 'ilustrator' || label === 'artist') artist = val;
      else if (label.includes('tahun') || label === 'released') {
        const ym = val.match(/\d{4}/);
        if (ym) year = ym[0];
      }
    });

    if (!status) {
      $('section span').each((_, el) => {
        if (status) return;
        const parsed = this._parseStatusFromText($(el).text().trim());
        if (parsed) status = parsed;
      });
    }

    const genres = [];
    const seenGenres = new Set();
    $('a[href^="/genre/"]').each((_, el) => {
      const name = $(el).text().trim();
      const href = $(el).attr('href') || '';
      const genreSlug = href.replace(/^\/genre\/|\/+$/g, '').toLowerCase();
      if (!name || !genreSlug || seenGenres.has(genreSlug)) return;
      seenGenres.add(genreSlug);
      genres.push({ name, slug: genreSlug });
    });

    // Chapters from a.ui-chapter-row (uses data-chapter-num to avoid mixing view count)
    const chapters = [];
    const seenCh = new Set();
    $('a.ui-chapter-row').each((_, el) => {
      const href = $(el).attr('href') || '';
      const chId = $(el).attr('data-chapter-public-id') || href.replace(/^\/baca\/|\/+$/g, '');
      if (!chId || seenCh.has(chId)) return;
      seenCh.add(chId);

      const rawNum = ($(el).attr('data-chapter-num') || '').trim();
      const chTitleText = $(el).find('.chapter-title-wrap span').first().text().trim();
      const chMatch = chTitleText.match(/Ch\.?\s*([0-9]+(?:\.[0-9]+)?)/i);
      const chNum = rawNum || (chMatch ? chMatch[1] : chId);
      const date = $(el).find('time').text().trim() || $(el).find('time').attr('title') || null;

      chapters.push({
        chapter: chNum,
        title: `Chapter ${chNum}`,
        slug: chId,
        endpoint: `/api/sources/${this.name}/chapter/${encodeURIComponent(cleanSlug)}/${encodeURIComponent(chId)}`,
        date,
      });
    });

    // If chapter list is paginated ("Muat Chapter Berikutnya"), fetch remaining pages via API
    if ($('#chapter-load-more-btn').length > 0) {
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      const fmtDate = (iso) => {
        if (!iso) return null;
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return null;
        return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
      };
      let chPage = 2;
      let hasMore = true;
      while (hasMore && chPage <= 20) {
        try {
          const chRes = await fetch(`${this.baseUrl}/api/v1/comics/${encodeURIComponent(cleanSlug)}/chapters?page=${chPage}`, {
            headers: this._headers,
            signal: AbortSignal.timeout(10000),
          });
          if (!chRes.ok) break;
          const chJson = await chRes.json().catch(() => null);
          const items = chJson?.data?.items || [];
          if (!items.length) break;
          for (const item of items) {
            const chId = item.publicId;
            if (!chId || seenCh.has(chId)) continue;
            seenCh.add(chId);
            const chNum = item.chapterNumber != null
              ? String(parseFloat(item.chapterNumber))
              : chId;
            chapters.push({
              chapter: chNum,
              title: `Chapter ${chNum}`,
              slug: chId,
              endpoint: `/api/sources/${this.name}/chapter/${encodeURIComponent(cleanSlug)}/${encodeURIComponent(chId)}`,
              date: fmtDate(item.createdAt),
            });
          }
          hasMore = Boolean(chJson?.data?.hasMore);
          chPage += 1;
        } catch (_) {
          break;
        }
      }
    }

    // Related comics
    const related = [];
    const seenRel = new Set();
    $('article.ui-card').each((_, el) => {
      const relHref = $(el).find('a[href*="/komik/"]').first().attr('href') || '';
      const relSlug = this._slugFromUrl(relHref);
      if (!relSlug || relSlug === cleanSlug || seenRel.has(relSlug)) return;
      seenRel.add(relSlug);
      const relTitle = $(el).find('h3 a').first().text().trim();
      const relCover = this._absUrl($(el).find('img').first().attr('src'));
      const relType = this._parseTypeFromText($(el).find('span[title]').first().attr('title'));
      if (relTitle) related.push({ title: relTitle, slug: relSlug, cover: relCover, type: relType });
    });

    return {
      source: this.name,
      title,
      altTitle,
      cover,
      synopsis,
      status,
      type,
      author,
      artist,
      year,
      rating: null,
      genres,
      totalChapters: chapters.length,
      chapters,
      related,
    };
  }

  async getPages(slug, chapter) {
    const rawSlug = String(slug || '').trim();
    if (!rawSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    const rawChapter = String(chapter || '').trim();
    let chapterId = null;

    if (rawSlug.startsWith('http') || rawSlug.startsWith('/baca/')) {
      const m = rawSlug.match(/\/baca\/([^/?#]+)/);
      chapterId = m ? m[1] : null;
    } else if (rawChapter.startsWith('http') || rawChapter.startsWith('/baca/')) {
      const m = rawChapter.match(/\/baca\/([^/?#]+)/);
      chapterId = m ? m[1] : null;
    } else if (rawChapter && !/^(?:chapter[-_\s]*)?[0-9]+(?:\.[0-9]+)?$/i.test(rawChapter)) {
      chapterId = rawChapter;
    } else if (rawChapter) {
      const targetNum = parseFloat(rawChapter.replace(/^chapter-?/i, ''));
      const details = await this.getDetails(rawSlug);
      const match = (details.chapters || []).find((ch) => parseFloat(ch.chapter) === targetNum);
      chapterId = match ? match.slug : null;
    }

    if (!chapterId) {
      throw createNotFound('Chapter tidak ditemukan di Luvyaa', 'NOT_FOUND');
    }

    const apiUrl = `${this.baseUrl}/api/v1/chapters/${encodeURIComponent(chapterId)}/images`;
    const res = await fetch(apiUrl, {
      headers: {
        ...this._headers,
        'x-view-ctx': '0',
        Referer: `${this.baseUrl}/baca/${chapterId}`,
      },
      signal: AbortSignal.timeout(15000),
    });

    if (res.status === 404) {
      throw createNotFound('Chapter tidak ditemukan di Luvyaa', 'NOT_FOUND');
    }
    if (!res.ok) {
      throw createBadGateway(`Gagal mengambil gambar chapter dari Luvyaa (HTTP ${res.status})`, 'UPSTREAM_ERROR');
    }

    const json = await res.json().catch(() => null);
    const images = json?.data?.images || [];
    if (!images.length) {
      throw createBadGateway('Tidak ada gambar untuk chapter ini di Luvyaa', 'UPSTREAM_ERROR');
    }

    const comicTitle = json?.data?.comic?.title || '';
    const chNum = json?.data?.chapterNumber ?? '';
    const pageTitle = comicTitle ? `${comicTitle} Chapter ${chNum}`.trim() : `Chapter ${chNum}`.trim();

    const pages = images.map((img, idx) => {
      const imgUrl = this._absUrl(typeof img === 'string' ? img : img.url);
      return {
        page: img.pageNumber || idx + 1,
        url: imgUrl,
        directUrl: imgUrl,
        proxyUrl: `/api/proxy/image?url=${encodeURIComponent(imgUrl)}&referer=${encodeURIComponent(`${this.baseUrl}/`)}`,
      };
    });

    return {
      source: this.name,
      title: pageTitle,
      totalPages: pages.length,
      pages,
    };
  }
}

module.exports = LuvyaaSource;
