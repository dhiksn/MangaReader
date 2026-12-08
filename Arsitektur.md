# Arsitektur manga-api

Dokumen ini ditujukan sebagai referensi untuk membangun frontend website (UI/UX) yang mengonsumsi API ini.

---

## Stack & Deployment

| Komponen | Detail |
|---|---|
| Runtime | Node.js (CommonJS) |
| Framework | Express 4 |
| Scraping | cheerio (HTML), axios, native `fetch` |
| Headless Browser | puppeteer 25 + puppeteer-extra-plugin-stealth |
| CF Bypass | cf-clearance-scraper (lokal port 5005) atau solver.dhiksn.my.id |
| Deploy | PM2 di VPS, domain via Cloudflare Proxy |
| Base URL | `https://manga.dhiksn.my.id` |

---

## Struktur Direktori

```
manga-api/
├── src/
│   ├── index.js                  ← Entry point, middleware chain, route mounting
│   ├── routes/
│   │   ├── manga.routes.js       ← Semua endpoint source (listing, detail, chapter)
│   │   └── proxy.routes.js       ← Image proxy dengan SSRF guard
│   ├── middlewares/
│   │   ├── security.js           ← CORS, rate limiter, SSRF, validator
│   │   └── errorHandler.js       ← 404 + global error handler
│   ├── sources/
│   │   ├── BaseSource.js         ← Abstract class, kontrak tiap source
│   │   ├── index.js              ← Registry semua source (Map + listSources)
│   │   └── {sourceName}/         ← Satu folder per source
│   │       └── {SourceName}Source.js
│   └── utils/
│       ├── httpClient.js         ← fetchWithHeaders, getHtml, getHtmlCf
│       ├── cfSession.js          ← Manajemen cf_clearance session (25 menit TTL)
│       ├── browserClient.js      ← Singleton puppeteer + stealth
│       ├── responseHelper.js     ← formatPagination, authorMiddleware
│       ├── errors.js             ← AppError factories
│       ├── crypto.js             ← Decrypt payload (Softkomik)
│       └── date.js               ← formatRelativeTime
├── public/
│   └── reader.html               ← Test reader (GET /reader)
├── cf-clearance-scraper/         ← Standalone CF solver service
├── hwago-proxy/                  ← Cloudflare Worker untuk Hwago
└── .env
```

---

## Environment Variables

```env
PORT=3000
API_AUTHOR=dhiksn              # Muncul di setiap response sebagai "author"
CORS_ORIGIN=*                  # Domain frontend (koma-separated atau *)
ALLOW_LOCAL_PROXY=false

# Source credentials
SOFTKOMIK_EMAIL=
SOFTKOMIK_PASSWORD=
CROTPEDIA_EMAIL=
CROTPEDIA_PASSWORD=
HOLOTOON_COOKIE=               # better-auth.session_token dari browser

# CF Solver
CF_SOLVER_URL=http://localhost:5005/cf-clearance-scraper
CF_SOLVER_AUTH_TOKEN=rahasiamu
```

---

## Semua Source (45 source terdaftar)

Dapat diambil realtime dari `GET /api/sources`. Response per source: `id`, `name`, `icon`, `sorts`.

