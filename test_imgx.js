// Contoh pengujian gambar dengan HTTP client yang meniru TLS fingerprint browser (menggunakan `impit`)
// Install dulu: npm install impit

const { Impit } = require('impit');

const imgUrl = 'http://imgx-land.gmbr.pro/uploads/manga-images/n/no-sensor-tetangga-yang-baru-jadi-janda/thumbnail.jpg'; // ganti dengan URL gambar wsrn.nl aslinya

const impit = new Impit({
  browser: 'chrome', // meniru TLS & HTTP/2 fingerprint Chrome
  ignoreCertificateErrors: false,
});

const browserHeaders = {
  'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
  'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  'Sec-Fetch-Dest': 'image',
  'Sec-Fetch-Mode': 'no-cors',
  'Sec-Fetch-Site': 'cross-site',
};

async function test(label, targetUrl, customHeaders = {}) {
  try {
    const r = await impit.fetch(targetUrl, {
      method: 'GET',
      headers: {
        ...browserHeaders,
        ...customHeaders,
      },
      followRedirects: true,
    });

    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get('content-type') || '';
    const server = r.headers.get('server') || '-';
    const cfRay = r.headers.get('cf-ray') || '-';
    const isImage = ct.includes('image') || buf.length > 10000;

    console.log(`[${label}]`);
    console.log(`  Status   : ${r.status}`);
    console.log(`  Final URL: ${(r.url || targetUrl).substring(0, 80)}`);
    console.log(`  Size     : ${buf.length} bytes | isImage: ${isImage} | CT: ${ct}`);
    console.log(`  Server   : ${server} | CF-Ray: ${cfRay}`);

    if (r.status !== 200 || !isImage) {
      const preview = buf.toString('utf8').replace(/\s+/g, ' ').slice(0, 150);
      console.log(`  Preview  : ${preview}`);
    }
    console.log('');
  } catch (e) {
    console.log(`[${label}] ERROR: ${e.message}\n`);
  }
}

(async () => {
  const httpsUrl = imgUrl.replace('http://', 'https://');
  const httpUrl = imgUrl.replace('https://', 'http://');

  await test('1. HTTPS - No Referer (TLS Chrome)', httpsUrl);
  await test('2. HTTPS - Referer wsrn.nl (TLS Chrome)', httpsUrl, {
    'Referer': 'https://wsrn.nl/',
  });
  await test('3. HTTPS - Referer manhwaland.land (TLS Chrome)', httpsUrl, {
    'Referer': 'https://manhwaland.land/',
  });
  await test('4. HTTP - Referer wsrn.nl (TLS Chrome)', httpUrl, {
    'Referer': 'https://wsrn.nl/',
  });
})();