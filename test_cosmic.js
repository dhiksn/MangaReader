const BASE_API = 'https://cdncid.csmcscns.id';
const BASE_WEB = 'https://04.cosmicscans.to';

// From the puppeteer output above
const sessionId = '7aaff714bf8617e597a0ab6df4cc6a6f';
const axisKeys = [
  'e6774566b46d2d438756e9549177a2814f78021d272d2c5d0bb4a23bd6ec671d',
  'c94b5c6aacaa7c63010e55ebd1aa2a17ae4028b26a96b70200414a988c9a55f5'
];
const imgRUrl0 = `${BASE_API}/v1/manga/img/r/7aaff714bf8617e597a0ab6df4cc6a6f.7fH7Aar8MfwEj5DqDPOpTcSn-8ZbyP86dTor9lobP8o.vS4yGcnDURBpZyGKo8sHfMsuBdYP5d9rdCBn--T7JYGsOXFblptGUjY3Y97knRkilngbig`;
const imgRUrl1 = `${BASE_API}/v1/manga/img/r/7aaff714bf8617e597a0ab6df4cc6a6f.3zGRFdBScgWVon8HO6X_j_r1bYTNFtAQt-J7HWDdhPQ.vS4yGcnDURBpZyGKo8sHfMsuBdYP5d9rdCBn--T7JYGsOXFblppGUjY3Y97knRkilngbhA`;

const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Referer': BASE_WEB + '/',
  'Accept': 'image/webp,image/apng,image/*,*/*',
};

async function main() {
  // 1. Test if the captured img/r URLs work
  console.log('=== Testing captured img/r URLs ===');
  for (const url of [imgRUrl0, imgRUrl1]) {
    const r = await fetch(url, { headers: H });
    const buf = Buffer.from(await r.arrayBuffer());
    console.log(`URL: ...${url.slice(-30)}`);
    console.log(`  status=${r.status} type=${r.headers.get('content-type')} size=${buf.length} real=${buf.length > 50000}`);
  }

  // 2. Try /img/session with sessionId as cookie
  console.log('\n=== /img/session with cookie ===');
  const r2 = await fetch(`${BASE_API}/v1/manga/img/session`, {
    headers: { ...H, 'Accept': 'application/json', 'Cookie': `cosmic_session=${sessionId}` }
  });
  console.log('status:', r2.status, await r2.text().then(t => t.substring(0, 200)));

  // 3. Try readingPage with sessionId as query param
  console.log('\n=== readingPage with sessionId param ===');
  const chSlug = 'tensei-shitara-ken-deshita-chapter-1';
  for (const url of [
    `${BASE_API}/v1/manga/readingPage/${chSlug}?sessionId=${sessionId}`,
    `${BASE_API}/v1/manga/readingPage/${chSlug}?session=${sessionId}`,
    `${BASE_API}/v1/manga/readingPage/${chSlug}?sid=${sessionId}`,
  ]) {
    const r = await fetch(url, { headers: { ...H, 'Accept': 'application/json' } });
    const d = await r.json().catch(() => null);
    const ch0 = d?.data?.chapters?.[0];
    console.log(`${url.split('?')[1]}: status=${r.status} ch[0]=${ch0}`);
    if (ch0 && !ch0.includes('trap')) { console.log('  REAL URL FOUND!'); break; }
  }

  // 4. Try POST readingPage with sessionId
  console.log('\n=== POST readingPage with body ===');
  for (const body of [
    { sessionId },
    { session_id: sessionId },
    { sid: sessionId },
    { sessionId, axisKeys },
  ]) {
    const r = await fetch(`${BASE_API}/v1/manga/readingPage/${chSlug}`, {
      method: 'POST',
      headers: { ...H, 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => null);
    const ch0 = d?.data?.chapters?.[0];
    console.log(`body=${JSON.stringify(Object.keys(body))}: status=${r.status} ch[0]=${ch0?.substring(0, 60)}`);
    if (ch0 && !ch0.includes('trap')) { console.log('  REAL URL FOUND!'); break; }
  }

  // 5. Analyze token structure - what are the two parts?
  // token0: 7fH7Aar8MfwEj5DqDPOpTcSn-8ZbyP86dTor9lobP8o (base64url ~44 chars = 32 bytes)
  // token1: vS4yGcnDURBpZyGKo8sHfMsuBdYP5d9rdCBn--T7JYGsOXFblptGUjY3Y97knRkilngbig (base64url ~72 chars = 54 bytes?)
  const fullToken = '7fH7Aar8MfwEj5DqDPOpTcSn-8ZbyP86dTor9lobP8o.vS4yGcnDURBpZyGKo8sHfMsuBdYP5d9rdCBn--T7JYGsOXFblptGUjY3Y97knRkilngbig';
  const [part1, part2] = fullToken.split('.');
  console.log('\n=== Token analysis ===');
  console.log('part1 len:', part1.length, '= ~', Math.ceil(part1.length * 3/4), 'bytes (base64url)');
  console.log('part2 len:', part2.length, '= ~', Math.ceil(part2.length * 3/4), 'bytes (base64url)');
  console.log('axisKey[0] len:', axisKeys[0].length, '(hex =', axisKeys[0].length/2, 'bytes)');
  
  // Try decode axisKey as the parts
  const ak0Buf = Buffer.from(axisKeys[0], 'hex');
  const ak0B64 = ak0Buf.toString('base64url');
  const ak1Buf = Buffer.from(axisKeys[1], 'hex');
  const ak1B64 = ak1Buf.toString('base64url');
  console.log('axisKey[0] as base64url:', ak0B64);
  console.log('axisKey[1] as base64url:', ak1B64);
  console.log('part1 matches axisKey[0]?', part1 === ak0B64);
  console.log('part2 start matches?', part2.startsWith(ak0B64.substring(0,10)));
}

main().catch(console.error);
