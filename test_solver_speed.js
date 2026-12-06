/**
 * Speed test: cf-clearance-scraper (local) vs solver.dhiksn.my.id (remote)
 * Usage on VPS: node test_solver_speed.js
 */

const axios   = require('axios');
const cheerio = require('cheerio');

const TARGET      = 'https://v6.luvyaa.co';
const LISTING_URL = 'https://v6.luvyaa.co/manga/?status=&type=&order=update';
const CF_AUTH     = process.env.CF_SOLVER_AUTH_TOKEN || 'rahasiamu';

// ─── Scrape helper ────────────────────────────────────────────────────────────

async function fetchWithSession(cookieHeader, userAgent) {
  const res = await axios.get(LISTING_URL, {
    headers: {
      'User-Agent':     userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Cookie':         cookieHeader,
      'Referer':        TARGET + '/',
      'Accept':         'text/html,*/*',
      'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
    },
    timeout: 15000,
    validateStatus: null,
  });
  const $     = cheerio.load(res.data);
  const cards = $('.bs').length;
  return {
    status:    res.status,
    hasCards:  cards > 0,
    totalCards: cards,
    firstCard: {
      title:   $('.bs .tt').first().text().trim() || null,
      chapter: $('.bs .epxs').first().text().trim() || null,
      cover:   $('.bs img').first().attr('src') || null,
    },
  };
}

// ─── Solver 1: cf-clearance-scraper ──────────────────────────────────────────

async function testCfScraper(solverUrl) {
  const start = Date.now();
  try {
    const body = { url: TARGET, mode: 'waf-session' };
    if (CF_AUTH) body.authToken = CF_AUTH;

    const res  = await axios.post(solverUrl, body, { timeout: 120000 });
    const data = res.data;
    if (data.code !== 200) return { ok: false, ms: Date.now() - start, error: `code ${data.code}: ${data.message}` };

    const cf = (data.cookies || []).find(c => c.name === 'cf_clearance');
    if (!cf) return { ok: false, ms: Date.now() - start, error: 'no cf_clearance' };

    const cookieHeader = (data.cookies || []).map(c => `${c.name}=${c.value}`).join('; ');
    const userAgent    = data.headers?.['user-agent'] || data.headers?.['User-Agent'] || '';
    const solverMs     = Date.now() - start;

    const scrape = await fetchWithSession(cookieHeader, userAgent);
    return { ok: scrape.hasCards, ms: Date.now() - start, solverMs, scrape };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, error: e.message };
  }
}

// ─── Solver 2: solver.dhiksn.my.id ───────────────────────────────────────────

async function testDhiksnSolver(baseUrl) {
  const start = Date.now();
  try {
    const res = await axios.post(`${baseUrl}/api/waf-session`, {
      url: TARGET,
    }, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 120000,
    });

    const result = res.data;
    if (!result.success) return { ok: false, ms: Date.now() - start, error: result.message || result.error };

    const data    = result.data || result;
    const cookies = data.cookies || [];
    const cf      = cookies.find(c => c.name === 'cf_clearance');
    if (!cf) return { ok: false, ms: Date.now() - start, error: 'no cf_clearance' };

    const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
    const userAgent    = data.userAgent || data.headers?.['user-agent'] || data.headers?.['User-Agent'] || '';
    const solverMs     = Date.now() - start;

    console.log(`  [dhiksn] solveTimeMs: ${data.solveTimeMs || '-'}`);
    console.log(`  [dhiksn] UA: ${userAgent.substring(0, 60)}`);

    const scrape = await fetchWithSession(cookieHeader, userAgent);
    return { ok: scrape.hasCards, ms: Date.now() - start, solverMs, scrape };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, error: e.message };
  }
}

// ─── Runner ───────────────────────────────────────────────────────────────────

async function runTest(name, fn) {
  console.log(`\n${'─'.repeat(55)}`);
  console.log(`Testing: ${name}`);
  console.log(`URL: ${LISTING_URL}`);
  console.log(`${'─'.repeat(55)}`);

  const result = await fn();
  console.log(`Result:      ${result.ok ? '✓ OK' : '✗ FAIL'}`);
  console.log(`Total time:  ${(result.ms / 1000).toFixed(2)}s`);
  if (result.solverMs) console.log(`Solver only: ${(result.solverMs / 1000).toFixed(2)}s`);
  if (result.error) console.log(`Error: ${result.error}`);
  if (result.scrape) {
    console.log(`\nScrape result:`);
    console.log(`  HTTP status: ${result.scrape.status}`);
    console.log(`  Cards found: ${result.scrape.totalCards}`);
    if (result.scrape.firstCard?.title) {
      console.log(`  First card:`);
      console.log(`    Title:   ${result.scrape.firstCard.title}`);
      console.log(`    Chapter: ${result.scrape.firstCard.chapter || '-'}`);
      console.log(`    Cover:   ${(result.scrape.firstCard.cover || '-').substring(0, 60)}`);
    }
  }
  return result;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('═'.repeat(55));
  console.log('  CF Solver Speed Test');
  console.log(`  ${new Date().toISOString()}`);
  console.log('═'.repeat(55));

  const results = {};

  console.log('\n[1/2] cf-clearance-scraper (localhost:5005)');
  results.cfScraper = await runTest(
    'cf-clearance-scraper @ localhost:5005',
    () => testCfScraper('http://localhost:5005/cf-clearance-scraper')
  );

  console.log('\n[2/2] solver.dhiksn.my.id');
  results.dhiksn = await runTest(
    'solver.dhiksn.my.id',
    () => testDhiksnSolver('https://solver.dhiksn.my.id')
  );

  // ─── Summary ───────────────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(55));
  console.log('  SUMMARY');
  console.log('═'.repeat(55));
  console.log(`cf-clearance-scraper:  ${results.cfScraper.ok ? '✓' : '✗'} ${(results.cfScraper.ms/1000).toFixed(2)}s${results.cfScraper.error ? ' — ' + results.cfScraper.error : ''}`);
  console.log(`solver.dhiksn.my.id:   ${results.dhiksn.ok ? '✓' : '✗'} ${(results.dhiksn.ms/1000).toFixed(2)}s${results.dhiksn.error ? ' — ' + results.dhiksn.error : ''}`);

  if (results.cfScraper.ok && results.dhiksn.ok) {
    const faster = results.cfScraper.ms < results.dhiksn.ms ? 'cf-clearance-scraper' : 'solver.dhiksn.my.id';
    const diff   = Math.abs(results.cfScraper.ms - results.dhiksn.ms) / 1000;
    console.log(`\n→ Faster: ${faster} (by ${diff.toFixed(2)}s)`);
    console.log(`\nRecommended .env:`);
    if (faster === 'cf-clearance-scraper') {
      console.log('  CF_SOLVER_URL=http://localhost:5005/cf-clearance-scraper');
      console.log('  CF_SOLVER_AUTH_TOKEN=rahasiamu');
    } else {
      console.log('  CF_SOLVER_URL=https://solver.dhiksn.my.id');
    }
  }
  console.log('═'.repeat(55));
}

main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