| id | Nama | Base URL | Catatan |
|---|---|---|---|
| softkomik | Softkomik | softkomik.app | Login required untuk NSFW |
| komiku | Komiku | komiku.org | |
| hwago | Hwago | 01.hwago.com | |
| doujindesu | DoujinDesu | doujin.desu.xxx | API terenkripsi |
| shinigami | Shinigami | s1.shinigami.mx | API: api.shinigami.io/v1 |
| kiryuu | Kiryuu | v7.kiryuu.to | |
| komiktap | Komiktap | komiktap.info | |
| westmanga | WestManga | v1.westmanga.my | REST API |
| komikindo | KomikIndo | komikindo.click | |
| apkomik | Apkomik | 01.apkomik.com | CF WAF → getHtmlCf |
| bacakomik | BacaKomik | bacakomik.my | |
| lumos | Lumos | 03.lumosgg.com | |
| pixhentai | Pixhentai | pixhentai.com | NSFW |
| holotoon | Holotoon | holodek.run | Session cookie |
| ikiru | Ikiru | v1.ikiru.wtf | REST API |
| hentaicrot | Hentaicrot | hentaicrot.com | NSFW |
| voratoon | Voratoon | v10.voratoon.com | |
| luvyaa | Luvyaa | v6.luvyaa.co | CF WAF → getHtmlCf |
| crotpedia | CrotPedia | crotpedia.net | Login required |
| mihentai | Mihentai | mihentai.net | NSFW |
| maid | Maid | maid.my.id | |
| ainz | AinzScans | v3.ainzscans01.com | REST API |
| soulscans | SoulScans | s2.soulscans.fit | REST API |
| komikstation | KomikStation | komikstation.org | |
| komikindoch | KomikIndoCH | komikindo.ch | |
| sasangeyou | Sasangeyou | sasangeyou.net | |
| cgbum | CGBUM | cgbum.com | Puppeteer + PoW |
| izanamiscans | IzanamiScans | izanamiscans.my.id | |
| mangasusuku | MangaSusuku | mangasusuku.com | |
| kanzenin | Kanzenin | kanzenin.info | |
| lepoytl | Lepoytl | lepoytl.my.id | |
| yurilab | YuriLab | yurilab.top | Puppeteer untuk chapter |
| natsu | Natsu | natsu.one | |
| komikremaja | KomikRemaja | komikremaja.art | CF search → getHtmlCf |
| shirodoujin | ShiroDoujin | shirodoujin.com | |
| komikapk | KomikApk | komikapk.app | |
| fanfox | FanFox | newm.fanfox.net | |
| mangapill | Mangapill | mangapill.com | |
| dojing | Dojing | dojing.net | |
| manhwaland | ManhwaLand | link.manhwaland.land | |
| sxkomik | SXKomik | sxkomik.art | CF WAF → cfSession |
| doujinku | Doujinku | doujinku.org | CF search → getHtmlCf |
| komikmu | Komikmu | komikmu.top | |
| cosmicscans | CosmicScans | 04.cosmicscans.to | REST API + puppeteer |
| komikcast | Komikcast | v1.komikcast.ac | Next.js RSC parsing |

---

## Endpoint Reference

### Bootstrap

