/**
 * Speed test: cf-clearance-scraper (local) vs JH-Solver (remote)
 * Usage: node test_solver_speed.js
 *
 * Run this on VPS:
 *   node test_solver_speed.js
 */

const axios = require('axios');
const cheerio = require('cheerio');

const TARGET      = 'https://v6.luvyaa.co';
const LISTING_URL = 'https://v6.luvyaa.co/manga/?status=&type=&order=update';
const CF_AUTH     = process.env.CF_SOLVER_AUTH_TOKEN || 'rahasiamu';

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function fetchWithSession(cookieHeader, userAgent) {
  const res = await axios.get(LISTING_URL, {
    headers: {
      'User-Agent': userAgent,
      'Cookie': cookieHeader,
      'Referer': TARGET + '/',
      'Accept': 'text/html,*/*',
      'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
    },
    timeout: 15000,
    validateStatus: null,
  });
  const $ = cheerio.load(res.data);
  const firstCard = {
    title: $('.bs .tt').first().text().trim() || null,
    cover: $('.bs img').first().attr('src') || null,
    chapter: $('.bs .epxs').first().text().trim() || null,
  };
  return { status: res.status, hasCards: $('.bs').length > 0, firstCard, totalCards: $('.bs').length };
}

// ─── Solvers ──────────────────────────────────────────────────────────────────

async function testCfScraper(solverUrl) {
  const start = Date.now();
  try {
    const body = { url: TARGET, mode: 'waf-session' };
    if (CF_AUTH) body.authToken = CF_AUTH;
    const res = await axios.post(solverUrl, body, { timeout: 120000 });
    const data = res.data;
    if (data.code !== 200) return { ok: false, ms: Date.now() - start, error: `code ${data.code}: ${data.message}` };
    const cf = (data.cookies || []).find(c => c.name === 'cf_clearance');
    if (!cf) return { ok: false, ms: Date.now() - start, error: 'no cf_clearance' };

    const cookieHeader = (data.cookies || []).map(c => `${c.name}=${c.value}`).join('; ');
    const userAgent = data.headers?.['user-agent'] || data.headers?.['User-Agent'] || '';
    const solverMs = Date.now() - start;

    const scrape = await fetchWithSession(cookieHeader, userAgent);
    return { ok: scrape.hasCards, ms: Date.now() - start, solverMs, scrape };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, error: e.message };
  }
}

