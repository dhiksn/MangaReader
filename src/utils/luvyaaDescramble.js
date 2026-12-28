const sharp = require('sharp');

/**
 * Parse Luvyaa `sc` query parameter into scramble config.
 * - v2: `v2_<hexSeed>_<cols>x<rows>` (e.g. `v2_5470e4b3_4x5`)
 * - v1: `v1_<hexSeed>_<stripCount>`
 */
function parseScrambleParam(sc) {
  if (!sc || typeof sc !== 'string') return null;
  const v2 = sc.match(/^v2_([0-9a-fA-F]+)_(\d+)x(\d+)$/);
  if (v2) {
    return {
      v: 2,
      s: parseInt(v2[1], 16) >>> 0,
      c: parseInt(v2[2], 10),
      r: parseInt(v2[3], 10),
    };
  }
  const v1 = sc.match(/^v1_([0-9a-fA-F]+)_(\d+)$/);
  if (v1) {
    return {
      v: 1,
      s: parseInt(v1[1], 16) >>> 0,
      n: parseInt(v1[2], 10),
    };
  }
  return null;
}

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 1831565813) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function buildPermutation(seed, count) {
  const n = Math.max(0, Math.floor(count));
  const arr = Array.from({ length: n }, (_, i) => i);
  if (n < 2) return arr;
  const rng = mulberry32(seed);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  if (arr.every((v, i) => v === i)) {
    const tmp = arr[0];
    arr[0] = arr[1];
    arr[1] = tmp;
  }
  return arr;
}

function calcStripLayout(height, n) {
  const h = Math.max(0, Math.floor(height));
  const g = Math.min(20, Math.max(4, Math.floor(n)));
  if (h < 16) return { stripHeight: 0, stripCount: 0, remainderHeight: h };
  const stripHeight = Math.floor(Math.floor(h / g) / 8) * 8;
  if (stripHeight < 8) return { stripHeight: 0, stripCount: 0, remainderHeight: h };
  const stripCount = Math.min(g, Math.floor(h / stripHeight));
  if (stripCount < 2) return { stripHeight: 0, stripCount: 0, remainderHeight: h };
  return { stripHeight, stripCount, remainderHeight: h - stripHeight * stripCount };
}

function calcGridLayout(width, height, c = 4, r = 5) {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const maxCols = Math.min(10, Math.max(2, Math.floor(c)));
  const maxRows = Math.min(10, Math.max(2, Math.floor(r)));
  const empty = {
    tileWidth: 0,
    tileHeight: 0,
    cols: 0,
    rows: 0,
    gridWidth: 0,
    gridHeight: 0,
    remainderWidth: w,
    remainderHeight: h,
  };
  if (w < 8 || h < 8) return empty;
  const tileWidth = Math.floor(Math.floor(w / maxCols) / 8) * 8;
  const tileHeight = Math.floor(Math.floor(h / maxRows) / 8) * 8;
  if (tileWidth < 8 || tileHeight < 8) return empty;
  const cols = Math.min(maxCols, Math.floor(w / tileWidth));
  const rows = Math.min(maxRows, Math.floor(h / tileHeight));
  if (cols * rows < 2) return empty;
  const gridWidth = tileWidth * cols;
  const gridHeight = tileHeight * rows;
  return {
    tileWidth,
    tileHeight,
    cols,
    rows,
    gridWidth,
    gridHeight,
    remainderWidth: w - gridWidth,
    remainderHeight: h - gridHeight,
  };
}

/**
 * Descramble a Luvyaa image buffer using the parsed `sc` parameter config.
 * Returns { buffer, contentType }.
 */
async function descrambleLuvyaaImage(inputBuffer, scramble) {
  if (!scramble) return { buffer: inputBuffer, contentType: 'image/webp' };

  const { data: src, info } = await sharp(inputBuffer)
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const stride = width * channels;
  const dst = Buffer.from(src);

  if (scramble.v === 2) {
    const layout = calcGridLayout(width, height, scramble.c, scramble.r);
    const total = layout.cols * layout.rows;
    if (total < 2) return { buffer: inputBuffer, contentType: 'image/webp' };

    const perm = buildPermutation(scramble.s, total);
    const tileRowBytes = layout.tileWidth * channels;

    for (let i = 0; i < total; i++) {
      const destIdx = perm[i];
      const sx = (i % layout.cols) * layout.tileWidth;
      const sy = Math.floor(i / layout.cols) * layout.tileHeight;
      const dx = (destIdx % layout.cols) * layout.tileWidth;
      const dy = Math.floor(destIdx / layout.cols) * layout.tileHeight;

      for (let row = 0; row < layout.tileHeight; row++) {
        const srcOffset = (sy + row) * stride + sx * channels;
        const dstOffset = (dy + row) * stride + dx * channels;
        src.copy(dst, dstOffset, srcOffset, srcOffset + tileRowBytes);
      }
    }
  } else {
    const layout = calcStripLayout(height, scramble.n);
    if (layout.stripCount < 2) return { buffer: inputBuffer, contentType: 'image/webp' };

    const perm = buildPermutation(scramble.s, layout.stripCount);
    const stripBytes = layout.stripHeight * stride;

    for (let i = 0; i < layout.stripCount; i++) {
      const destIdx = perm[i];
      const srcOffset = i * stripBytes;
      const dstOffset = destIdx * stripBytes;
      src.copy(dst, dstOffset, srcOffset, srcOffset + stripBytes);
    }
  }

  const outBuffer = await sharp(dst, {
    raw: { width, height, channels },
  })
    .webp({ quality: 88 })
    .toBuffer();

  return { buffer: outBuffer, contentType: 'image/webp' };
}

module.exports = {
  parseScrambleParam,
  descrambleLuvyaaImage,
};
