/**
 * Torii Translate — api.toriitranslate.com/api/v2/upload
 * Auth: Firebase JWT, auto-refresh via refreshToken
 */

const { writeFileSync, readFileSync, existsSync } = require("node:fs");
const path = require("node:path");

const API_BASE = "https://api.toriitranslate.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const FIREBASE_API_KEY_FALLBACK = "AIzaSyB_qiJGMFVc2hab1Gqk0nIvicdrswmOMOU";

let cachedToken    = null;
let tokenExpiresAt = 0;

const TRANSLATORS = ["torii-1", "torii-2", "gemini-flash", "gpt-4o-mini"];

function getMime(ext) {
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" }[ext] || "image/jpeg";
}

async function refreshIdToken(refreshToken) {
  const apiKey = process.env.FIREBASE_API_KEY || FIREBASE_API_KEY_FALLBACK;
  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
  });
  const data = await res.json();
  if (!res.ok || !data.id_token) {
    throw Object.assign(new Error("Token refresh failed: " + JSON.stringify(data)), { code: "REFRESH_FAILED" });
  }
  return { idToken: data.id_token, refreshToken: data.refresh_token, expiresIn: parseInt(data.expires_in) || 3600 };
}

async function getToken() {
  const now = Date.now();
  if (cachedToken && tokenExpiresAt - now > 5 * 60 * 1000) return cachedToken;

  const refreshToken = process.env.TORII_REFRESH_TOKEN;
  if (!refreshToken) {
    const staticToken = process.env.TORII_TOKEN;
    if (staticToken) return staticToken;
    throw Object.assign(new Error("Set TORII_REFRESH_TOKEN (atau TORII_TOKEN) di .env"), { code: "NO_TOKEN" });
  }

  console.log("[torii] Refreshing Firebase token...");
  const result = await refreshIdToken(refreshToken);
  cachedToken    = result.idToken;
  tokenExpiresAt = now + result.expiresIn * 1000;

  if (result.refreshToken && result.refreshToken !== refreshToken) {
    process.env.TORII_REFRESH_TOKEN = result.refreshToken;
    try {
      const envPath = path.resolve(process.cwd(), ".env");
      if (existsSync(envPath)) {
        let content = readFileSync(envPath, "utf8");
        content = content.replace(/^TORII_REFRESH_TOKEN=.*/m, `TORII_REFRESH_TOKEN=${result.refreshToken}`);
        writeFileSync(envPath, content, "utf8");
      }
    } catch (e) {
      console.warn("[torii] Could not update .env:", e.message);
    }
  }

  console.log(`[torii] Token refreshed, valid until ${new Date(tokenExpiresAt).toLocaleTimeString()}`);
  return cachedToken;
}

async function translateImage(fileBuffer, fileName, targetLang, opts = {}) {
  const token = await getToken();
  const ext   = fileName.split(".").pop().toLowerCase();
  const mime  = getMime(ext);

  const form = new FormData();
  form.append("file", new Blob([fileBuffer], { type: mime }), fileName);
  form.append("return_ocr", "true");
  form.append("Authorization", `Bearer ${token}`);
  form.append("target_lang", targetLang);
  form.append("source_lang", opts.sourceLang || "auto");
  form.append("translator", opts.translator || "torii-1");
  form.append("inpaint_multiplier", "1");
  form.append("bubble_fill", "0");
  form.append("bubbles_only", opts.bubblesOnly || "false");
  form.append("inpaint_only", "false");
  form.append("legacy_inpaint", "false");
  if (opts.customPrompt) form.append("custom_prompt", opts.customPrompt);

  const res = await fetch(`${API_BASE}/api/v2/upload`, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Origin": "https://toriitranslate.com",
      "Referer": "https://toriitranslate.com/",
      "Authorization": `Bearer ${token}`,
    },
    body: form,
  });

  const remainCredits = res.headers.get("credits") ? parseFloat(res.headers.get("credits")) : null;

  if (res.status === 401 || res.status === 403) {
    cachedToken = null;
    tokenExpiresAt = 0;
    throw Object.assign(new Error("Token rejected by server. TORII_REFRESH_TOKEN mungkin invalid."), { code: "TOKEN_REJECTED" });
  }

  if (!res.ok || res.headers.get("success") === "false") {
    const text = await res.text();
    throw new Error(`API error ${res.status}: ${text.substring(0, 300)}`);
  }

  const data = await res.json();

  function parseBase64(raw = "") {
    if (!raw) return { data: "", contentType: "image/jpeg" };
    const match = raw.match(/^data:([^;]+);base64,(.+)$/);
    if (match) return { data: match[2], contentType: match[1] };
    return { data: raw, contentType: "image/jpeg" };
  }

  const img = parseBase64(data.image);
  const inp = parseBase64(data.inpainted);

  return {
    imageBase64:      img.data,
    imageContentType: img.contentType,
    inpaintedBase64:  inp.data,
    text:             data.text || [],
    metadata:         data.metadata || {},
    remainCredits,
  };
}

module.exports = { translateImage, getToken, TRANSLATORS };
