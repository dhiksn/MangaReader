const { Router } = require("express");
const multer     = require("multer");
const path       = require("node:path");
const fs         = require("node:fs");
const { translateManga, LANGUAGES } = require("../../services/mangatranslate");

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

// GET /api/manga/translate/languages
router.get("/languages", (req, res) => {
  res.json({ success: true, languages: LANGUAGES });
});

/**
 * POST /api/manga/translate
 * form-data: image (file), to?, model?, font?
 * Response: { success, imageUrl, width, height, contentType, bytes, textBlockCount, remainCredit }
 */
router.post("/", upload.single("image"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "Upload image menggunakan field 'image'." });
  }

  const filePath = req.file.path;
  const fileName = req.file.originalname || req.file.filename;
  const to    = req.body.to    || "en";
  const model = req.body.model || "default";
  const font  = req.body.font  || "CCWildWords.otf";

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const result = await translateManga(fileBuffer, fileName, to, { translationModel: model, fontValue: font });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message, code: err.code });
  } finally {
    clean(filePath);
  }
});

/**
 * POST /api/manga/translate/download
 * Sama seperti di atas tapi stream translated image langsung
 */
router.post("/download", upload.single("image"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: "Upload image menggunakan field 'image'." });
  }

  const filePath = req.file.path;
  const fileName = req.file.originalname || req.file.filename;
  const to    = req.body.to    || "en";
  const model = req.body.model || "default";
  const font  = req.body.font  || "CCWildWords.otf";

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const result = await translateManga(fileBuffer, fileName, to, { translationModel: model, fontValue: font });

    const imgRes = await fetch(result.imageUrl);
    if (!imgRes.ok) throw new Error(`Failed to fetch translated image: ${imgRes.status}`);

    const ext = result.contentType === "image/webp" ? "webp" : "png";
    res.setHeader("Content-Type", result.contentType || "image/webp");
    res.setHeader("Content-Disposition", `attachment; filename="translated.${ext}"`);
    res.setHeader("X-Remain-Credit",  result.remainCredit  ?? "");
    res.setHeader("X-Text-Blocks",    result.textBlockCount ?? "");

    const buf = Buffer.from(await imgRes.arrayBuffer());
    res.send(buf);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message, code: err.code });
  } finally {
    clean(filePath);
  }
});

module.exports = router;
