const { Router } = require("express");
const multer     = require("multer");
const path       = require("node:path");
const fs         = require("node:fs");
const { translateImage, TRANSLATORS } = require("../../services/torii");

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

// GET /api/torii/translate/models
router.get("/models", (req, res) => {
  res.json({ success: true, translators: TRANSLATORS });
});

/**
 * POST /api/torii/translate
 * form-data:
 *   image      — file (jpg/png/webp/avif)
 *   to         — target lang BCP-47 (default "en")
 *   from       — source lang (default "auto")
 *   translator — model (default "torii-1")
 *   prompt     — optional custom prompt
 *
 * Response: { success, imageBase64, imageContentType, inpaintedBase64, text, metadata, remainCredits }
 */
router.post("/", upload.single("image"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "Upload image menggunakan field 'image'." });
  }

  const filePath   = req.file.path;
  const fileName   = req.file.originalname || req.file.filename;
  const to         = req.body.to         || "en";
  const from       = req.body.from       || "auto";
  const translator = req.body.translator || "torii-1";
  const prompt     = req.body.prompt     || "";

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const result = await translateImage(fileBuffer, fileName, to, { sourceLang: from, translator, customPrompt: prompt });
    res.json({ success: true, ...result });
  } catch (err) {
    const status = err.code === "NO_TOKEN" ? 503 : err.code === "TOKEN_REJECTED" ? 401 : 500;
    res.status(status).json({ success: false, message: err.message, code: err.code });
  } finally {
    clean(filePath);
  }
});

/**
 * POST /api/torii/translate/download
 * Sama seperti di atas tapi stream translated image langsung
 */
router.post("/download", upload.single("image"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "Upload image menggunakan field 'image'." });
  }

  const filePath   = req.file.path;
  const fileName   = req.file.originalname || req.file.filename;
  const to         = req.body.to         || "en";
  const from       = req.body.from       || "auto";
  const translator = req.body.translator || "torii-1";
  const prompt     = req.body.prompt     || "";

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const result = await translateImage(fileBuffer, fileName, to, { sourceLang: from, translator, customPrompt: prompt });

    const ext = result.imageContentType === "image/jpeg" ? "jpg" : (result.imageContentType.split("/")[1] || "jpg");
    const imgBuffer = Buffer.from(result.imageBase64, "base64");

    res.setHeader("Content-Type", result.imageContentType);
    res.setHeader("Content-Disposition", `attachment; filename="translated.${ext}"`);
    res.setHeader("X-Remain-Credits", result.remainCredits ?? "");
    res.setHeader("X-Credits-Used",   result.metadata?.credits_used ?? "");
    res.setHeader("X-Text-Count",     result.text?.length ?? "");
    res.send(imgBuffer);
  } catch (err) {
    const status = err.code === "NO_TOKEN" ? 503 : err.code === "TOKEN_REJECTED" ? 401 : 500;
    res.status(status).json({ success: false, message: err.message, code: err.code });
  } finally {
    clean(filePath);
  }
});

module.exports = router;
