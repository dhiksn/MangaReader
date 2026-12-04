'use strict';

/**
 * CF Clearance session manager.
 * Supports two solver backends:
 *
 * 1. cf-clearance-scraper (local):
 *    POST CF_SOLVER_URL { url, mode: 'waf-session' }
 *    → { code: 200, cookies: [...], headers: {...} }
 *
 * 2. cap.jhax0r.my.id (remote, 2-step):
 *    POST /api/createTask { url, type: 'waf-session' }
 *    → { jobId }
 *    POST /api/getResult { jobId }
 *    → { solution: { cookies: [...], headers: {...} } }
 *
 * Configure via .env:
 *   CF_SOLVER_URL=http://localhost:5005/cf-clearance-scraper   (cf-clearance-scraper)
 *   CF_SOLVER_URL=https://cap.jhax0r.my.id                    (JH-Solver)
 */

const axios = require('axios');
const { createBadGateway } = require('./errors');

const CF_SOLVER_URL = process.env.CF_SOLVER_URL || 'http://localhost:5005/cf-clearance-scraper';
const CF_SOLVER_AUTH = process.env.CF_SOLVER_AUTH_TOKEN || null;
const SESSION_TTL_MS = 25 * 60 * 1000;

const _cache = new Map();
const _inflight = new Map();

// ─── Backend detection ────────────────────────────────────────────────────────

function _isJhSolver(url) {
  return url.includes('jhx') || url.includes('jhax') || url.includes('cap.jh');
}

// ─── cf-clearance-scraper backend ────────────────────────────────────────────

async function _fetchSessionCfScraper(targetUrl) {
  let res;
  try {
    const body = { url: targetUrl, mode: 'waf-session' };
    if (CF_SOLVER_AUTH) body.authToken = CF_SOLVER_AUTH;
    res = await axios.post(CF_SOLVER_URL, body, { timeout: 120000 });
  } catch (err) {
    throw createBadGateway(
      `cf-clearance-scraper tidak dapat diakses (${CF_SOLVER_URL}): ${err.message}`,
      'CF_SOLVER_UNREACHABLE'
    );
  }

  const data = res.data;
  if (data.code !== 200) {
    throw createBadGateway(
      `cf-clearance-scraper error: ${data?.message || `code ${data?.code}`}`,
      'CF_SOLVER_ERROR'
    );
  }

  const cookies = data.cookies || [];
  if (!cookies.find((c) => c.name === 'cf_clearance')) {
    throw createBadGateway('cf_clearance cookie tidak ada di response solver', 'CF_SOLVER_NO_CLEARANCE');
  }

  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const userAgent = data.headers?.['user-agent'] || data.headers?.['User-Agent'] || '';
  return { cookieHeader, userAgent };
}

// ─── JH-Solver backend (cap.jhax0r.my.id) ────────────────────────────────────

async function _fetchSessionJhSolver(targetUrl) {
  const baseUrl = CF_SOLVER_URL.replace(/\/+$/, '');

  // Step 1: createTask
  let createRes;
  try {
    createRes = await axios.post(`${baseUrl}/api/createTask`, {
      url: targetUrl,
      type: 'waf-session',
    }, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 30000,
    });
  } catch (err) {
    throw createBadGateway(
      `JH-Solver createTask gagal: ${err.message}`,
      'CF_SOLVER_UNREACHABLE'
    );
  }

  const { jobId } = createRes.data;
  if (!jobId) {
    throw createBadGateway(
      `JH-Solver tidak mengembalikan jobId: ${JSON.stringify(createRes.data)}`,
      'CF_SOLVER_ERROR'
    );
  }

  // Step 2: poll getResult (max 120s)
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));

    let resultRes;
    try {
      resultRes = await axios.post(`${baseUrl}/api/getResult`, { jobId }, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 15000,
      });
    } catch (err) {
      continue;
    }

    const result = resultRes.data;
    if (result.status === 'pending' || result.status === 'processing') continue;

    if (!result.success) {
      throw createBadGateway(
        `JH-Solver gagal: ${result.message || result.errorCode || 'unknown'}`,
        'CF_SOLVER_ERROR'
      );
    }

    // Extract cookies and user-agent from solution
    const solution = result.solution || {};
    const cookies = solution.cookies || [];

    if (!Array.isArray(cookies) || !cookies.find((c) => (c.name || c.key) === 'cf_clearance')) {
      throw createBadGateway('cf_clearance cookie tidak ada di solution JH-Solver', 'CF_SOLVER_NO_CLEARANCE');
    }

    const cookieHeader = cookies
      .map((c) => `${c.name || c.key}=${c.value}`)
      .join('; ');
    // cf_clearance is tied to the UA used during solve — use solution.userAgent first
    const userAgent = solution.userAgent ||
                      solution.headers?.['user-agent'] ||
                      solution.headers?.['User-Agent'] || '';

    return { cookieHeader, userAgent };
  }

  throw createBadGateway('JH-Solver timeout: task tidak selesai dalam 120 detik', 'CF_SOLVER_TIMEOUT');
}

// ─── Unified _fetchSession ────────────────────────────────────────────────────

async function _fetchSession(targetUrl) {
  if (_isJhSolver(CF_SOLVER_URL)) {
    return _fetchSessionJhSolver(targetUrl);
  }
  return _fetchSessionCfScraper(targetUrl);
}

// ─── Public API ───────────────────────────────────────────────────────────────

function getSession(targetUrl, force = false) {
  const domain = new URL(targetUrl).hostname;
  const cached = _cache.get(domain);
  const expired = !cached || (Date.now() - cached.fetchedAt) > SESSION_TTL_MS;

  if (!force && !expired) return Promise.resolve(cached);
  if (_inflight.has(domain)) return _inflight.get(domain);

  const promise = _fetchSession(targetUrl)
    .then((session) => {
      const entry = { ...session, fetchedAt: Date.now() };
      _cache.set(domain, entry);
      _inflight.delete(domain);
      return entry;
    })
    .catch((err) => {
      _inflight.delete(domain);
      throw err;
    });

  _inflight.set(domain, promise);
  return promise;
}

function invalidateSession(targetUrl) {
  const domain = new URL(targetUrl).hostname;
  _cache.delete(domain);
}

module.exports = { getSession, invalidateSession };
