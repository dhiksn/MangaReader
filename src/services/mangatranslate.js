/**
 * TranslateManga — translatemanga.net
 * Auth: Clerk JWT, auto-refresh via refreshToken / re-login
 */

const BASE       = "https://translatemanga.net";
const CLERK_BASE = "https://clerk.translatemanga.net";
const UA         = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";

const LANGUAGES = {
  id: "Indonesian", en: "English", ja: "Japanese", ko: "Korean",
  zh: "Chinese (Simplified)", "zh-tw": "Chinese (Traditional)",
  es: "Spanish", fr: "French", de: "German", pt: "Portuguese",
  ru: "Russian", ar: "Arabic", th: "Thai", vi: "Vietnamese",
  it: "Italian", pl: "Polish", nl: "Dutch", tr: "Turkish",
};

// ── Session cache ─────────────────────────────────────────
let session = {
  jwt:       null,
  sessionId: null,
  cookies:   null,
  expiresAt: 0,
};

function parseCookies(res) {
  const raw = res.headers.getSetCookie?.() || [];
  return raw.map(c => c.split(";")[0]).join("; ");
}

function mergeCookies(existing, fresh) {
  if (!fresh) return existing;
  if (!existing) return fresh;
  const map = new Map();
  for (const part of (existing + "; " + fresh).split("; ")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    map.set(part.substring(0, idx).trim(), part);
  }
  return [...map.values()].join("; ");
}

async function clerkLogin() {
  const email = process.env.TRANSLATEMANGA_EMAIL;
  const pass  = process.env.TRANSLATEMANGA_PASS;
  if (!email || !pass) throw new Error("Set TRANSLATEMANGA_EMAIL dan TRANSLATEMANGA_PASS di .env");

  const baseHeaders = {
    "User-Agent": UA,
    "Origin": BASE,
    "Referer": `${BASE}/`,
    "Content-Type": "application/x-www-form-urlencoded",
  };

  const r1 = await fetch(`${CLERK_BASE}/v1/client/sign_ins?_clerk_js_version=5.128.3`, {
    method: "POST",
    headers: baseHeaders,
    body: new URLSearchParams({ identifier: email }),
  });
  let cookies = parseCookies(r1);
  const d1 = await r1.json();
  if (!r1.ok) throw new Error("Clerk sign-in init failed: " + JSON.stringify(d1).substring(0, 200));
  const signInId = d1.response?.id;

  const r2 = await fetch(`${CLERK_BASE}/v1/client/sign_ins/${signInId}/attempt_first_factor?_clerk_js_version=5.128.3`, {
    method: "POST",
    headers: { ...baseHeaders, Cookie: cookies },
    body: new URLSearchParams({ strategy: "password", password: pass }),
  });
  cookies = mergeCookies(cookies, parseCookies(r2));
  const d2 = await r2.json();
  if (!r2.ok || d2.response?.status !== "complete") {
    throw new Error("Clerk login failed: " + JSON.stringify(d2).substring(0, 200));
  }
  const sessionId = d2.client?.last_active_session_id;

  const r3 = await fetch(`${CLERK_BASE}/v1/client/sessions/${sessionId}/tokens?_clerk_js_version=5.128.3`, {
    method: "POST",
    headers: { "User-Agent": UA, "Origin": BASE, "Referer": `${BASE}/`, Cookie: cookies },
  });
  cookies = mergeCookies(cookies, parseCookies(r3));
  const d3 = await r3.json();
  if (!r3.ok || !d3.jwt) throw new Error("Could not get JWT: " + JSON.stringify(d3).substring(0, 200));

  return { jwt: d3.jwt, sessionId, cookies };
}

