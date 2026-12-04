/**
 * Speed test: cf-clearance-scraper (local) vs JH-Solver (remote)
 * Usage: node test_solver_speed.js
 *
 * Run this on VPS:
 *   node test_solver_speed.js
 */

const axios = require('axios');

const TARGET = 'https://v6.luvyaa.co';
const CF_AUTH  = process.env.CF_SOLVER_AUTH_TOKEN || 'rahasiamu';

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
    return { ok: !!cf, ms: Date.now() - start, hasCf: !!cf };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, error: e.message };
  }
}

async function testJhSolver(baseUrl) {
  const start = Date.now();
  try {
    // Step 1: createTask
    const createRes = await axios.post(`${baseUrl}/api/createTask`, {
      url: TARGET,
      type: 'waf-session',
    }, { headers: { 'Content-Type': 'application/json' }, timeout: 30000 });

    const { jobId } = createRes.data;
    if (!jobId) return { ok: false, ms: Date.now() - start, error: 'no jobId: ' + JSON.stringify(createRes.data) };

    // Step 2: poll
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 2000));
      const res = await axios.post(`${baseUrl}/api/getResult`, { jobId }, { timeout: 15000 });
      const d = res.data;
      if (d.status === 'pending' || d.status === 'processing' || d.status === 'queued') continue;
      const cf = (d.solution?.cookies || []).find(c => (c.name || c.key) === 'cf_clearance');
      return { ok: d.success && !!cf, ms: Date.now() - start, hasCf: !!cf, solveTime: d.solveTime };
    }
    return { ok: false, ms: Date.now() - start, error: 'timeout' };
  } catch (e) {
    return { ok: false, ms: Date.now() - start, error: e.message };
  }
}

async function verifySession(cookieHeader, userAgent) {
  try {
    const start = Date.now();
    const res = await axios.get(`${TARGET}/manga/?order=update`, {
      headers: { 'User-Agent': userAgent, 'Cookie': cookieHeader, 'Referer': TARGET + '/' },
      timeout: 10000,
      validateStatus: null,
    });
    const hasContent = String(res.data).includes('class="bs"');
    return { status: res.status, hasContent, ms: Date.now() - start };
  } catch (e) {
    return { status: 0, hasContent: false, ms: 0, error: e.message };
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function runTest(name, fn) {
  console.log(`\n${'─'.repeat(50)}`);
  console.log(`Testing: ${name}`);
  console.log(`Target: ${TARGET}`);
  console.log(`${'─'.repeat(50)}`);

  const result = await fn();
  const status = result.ok ? '✓ OK' : '✗ FAIL';
  console.log(`Result: ${status}`);
  console.log(`Time: ${(result.ms / 1000).toFixed(2)}s`);
  if (result.solveTime) console.log(`Solve time (reported): ${result.solveTime}`);
  if (result.error) console.log(`Error: ${result.error}`);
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
  console.log('\n' + '═'.repeat(50));
  console.log('  SUMMARY');
  console.log('═'.repeat(50));
  console.log(`cf-clearance-scraper: ${results.cfScraper.ok ? '✓' : '✗'} ${(results.cfScraper.ms/1000).toFixed(2)}s ${results.cfScraper.error || ''}`);
  console.log(`JH-Solver:            ${results.jhSolver.ok ? '✓' : '✗'} ${(results.jhSolver.ms/1000).toFixed(2)}s ${results.jhSolver.error || ''}`);

  if (results.cfScraper.ok && results.jhSolver.ok) {
    const faster = results.cfScraper.ms < results.jhSolver.ms ? 'cf-clearance-scraper' : 'JH-Solver';
    const diff = Math.abs(results.cfScraper.ms - results.jhSolver.ms) / 1000;
    console.log(`\nFaster: ${faster} (by ${diff.toFixed(2)}s)`);
  }

  console.log('═'.repeat(50));
}

main().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
