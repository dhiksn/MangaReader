require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const mangaRoutes = require('./routes/manga.routes');
const proxyRoutes = require('./routes/proxy.routes');
const translateMangaRoutes  = require('./routes/translate/manga');
const translateToriiRoutes  = require('./routes/translate/torii');
const translateRuneRoutes   = require('./routes/translate/runemanga');
const { listSources } = require('./sources');
const { authorMiddleware, getAuthor } = require('./utils/responseHelper');
const { configureCors } = require('./middlewares/security');
const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');

const app = express();
const PORT = process.env.PORT || 3000;

// Trust proxy header behind reverse proxies (e.g. Nginx, Cloudflare)
app.set('trust proxy', 1);

// Pretty-print JSON responses
app.set('json spaces', 2);

// Security & Base Middlewares
app.use(configureCors());
app.use(express.json({ limit: '2mb' }));
app.use(authorMiddleware);
app.use(express.static(path.join(__dirname, '../public')));

// Chapter Test Web Reader Route
app.get('/reader', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/reader.html'));
});

// Documentation / Welcome route
app.get('/', (req, res) => {
  res.json({
    name: 'Manga Scraper REST API',
    author: getAuthor(),
    status: 'online',
    version: '1.2.0',
    availableSources: listSources(),
    endpoints: {
      sources: 'GET /api/sources',
      softkomik: {
        popular: 'GET /api/sources/softkomik/popular?page=1',
        latest: 'GET /api/sources/softkomik/latest?page=1&category=all|normal|sensitive|nsfw',
        search: 'GET /api/sources/softkomik/search?q=:query&page=1',
        genres: 'GET /api/sources/softkomik/genres',
        byGenre: 'GET /api/sources/softkomik/genres/:genre?page=1',
        types: 'GET /api/sources/softkomik/types',
        byType: 'GET /api/sources/softkomik/types/:type?page=1',
        details: 'GET /api/sources/softkomik/manga/:slug',
        chapter: 'GET /api/sources/softkomik/chapter/:slug/:chapter?cdn=cdn1|cdn2|cdn3',
      },
      komiku: {
        latest: 'GET /api/sources/komiku/latest?page=1',
        list: 'GET /api/sources/komiku/list?page=1&letter=:letter',
        popular: 'GET /api/sources/komiku/popular?page=1',
        search: 'GET /api/sources/komiku/search?q=:query&page=1',
        genres: 'GET /api/sources/komiku/genres',
        byGenre: 'GET /api/sources/komiku/genres/:genre?page=1',
        types: 'GET /api/sources/komiku/types',
        byType: 'GET /api/sources/komiku/types/:type?page=1',
        details: 'GET /api/sources/komiku/manga/:slug',
        chapter: 'GET /api/sources/komiku/chapter/:slug/:chapter',
      },
      hwago: {
        popular: 'GET /api/sources/hwago/popular?page=1',
        latest: 'GET /api/sources/hwago/latest?page=1',
        rating: 'GET /api/sources/hwago/rating?page=1',
        az: 'GET /api/sources/hwago/az?page=1',
        list: 'GET /api/sources/hwago/list?page=1&sort=latest|popular|rating|az&status=&type=&genre=',
        search: 'GET /api/sources/hwago/search?q=:query&page=1',
        genres: 'GET /api/sources/hwago/genres',
        byGenre: 'GET /api/sources/hwago/genres/:genre?page=1',
        types: 'GET /api/sources/hwago/types',
        byType: 'GET /api/sources/hwago/types/:type?page=1',
        details: 'GET /api/sources/hwago/manga/:slug',
        chapter: 'GET /api/sources/hwago/chapter/:slug/:chapter',
      },
      doujindesu: {
        latest: 'GET /api/sources/doujindesu/latest?page=1',
        oldest: 'GET /api/sources/doujindesu/oldest?page=1',
        rating: 'GET /api/sources/doujindesu/rating?page=1',
        az: 'GET /api/sources/doujindesu/az?page=1',
        popular: 'GET /api/sources/doujindesu/popular?page=1',
        search: 'GET /api/sources/doujindesu/search?q=:query&page=1',
        genres: 'GET /api/sources/doujindesu/genres',
        byGenre: 'GET /api/sources/doujindesu/genres/:genre?page=1',
        types: 'GET /api/sources/doujindesu/types',
        byType: 'GET /api/sources/doujindesu/types/:type?page=1',
        details: 'GET /api/sources/doujindesu/manga/:slug',
        chapter: 'GET /api/sources/doujindesu/chapter/:slug/:chapter',
      },
      komiktap: {
        latest: 'GET /api/sources/komiktap/latest?page=1',
        popular: 'GET /api/sources/komiktap/popular?page=1',
        newest: 'GET /api/sources/komiktap/newest?page=1',
        az: 'GET /api/sources/komiktap/az?page=1',
        za: 'GET /api/sources/komiktap/za?page=1',
        list: 'GET /api/sources/komiktap/list?page=1&sort=latest|popular|newest|az|za&status=&type=&genre=',
        search: 'GET /api/sources/komiktap/search?q=:query&page=1',
        genres: 'GET /api/sources/komiktap/genres',
        byGenre: 'GET /api/sources/komiktap/genres/:genre?page=1',
        types: 'GET /api/sources/komiktap/types',
        byType: 'GET /api/sources/komiktap/types/:type?page=1',
        details: 'GET /api/sources/komiktap/manga/:slug',
        chapter: 'GET /api/sources/komiktap/chapter/:slug/:chapter',
      },
    },
  });
});

