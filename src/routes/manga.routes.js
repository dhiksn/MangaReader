const express = require('express');
const { getSource, listSources } = require('../sources');
const BaseSource = require('../sources/BaseSource');
const { createNotFound, createBadRequest } = require('../utils/errors');
const { formatPagination, isPaginationValid } = require('../utils/responseHelper');
const {
  validatePageParam,
  validateCategoryParam,
  validateSlugParam,
} = require('../middlewares/security');

const router = express.Router();

/**
 * Middleware to resolve and validate the requested source.
 */
function resolveSource(req, res, next) {
  const sourceName = req.params.source;
  if (!sourceName) {
    return next(createBadRequest("Parameter 'source' wajib diisi", 'INVALID_PARAMETER'));
  }

  const source = getSource(sourceName);
  if (!source) {
    const available = listSources().map((s) => s.id).join(', ');
    return next(
      createNotFound(
        `Sumber manga '${sourceName}' tidak ditemukan. Pilihan tersedia: ${available}`,
        'NOT_FOUND'
      )
    );
  }
  req.mangaSource = source;
  next();
}

/**
 * Validate that a requested page number does not exceed maximum pages or return empty data.
 * Throws 404 NOT_FOUND if page > 1 and out of bounds.
 */
function validatePageBounds(page, result) {
  if (page <= 1) return;
  const maxPage = result.maxPage || result.pagination?.maxPage;
  if ((maxPage && page > maxPage) || (result.data && result.data.length === 0)) {
    throw createNotFound(
      `Halaman ${page} tidak ditemukan${maxPage ? ` (maksimal halaman ${maxPage})` : ''}`,
      'NOT_FOUND'
    );
  }
}

/**
 * GET /api/sources
 * List all available manga sources.
 */
router.get('/sources', (req, res) => {
  res.json({
    success: true,
    data: listSources(),
  });
});

/**
 * GET /api/sources/:source/popular?page=1
 * Get popular manga list for a source.
 */
