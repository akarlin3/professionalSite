/* ============================================================================
 * Pure-JS Offline ISO/IEC 18004 QR Code SVG Generator (Versions 1–11, ECC-L)
 * Zero external dependencies · Zero network calls · Byte-mode UTF-8 support
 * ============================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.QRCodeSVG = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // [version, ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw, alignmentCoords]
  const VERSION_SPECS = Object.freeze([
    null,
    [1, 7, 1, 19, 0, 0, []],
    [2, 10, 1, 34, 0, 0, [6, 18]],
    [3, 15, 1, 55, 0, 0, [6, 22]],
    [4, 20, 1, 80, 0, 0, [6, 26]],
    [5, 26, 1, 108, 0, 0, [6, 30]],
    [6, 18, 2, 68, 0, 0, [6, 34]],
    [7, 20, 2, 78, 0, 0, [6, 22, 38]],
    [8, 24, 2, 97, 0, 0, [6, 24, 42]],
    [9, 30, 2, 116, 0, 0, [6, 26, 46]],
    [10, 18, 2, 68, 2, 69, [6, 28, 50]],
    [11, 20, 4, 81, 0, 0, [6, 30, 54]],
    [12, 24, 2, 92, 2, 93, [6, 32, 58]],
    [13, 26, 4, 107, 0, 0, [6, 34, 62]],
    [14, 24, 3, 115, 1, 116, [6, 26, 46, 66]],
  ]);

  // GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_EXP[i + 255] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(dataBytes, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const work = new Uint8Array(dataBytes.length + ecLen);
    work.set(dataBytes, 0);
    for (let i = 0; i < dataBytes.length; i++) {
      const lead = work[i];
      if (lead !== 0) {
        for (let j = 0; j < gen.length; j++) {
          work[i + j] ^= gfMul(gen[j], lead);
        }
      }
    }
    return work.subarray(dataBytes.length);
  }

  function encodeUTF8(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(str || ''));
    }
    const s = String(str || '');
    const out = [];
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      out.push(c & 0xff);
    }
    return new Uint8Array(out);
  }

  function selectVersion(byteLen) {
    for (let v = 1; v < VERSION_SPECS.length; v++) {
      const [, , g1B, g1Cw, g2B, g2Cw] = VERSION_SPECS[v];
      const totalDataBytes = g1B * g1Cw + g2B * g2Cw;
      const headerBits = v <= 9 ? 12 : 20; // 4-bit mode + 8/16-bit length
      const maxBytes = Math.floor((totalDataBytes * 8 - headerBits) / 8);
      if (byteLen <= maxBytes) return v;
    }
    return -1;
  }

  function buildCodewords(bytes, version) {
    const [, ecLen, g1B, g1Cw, g2B, g2Cw] = VERSION_SPECS[version];
    const totalDataCw = g1B * g1Cw + g2B * g2Cw;
    const totalBits = totalDataCw * 8;
    const bits = [];

    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    }

    // Mode 0100 (Byte), Char count
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }
    // Terminator (<= 4 zeros)
    for (let k = 0; k < 4 && bits.length < totalBits; k++) {
      bits.push(0);
    }
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = new Uint8Array(totalDataCw);
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCw[i >> 3] = b;
    }
    const padBytes = [0xec, 0x11];
    let pIdx = 0;
    for (let i = bits.length >> 3; i < totalDataCw; i++) {
      dataCw[i] = padBytes[pIdx & 1];
      pIdx++;
    }

    // Split into RS blocks
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < g1B; b++) {
      const blk = dataCw.subarray(offset, offset + g1Cw);
      dataBlocks.push(blk);
      ecBlocks.push(rsRemainder(blk, ecLen));
      offset += g1Cw;
    }
    for (let b = 0; b < g2B; b++) {
      const blk = dataCw.subarray(offset, offset + g2Cw);
      dataBlocks.push(blk);
      ecBlocks.push(rsRemainder(blk, ecLen));
      offset += g2Cw;
    }

    // Interleave data then ECC codewords
    const stream = [];
    const maxDataLen = Math.max(g1Cw, g2Cw);
    for (let c = 0; c < maxDataLen; c++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (c < dataBlocks[b].length) stream.push(dataBlocks[b][c]);
      }
    }
    for (let c = 0; c < ecLen; c++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        stream.push(ecBlocks[b][c]);
      }
    }
    return new Uint8Array(stream);
  }

  function bchFormatBits(maskId) {
    // ECC Level L = 01
    const data = (0b01 << 3) | (maskId & 7);
    let d = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((d >>> i) & 1) d ^= poly << (i - 10);
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function bchVersionBits(version) {
    let d = version << 12;
    const poly = 0x1f25;
    for (let i = 17; i >= 12; i--) {
      if ((d >>> i) & 1) d ^= poly << (i - 12);
    }
    return (version << 12) | d;
  }

  function createEmptyGrid(size) {
    const mod = [];
    const reserved = [];
    for (let r = 0; r < size; r++) {
      mod.push(new Int8Array(size));
      reserved.push(new Uint8Array(size));
    }
    return { mod, reserved, size };
  }

  function placeFinder(grid, r0, c0) {
    const { mod, reserved, size } = grid;
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inPattern = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        mod[r][c] = inPattern && (inOuter || inInner) ? 1 : 0;
        reserved[r][c] = 1;
      }
    }
  }

  function placeAlignment(grid, rCenter, cCenter) {
    const { mod, reserved } = grid;
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        if (reserved[rCenter + dr][cCenter + dc]) return;
      }
    }
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        mod[rCenter + dr][cCenter + dc] = isDark ? 1 : 0;
        reserved[rCenter + dr][cCenter + dc] = 1;
      }
    }
  }

  function reserveAndPlaceFunctionPatterns(grid, version) {
    const { mod, reserved, size } = grid;
    placeFinder(grid, 0, 0);
    placeFinder(grid, 0, size - 7);
    placeFinder(grid, size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      if (!reserved[6][i]) {
        mod[6][i] = bit;
        reserved[6][i] = 1;
      }
      if (!reserved[i][6]) {
        mod[i][6] = bit;
        reserved[i][6] = 1;
      }
    }

    // Alignment patterns
    const coords = VERSION_SPECS[version][6];
    for (let i = 0; i < coords.length; i++) {
      for (let j = 0; j < coords.length; j++) {
        placeAlignment(grid, coords[i], coords[j]);
      }
    }

    // Dark module
    mod[size - 8][8] = 1;
    reserved[size - 8][8] = 1;

    // Reserve format information cells
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        reserved[8][i] = 1;
        reserved[i][8] = 1;
      }
    }
    for (let i = size - 8; i < size; i++) {
      reserved[8][i] = 1;
      if (i >= size - 7) reserved[i][8] = 1;
    }

    // Version info for >= 7
    if (version >= 7) {
      const vBits = bchVersionBits(version);
      for (let k = 0; k < 18; k++) {
        const bit = (vBits >>> k) & 1;
        const a = size - 11 + (k % 3);
        const b = Math.floor(k / 3);
        mod[a][b] = bit;
        reserved[a][b] = 1;
        mod[b][a] = bit;
        reserved[b][a] = 1;
      }
    }
  }

  function placeDataBits(grid, codewords) {
    const { mod, reserved, size } = grid;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (reserved[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          mod[r][c] = bit;
        }
      }
      upward = !upward;
    }
  }

  function maskMatches(maskId, r, c) {
    switch (maskId) {
      case 0: return ((r + c) & 1) === 0;
      case 1: return (r & 1) === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) & 1) === 0;
      case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
      case 6: return (((r * c) % 2 + (r * c) % 3) & 1) === 0;
      case 7: return ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0;
      default: return false;
    }
  }

  function writeFormatBits(mod, size, maskId) {
    const fmt = bchFormatBits(maskId);
    // ISO 18004: bit 14 (MSB) at (8,0)..(8,7), bit 7 at (8,8), bit 6 at (7,8)..bit 0 (LSB) at (0,8)
    const copy1 = [
      [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
      [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
    ];
    const copy2 = [
      [8, size - 1], [8, size - 2], [8, size - 3], [8, size - 4],
      [8, size - 5], [8, size - 6], [8, size - 7], [8, size - 8],
      [size - 7, 8], [size - 6, 8], [size - 5, 8], [size - 4, 8],
      [size - 3, 8], [size - 2, 8], [size - 1, 8],
    ];
    for (let k = 0; k < 15; k++) {
      const bit = (fmt >>> k) & 1;
      mod[copy1[k][0]][copy1[k][1]] = bit;
      mod[copy2[k][0]][copy2[k][1]] = bit;
    }
  }

  function penaltyScore(mod, size) {
    let score = 0;
    // Rule 1: 5+ same-color consecutive modules in rows/cols
    for (let r = 0; r < size; r++) {
      let runC = 1;
      let runR = 1;
      for (let i = 1; i < size; i++) {
        if (mod[r][i] === mod[r][i - 1]) runR++;
        else {
          if (runR >= 5) score += 3 + (runR - 5);
          runR = 1;
        }
        if (mod[i][r] === mod[i - 1][r]) runC++;
        else {
          if (runC >= 5) score += 3 + (runC - 5);
          runC = 1;
        }
      }
      if (runR >= 5) score += 3 + (runR - 5);
      if (runC >= 5) score += 3 + (runC - 5);
    }
    // Rule 2: 2x2 same-color blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mod[r][c];
        if (v === mod[r][c + 1] && v === mod[r + 1][c] && v === mod[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    // Rule 4: dark ratio balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) dark += mod[r][c];
    }
    const pct = (100 * dark) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encodeMatrix(text) {
    let bytes = encodeUTF8(text);
    let version = selectVersion(bytes.length);
    if (version < 0) {
      // Truncate cleanly only if URL exceeds Version 14 ECC-L (458 bytes)
      bytes = bytes.subarray(0, 458);
      version = 14;
    }
    const codewords = buildCodewords(bytes, version);
    const size = 17 + 4 * version;
    const base = createEmptyGrid(size);
    reserveAndPlaceFunctionPatterns(base, version);
    placeDataBits(base, codewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMod = null;

    for (let m = 0; m < 8; m++) {
      const candidate = base.mod.map((row) => new Int8Array(row));
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!base.reserved[r][c] && maskMatches(m, r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      writeFormatBits(candidate, size, m);
      const s = penaltyScore(candidate, size);
      if (s < bestScore) {
        bestScore = s;
        bestMask = m;
        bestMod = candidate;
      }
    }

    return { version, mask: bestMask, size, modules: bestMod };
  }

  function toSVGString(text, options = {}) {
    const qr = encodeMatrix(text);
    const quiet = Number.isInteger(options.quietZone) ? options.quietZone : 4;
    const total = qr.size + quiet * 2;
    const px = options.sizePx || 128;
    const fg = options.fg || '#121b2d';
    const bg = options.bg || '#ffffff';

    const parts = [];
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c] === 1) {
          parts.push(`M${c + quiet} ${r + quiet}h1v1h-1z`);
        }
      }
    }

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
      `width="${px}" height="${px}" shape-rendering="crispEdges" role="img" ` +
      `aria-label="Offline QR code for reproducible scenario permalink">` +
      `<rect width="${total}" height="${total}" fill="${bg}"/>` +
      `<path d="${parts.join('')}" fill="${fg}"/>` +
      `</svg>`
    );
  }

  return {
    encodeMatrix,
    toSVGString,
  };
});
