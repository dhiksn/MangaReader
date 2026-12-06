'use strict';

/**
 * CF Clearance session manager.
 * Supports two solver backends:
 *
 * 1. cf-clearance-scraper (local):
 *    POST {CF_SOLVER_URL} { url, mode: 'waf-session', authToken? }
 *    → { code: 200, cookies: [...], headers: {...} }
 *
 * 2. solver.dhiksn.my.id (remote, single-step):
 *    POST /api/waf-session { url }
 *    → { success: true, data: { cookies: [...], userAgent, headers } }
 *
 * Configure via .env:
 *   CF_SOLVER_URL=http://localhost:5005/cf-clearance-scraper   (cf-clearance-scraper)
 *   CF_SOLVER_URL=https://solver.dhiksn.my.id                 (solver.dhiksn.my.id)
 *   CF_SOLVER_AUTH_TOKEN=rahasiamu                            (for cf-clearance-scraper)
 */
  
const axios = require('axios');
const { createBadGateway, createNotFound } = require('./errors');

const CF_SOLVER_URL  = process.env.CF_SOLVER_URL  || 'http://localhost:5005/cf-clearance-scraper';
const CF_SOLVER_AUTH = process.env.CF_SOLVER_AUTH_TOKEN || null;
const SESSION_TTL_MS = 25 * 60 * 1000; // 25 minutes

const _cache    = new Map();
const _inflight = new Map();

// ─── Backend detection ────────────────────────────────────────────────────────

function _isDhiksnSolver(url) {
  return url.includes('solver.dhiksn') || url.includes('dhiksn.my.id');
}

// ─── cf-clearance-scraper backend ────────────────────────────────────────────

async function _fetchSessionCfScraper(targetUrl) {
  const body = { url: targetUrl, mode: 'waf-session' };
  if (CF_SOLVER_AUTH) body.authToken = CF_SOLVER_AUTH;

  let res;
  try {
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
  const userAgent    = data.headers?.['user-agent'] || data.headers?.['User-Agent'] || '';
  return { cookieHeader, userAgent };
}

// ─── solver.dhiksn.my.id backend ─────────────────────────────────────────────

async function _fetchSessionDhiksn(targetUrl, force = false) {
  const baseUrl = CF_SOLVER_URL.replace(/\/+$/, '');

  let res;
  try {
    res = await axios.post(`${baseUrl}/api/waf-session`, {
      url: targetUrl,
      ...(force ? { force: true } : {}),
    }, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 120000,
    });
  } catch (err) {
    throw createBadGateway(
      `solver.dhiksn.my.id tidak dapat diakses: ${err.message}`,
      'CF_SOLVER_UNREACHABLE'
    );
  }

  const result = res.data;
  if (!result.success) {
    throw createBadGateway(
      `solver.dhiksn.my.id error: ${result.message || result.error || 'unknown'}`,
      'CF_SOLVER_ERROR'
    );
  }

  const data    = result.data || result;
  const cookies = data.cookies || [];
  if (!cookies.find((c) => c.name === 'cf_clearance')) {
    throw createBadGateway('cf_clearance cookie tidak ada di response solver', 'CF_SOLVER_NO_CLEARANCE');
  }

  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  // solver.dhiksn returns userAgent directly
  const userAgent = data.userAgent || data.headers?.['user-agent'] || data.headers?.['User-Agent'] || '';
  return { cookieHeader, userAgent };
}

// ─── Unified _fetchSession ────────────────────────────────────────────────────

async function _fetchSession(targetUrl, force = false) {
  if (_isDhiksnSolver(CF_SOLVER_URL)) {
    return _fetchSessionDhiksn(targetUrl, force);
  }
  return _fetchSessionCfScraper(targetUrl);
}

/**
 * Fetch HTML directly via solver.dhiksn.my.id /api/fetch (CycleTLS + autoSession).
 * Avoids Node fetch() TLS fingerprint mismatch that triggers 403 on Cloudflare.
 */
async function fetchHtmlViaDhiksn(targetUrl, options = {}) {
  const baseUrl = CF_SOLVER_URL.replace(/\/+$/, '');
  let res;
  try {
    res = await axios.post(`${baseUrl}/api/fetch`, {
      url: targetUrl,
      method: (options.method || 'GET').toLowerCase(),
      ...(options.headers ? { headers: options.headers } : {}),
      ...(options.body ? { body: options.body } : {}),
      autoSession: true,
    }, {
      headers: { 'Content-Type': 'application/json' },
      timeout: options.timeout || 120000,
    });
  } catch (err) {
    throw createBadGateway(
      `solver.dhiksn.my.id /api/fetch tidak dapat diakses: ${err.message}`,
      'CF_SOLVER_UNREACHABLE'
    );
  }

  const result = res.data;
  if (!result?.success) {
    throw createBadGateway(
      `solver.dhiksn.my.id /api/fetch error: ${result?.message || result?.error || 'unknown'}`,
      'CF_SOLVER_ERROR'
    );
  }

  const data = result.data || result;
  if (data.status === 404) {
    throw createNotFound(`Data tidak ditemukan pada target website (${targetUrl})`, 'NOT_FOUND');
  }
  if (!data.status || data.status < 200 || data.status >= 300) {
    const err = createBadGateway(
      `Target website mengembalikan status error HTTP ${data.status}`,
      'UPSTREAM_ERROR'
    );
    err.upstreamStatus = data.status;
    throw err;
  }

  return data.body;
}

// ─── Public API ───────────────────────────────────────────────────────────────

function getSession(targetUrl, force = false) {
  const domain = new URL(targetUrl).hostname;
  const cached  = _cache.get(domain);
  const expired = !cached || (Date.now() - cached.fetchedAt) > SESSION_TTL_MS;

  if (!force && !expired) return Promise.resolve(cached);
  if (_inflight.has(domain)) return _inflight.get(domain);

  const promise = _fetchSession(targetUrl, force)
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

module.exports = {
  getSession,
  invalidateSession,
  isDhiksnSolver: () => _isDhiksnSolver(CF_SOLVER_URL),
  fetchHtmlViaDhiksn,
};