```
GET /api/sources
```
**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "softkomik",
      "name": "Softkomik",
      "icon": "https://...",
      "sorts": [
        { "id": "latest", "name": "Terbaru" },
        { "id": "popular", "name": "Populer" },
        { "id": "rating", "name": "Rating" },
        { "id": "az", "name": "A-Z" }
      ]
    },
    ...
  ]
}
```
> **Frontend:** panggil ini saat app pertama load. Gunakan `sorts` untuk render tombol sort yang tersedia per source. Gunakan `icon` untuk logo source.

---

### Listing Manga

Semua listing endpoint menggunakan response shape yang sama:

```
GET /api/sources/:source/latest?page=1
GET /api/sources/:source/popular?page=1
GET /api/sources/:source/newest?page=1
GET /api/sources/:source/rating?page=1
GET /api/sources/:source/az?page=1
GET /api/sources/:source/za?page=1
GET /api/sources/:source/oldest?page=1
GET /api/sources/:source/trending?page=1
GET /api/sources/:source/list?page=1&sort=latest|popular|newest|az|za|rating|oldest&status=ongoing|completed&type=manga|manhwa|manhua&genre=action
```

**Response:**
```json
{
  "success": true,
  "author": "dhiksn",
  "source": "komiktap",
  "data": [
    {
      "title": "Solo Leveling",
      "slug": "solo-leveling",
      "cover": "https://cdn.../cover.jpg",
      "type": "manhwa",
      "status": "completed",
      "latestChapter": "179",
      "rating": 9.1,
      "updatedAt": "2 jam yang lalu",
      "genres": ["Action", "Fantasy"]
    }
  ],
  "pagination": {
    "page": 1,
    "maxPage": 50,
    "nextPage": 2,
    "prevPage": null
  }
}
```

> **Catatan:** `pagination` tidak muncul jika hasil hanya 1 halaman. `maxPage` tidak selalu ada (tergantung source). Gunakan `nextPage !== null` untuk menentukan ada halaman berikutnya.

**Softkomik khusus** — filter category NSFW:
```
GET /api/sources/softkomik/latest?page=1&category=all|normal|sensitive|nsfw
```

---

### Search

```
GET /api/sources/:source/search?q=naruto&page=1
```

**Response (ada hasil):**
```json
{
  "success": true,
  "source": "komiktap",
  "query": "naruto",
  "data": [ ...items ],
  "pagination": { ... }
}
```

**Response (tidak ada hasil):**
```json
{
  "success": false,
  "source": "komiktap",
  "query": "naruto",
  "data": { "message": "Tidak ada hasil untuk \"naruto\"" }
}
```

> **Frontend:** cek `success === false` untuk tampilkan "tidak ditemukan".

---

### Genre

```
GET /api/sources/:source/genres
```
**Response:**
```json
{
  "success": true,
  "source": "komiktap",
  "data": [
    { "name": "Action", "slug": "action" },
    { "name": "Romance", "slug": "romance" }
  ]
}
```

```
GET /api/sources/:source/genres/:genre?page=1
GET /api/sources/:source/genres?genre=action&page=1
```

---

### Type

```
GET /api/sources/:source/types
GET /api/sources/:source/types/:type?page=1
```
Types: `manga`, `manhwa`, `manhua` (tergantung source).

---

### Detail Manga

```
GET /api/sources/:source/manga/:slug
```

**Response:**
```json
{
  "success": true,
  "author": "dhiksn",
  "source": "komiktap",
  "data": {
    "title": "Solo Leveling",
    "altTitle": "나 혼자만 레벨업",
    "cover": "https://cdn.../cover.jpg",
    "synopsis": "Sung Jinwoo adalah...",
    "author": "Chugong",
    "artist": "Dubu",
    "status": "completed",
    "type": "manhwa",
    "rating": 9.1,
    "genres": [
      { "name": "Action", "slug": "action" },
      { "name": "Fantasy", "slug": "fantasy" }
    ],
    "totalChapters": 179,
    "chapters": [
      {
        "title": "Chapter 179",
        "slug": "solo-leveling/179",
        "date": "12 Nov 2023"
      }
    ],
    "similar": [
      {
        "title": "The Beginning After the End",
        "slug": "the-beginning-after-the-end",
        "cover": "https://...",
        "type": "manhwa"
      }
    ]
  }
}
```

> **Frontend:** `chapters[0]` adalah chapter terbaru. `slug` di tiap chapter dipakai untuk memanggil endpoint chapter.

---

### Chapter Pages (Reader)

```
GET /api/sources/:source/chapter/:slug/:chapter
```

Contoh: `GET /api/sources/komiktap/chapter/solo-leveling/179`

Atau pakai slug langsung dari `chapters[].slug`:
`GET /api/sources/komiktap/chapter/solo-leveling%2F179`

**Response:**
```json
{
  "success": true,
  "author": "dhiksn",
  "source": "komiktap",
  "data": {
    "title": "Solo Leveling Chapter 179",
    "slug": "solo-leveling",
    "chapter": "179",
    "totalPages": 65,
    "pages": [
      {
        "page": 1,
        "url": "https://manga.dhiksn.my.id/api/proxy/image?url=https%3A...&referer=...",
        "directUrl": "https://cdn.komiktap.info/solo-leveling/179/001.jpg",
        "proxyUrl": "/api/proxy/image?url=https%3A...&referer=..."
      }
    ]
  }
}
```

> **PENTING:** Gunakan `url` atau `proxyUrl` (bukan `directUrl`) untuk render gambar — CDN mengecek Referer, akan blokir request langsung dari browser.

**Source dengan multi-CDN:**
- Softkomik: `?cdn=cdn1|cdn2|cdn3` + response berisi `availableCdns`
- Shinigami: `?server=1|2|3|4`
- Komiku: `?server=origin|s1|s2`

---

### Image Proxy

```
GET /api/proxy/image?url=<encoded_url>&referer=<optional_encoded_referer>
```

Semua gambar (cover dan pages) **harus** di-proxy melalui endpoint ini karena:
1. CDN mengecek `Referer` header
2. API otomatis inject Referer yang benar per CDN
3. SSRF protected (tidak bisa akses IP internal)
4. 24h cache headers

---

## Response Format Universal

**Sukses:**
```json
{
  "success": true,
  "author": "dhiksn",
  "source": "<sourceId>",
  "data": { ... },
  "pagination": { "page": 1, "maxPage": 50, "nextPage": 2, "prevPage": null }
}
```

**Error:**
```json
{
  "success": false,
  "author": "dhiksn",
  "source": "<sourceId>",
  "error": {
    "code": "NOT_FOUND | UPSTREAM_ERROR | INVALID_PARAMETER | ...",
    "message": "Pesan error dalam Bahasa Indonesia"
  }
}
```

**Error codes & HTTP status:**
| Code | HTTP | Keterangan |
|---|---|---|
| `INVALID_PARAMETER` | 400 | Parameter salah/kurang |
| `NOT_FOUND` | 404 | Source/manga/chapter tidak ditemukan |
| `TOO_MANY_REQUESTS` | 429 | Rate limit (120 req/menit/IP) |
| `UPSTREAM_ERROR` | 502 | Source website error/down |
| `UPSTREAM_TIMEOUT` | 502 | Source website timeout (25s) |
| `CF_CHALLENGE_FAILED` | 502 | Cloudflare challenge gagal diselesaikan |
| `CF_SOLVER_UNREACHABLE` | 502 | CF solver tidak bisa diakses |

---

## Alur Data Frontend

```
1. App Load
   └── GET /api/sources
       └── Render source picker (icon + name)

