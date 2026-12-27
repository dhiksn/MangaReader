const cheerio = require('cheerio');
const vm = require('vm');
const BaseSource = require('../BaseSource');
const { getHtml } = require('../../utils/httpClient');
const { createNotFound, createBadRequest, createBadGateway } = require('../../utils/errors');

const PAGE_SIZE = 18;

class FanfoxSource extends BaseSource {
  constructor() {
    super('fanfox', 'Fanfox');
    this.baseUrl = 'https://www.fanfox.net';
    this.icon = 'https://www.fanfox.net/favicon.ico';
  }

  getSupportedSorts() {
    return [
      { id: 'latest',  name: 'Terbaru' },
      { id: 'newest',  name: 'Diperbarui' },
      { id: 'popular', name: 'Populer' },
      { id: 'rating',  name: 'Rating' },
    ];
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  _headers(referer) {
    return {
      Referer: referer || `${this.baseUrl}/`,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Cookie: 'isAdult=1',
    };
  }

  _slugFromUrl(href) {
    if (!href) return null;
    const m = href.match(/\/manga\/([^/?#]+)/);
    return m ? m[1] : null;
  }

  _chapterPathFromUrl(href) {
    if (!href) return null;
    return href.startsWith('http') ? new URL(href).pathname : href;
  }

  _parseCardList($) {
    const items = [];
    const seen = new Set();

    // Structure: ul.manga-list-1-list > li > a[cover] > img.manga-list-1-cover
    $('ul.manga-list-1-list li').each((_, el) => {
      const coverA = $(el).find('a[href*="/manga/"]').first();
      const href = coverA.attr('href') || '';
      const slug = this._slugFromUrl(href);
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const title = coverA.attr('title') || $(el).find('.manga-list-1-item-title a').text().trim();
      if (!title) return;

      const cover = $(el).find('img.manga-list-1-cover').first().attr('src') || null;
      const ratingRaw = $(el).find('.item-score').first().text().trim();
      const rating = ratingRaw && !isNaN(parseFloat(ratingRaw)) && parseFloat(ratingRaw) > 0
        ? Math.round(parseFloat(ratingRaw) * 100) / 100 : null;
      const latestCh = $(el).find('.manga-list-1-item-subtitle a').first().text().trim() || null;

      items.push({ title, slug, cover, rating, latestChapter: latestCh });
    });

    return items;
  }

  async _fetchListing(url, pageNum) {
    const html = await getHtml(url, { headers: this._headers() });
    const $ = cheerio.load(html);
    const data = this._parseCardList($);

    // Pagination dari .pager-list a — format href="/directory/2.html?latest"
    let maxPage = pageNum;
    $('.pager-list a').each((_, el) => {
      const href = $(el).attr('href') || '';
      const m = href.match(/\/directory\/(\d+)\.html/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxPage) maxPage = n;
      }
    });
    const hasNextPage = $('.pager-list a[href*=".html"]').filter((_, el) => {
      const href = $(el).attr('href') || '';
      const m = href.match(/\/directory\/(\d+)\.html/);
      return m && parseInt(m[1], 10) === pageNum + 1;
    }).length > 0 || (data.length >= PAGE_SIZE && maxPage > pageNum);

    return { data, hasNextPage, maxPage: maxPage > pageNum ? maxPage : null };
  }

  _buildListUrl(sort, page) {
    // Sort params: latest=?latest, news=?news, po=?po, rating=?rating
    // Pagination: /directory/2.html?latest
    const sortMap = {
      latest:  '?latest',
      newest:  '?news',
      popular: '?po',
      rating:  '?rating',
    };
    const qs = sortMap[sort] || '?latest';
    const pagePart = page > 1 ? `${page}.html` : '';
    return `${this.baseUrl}/directory/${pagePart}${qs}`;
  }

  // ─── Endpoints ───────────────────────────────────────────────────────────────

  async getLatest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchListing(this._buildListUrl('latest', pageNum), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getNewest(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchListing(this._buildListUrl('newest', pageNum), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getPopular(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchListing(this._buildListUrl('popular', pageNum), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getRating(page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const { data, hasNextPage, maxPage } = await this._fetchListing(this._buildListUrl('rating', pageNum), pageNum);
    return { source: this.name, page: pageNum, maxPage, hasNextPage, data };
  }

  async getGenres() {
    const html = await getHtml(`${this.baseUrl}/directory/?latest`, { headers: this._headers() });
    const $ = cheerio.load(html);
    const genres = [];
    const seen = new Set();
    // Genre links ada di .browse-bar-filter-list a[href*="/directory/"]
    // Filter yang bukan status/sort links
    const skipNames = new Set(['ALL', 'All', 'New Updated', 'Completed', 'Ongoing',
      'Popularity', 'Alphabetical', 'Rating', 'Chapters', 'News']);
    $('a[href*="/directory/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const name = $(el).text().trim();
      if (!name || skipNames.has(name)) return;
      // Harus match pola /directory/genre/
      const m = href.match(/\/directory\/([a-z_-]+)\/?(?:\?|$)/);
      if (!m) return;
      const slug = m[1];
      if (!slug || seen.has(slug)) return;
      seen.add(slug);
      genres.push({ name, slug });
    });
    return genres;
  }

  async getByGenre(genre, page = 1, options = {}) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const cleanGenre = String(genre || '').trim().toLowerCase();
    if (!cleanGenre) throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');
    const sortMap = { latest: 'latest', newest: 'news', popular: 'po', rating: 'rating' };
    const sortParam = sortMap[options.sort || options.order || 'latest'] || 'latest';
    const statusMap = { ongoing: 'ongoing', completed: 'completed' };
    const statusSegment = statusMap[String(options.status || '').toLowerCase()];
    // Pagination: /directory/genre/2.html?latest
    const pagePart = pageNum > 1 ? `${pageNum}.html` : '';
    const path = statusSegment
      ? `/directory/${encodeURIComponent(cleanGenre)}/${statusSegment}/${pagePart}`
      : `/directory/${encodeURIComponent(cleanGenre)}/${pagePart}`;
    const url = `${this.baseUrl}${path}?${sortParam}`;
    const { data, hasNextPage, maxPage } = await this._fetchListing(url, pageNum);
    return { source: this.name, genre: cleanGenre, page: pageNum, maxPage, hasNextPage, data };
  }

  async search(query, page = 1) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const q = encodeURIComponent(String(query || '').trim());
    const pageParam = pageNum > 1 ? `&page=${pageNum}` : '';
    const url = `${this.baseUrl}/search?title=${q}${pageParam}`;
    const html = await getHtml(url, { headers: this._headers() });
    const $ = cheerio.load(html);
    const data = this._parseCardList($);
    let maxPage = pageNum;
    $('.pager-list a').each((_, el) => {
      const href = $(el).attr('href') || '';
      const m = href.match(/page=(\d+)/);
      if (m) { const n = parseInt(m[1], 10); if (n > maxPage) maxPage = n; }
    });
    const hasNextPage = maxPage > pageNum;
    return { source: this.name, query: String(query || '').trim(), page: pageNum, maxPage: maxPage > pageNum ? maxPage : null, hasNextPage, data };
  }

  // Fanfox doesn't have type filtering — override to throw NOT_FOUND
  async getTypes() {
    throw createNotFound("Sumber 'fanfox' tidak menyediakan endpoint /types", 'NOT_FOUND');
  }

  async getDetails(slug) {
    const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '').split('/')[0];
    if (!cleanSlug) throw createBadRequest("Parameter 'slug' wajib diisi", 'INVALID_PARAMETER');

    const url = `${this.baseUrl}/manga/${cleanSlug}/`;
    let html;
    try {
      html = await getHtml(url, { headers: this._headers(`${this.baseUrl}/`) });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound(`Manga '${cleanSlug}' tidak ditemukan di Fanfox`, 'NOT_FOUND');
      throw err;
    }

    const $ = cheerio.load(html);

    const title = $('.detail-info-right-title-font').first().text().trim() || cleanSlug;
    const cover = $('.detail-info-cover-img').first().attr('src') ||
                  $('.detail-bg-img').first().attr('src') || null;

    // Status dari title tip
    const statusRaw = $('.detail-info-right-title-tip').first().text().trim().toLowerCase();
    let status = null;
    if (statusRaw.includes('ongoing'))   status = 'ongoing';
    else if (statusRaw.includes('completed')) status = 'completed';

    // Rating dari score
    const ratingRaw = $('.detail-info-right-score-num').first().text().trim();
    const rating = ratingRaw && !isNaN(parseFloat(ratingRaw))
      ? Math.round(parseFloat(ratingRaw) * 100) / 100 : null;

    // Author/Artist
    const authorParts = [];
    $('a[href*="/author/"], a[href*="/artist/"]').each((_, el) => {
      const name = $(el).text().trim();
      if (name) authorParts.push(name);
    });
    const author = authorParts.length ? [...new Set(authorParts)].join(', ') : null;

    // Synopsis dari fullcontent
    const synopsis = $('p.fullcontent').first().text().trim() || null;

    // Genres dari detail-info-right-tag-list a
    const genres = [];
    const seenG = new Set();
    $('.detail-info-right-tag-list a[href*="/directory/"]').each((_, el) => {
      const name = $(el).text().trim();
      if (!name || seenG.has(name)) return;
      seenG.add(name);
      const href = $(el).attr('href') || '';
      const m = href.match(/\/directory\/([^/?#]+)/);
      genres.push({ name, slug: m ? m[1] : name.toLowerCase().replace(/\s+/g, '_') });
    });

    // Extract comicid dari inline script
    const comicid = (html.match(/var\s+comicid\s*=\s*"?(\d+)"?/) || [])[1] || null;

    // Chapter list dari /template-{comicid}-s2/ (s2 = newest first)
    const chapters = [];
    if (comicid) {
      try {
        const chHtml = await getHtml(
          `${this.baseUrl}/template-${comicid}-s2/`,
          { headers: this._headers(url) }
        );
        const $c = cheerio.load(chHtml);
        const seenCh = new Set();
        $c('li').each((_, el) => {
          const a = $c(el).find('a[href*="/manga/"]').first();
          const href = a.attr('href') || '';
          if (!href || seenCh.has(href)) return;
          seenCh.add(href);
          // Title format: "Vol.09 Ch.300 - Bye-Bye     Nov 05,2011"
          const rawText = a.text().trim();
          // Split title and date — date is after multiple spaces
          const dateMatch = rawText.match(/\s{3,}(.+)$/);
          const chTitle = dateMatch ? rawText.replace(dateMatch[0], '').trim() : rawText;
          const date = dateMatch ? dateMatch[1].trim() : null;
          chapters.push({
            title: chTitle,
            slug: `${this.baseUrl}${href}`,
            endpoint: `/api/sources/${this.name}/chapter/${encodeURIComponent(this.baseUrl + href)}`,
            date,
          });
        });
      } catch (_) {}
    }
    // scrape HTML sudah newest first, tidak perlu reverse

    return {
      source: this.name,
      title,
      cover,
      synopsis,
      status,
      author,
      rating,
      genres,
      totalChapters: chapters.length,
      chapters,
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
      const padded = chNum.padStart(3, '0');
      chapterUrl = `${this.baseUrl}/manga/${rawSlug}/c${padded}/1.html`;
    }

    let html;
    try {
      html = await getHtml(chapterUrl, { headers: this._headers(this.baseUrl) });
    } catch (err) {
      if (err.statusCode === 404) throw createNotFound('Chapter tidak ditemukan di Fanfox', 'NOT_FOUND');
      throw err;
    }

    const $ = cheerio.load(html);

    // Extract chapterid dan imagecount dari inline script
    const chapterid = (html.match(/var\s+chapterid\s*=\s*(\d+)/) || [])[1];
    const imagecount = parseInt((html.match(/var\s+imagecount\s*=\s*(\d+)/) || [])[1] || '0', 10);

    if (!chapterid || !imagecount) throw createBadGateway('Gagal menemukan info chapter dari Fanfox', 'UPSTREAM_ERROR');

    // Fetch gambar per halaman via chapterfun.ashx
    const ajaxHeaders = {
      ...this._headers(chapterUrl),
      'X-Requested-With': 'XMLHttpRequest',
    };

    const images = [];
    const seen = new Set();
    for (let p = 1; p <= imagecount; p++) {
      try {
        const resp = await getHtml(
          `${this.baseUrl}/chapterfun.ashx?cid=${chapterid}&page=${p}&key=`,
          { headers: ajaxHeaders }
        );
        // Response adalah packed eval() yang set var d = [url1, url2]
        const sandbox = {};
        try { vm.runInNewContext(resp, sandbox); } catch (_) {}
        const arr = Array.isArray(sandbox.d) ? sandbox.d : [];
        // arr[0] = current page image, arr[1] = preload next
        const imgUrl = arr[0];
        if (imgUrl && !seen.has(imgUrl)) {
          seen.add(imgUrl);
          images.push(imgUrl.startsWith('//') ? `https:${imgUrl}` : imgUrl);
        }
        // Small delay to avoid rate limiting
        if (p < imagecount) await new Promise(r => setTimeout(r, 300));
      } catch (_) {}
    }

    if (!images.length) throw createBadGateway('Gagal menemukan gambar chapter dari Fanfox', 'UPSTREAM_ERROR');

    const pageTitle = $('title').text()
      .replace(/\s*-\s*Read\s+.+$/i, '')
      .replace(/\s*-\s*MangaFox.*$/i, '')
      .replace(/\s*-\s*Page\s+\d+.*$/i, '')
      .trim();

    return {
      source: this.name,
      title: pageTitle,
      totalPages: images.length,
      pages: images.map((url, index) => ({
        page: index + 1,
        url,
        directUrl: url,
        proxyUrl: `/api/proxy/image?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(`${this.baseUrl}/`)}`,
      })),
    };
  }
}

module.exports = FanfoxSource;