async function clerkRefreshToken() {
  if (!session.sessionId || !session.cookies) return clerkLogin();

  const r = await fetch(`${CLERK_BASE}/v1/client/sessions/${session.sessionId}/tokens?_clerk_js_version=5.128.3`, {
    method: "POST",
    headers: { "User-Agent": UA, "Origin": BASE, "Referer": `${BASE}/`, Cookie: session.cookies },
  });
  const freshCookies = parseCookies(r);
  const d = await r.json();

  if (!r.ok || !d.jwt) {
    console.log("[mangatranslate] Session invalid, logging in again...");
    return clerkLogin();
  }
  return { jwt: d.jwt, sessionId: session.sessionId, cookies: mergeCookies(session.cookies, freshCookies) };
}

async function getSession() {
  const now = Date.now();
  if (session.jwt && session.expiresAt - now > 3 * 60 * 1000) return session;

  console.log("[mangatranslate] Refreshing Clerk session...");
  const result = await clerkRefreshToken();

  let expiresAt = now + 60 * 60 * 1000;
  try {
    const payload = JSON.parse(Buffer.from(result.jwt.split(".")[1], "base64url").toString());
    if (payload.exp) expiresAt = payload.exp * 1000;
  } catch {}

  session = { ...result, expiresAt };
  console.log(`[mangatranslate] Session ok, expires ${new Date(expiresAt).toLocaleTimeString()}`);
  return session;
}

function getMime(ext) {
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[ext] || "image/jpeg";
}

async function translateManga(fileBuffer, fileName, targetLang, opts = {}) {
  const { jwt, cookies } = await getSession();
  const targetLanguage   = LANGUAGES[targetLang] || targetLang;
  const translationModel = opts.translationModel || "default";
  const fontValue        = opts.fontValue || "CCWildWords.otf";
  const ext              = fileName.split(".").pop().toLowerCase();
  const contentType      = getMime(ext);

  const headers = {
    "User-Agent": UA,
    "Origin": BASE,
    "Referer": `${BASE}/`,
    "Accept": "*/*",
    "Cookie": cookies,
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
  };

  const batchId   = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  const receiptId = crypto.randomUUID();

  // 1. Get presigned URL
  const uploadRes = await fetch(`${BASE}/api/upload-image`, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      "x-translation-attempt-id": attemptId,
      "x-translation-batch-id":   batchId,
    },
    body: JSON.stringify({
      protocolVersion: 2,
      workspace: true,
      fontValue,
      images: [{ contentType, fileSize: fileBuffer.length, fileName }],
      targetLanguage,
      translationModel,
    }),
  });

  if (!uploadRes.ok) {
    if (uploadRes.status === 401 || uploadRes.status === 403) {
      session = { jwt: null, sessionId: null, cookies: null, expiresAt: 0 };
      throw Object.assign(new Error("Auth rejected — will re-login on next request"), { code: "AUTH_ERROR" });
    }
    throw new Error(`upload-image ${uploadRes.status}: ${await uploadRes.text()}`);
  }

  const { uploads } = await uploadRes.json();
  const upload = uploads[0];

  // 2. PUT to R2
  const putRes = await fetch(upload.originalUploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: fileBuffer,
  });
  if (!putRes.ok) throw new Error(`R2 upload failed ${putRes.status}`);

  // 3. Translate
  const transRes = await fetch(`${BASE}/api/fasttranslator`, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      "x-translation-attempt-id": attemptId,
      "x-translation-batch-id":   batchId,
      "x-translation-receipt-id": receiptId,
    },
    body: JSON.stringify({
      protocolVersion: 2,
      workspace: true,
      uploadTicket: upload.uploadTicket,
      recordId: upload.recordId,
      targetLanguage,
      translationModel,
      fontValue,
    }),
  });

  const transData = await transRes.json();
  if (!transRes.ok || transData.error) {
    throw new Error(`fasttranslator ${transRes.status}: ${JSON.stringify(transData)}`);
  }

  return {
    imageUrl:       transData.imageUrl,
    width:          transData.width,
    height:         transData.height,
    contentType:    transData.contentType,
    bytes:          transData.bytes,
    textBlockCount: transData.textBlockCount,
    remainCredit:   transData.remainCredit,
    targetLanguage,
  };
}

module.exports = { translateManga, LANGUAGES };