async function testJhSolver(baseUrl) {
  const start = Date.now();
  try {
    const createRes = await axios.post(`${baseUrl}/api/createTask`, {
      url: TARGET, type: 'waf-session',
    }, { headers: { 'Content-Type': 'application/json' }, timeout: 30000 });

    const { jobId } = createRes.data;
    if (!jobId) return { ok: false, ms: Date.now() - start, error: 'no jobId: ' + JSON.stringify(createRes.data) };

    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 2000));
      const res = await axios.post(`${baseUrl}/api/getResult`, { jobId }, { timeout: 15000 });
      const d = res.data;
      if (d.status === 'pending' || d.status === 'processing' || d.status === 'queued') continue;
      if (!d.success) return { ok: false, ms: Date.now() - start, error: d.message || d.errorCode };

      const cookies = d.solution?.cookies || [];
      const cf = cookies.find(c => (c.name || c.key) === 'cf_clearance');
      if (!cf) return { ok: false, ms: Date.now() - start, error: 'no cf_clearance in solution' };

      const cookieHeader = cookies.map(c => `${c.name || c.key}=${c.value}`).join('; ');
      const userAgent = d.solution?.userAgent ||
                        d.solution?.headers?.['user-agent'] ||
                        d.solution?.headers?.['User-Agent'] || '';

      const solverMs = Date.now() - start;

      // Note: JH-Solver solves from their own IP, cf_clearance is IP-bound.
      // So scraping from VPS with JH's cf_clearance will 403.
      // Try anyway, and also try mode=source as alternative.
      console.log('\n[JH-Solver] UA:', userAgent.substring(0, 60));
      console.log('[JH-Solver] Cookies:', cookies.map(c => c.name||c.key).join(', '));

      const scrape = await fetchWithSession(cookieHeader, userAgent);

      // Also test mode=source (JH returns full HTML directly)
      let sourceResult = null;
      if (!scrape.hasCards) {
        console.log('[JH-Solver] 403 with session — testing mode=source...');
        try {
          const srcCreate = await axios.post(`${baseUrl}/api/createTask`, {
            url: LISTING_URL, type: 'source',
          }, { headers: { 'Content-Type': 'application/json' }, timeout: 30000 });
          const srcJobId = srcCreate.data.jobId;
          if (srcJobId) {
            const srcDeadline = Date.now() + 60000;
            while (Date.now() < srcDeadline) {
              await new Promise(r => setTimeout(r, 2000));
              const srcRes = await axios.post(`${baseUrl}/api/getResult`, { jobId: srcJobId }, { timeout: 15000 });
              const sd = srcRes.data;
              if (sd.status === 'pending' || sd.status === 'processing' || sd.status === 'queued') continue;
              if (sd.success && sd.solution?.token) {
                const $ = cheerio.load(sd.solution.token);
                sourceResult = { hasCards: $('.bs').length > 0, totalCards: $('.bs').length, firstTitle: $('.bs .tt').first().text().trim() };
                console.log('[JH-Solver mode=source] cards:', sourceResult.totalCards, '| first:', sourceResult.firstTitle);
              }
              break;
            }
          }
        } catch (e) { console.log('[JH-Solver mode=source] error:', e.message); }
      }
      return { ok: scrape.hasCards || sourceResult?.hasCards, ms: Date.now() - start, solverMs, solveTime: d.solveTime, scrape, sourceResult };
    }
    return { ok: false, ms: Date.now() - start, error: 'timeout' };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, error: e.message };
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function runTest(name, fn) {
  console.log(`\n${'─'.repeat(55)}`);
  console.log(`Testing: ${name}`);
  console.log(`URL: ${LISTING_URL}`);
  console.log(`${'─'.repeat(55)}`);

  const result = await fn();
  const status = result.ok ? '✓ OK' : '✗ FAIL';
  console.log(`Result:      ${status}`);
  console.log(`Total time:  ${(result.ms / 1000).toFixed(2)}s`);
  if (result.solverMs) console.log(`Solver only: ${(result.solverMs / 1000).toFixed(2)}s`);
  if (result.solveTime) console.log(`Solve time (reported): ${result.solveTime}`);
  if (result.error) console.log(`Error: ${result.error}`);
  if (result.scrape) {
    console.log(`\nScrape result:`);
    console.log(`  HTTP status: ${result.scrape.status}`);
    console.log(`  Cards found: ${result.scrape.totalCards}`);
    if (result.scrape.firstCard?.title) {
      console.log(`  First card:`);
      console.log(`    Title:   ${result.scrape.firstCard.title}`);
      console.log(`    Chapter: ${result.scrape.firstCard.chapter || '-'}`);
      console.log(`    Cover:   ${result.scrape.firstCard.cover?.substring(0, 60) || '-'}`);
    }
  }
  if (result.sourceResult) {
      console.log(`  mode=source: cards=${result.sourceResult.totalCards} | first="${result.sourceResult.firstTitle}"`);
    }
  return result;
}

async function main() {
  console.log('═'.repeat(50));
  console.log('  CF Solver Speed Test');
  console.log(`  ${new Date().toISOString()}`);
  console.log('═'.repeat(50));

  const results = {};

  // 1. cf-clearance-scraper (local port 5005)
  console.log('\n[1/2] cf-clearance-scraper (localhost:5005)');
  results.cfScraper = await runTest(
    'cf-clearance-scraper @ localhost:5005',
    () => testCfScraper('http://localhost:5005/cf-clearance-scraper')
  );

  // 2. JH-Solver (remote)
  console.log('\n[2/2] JH-Solver (cap.jhx.my.id)');
  results.jhSolver = await runTest(
    'JH-Solver @ cap.jhx.my.id',
    () => testJhSolver('https://cap.jhx.my.id')
  );

  // ─── Summary ───────────────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(55));
  console.log('  SUMMARY');
  console.log('═'.repeat(55));
  console.log(`cf-clearance-scraper: ${results.cfScraper.ok ? '✓' : '✗'} ${(results.cfScraper.ms/1000).toFixed(2)}s ${results.cfScraper.error || ''}`);
  console.log(`JH-Solver:            ${results.jhSolver.ok ? '✓' : '✗'} ${(results.jhSolver.ms/1000).toFixed(2)}s ${results.jhSolver.error || ''}`);

  if (results.cfScraper.ok && results.jhSolver.ok) {
    const faster = results.cfScraper.ms < results.jhSolver.ms ? 'cf-clearance-scraper' : 'JH-Solver';
    const diff = Math.abs(results.cfScraper.ms - results.jhSolver.ms) / 1000;
    console.log(`\nFaster: ${faster} (by ${diff.toFixed(2)}s)`);
  }
  console.log('═'.repeat(55));
}

main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