// Mount Routes
app.use('/api', mangaRoutes);
app.use('/api/proxy', proxyRoutes);
app.use('/api/manga/translate', translateMangaRoutes);
app.use('/api/torii/translate', translateToriiRoutes);
app.use('/api/runemanga/translate', translateRuneRoutes);

// 404 Handler for unmatched routes
app.use(notFoundHandler);

// Global Centralized Error Handler
app.use(errorHandler);

// ── RuneManga token expiry check ─────────────────────────
async function checkRunemangaToken() {
  const { decodePayload, getValidToken } = require('./services/runemanga');
  let token = process.env.RUNEMANGA_TOKEN;
  const hasCookie = Boolean(process.env.RUNEMANGA_COOKIE);

  if (!token && !hasCookie) {
    console.warn(`[runemanga] ⚠️  RUNEMANGA_TOKEN / RUNEMANGA_COOKIE belum diset di .env`);
    console.warn(`[runemanga]    Set via: POST /api/runemanga/translate/token`);
    return;
  }

  // If token is missing or expired/invalid and RUNEMANGA_COOKIE is available, auto-refresh now
  if (hasCookie) {
    try {
      token = await getValidToken();
    } catch (err) {
      console.error(`[runemanga] ❌ Auto-refresh token gagal: ${err.message}`);
      console.error(`[runemanga]    Update cookie/token via: POST /api/runemanga/translate/token`);
      return;
    }
  }

  try {
    const payload = decodePayload(token);
    if (!payload) {
      console.warn(`[runemanga] ⚠️  Token tidak bisa di-decode, pastikan format token benar`);
      return;
    }
    const exp = payload.exp ? payload.exp * 1000 : null;
    if (!exp) return;

    const now       = Date.now();
    const msLeft    = exp - now;
    const daysLeft  = Math.floor(msLeft / (1000 * 60 * 60 * 24));
    const hoursLeft = Math.floor((msLeft % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minsLeft  = Math.max(0, Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60)));
    const expiresAt = new Date(exp).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const cookieTag = hasCookie ? ' [auto-refresh cookie aktif]' : '';

    if (msLeft <= 0) {
      console.error(`[runemanga] ❌ Token EXPIRED sejak ${expiresAt}`);
      console.error(`[runemanga]    Update via: POST /api/runemanga/translate/token`);
    } else if (daysLeft < 1 && hoursLeft < 1) {
      console.log(`[runemanga] ✅ Token valid${cookieTag}, expires dalam ${minsLeft} menit (${expiresAt})`);
    } else if (daysLeft < 1) {
      console.log(`[runemanga] ✅ Token valid${cookieTag}, expires dalam ${hoursLeft} jam ${minsLeft} menit (${expiresAt})`);
    } else {
      console.log(`[runemanga] ✅ Token valid${cookieTag}, expires dalam ${daysLeft} hari ${hoursLeft} jam (${expiresAt})`);
    }
  } catch {
    console.warn(`[runemanga] ⚠️  Token tidak bisa di-decode, pastikan format token benar`);
  }
}

// Start Server
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`===============================================`);
    console.log(` Manga Scraper API running on http://localhost:${PORT}`);
    console.log(` Active Sources: ${listSources().map((s) => s.id).join(', ')}`);
    console.log(`===============================================`);
    checkRunemangaToken();
    // Re-check setiap 12 jam
    setInterval(checkRunemangaToken, 12 * 60 * 60 * 1000);
  });
}

module.exports = app;
