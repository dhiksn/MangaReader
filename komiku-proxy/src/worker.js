/**
 * Komiku Proxy Worker
 * Relay requests from VPS through Cloudflare network to bypass Komiku WAF.
 *
 * Path routing:
 *   /api/*   → api.komiku.org (strip /api prefix)
 *   /img/*   → img.komiku.org (strip /img prefix) — for chapter images
 *   /*       → komiku.org
 */

const TARGET_ORIGIN     = 'https://komiku.org';
const API_TARGET_ORIGIN = 'https://api.komiku.org';
const IMG_TARGET_ORIGIN = 'https://img.komiku.org';

export default {
  async fetch(request, env, ctx) {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    // Optional secret key protection
    const secret = env.KOMIKU_SECRET;
    if (secret) {
      const reqSecret = request.headers.get('x-proxy-secret');
      if (reqSecret !== secret) {
        return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    const url = new URL(request.url);

    // Determine target origin based on path prefix
    // /api/* → api.komiku.org, /img/* → img.komiku.org, else → komiku.org
    let targetOrigin = TARGET_ORIGIN;
    let targetPath = url.pathname;

    if (url.pathname.startsWith('/api/')) {
      targetOrigin = API_TARGET_ORIGIN;
      targetPath = url.pathname.replace(/^\/api/, '') || '/';
    } else if (url.pathname.startsWith('/img/')) {
      targetOrigin = IMG_TARGET_ORIGIN;
      targetPath = url.pathname.replace(/^\/img/, '') || '/';
    }

    const targetUrl = `${targetOrigin}${targetPath}${url.search}`;

    const proxyRequest = new Request(targetUrl, {
      method: request.method,
      headers: buildHeaders(targetOrigin),
      body: request.method !== 'GET' && request.method !== 'HEAD' ? request.body : undefined,
      redirect: 'follow',
    });

    let response;
    try {
      response = await fetch(proxyRequest);
    } catch (err) {
      return jsonError(502, 'Upstream fetch failed: ' + err.message);
    }

    if (!response.ok) {
      return jsonError(response.status, `Upstream returned HTTP ${response.status}`);
    }

    const responseHeaders = new Headers(corsHeaders());
    const ct = response.headers.get('content-type');
    if (ct) responseHeaders.set('content-type', ct);

    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  },
};

function buildHeaders(targetOrigin) {
  const isImage = targetOrigin === IMG_TARGET_ORIGIN;
  return {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': isImage
      ? 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept-Encoding': 'gzip, deflate, br',
    'Referer': `${TARGET_ORIGIN}/`,
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Sec-Fetch-Dest': isImage ? 'image' : 'document',
    'Sec-Fetch-Mode': isImage ? 'no-cors' : 'navigate',
    'Sec-Fetch-Site': 'same-site',
    'Sec-Ch-Ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
  };
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-proxy-secret',
  };
}

function jsonError(status, message) {
  return new Response(JSON.stringify({ success: false, error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() },
  });
}
