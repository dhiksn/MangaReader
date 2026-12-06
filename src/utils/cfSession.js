'use strict';

/**
 * CF Clearance session manager.
 * Supports two solver backends:
 *
 * 1. cf-clearance-scraper (local):
 *    POST {CF_SOLVER_URL} { url, mode: 'waf-session', authToken? }
 *    → { code: 200, cookies: [...], headers: {...} }
 *
 * 2. solver.dhiksn.my.id (remote, single-step, with server-side cache):
 *    POST /api/waf-session { url }
 *    → { success: true, data: { cookies, userAgent, headers, fromCache } }
 *
 *    DELETE /api/session { url }   → invalidate server-side cache
 *
 * Configure via .env:
 *   CF_SOLVER_URL=http://localhost:5005/cf-clearance-scraper
 *   CF_SOLVER_URL=https://solver.dhiksn.my.id
 *   CF_SOLVER_AUTH_TOKEN=rahasiamu   (for cf-clearance-scraper only)
 */

const axios = require('axios');
const { createBadGateway } = require('./errors');

const CF_SOLVER_URL  = process.env.CF_SOLVER_URL  || 'http://localhost:5005/cf-clearance-scraper';
const CF_SOLVER_AUTH = process.env.CF_SOLVER_AUTH_TOKEN || null;
const SESSION_TTL_MS = 25 * 60 * 1000; // local TTL guard (solver has its own)

const _cache    = new Map(); // local in-memory: domain → { cookieHeader, userAgent, fetchedAt }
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

async function _fetchSessionDhiksn(targetUrl) {
  const baseUrl = CF_SOLVER_URL.replace(/\/+$/, '');

  let res;
  try {
    res = await axios.post(`${baseUrl}/api/waf-session`, { url: targetUrl }, {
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
  const userAgent    = data.userAgent || data.headers?.['user-agent'] || data.headers?.['User-Agent'] || '';

  return { cookieHeader, userAgent, fromCache: data.fromCache === true };
}

async function _invalidateDhiksn(targetUrl) {
  const baseUrl = CF_SOLVER_URL.replace(/\/+$/, '');
  try {
    await axios.delete(`${baseUrl}/api/session`, {
      data: { url: targetUrl },
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000,
    });
  } catch (_) { /* non-fatal */ }
}

// ─── Unified _fetchSession ────────────────────────────────────────────────────

async function _fetchSession(targetUrl) {
  if (_isDhiksnSolver(CF_SOLVER_URL)) {
    return _fetchSessionDhiksn(targetUrl);
  }
  return _fetchSessionCfScraper(targetUrl);
}

// ─── Public API ───────────────────────────────────────────────────────────────

function getSession(targetUrl, force = false) {
  const domain = new URL(targetUrl).hostname;
  const cached  = _cache.get(domain);
  const expired = !cached || (Date.now() - cached.fetchedAt) > SESSION_TTL_MS;

  // If using dhiksn solver, local cache is a soft guard only —
  // the solver has its own authoritative server-side cache.
  // We still keep a short local TTL to avoid hammering the solver.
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

  // Also invalidate server-side cache on dhiksn solver
  if (_isDhiksnSolver(CF_SOLVER_URL)) {
    _invalidateDhiksn(targetUrl);
  }
}

module.exports = { getSession, invalidateSession };
