/* ============================================================================
 * Zero-Upload Client-Side NIfTI-1 (.nii / .nii.gz) & Batch CSV Parser
 * Pure vanilla ES6 JavaScript · Zero external dependencies · 100% Local
 * Uses native Web DecompressionStream('gzip') for .nii.gz volumes
 * ============================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.NIfTIParser = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_VOXELS = 24000000;

  function isGzipBuffer(buf) {
    const u8 = new Uint8Array(buf);
    return u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b;
  }

  async function decompressIfGzip(arrayBuffer) {
    if (!isGzipBuffer(arrayBuffer)) {
      return arrayBuffer;
    }
    if (typeof DecompressionStream === 'undefined') {
      throw new Error(
        'This browser does not support native DecompressionStream("gzip"). Upload an uncompressed .nii file instead.'
      );
    }
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([arrayBuffer]).stream().pipeThrough(ds);
    return await new Response(stream).arrayBuffer();
  }

  function readAscii(u8, start, len) {
    let s = '';
    for (let i = 0; i < len && start + i < u8.length; i++) {
      const ch = u8[start + i];
      if (ch === 0) break;
      s += String.fromCharCode(ch);
    }
    return s.trim();
  }

  function parseNIfTIHeaderAndData(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 348) {
      throw new Error('Invalid NIfTI-1 file: buffer shorter than 348-byte header.');
    }
    const dv = new DataView(arrayBuffer);
    const u8 = new Uint8Array(arrayBuffer);

    let littleEndian = true;
    if (dv.getInt32(0, true) === 348) {
      littleEndian = true;
    } else if (dv.getInt32(0, false) === 348) {
      littleEndian = false;
    } else {
      throw new Error('Invalid NIfTI-1 header: sizeof_hdr != 348.');
    }

    const ndim = dv.getInt16(40, littleEndian);
    const nx = dv.getInt16(42, littleEndian);
    const ny = dv.getInt16(44, littleEndian);
    const nz = Math.max(1, dv.getInt16(46, littleEndian));
    const nb = ndim >= 4 ? Math.max(1, dv.getInt16(48, littleEndian)) : 1;

    if (nx < 1 || ny < 1 || nz < 1 || nb < 1 || nx * ny * nz * nb > MAX_VOXELS) {
      throw new Error(`Unsupported NIfTI dimensions: [${nx}, ${ny}, ${nz}, ${nb}].`);
    }

    const datatype = dv.getInt16(70, littleEndian);
    const bitpix = dv.getInt16(72, littleEndian);
    const pixdim = new Float32Array(8);
    for (let k = 0; k < 8; k++) {
      pixdim[k] = dv.getFloat32(76 + k * 4, littleEndian);
    }
    const dx = Math.abs(pixdim[1]) || 1.0;
    const dy = Math.abs(pixdim[2]) || 1.0;
    const dz = Math.abs(pixdim[3]) || 1.0;
    const xyztUnits = u8[123] || 0;

    let voxOffset = Math.round(dv.getFloat32(108, littleEndian));
    if (!Number.isFinite(voxOffset) || voxOffset < 348) voxOffset = 352;

    const rawSlope = dv.getFloat32(112, littleEndian);
    const rawInter = dv.getFloat32(116, littleEndian);
    const useScaling = Number.isFinite(rawSlope) && rawSlope !== 0.0;
    const sclSlope = useScaling ? rawSlope : 1.0;
    const sclInter = useScaling && Number.isFinite(rawInter) ? rawInter : 0.0;

    const descrip = readAscii(u8, 148, 80);
    const qformCode = dv.getInt16(252, littleEndian);
    const sformCode = dv.getInt16(254, littleEndian);
    const quaternB = dv.getFloat32(256, littleEndian);
    const quaternC = dv.getFloat32(260, littleEndian);
    const quaternD = dv.getFloat32(264, littleEndian);
    const qoffsetX = dv.getFloat32(268, littleEndian);
    const qoffsetY = dv.getFloat32(272, littleEndian);
    const qoffsetZ = dv.getFloat32(276, littleEndian);
    const srowX = new Float32Array(4);
    const srowY = new Float32Array(4);
    const srowZ = new Float32Array(4);
    for (let k = 0; k < 4; k++) {
      srowX[k] = dv.getFloat32(280 + k * 4, littleEndian);
      srowY[k] = dv.getFloat32(296 + k * 4, littleEndian);
      srowZ[k] = dv.getFloat32(312 + k * 4, littleEndian);
    }
    const magic = readAscii(u8, 344, 4);

    const bytesPerVoxelMap = {
      2: 1,   // uint8
      4: 2,   // int16
      8: 4,   // int32
      16: 4,  // float32
      64: 8,  // float64
      256: 1, // int8
      512: 2, // uint16
      768: 4, // uint32
    };
    const bpv = bytesPerVoxelMap[datatype];
    if (!bpv) {
      throw new Error(`Unsupported NIfTI datatype code ${datatype} (bitpix=${bitpix}).`);
    }

    const totalCount = nx * ny * nz * nb;
    if (voxOffset + totalCount * bpv > arrayBuffer.byteLength) {
      throw new Error('Truncated NIfTI-1 file: voxel payload smaller than header dimensions.');
    }

    const data = new Float32Array(totalCount);
    let pos = voxOffset;
    for (let i = 0; i < totalCount; i++) {
      let val = 0.0;
      if (datatype === 2) val = dv.getUint8(pos);
      else if (datatype === 4) val = dv.getInt16(pos, littleEndian);
      else if (datatype === 8) val = dv.getInt32(pos, littleEndian);
      else if (datatype === 16) val = dv.getFloat32(pos, littleEndian);
      else if (datatype === 64) val = dv.getFloat64(pos, littleEndian);
      else if (datatype === 256) val = dv.getInt8(pos);
      else if (datatype === 512) val = dv.getUint16(pos, littleEndian);
      else if (datatype === 768) val = dv.getUint32(pos, littleEndian);
      data[i] = useScaling ? val * sclSlope + sclInter : val;
      pos += bpv;
    }

    return {
      header: {
        ndim,
        nx,
        ny,
        nz,
        nb,
        pixdim,
        dx,
        dy,
        dz,
        xyztUnits,
        datatype,
        bitpix,
        voxOffset,
        sclSlope,
        sclInter,
        descrip,
        qformCode,
        sformCode,
        quaternB,
        quaternC,
        quaternD,
        qoffsetX,
        qoffsetY,
        qoffsetZ,
        srowX,
        srowY,
        srowZ,
        magic,
        littleEndian,
      },
      data,
    };
  }

  async function parseNIfTIFile(arrayBuffer) {
    const rawBuf = await decompressIfGzip(arrayBuffer);
    return parseNIfTIHeaderAndData(rawBuf);
  }

  // Extract a single axial slice [row=y, col=x] -> [pixelIdx * nb + b]
  function extractSliceSignals(volume, zIndex = 0) {
    const { header, data } = volume;
    const { nx, ny, nz, nb } = header;
    const z = Math.max(0, Math.min(nz - 1, zIndex | 0));
    const nPix = nx * ny;
    const strideZ = nPix;
    const strideB = nz * nPix;
    const sliceSignals = new Float32Array(nPix * nb);

    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const pix = y * nx + x;
        const baseOut = pix * nb;
        const baseIn = z * strideZ + pix;
        for (let b = 0; b < nb; b++) {
          sliceSignals[baseOut + b] = data[b * strideB + baseIn];
        }
      }
    }
    return { nx, ny, z, nb, sliceSignals };
  }

  function parseBValText(text) {
    const tokens = String(text || '').trim().split(/[\s,;]+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const v = Number(tokens[i]);
      if (!Number.isFinite(v) || v < 0) {
        return { ok: false, error: `Invalid b-value token: "${tokens[i]}"` };
      }
      out.push(v);
    }
    if (out.length < 4) {
      return { ok: false, error: 'Provide at least 4 non-negative b-values matching volume dimension.' };
    }
    return { ok: true, bValues: out };
  }

  function parseBatchVoxelCSV(csvText, expectedNb) {
    const lines = String(csvText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const rows = [];
    for (let i = 0; i < lines.length; i++) {
      const parts = lines[i].split(/[\s,;\t]+/).filter(Boolean);
      if (parts.length < 4) continue;
      const allNums = parts.map((p) => Number(p));
      if (i === 0 && allNums.some((v) => !Number.isFinite(v))) continue;

      let vals = allNums;
      if (expectedNb && parts.length === expectedNb + 1) {
        vals = parts.slice(1).map((p) => Number(p));
      } else if (allNums.some((v) => !Number.isFinite(v))) {
        // Check if leading column is string voxel_id
        vals = parts.slice(1).map((p) => Number(p));
      }
      if (vals.some((v) => !Number.isFinite(v))) {
        throw new Error(`Row ${i + 1} in batch CSV contains non-numeric signal data.`);
      }
      rows.push(vals);
    }
    if (!rows.length) {
      throw new Error('No valid numeric voxel rows found in batch CSV.');
    }
    const nb = rows[0].length;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].length !== nb) {
        throw new Error(`Row ${i + 1} has ${rows[i].length} columns (expected ${nb}).`);
      }
    }

    const M = rows.length;
    const nx = Math.max(1, Math.ceil(Math.sqrt(M)));
    const ny = Math.max(1, Math.ceil(M / nx));
    const nPix = nx * ny;
    const data = new Float32Array(nPix * nb);
    const fgMask = new Uint8Array(nPix);

    for (let m = 0; m < M; m++) {
      fgMask[m] = 1;
      for (let b = 0; b < nb; b++) {
        data[b * nPix + m] = rows[m][b];
      }
    }

    return {
      volume: {
        header: {
          ndim: 4,
          nx,
          ny,
          nz: 1,
          nb,
          pixdim: new Float32Array([1, 1, 1, 1, 1, 0, 0, 0]),
          dx: 1,
          dy: 1,
          dz: 1,
          xyztUnits: 2,
          datatype: 16,
          bitpix: 32,
          voxOffset: 352,
          sclSlope: 1,
          sclInter: 0,
          descrip: `Batch CSV (${M} voxels)`,
          qformCode: 1,
          sformCode: 1,
          quaternB: 0,
          quaternC: 0,
          quaternD: 0,
          qoffsetX: 0,
          qoffsetY: 0,
          qoffsetZ: 0,
          srowX: new Float32Array([1, 0, 0, 0]),
          srowY: new Float32Array([0, 1, 0, 0]),
          srowZ: new Float32Array([0, 0, 1, 0]),
          magic: 'csv',
          littleEndian: true,
        },
        data,
      },
      fgMask,
      voxelCount: M,
    };
  }

  function buildSyntheticSample4DNIfTI(seed = 20260616) {
    const nx = 48;
    const ny = 48;
    const nz = 3;
    const bValues = [0, 10, 20, 30, 50, 80, 100, 200, 400, 800];
    const nb = bValues.length;
    const voxOffset = 352;
    const nTotal = nx * ny * nz * nb;
    const buf = new ArrayBuffer(voxOffset + nTotal * 4);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);

    // Write valid 348-byte NIfTI-1 little-endian header with RAS affine
    dv.setInt32(0, 348, true);
    dv.setInt16(40, 4, true); // dim[0] = 4D
    dv.setInt16(42, nx, true);
    dv.setInt16(44, ny, true);
    dv.setInt16(46, nz, true);
    dv.setInt16(48, nb, true);
    dv.setInt16(70, 16, true); // FLOAT32
    dv.setInt16(72, 32, true);
    dv.setFloat32(76, 1.0, true);
    dv.setFloat32(80, 2.4, true);
    dv.setFloat32(84, 2.4, true);
    dv.setFloat32(88, 5.0, true);
    dv.setFloat32(92, 1.0, true);
    dv.setFloat32(108, voxOffset, true);
    dv.setFloat32(112, 1.0, true);
    dv.setFloat32(116, 0.0, true);
    u8[123] = 2; // xyzt_units = mm

    const desc = 'IVIM UQ v5 Synthetic 4D Abdominal DWI';
    for (let i = 0; i < desc.length && i < 79; i++) u8[148 + i] = desc.charCodeAt(i);
    dv.setInt16(252, 1, true); // qform_code
    dv.setInt16(254, 1, true); // sform_code
    dv.setFloat32(256, 0.0, true);
    dv.setFloat32(260, 0.0, true);
    dv.setFloat32(264, 0.0, true);
    dv.setFloat32(268, -56.4, true); // qoffset_x
    dv.setFloat32(272, -56.4, true); // qoffset_y
    dv.setFloat32(276, -5.0, true);  // qoffset_z
    dv.setFloat32(280, 2.4, true);   // srow_x
    dv.setFloat32(292, -56.4, true);
    dv.setFloat32(300, 2.4, true);   // srow_y
    dv.setFloat32(308, -56.4, true);
    dv.setFloat32(320, 5.0, true);   // srow_z
    dv.setFloat32(324, -5.0, true);
    u8[344] = 110; // 'n'
    u8[345] = 43;  // '+'
    u8[346] = 49;  // '1'
    u8[347] = 0;

    // Deterministic Mulberry32 + Box-Muller
    let a = (seed >>> 0) || 1;
    function nextRand() {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    let spare = 0;
    let hasSpare = false;
    function randn() {
      if (hasSpare) {
        hasSpare = false;
        return spare;
      }
      const u1 = Math.max(nextRand(), 1e-12);
      const u2 = nextRand();
      const mag = Math.sqrt(-2 * Math.log(u1));
      const ang = 2 * Math.PI * u2;
      spare = mag * Math.sin(ang);
      hasSpare = true;
      return mag * Math.cos(ang);
    }

    const nPix = nx * ny;
    const strideB = nz * nPix;
    const sigmaNoise = 28.0;

    for (let z = 0; z < nz; z++) {
      const lesionR = z === 1 ? 0.36 : 0.25;
      for (let y = 0; y < ny; y++) {
        const yn = (y - 23.5) / 20.0;
        for (let x = 0; x < nx; x++) {
          const xn = (x - 23.5) / 20.5;
          const bodyDist = (xn * xn) / 0.96 + (yn * yn) / 0.80 + 0.10 * Math.sin(2.0 * xn) * yn;
          let s0 = 0;
          let D = 1.1e-3;
          let Ds = 40e-3;
          let f = 0.2;

          if (bodyDist <= 0.92) {
            const dLesion = Math.hypot(xn - 0.24, yn + 0.08);
            const dSpleen = Math.hypot((xn + 0.45) / 0.36, (yn - 0.25) / 0.32);
            if (dLesion <= lesionR) {
              // Hyper-vascular tumor rim / core
              s0 = 1140;
              D = 0.95e-3;
              Ds = 86e-3;
              f = 0.32;
            } else if (dSpleen <= 0.88) {
              // Low-perfusion renal/spleen region
              s0 = 840;
              D = 0.84e-3;
              Ds = 19e-3;
              f = 0.06;
            } else {
              // Healthy liver parenchyma
              s0 = 960;
              D = 1.12e-3;
              Ds = 42e-3;
              f = 0.20;
            }
          }

          const pix = y * nx + x;
          const baseIdx = z * nPix + pix;
          for (let bi = 0; bi < nb; bi++) {
            const b = bValues[bi];
            const clean = s0 > 0 ? s0 * (f * Math.exp(-b * Ds) + (1 - f) * Math.exp(-b * D)) : 0;
            const noisy = Math.hypot(clean + randn() * sigmaNoise, randn() * sigmaNoise);
            const bytePos = voxOffset + (bi * strideB + baseIdx) * 4;
            dv.setFloat32(bytePos, noisy, true);
          }
        }
      }
    }

    return { buffer: buf, bValues, nx, ny, nz, nb };
  }

  function encodeNifti1Float32(volume3D, templateHeader = {}, descripOverride = '') {
    const th = templateHeader && templateHeader.header ? templateHeader.header : (templateHeader || {});
    const arr = volume3D && volume3D.data ? volume3D.data : volume3D;
    const nx = Math.max(1, (th && th.nx) | 0 || 1);
    const ny = Math.max(1, (th && th.ny) | 0 || 1);
    const singleSlice = Boolean(th && th.exportSingleSlice);
    const nz = singleSlice ? 1 : Math.max(1, (th && th.nz) | 0 || 1);
    const nTotal = nx * ny * nz;
    if (!arr || arr.length < nTotal) {
      throw new Error(`encodeNifti1Float32: expected at least ${nTotal} voxels, got ${arr ? arr.length : 0}.`);
    }

    const voxOffset = 352;
    const buf = new ArrayBuffer(voxOffset + nTotal * 4);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);

    // 348-byte NIfTI-1 little-endian header preserving input affine
    dv.setInt32(0, 348, true);
    dv.setInt16(40, 3, true); // dim[0] = 3D spatial parametric map
    dv.setInt16(42, nx, true);
    dv.setInt16(44, ny, true);
    dv.setInt16(46, nz, true);
    dv.setInt16(48, 1, true);
    dv.setInt16(50, 1, true);
    dv.setInt16(52, 1, true);
    dv.setInt16(54, 1, true);

    dv.setInt16(70, 16, true); // FLOAT32
    dv.setInt16(72, 32, true); // bitpix

    const pd = th.pixdim;
    dv.setFloat32(76, pd && pd.length > 0 ? pd[0] || 1.0 : 1.0, true);
    dv.setFloat32(80, pd && pd.length > 1 ? pd[1] || 1.0 : th.dx || 1.0, true);
    dv.setFloat32(84, pd && pd.length > 2 ? pd[2] || 1.0 : th.dy || 1.0, true);
    dv.setFloat32(88, pd && pd.length > 3 ? pd[3] || 1.0 : th.dz || 1.0, true);
    dv.setFloat32(92, 0.0, true);
    dv.setFloat32(96, 0.0, true);
    dv.setFloat32(100, 0.0, true);
    dv.setFloat32(104, 0.0, true);

    dv.setFloat32(108, voxOffset, true);
    dv.setFloat32(112, 1.0, true); // scl_slope
    dv.setFloat32(116, 0.0, true); // scl_inter
    u8[123] = th.xyztUnits || 2; // mm

    const desc = String(descripOverride || th.descrip || 'IVIM UQ v5 Parametric Map').slice(0, 79);
    for (let i = 0; i < desc.length; i++) {
      u8[148 + i] = desc.charCodeAt(i) & 0x7f;
    }

    dv.setInt16(252, Number.isFinite(th.qformCode) ? th.qformCode : 1, true);
    dv.setInt16(254, Number.isFinite(th.sformCode) ? th.sformCode : 1, true);
    dv.setFloat32(256, Number.isFinite(th.quaternB) ? th.quaternB : 0.0, true);
    dv.setFloat32(260, Number.isFinite(th.quaternC) ? th.quaternC : 0.0, true);
    dv.setFloat32(264, Number.isFinite(th.quaternD) ? th.quaternD : 0.0, true);
    dv.setFloat32(268, Number.isFinite(th.qoffsetX) ? th.qoffsetX : 0.0, true);
    dv.setFloat32(272, Number.isFinite(th.qoffsetY) ? th.qoffsetY : 0.0, true);
    dv.setFloat32(276, Number.isFinite(th.qoffsetZ) ? th.qoffsetZ : 0.0, true);

    const sx = th.srowX && th.srowX.length >= 4 ? th.srowX : [th.dx || 1, 0, 0, 0];
    const sy = th.srowY && th.srowY.length >= 4 ? th.srowY : [0, th.dy || 1, 0, 0];
    const sz = th.srowZ && th.srowZ.length >= 4 ? th.srowZ : [0, 0, th.dz || 1, 0];
    for (let k = 0; k < 4; k++) {
      dv.setFloat32(280 + k * 4, Number(sx[k]) || 0.0, true);
      dv.setFloat32(296 + k * 4, Number(sy[k]) || 0.0, true);
      dv.setFloat32(312 + k * 4, Number(sz[k]) || 0.0, true);
    }

    // NIfTI-1 single-file magic "n+1\0"
    u8[344] = 110;
    u8[345] = 43;
    u8[346] = 49;
    u8[347] = 0;

    for (let i = 0; i < nTotal; i++) {
      dv.setFloat32(voxOffset + i * 4, Number(arr[i]) || 0.0, true);
    }
    return buf;
  }

  async function compressGzipIfSupported(arrayBuffer) {
    if (typeof CompressionStream === 'undefined' || typeof Blob === 'undefined' || typeof Response === 'undefined') {
      return {
        buffer: arrayBuffer,
        compressed: false,
        ext: '.nii',
        mime: 'application/octet-stream',
      };
    }
    const cs = new CompressionStream('gzip');
    const stream = new Blob([arrayBuffer]).stream().pipeThrough(cs);
    const gzBuffer = await new Response(stream).arrayBuffer();
    return {
      buffer: gzBuffer,
      compressed: true,
      ext: '.nii.gz',
      mime: 'application/gzip',
    };
  }

  async function encodeNifti1Float32Gzip(volume3D, templateHeader = {}, descripOverride = '') {
    const rawBuffer = encodeNifti1Float32(volume3D, templateHeader, descripOverride);
    return await compressGzipIfSupported(rawBuffer);
  }

  return {
    isGzipBuffer,
    decompressIfGzip,
    compressGzipIfSupported,
    parseNIfTIHeaderAndData,
    parseNIfTIFile,
    encodeNifti1Float32,
    encodeNifti1Float32Gzip,
    extractSliceSignals,
    parseBValText,
    parseBatchVoxelCSV,
    buildSyntheticSample4DNIfTI,
  };
});
