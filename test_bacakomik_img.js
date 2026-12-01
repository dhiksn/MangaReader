const imgUrl = 'https://amatipolanyatirudesainnya.lol/media/8551042/chapter-59/d28ef126c8abef3555d408ffd06378f6/ai0m3xoH4w4QHj8q8bh3NQjDAMsZ4xazTXwrdIOz.jpg?mi_revision=2&mi_content_hash=c980f2bfcc087d3e39751e64da5f6c3b6e1efdf3ef3adc4fd237f0c177d3935a&mi_event=d29c9730-4694-4324-be3a-f68b60f7da1d&mi_cors=1';

async function test(label, headers) {
  try {
    const r = await fetch(imgUrl, { headers, signal: AbortSignal.timeout(10000) });
    const buf = Buffer.from(await r.arrayBuffer());
    console.log(`${label}: status=${r.status} size=${buf.length} type=${r.headers.get('content-type')}`);
  } catch (e) {
    console.log(`${label}: ERROR ${e.message}`);
  }
}

async function main() {
  await test('no referer',       { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' });
  await test('referer bacakomik',{ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://bacakomik.my/' });
  await test('referer self',     { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://amatipolanyatirudesainnya.lol/' });
  await test('origin bacakomik', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://bacakomik.my/', 'Origin': 'https://bacakomik.my' });
}

main();