2. User pilih source + sort
   └── GET /api/sources/:source/latest?page=1
       └── Render grid manga cards

3. User klik manga card
   └── GET /api/sources/:source/manga/:slug
       └── Render detail page (cover, sinopsis, genre, chapter list)

4. User klik chapter
   └── GET /api/sources/:source/chapter/:slug/:chapter
       └── Render reader (semua pages dari data.pages[].url)

5. User klik gambar
   └── <img src="https://manga.dhiksn.my.id/api/proxy/image?url=...">
       └── Proxy inject Referer → CDN return gambar
```

---

## Pola Endpoint per Feature

### Halaman Beranda
- `GET /api/sources` → list semua source
- `GET /api/sources/{source}/latest?page=1` → manga terbaru update
- `GET /api/sources/{source}/popular?page=1` → manga populer

### Halaman Explore / Browse
- `GET /api/sources/{source}/list?sort=popular&type=manhwa&genre=action&page=1`
- `GET /api/sources/{source}/genres` → filter genre
- `GET /api/sources/{source}/types` → filter tipe

### Halaman Search
- `GET /api/sources/{source}/search?q={query}&page=1`

### Halaman Detail Manga
- `GET /api/sources/{source}/manga/{slug}`
- Render: cover, sinopsis, metadata, daftar chapter, manga serupa

### Halaman Reader
- `GET /api/sources/{source}/chapter/{slug}/{chapterNum}`
- Render: semua `pages[].url` sebagai `<img>` tags
- CDN switching: re-fetch dengan `?cdn=cdn2` jika gambar lambat (hanya Softkomik/Shinigami/Komiku)

---

## Hal Penting untuk UI

1. **Pagination tanpa `maxPage`** — beberapa source tidak tahu total halaman, hanya `hasNextPage`. Gunakan infinite scroll atau "Next" button, bukan numbered pagination.

2. **Source tidak support semua endpoint** — cek dari `sorts` di `/api/sources`. Jika source tidak ada `rating` di `sorts`, jangan render tab Rating. 404 dari endpoint yg tidak support harus di-handle gracefully.

3. **Loading state penting** — beberapa source (cgbum, yurilab) butuh waktu 15–60 detik untuk chapter pages (puppeteer PoW solving). Tampilkan spinner + estimasi waktu.

4. **Image error fallback** — jika `url` gambar gagal (CDN down), coba `directUrl` sebagai fallback, atau tampilkan placeholder.

5. **Search empty state** — `success: false` bukan error, hanya tidak ada hasil. Tampilkan "Tidak ada hasil" bukan error state.

6. **Source dengan auth (Softkomik NSFW, Crotpedia)** — chapter bisa return 502 dengan pesan "memerlukan login". Frontend bisa tampilkan pesan ini langsung dari `error.message`.

7. **Semua gambar via proxy** — `<img src={page.url}>` sudah via proxy. Jangan akses `directUrl` langsung dari browser kecuali source tidak membutuhkan Referer.
