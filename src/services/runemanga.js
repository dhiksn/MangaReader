/**
 * RuneManga — api.runemanga.com/v1/jobs
 * Free tier: 25 kredit harian + 30 kredit sambutan
 * Token: JWT dari runemanga.com/api/token (butuh browser session untuk refresh)
 */

const { writeFileSync, readFileSync, existsSync } = require("node:fs");
const path = require("node:path");

const API  = "https://api.runemanga.com";
const SITE = "https://runemanga.com";
const UA   = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

let cachedToken    = null;
let tokenExpiresAt = 0;

function getMime(ext) {
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" }[ext] || "image/jpeg";
}

function decodeExp(jwt) {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
    return payload.exp ? payload.exp * 1000 : 0;
  } catch { return 0; }
}

/**
 * Ambil token yang valid dari env / cache.
 * Kalau expire, lempar error dengan instruksi update manual.
 */
function getToken() {
  const now = Date.now();
  if (cachedToken && tokenExpiresAt - now > 5 * 60 * 1000) return cachedToken;

  const envToken = process.env.RUNEMANGA_TOKEN;
  if (!envToken) {
    throw Object.assign(new Error("RUNEMANGA_TOKEN not set in .env"), { code: "NO_TOKEN" });
  }

  const exp = decodeExp(envToken);
  if (exp && exp - now < 5 * 60 * 1000) {
    throw Object.assign(
      new Error("RuneManga token expired. Update RUNEMANGA_TOKEN di .env via POST /api/runemanga/token"),
      { code: "TOKEN_EXPIRED", expiresAt: exp }
    );
  }

  cachedToken    = envToken;
  tokenExpiresAt = exp || (now + 2 * 60 * 60 * 1000);
  return cachedToken;
}

/**
 * Set token baru (dari endpoint /api/runemanga/token).
 * Juga update .env supaya persist setelah restart.
 */
function setToken(newToken) {
  const exp      = decodeExp(newToken);
  cachedToken    = newToken;
  tokenExpiresAt = exp || (Date.now() + 2 * 60 * 60 * 1000);
  process.env.RUNEMANGA_TOKEN = newToken;

  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (existsSync(envPath)) {
      let content = readFileSync(envPath, "utf8");
      if (content.includes("RUNEMANGA_TOKEN=")) {
        content = content.replace(/^RUNEMANGA_TOKEN=.*/m, `RUNEMANGA_TOKEN=${newToken}`);
      } else {
        content += `\nRUNEMANGA_TOKEN=${newToken}\n`;
      }
      writeFileSync(envPath, content, "utf8");
      console.log("[runemanga] Token updated in .env");
    }
  } catch (e) {
    console.warn("[runemanga] Could not update .env:", e.message);
  }

  return { expires: tokenExpiresAt };
}

/**
 * Translate manga image.
 * @param {Buffer} fileBuffer
 * @param {string} fileName
 * @param {string} targetLang  — e.g. "id", "en", "ko"
 * @param {object} opts
 * @param {string} opts.sourceLang  — "auto" (default)
 * @param {string} opts.mode        — "translate" | "colorize" | "translate_colorize"
 */
async function translateImage(fileBuffer, fileName, targetLang, opts = {}) {
  const token      = getToken();
  const sourceLang = opts.sourceLang || "auto";
  const mode       = opts.mode || "translate";
  const ext        = fileName.split(".").pop().toLowerCase();
  const mime       = getMime(ext);

  // 1. Submit job
  const form = new FormData();
  form.append("mode", mode);
  form.append("source_lang", sourceLang);
  form.append("target_lang", targetLang);
  form.append("pages", new Blob([fileBuffer], { type: mime }), fileName);

  const jobRes = await fetch(`${API}/v1/jobs`, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Authorization": `Bearer ${token}`,
      "Origin": SITE,
      "Referer": `${SITE}/`,
    },
    body: form,
  });

  if (jobRes.status === 402) {
    const d = await jobRes.json();
    throw Object.assign(
      new Error(`RuneManga credits habis. ${d.detail || ""} Resets: ${d.resetsOn || "unknown"}`),
      { code: "NO_CREDITS", resetsOn: d.resetsOn }
    );
  }
  if (jobRes.status === 401 || jobRes.status === 403) {
    cachedToken = null; tokenExpiresAt = 0;
    throw Object.assign(
      new Error("RuneManga token expired. Update via POST /api/runemanga/token"),
      { code: "TOKEN_EXPIRED" }
    );
  }
  if (!jobRes.ok) {
    throw new Error(`RuneManga job submit failed ${jobRes.status}: ${await jobRes.text()}`);
  }

  const { job_id } = await jobRes.json();

  // 2. Poll sampai selesai (max 60 detik)
  let jobData;
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const r2 = await fetch(`${API}/v1/jobs/${job_id}`, {
      headers: { "Authorization": `Bearer ${token}` },
    });
    jobData = await r2.json();
    if (jobData.status === "succeeded") break;
    if (jobData.status === "failed") {
      throw new Error(`RuneManga job failed: ${jobData.error || "unknown error"}`);
    }
  }

  if (jobData?.status !== "succeeded") throw new Error("RuneManga job timed out");

  const page = jobData.pages?.[0];
  if (!page?.result_url) throw new Error("No result URL in RuneManga response");

  // 3. Download hasil
  const imgRes = await fetch(`${API}${page.result_url}`, {
    headers: { "Authorization": `Bearer ${token}` },
  });
  if (!imgRes.ok) throw new Error(`Failed to download result: ${imgRes.status}`);

  const data        = Buffer.from(await imgRes.arrayBuffer());
  const contentType = imgRes.headers.get("content-type") || "image/webp";

  return { jobId: job_id, resultUrl: `${API}${page.result_url}`, contentType, data, unchanged: page.unchanged || false };
}

module.exports = { translateImage, getToken, setToken };
