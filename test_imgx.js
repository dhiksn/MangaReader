// Simulate what the proxy does
const { getBrowser } = require('./src/utils/browserClient');
const { closeBrowser } = require('./src/utils/browserClient');

const imgUrl = 'https://imgx-land.gmbr.pro/uploads/manga-images/n/no-sensor-tetangga-yang-baru-jadi-janda/thumbnail.jpg';

async function main() {
  console.log('Launching browser...');
  const browser = await getBrowser();
  const page = await browser.newPage();
  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');

  // Visit CDN root to get CF cookies
  console.log('Visiting CDN root...');
  try {
    await page.goto('https://imgx-land.gmbr.pro/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  } catch (_) {}

  // Fetch image via browser
  console.log('Fetching image...');
  const result = await page.evaluate(async (url) => {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) return { ok: false, status: r.status };
    const ab = await r.arrayBuffer();
    return { ok: true, size: ab.byteLength, ct: r.headers.get('content-type') };
  }, imgUrl);

  console.log('Result:', result);
  await page.close();
  await closeBrowser();
}

main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
