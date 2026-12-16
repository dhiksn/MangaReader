const { Router } = require("express");
const multer     = require("multer");
const path       = require("node:path");
const fs         = require("node:fs");
const { translateImage, setToken, getToken } = require("../../services/runemanga");

const router = Router();

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename:    (req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname)}`),
});
const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 } });

function clean(...paths) {
  paths.forEach(p => p && fs.unlink(p, () => {}));
}

/**
 * POST /api/runemanga/translate/token
 * Body JSON: { token: "eyJ..." }
 * Token bisa didapat dari: runemanga.com → DevTools Network → /api/token → Response
 */
router.post("/token", (req, res) => {
  const { token } = req.body;
  if (!token || typeof token !== "string") {
    return res.status(400).json({ success: false, message: "Body: { token: 'eyJ...' }" });
  }
  try {
    const result = setToken(token);
    res.json({ success: true, expires: result.expires, expiresAt: new Date(result.expires).toISOString() });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/runemanga/translate/status
 * Cek apakah token valid dan kapan expire
 */
router.get("/status", (req, res) => {
  try {
    const token   = getToken();
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    const exp     = payload.exp ? payload.exp * 1000 : null;
    res.json({
      success:   true,
      plan:      payload.plan || "unknown",
      expiresAt: exp ? new Date(exp).toISOString() : null,
      expiresIn: exp ? Math.round((exp - Date.now()) / 1000) + "s" : null,
    });
  } catch (err) {
    res.status(401).json({ success: false, message: err.message, code: err.code });
  }
});

/**
 * POST /api/runemanga/translate
 * form-data:
 *   image  — file (jpg/png/webp)
 *   to     — target lang (default "en")
 *   from   — source lang (default "auto")
 *   mode   — translate | colorize | translate_colorize (default "translate")
 *
 * Response: streams translated image langsung
 */
router.post("/", upload.single("image"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "Upload image menggunakan field 'image'." });
  }

  const filePath = req.file.path;
  const fileName = req.file.originalname || req.file.filename;
  const to       = req.body.to   || "en";
  const from     = req.body.from || "auto";
  const mode     = req.body.mode || "translate";

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const result = await translateImage(fileBuffer, fileName, to, { sourceLang: from, mode });

    const ext = result.contentType.includes("webp") ? "webp" : result.contentType.split("/")[1] || "png";
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="translated.${ext}"`);
    res.setHeader("X-Job-Id",    result.jobId);
    res.setHeader("X-Unchanged", String(result.unchanged));
    res.send(result.data);
  } catch (err) {
    const status = err.code === "NO_TOKEN" || err.code === "TOKEN_EXPIRED" ? 401
                 : err.code === "NO_CREDITS" ? 402
                 : 500;
    res.status(status).json({ success: false, message: err.message, code: err.code });
  } finally {
    clean(filePath);
  }
});

/**
 * POST /api/runemanga/translate/json
 * Sama tapi return JSON dengan base64 image
 */
router.post("/json", upload.single("image"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "Upload image menggunakan field 'image'." });
  }

  const filePath = req.file.path;
  const fileName = req.file.originalname || req.file.filename;
  const to   = req.body.to   || "en";
  const from = req.body.from || "auto";
  const mode = req.body.mode || "translate";

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const result = await translateImage(fileBuffer, fileName, to, { sourceLang: from, mode });
    res.json({
      success:     true,
      jobId:       result.jobId,
      contentType: result.contentType,
      imageBase64: result.data.toString("base64"),
      unchanged:   result.unchanged,
    });
  } catch (err) {
    const status = err.code === "NO_TOKEN" || err.code === "TOKEN_EXPIRED" ? 401
                 : err.code === "NO_CREDITS" ? 402
                 : 500;
    res.status(status).json({ success: false, message: err.message, code: err.code });
  } finally {
    clean(filePath);
  }
});

module.exports = router;