router.get('/sources/:source/popular', resolveSource, async (req, res, next) => {
  try {
    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getPopular(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/latest?page=1
 * Get latest manga list for a source.
 * - Softkomik: category=all|normal|sensitive|nsfw
 * - Komiku: scrapes from https://komiku.org/pustaka/ (supports orderby, tipe, genre, status)
 */
router.get('/sources/:source/latest', resolveSource, async (req, res, next) => {
  try {
    const page = validatePageParam(req.query.page);
    let options = req.query;
    if (req.mangaSource.name === 'softkomik' || req.query.category) {
      options = validateCategoryParam(req.query.category);
    }

    const result = await req.mangaSource.getLatest(page, options);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      ...(result.sort ? { sort: result.sort } : {}),
      ...(result.from ? { from: result.from } : {}),
      ...(result.category ? { category: result.category } : {}),
      ...(result.orderby ? { orderby: result.orderby } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/rating?page=1
 * Get top rated manga list for a source.
 * - Hwago: https://02.hwago.xyz/browse?sort=rating
 */
router.get('/sources/:source/rating', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getRating !== 'function') {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /rating`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getRating(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      sort: result.sort || 'rating',
      ...(result.from ? { from: result.from } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/chapters?page=1
 * Get manga list sorted by most chapters for a source.
 */
router.get('/sources/:source/chapters', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getChapters !== 'function') {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /chapters`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getChapters(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      sort: result.sort || 'chapters',
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/az?page=1
 * Get alphabetical A-Z manga list for a source.
 * - Hwago: https://02.hwago.xyz/browse?sort=az
 */
router.get(['/sources/:source/az', '/sources/:source/alphabetical'], resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getAz !== 'function') {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /az`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getAz(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      sort: result.sort || 'az',
      ...(result.from ? { from: result.from } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/za?page=1
 * Get alphabetical Z-A manga list for a source.
 */
router.get('/sources/:source/za', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getZa !== 'function') {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /za`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getZa(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      sort: result.sort || 'za',
      ...(result.from ? { from: result.from } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/popular18?page=1
 * Get adult/18+ popular manga list for a source.
 */
router.get('/sources/:source/popular18', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getPopular18 !== 'function') {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /popular18`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getPopular18(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**?page=1
 * Get oldest manga list for a source.
 * - DoujinDesu: /api/manga?sort=oldest
 * - Shinigami: /manga/list?sort=latest&sort_order=asc
 */
router.get('/sources/:source/oldest', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getOldest !== 'function') {
      if (
        typeof req.mangaSource.getList === 'function' &&
        req.mangaSource.getList !== BaseSource.prototype.getList
      ) {
        const page = validatePageParam(req.query.page);
        const result = await req.mangaSource.getList(page, { ...req.query, sort: 'oldest' });
        validatePageBounds(page, result);
        const pagination =
          result.pagination !== undefined
            ? result.pagination
            : formatPagination({
                page,
                maxPage: result.maxPage,
                hasNextPage: result.hasNextPage,
              });
        return res.json({
          success: true,
          source: result.source || req.mangaSource.name,
          sort: 'oldest',
          ...(result.from ? { from: result.from } : {}),
          data: result.data || [],
          ...(isPaginationValid(pagination) ? { pagination } : {}),
        });
      }
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /oldest`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getOldest(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      sort: result.sort || 'oldest',
      ...(result.from ? { from: result.from } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/newest?page=1
 * Get newest added/released manga list for a source.
 * - KomikTap: https://komiktap.info/manga/?order=latest
 */
router.get('/sources/:source/newest', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getNewest !== 'function') {
      if (
        typeof req.mangaSource.getList === 'function' &&
        req.mangaSource.getList !== BaseSource.prototype.getList
      ) {
        const page = validatePageParam(req.query.page);
        const result = await req.mangaSource.getList(page, { ...req.query, sort: 'newest' });
        validatePageBounds(page, result);
        const pagination =
          result.pagination !== undefined
            ? result.pagination
            : formatPagination({
                page,
                maxPage: result.maxPage,
                hasNextPage: result.hasNextPage,
              });

        return res.json({
          success: true,
          source: result.source || req.mangaSource.name,
          sort: result.sort || 'newest',
          ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
          data: result.data || [],
          ...(isPaginationValid(pagination) ? { pagination } : {}),
        });
      }

      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /newest`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getNewest(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      sort: result.sort || 'newest',
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/trending?page=1
 * Get trending manga list for a source (e.g. Lunarx sort=trending).
 */
router.get('/sources/:source/trending', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getTrending !== 'function') {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /trending`,
        'NOT_FOUND'
      );
    }
    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getTrending(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({ page, maxPage: result.maxPage, hasNextPage: result.hasNextPage });
    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/bookmark?page=1
 * Get bookmarked / most favorite manga list for a source.
 * - Shinigami: scrapes from /manga/list?sort=bookmark
 */
router.get(['/sources/:source/bookmark', '/sources/:source/favorites'], resolveSource, async (req, res, next) => {
  try {
    if (
      typeof req.mangaSource.getList !== 'function' ||
      req.mangaSource.getList === BaseSource.prototype.getList
    ) {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /bookmark`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getList(page, { sort: 'bookmark' });
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      sort: 'bookmark',
      ...(result.from ? { from: result.from } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/list?page=1
 * Get directory / catalog list of manga.
 * - Komiku: scrapes from https://komiku.org/daftar-komik/ (supports query params: page, letter/huruf)
 */
router.get('/sources/:source/list', resolveSource, async (req, res, next) => {
  try {
    if (
      typeof req.mangaSource.getList !== 'function' ||
      req.mangaSource.getList === BaseSource.prototype.getList
    ) {
      throw createNotFound(
        `Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /list`,
        'NOT_FOUND'
      );
    }

    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getList(page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      ...(result.from ? { from: result.from } : {}),
      ...(result.letter ? { letter: result.letter } : {}),
      ...(result.sort ? { sort: result.sort } : {}),
      ...(result.status ? { status: result.status } : {}),
      ...(result.type ? { type: result.type } : {}),
      ...(result.genre ? { genre: result.genre } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/search?q=query&page=1
 * Search manga across a source.
 */
router.get('/sources/:source/search', resolveSource, async (req, res, next) => {
  try {
    const rawQuery = req.query.q || req.query.query;
    if (!rawQuery || typeof rawQuery !== 'string' || !rawQuery.trim()) {
      throw createBadRequest(
        'Parameter query "q" wajib diisi (contoh: ?q=magic)',
        'INVALID_PARAMETER'
      );
    }
    const query = rawQuery.trim();
    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.search(query, page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    const isEmpty = !result.data || result.data.length === 0;
    res.json({
      success: !isEmpty,
      source: result.source || req.mangaSource.name,
      query,
      ...(result.sort ? { sort: result.sort } : req.query.sort ? { sort: req.query.sort } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: isEmpty
        ? { message: `Tidak ada hasil untuk "${query}"` }
        : result.data,
      ...(isPaginationValid(pagination) && !isEmpty ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/genres
 * Get list of all available genres for a source.
 */
router.get('/sources/:source/genres', resolveSource, async (req, res, next) => {
  try {
    if (req.query.genre || req.query.genres) {
      const genre = req.query.genre || req.query.genres;
      const page = validatePageParam(req.query.page);
      const result = await req.mangaSource.getByGenre(genre, page, req.query);
      validatePageBounds(page, result);
      const pagination =
        result.pagination !== undefined
          ? result.pagination
          : formatPagination({
              page,
              maxPage: result.maxPage,
              hasNextPage: result.hasNextPage,
            });

      return res.json({
        success: true,
        source: result.source || req.mangaSource.name,
        genre: result.genre || genre,
        ...(result.genres ? { genres: result.genres } : {}),
        ...(result.sort ? { sort: result.sort } : {}),
        ...(result.from ? { from: result.from } : {}),
        ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
        data: result.data || [],
        ...(isPaginationValid(pagination) ? { pagination } : {}),
      });
    }

    const genres = await req.mangaSource.getGenres();
    res.json({
      success: true,
      source: req.mangaSource.name,
      data: genres,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/genres/:genre?page=1
 * Get manga list filtered by genre.
 */
router.get('/sources/:source/genres/:genre', resolveSource, async (req, res, next) => {
  try {
    const genre = String(req.params.genre || '').trim();
    if (!genre) {
      throw createBadRequest("Parameter 'genre' wajib diisi", 'INVALID_PARAMETER');
    }
    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getByGenre(genre, page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      genre: result.genre || genre,
      ...(result.genres ? { genres: result.genres } : {}),
      ...(result.sort ? { sort: result.sort } : {}),
      ...(result.from ? { from: result.from } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/tema
 * Get list of available tema for a source (e.g. komikindoch).
 */
router.get('/sources/:source/tema', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getTema !== 'function') {
      throw createNotFound(`Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /tema`, 'NOT_FOUND');
    }
    const data = await req.mangaSource.getTema();
    res.json({ success: true, source: req.mangaSource.name, data });
  } catch (err) { next(err); }
});

/**
 * GET /api/sources/:source/demografis
 * Get list of available demografis for a source (e.g. komikindoch).
 */
router.get('/sources/:source/demografis', resolveSource, async (req, res, next) => {
  try {
    if (typeof req.mangaSource.getDemografis !== 'function') {
      throw createNotFound(`Sumber '${req.mangaSource.name}' tidak menyediakan endpoint /demografis`, 'NOT_FOUND');
    }
    const data = await req.mangaSource.getDemografis();
    res.json({ success: true, source: req.mangaSource.name, data });
  } catch (err) { next(err); }
});

/**
 * GET /api/sources/:source/types
 * Get list of available manga types ('manga', 'manhwa', 'manhua').
 */
router.get('/sources/:source/types', resolveSource, async (req, res, next) => {
  try {
    const types = await req.mangaSource.getTypes();
    res.json({
      success: true,
      source: req.mangaSource.name,
      data: types,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/types/:type?page=1
 * Get manga list filtered by type ('manga', 'manhwa', 'manhua').
 */
router.get('/sources/:source/types/:type', resolveSource, async (req, res, next) => {
  try {
    const rawType = String(req.params.type || '').trim().toLowerCase();
    const rawTypes =
      typeof req.mangaSource.getTypes === 'function'
        ? await req.mangaSource.getTypes()
        : ['manga', 'manhwa', 'manhua'];
    const validTypes = Array.isArray(rawTypes)
      ? rawTypes.map((t) => (typeof t === 'string' ? t.toLowerCase() : (t.id || t.slug || t.name || '').toLowerCase()))
      : ['manga', 'manhwa', 'manhua'];
    if (!validTypes.includes(rawType)) {
      throw createBadRequest(
        `Tipe '${rawType}' tidak valid. Pilihan tersedia: ${validTypes.join(', ')}`,
        'INVALID_PARAMETER'
      );
    }
    const page = validatePageParam(req.query.page);
    const result = await req.mangaSource.getByType(rawType, page, req.query);
    validatePageBounds(page, result);
    const pagination =
      result.pagination !== undefined
        ? result.pagination
        : formatPagination({
            page,
            maxPage: result.maxPage,
            hasNextPage: result.hasNextPage,
          });

    res.json({
      success: true,
      source: result.source || req.mangaSource.name,
      type: result.type || rawType,
      ...(result.from ? { from: result.from } : {}),
      ...(result.orderby ? { orderby: result.orderby, order: result.order } : {}),
      data: result.data || [],
      ...(isPaginationValid(pagination) ? { pagination } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/manga/:slug
 * Get full manga details, synopsis, and chapters.
 */
router.get('/sources/:source/manga/:slug', resolveSource, async (req, res, next) => {
  try {
    const slug = validateSlugParam(req.params.slug);
    const { source, ...rest } = await req.mangaSource.getDetails(slug);

    // Strip internal-only fields from chapters before sending response
    if (Array.isArray(rest.chapters)) {
      rest.chapters = rest.chapters.map(({ id, rawSlug, chapterNumber, chapterId, ...pub }) => pub);
    }

    res.json({ success: true, source, data: rest });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/sources/:source/chapter/:slug/:chapter?server=1|2|3|4&cdn=cdn1|cdn2|cdn3
 * Get chapter image pages with selectable server/CDN (shinigami & softkomik).
 */
router.get('/sources/:source/chapter/:slug/:chapter', resolveSource, async (req, res, next) => {
  try {
    const slug = validateSlugParam(req.params.slug);
    const chapter = String(req.params.chapter || '').trim();
    if (!chapter) {
      throw createBadRequest("Parameter 'chapter' wajib diisi", 'INVALID_PARAMETER');
    }

    let serverParam;
    if (req.mangaSource.name === 'shinigami') {
      serverParam = parseInt(req.query.server || req.query.cdn, 10) || 1;
    } else if (req.mangaSource.name === 'softkomik') {
      const rawCdn = req.query.cdn || (req.query.server ? `cdn${req.query.server}` : 'cdn1');
      serverParam = String(rawCdn).toLowerCase().trim();
    } else {
      serverParam = req.query.server || req.query.cdn;
    }

    const { source, ...result } = await req.mangaSource.getPages(slug, chapter, serverParam);
    const host = req.get('host');
    const protocol = req.protocol;
    const baseUrl = `${protocol}://${host}`;

    const formattedPages = (result.pages || []).map((p) => {
      const directUrl = p.directUrl || p.url;
      const proxyStr = p.proxyUrl || p.proxyPath || (directUrl ? `/api/proxy/image?url=${encodeURIComponent(directUrl)}` : '');
      const fullProxy = proxyStr.startsWith('http')
        ? proxyStr
        : (proxyStr ? `${baseUrl}${proxyStr.startsWith('/') ? '' : '/'}${proxyStr}` : directUrl);
      return {
        page: p.page,
        url: result.noProxy ? directUrl : fullProxy,
        directUrl,
        proxyUrl: result.noProxy ? directUrl : fullProxy,
      };
    });

    res.json({
      success: true,
      source,
      data: {
        ...result,
        pages: formattedPages,
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
