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

    const desc = 'Medical Physics UQ v8 Synthetic 4D Abdominal DWI';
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

    const desc = String(descripOverride || th.descrip || 'Medical Physics UQ v8 Parametric Map').slice(0, 79);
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
    const stream = new Blob([arrayBuffer]).stream().pipeThrough(dsIfNeeded(cs));
    const gzBuffer = await new Response(stream).arrayBuffer();
    return {
      buffer: gzBuffer,
      compressed: true,
      ext: '.nii.gz',
      mime: 'application/gzip',
    };
  }

  function dsIfNeeded(streamTransform) {
    return streamTransform;
  }

  async function encodeNifti1Float32Gzip(volume3D, templateHeader = {}, descripOverride = '') {
    const rawBuffer = encodeNifti1Float32(volume3D, templateHeader, descripOverride);
    return await compressGzipIfSupported(rawBuffer);
  }

  // --------------------------------------------------------------------------
  // Local DICOM Part 10 (.dcm) Uncompressed Tag Parser & 4D Volume Assembler
  // --------------------------------------------------------------------------
  const DICOM_VR_4BYTE = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UR', 'UT', 'UN']);
  const DICOM_VR_2BYTE = new Set([
    'AE', 'AS', 'AT', 'CS', 'DA', 'DS', 'DT', 'FL', 'FD', 'IS', 'LO', 'LT',
    'PN', 'SH', 'SL', 'SS', 'ST', 'TM', 'UI', 'UL', 'US',
  ]);

  function isDICOMBuffer(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 64) return false;
    const u8 = new Uint8Array(arrayBuffer);
    if (u8.length >= 132 && u8[128] === 68 && u8[129] === 73 && u8[130] === 67 && u8[131] === 77) {
      return true;
    }
    // Check raw DICOM without 128-byte preamble starting at group 0x0008 (little-endian)
    if (u8[0] === 0x08 && u8[1] === 0x00) {
      const vr = String.fromCharCode(u8[4], u8[5]);
      if (DICOM_VR_2BYTE.has(vr) || DICOM_VR_4BYTE.has(vr)) return true;
    }
    return false;
  }

  function readAsciiRange(u8, start, len) {
    let out = '';
    const end = Math.min(u8.length, start + len);
    for (let i = start; i < end; i++) {
      const ch = u8[i];
      if (ch === 0) break;
      out += String.fromCharCode(ch);
    }
    return out.trim();
  }

  function parseNumericStringList(str) {
    if (!str) return [];
    return String(str)
      .split(/[\\,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((v) => Number.isFinite(v));
  }

  function parseDICOMPart10(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 64) {
      throw new Error('Invalid DICOM file: buffer too small.');
    }
    const dv = new DataView(arrayBuffer);
    const u8 = new Uint8Array(arrayBuffer);
    const hasPreamble =
      u8.length >= 132 && u8[128] === 68 && u8[129] === 73 && u8[130] === 67 && u8[131] === 77;
    let pos = hasPreamble ? 132 : 0;

    let transferSyntax = '1.2.840.10008.1.2.1'; // Default Explicit VR Little Endian
    let metaEnd = u8.length;
    let littleEndian = true;
    let explicitVR = true;

    // Default metadata values
    const meta = {
      transferSyntax,
      seriesDescription: 'DICOM DWI Series',
      modality: 'MR',
      rows: 0,
      cols: 0,
      numberOfFrames: 1,
      bitsAllocated: 16,
      pixelRepresentation: 0,
      samplesPerPixel: 1,
      rescaleSlope: 1.0,
      rescaleIntercept: 0.0,
      pixelSpacing: [1.0, 1.0],
      sliceThickness: 1.0,
      imagePositionPatient: null,
      sliceLocation: null,
      instanceNumber: 1,
      bValue: null,
      perFrameBValues: [],
      perFrameZ: [],
    };
    let pixelOffset = -1;
    let pixelLength = 0;

    function scanRange(startPos, endPos, depth) {
      let cur = startPos;
      while (cur + 8 <= endPos && depth < 6) {
        const useLE = cur < metaEnd && hasPreamble ? true : littleEndian;
        const useExp = cur < metaEnd && hasPreamble ? true : explicitVR;
        const group = dv.getUint16(cur, useLE);
        const elem = dv.getUint16(cur + 2, useLE);
        cur += 4;

        // Item / Delimiter tags (always 4-byte length)
        if (group === 0xfffe) {
          const itemLen = dv.getUint32(cur, useLE);
          cur += 4;
          if (elem === 0xe0dd || elem === 0xe00d) {
            return cur;
          }
          if (elem === 0xe000) {
            if (itemLen === 0xffffffff) {
              cur = scanRange(cur, endPos, depth + 1);
            } else {
              scanRange(cur, Math.min(endPos, cur + itemLen), depth + 1);
              cur += itemLen;
            }
          }
          continue;
        }

        let vr = '';
        let valLen = 0;
        if (useExp) {
          const vrCand = String.fromCharCode(u8[cur], u8[cur + 1]);
          if (DICOM_VR_4BYTE.has(vrCand)) {
            vr = vrCand;
            cur += 4; // 2-byte VR + 2 reserved bytes
            if (cur + 4 > endPos) break;
            valLen = dv.getUint32(cur, useLE);
            cur += 4;
          } else if (DICOM_VR_2BYTE.has(vrCand)) {
            vr = vrCand;
            cur += 2;
            valLen = dv.getUint16(cur, useLE);
            cur += 2;
          } else {
            // Implicit fallback inside private/non-standard element
            valLen = dv.getUint32(cur, useLE);
            cur += 4;
          }
        } else {
          valLen = dv.getUint32(cur, useLE);
          cur += 4;
        }

        // Handle undefined-length SQ or item sequences
        if (valLen === 0xffffffff) {
          if (group === 0x7fe0 && elem === 0x0010) {
            throw new Error(
              'Encapsulated/compressed DICOM PixelData detected; upload uncompressed Explicit/Implicit VR DICOM or NIfTI-1.'
            );
          }
          cur = scanRange(cur, endPos, depth + 1);
          continue;
        }

        const valEnd = Math.min(endPos, cur + valLen);

        // Group 0x0002 Meta Information
        if (group === 0x0002 && elem === 0x0000 && valLen === 4) {
          const groupLen = dv.getUint32(cur, true);
          metaEnd = cur + 4 + groupLen;
        } else if (group === 0x0002 && elem === 0x0010) {
          const ts = readAsciiRange(u8, cur, valLen).replace(/\0/g, '').trim();
          meta.transferSyntax = ts;
          if (ts === '1.2.840.10008.1.2') {
            explicitVR = false;
            littleEndian = true;
          } else if (ts === '1.2.840.10008.1.2.2') {
            explicitVR = true;
            littleEndian = false;
          } else if (ts === '1.2.840.10008.1.2.1' || ts === '1.2.840.10008.1.2.1.99') {
            explicitVR = true;
            littleEndian = true;
          } else if (ts && (ts.startsWith('1.2.840.10008.1.2.4') || ts === '1.2.840.10008.1.2.5')) {
            throw new Error(
              `Compressed DICOM transfer syntax (${ts}) detected; please export uncompressed Explicit/Implicit VR DICOM or NIfTI-1.`
            );
          }
        } else if (vr === 'SQ') {
          scanRange(cur, valEnd, depth + 1);
        } else if (group === 0x0008 && elem === 0x0060) {
          meta.modality = readAsciiRange(u8, cur, valLen) || meta.modality;
        } else if (group === 0x0008 && elem === 0x103e) {
          meta.seriesDescription = readAsciiRange(u8, cur, valLen) || meta.seriesDescription;
        } else if (group === 0x0018 && elem === 0x0050) {
          const v = Number(readAsciiRange(u8, cur, valLen));
          if (Number.isFinite(v) && v > 0) meta.sliceThickness = v;
        } else if (group === 0x0018 && elem === 0x9087) {
          let bv = null;
          if (vr === 'FD' && valLen >= 8) bv = dv.getFloat64(cur, useLE);
          else if (vr === 'FL' && valLen >= 4) bv = dv.getFloat32(cur, useLE);
          else {
            const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
            if (nums.length) bv = nums[0];
          }
          if (Number.isFinite(bv) && bv >= 0 && bv <= 10000) {
            if (depth > 0) meta.perFrameBValues.push(bv);
            else if (meta.bValue === null) meta.bValue = bv;
          }
        } else if (group === 0x0019 && elem === 0x100c && meta.bValue === null) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length && nums[0] >= 0 && nums[0] <= 10000) meta.bValue = nums[0];
        } else if (group === 0x0043 && elem === 0x1039 && meta.bValue === null) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length && nums[0] >= 0) meta.bValue = nums[0] % 100000;
        } else if (group === 0x2001 && elem === 0x1003 && meta.bValue === null) {
          let bv = null;
          if (vr === 'FL' && valLen >= 4) bv = dv.getFloat32(cur, useLE);
          else if (vr === 'FD' && valLen >= 8) bv = dv.getFloat64(cur, useLE);
          else {
            const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
            if (nums.length) bv = nums[0];
          }
          if (Number.isFinite(bv) && bv >= 0 && bv <= 10000) meta.bValue = bv;
        } else if (group === 0x0020 && elem === 0x0013) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length) meta.instanceNumber = nums[0];
        } else if (group === 0x0020 && elem === 0x0032) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length >= 3) {
            if (depth > 0) meta.perFrameZ.push(nums[2]);
            if (!meta.imagePositionPatient) meta.imagePositionPatient = nums.slice(0, 3);
          }
        } else if (group === 0x0020 && elem === 0x1041) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length && meta.sliceLocation === null) meta.sliceLocation = nums[0];
        } else if (group === 0x0028 && elem === 0x0002 && valLen >= 2) {
          meta.samplesPerPixel = dv.getUint16(cur, useLE);
        } else if (group === 0x0028 && elem === 0x0008) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length && nums[0] >= 1) meta.numberOfFrames = nums[0] | 0;
        } else if (group === 0x0028 && elem === 0x0010 && valLen >= 2) {
          meta.rows = dv.getUint16(cur, useLE);
        } else if (group === 0x0028 && elem === 0x0011 && valLen >= 2) {
          meta.cols = dv.getUint16(cur, useLE);
        } else if (group === 0x0028 && elem === 0x0030) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length >= 2) meta.pixelSpacing = [Math.abs(nums[0]) || 1.0, Math.abs(nums[1]) || 1.0];
        } else if (group === 0x0028 && elem === 0x0100 && valLen >= 2) {
          meta.bitsAllocated = dv.getUint16(cur, useLE);
        } else if (group === 0x0028 && elem === 0x0103 && valLen >= 2) {
          meta.pixelRepresentation = dv.getUint16(cur, useLE);
        } else if (group === 0x0028 && elem === 0x1052) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length) meta.rescaleIntercept = nums[0];
        } else if (group === 0x0028 && elem === 0x1053) {
          const nums = parseNumericStringList(readAsciiRange(u8, cur, valLen));
          if (nums.length && nums[0] !== 0) meta.rescaleSlope = nums[0];
        } else if (group === 0x7fe0 && elem === 0x0010 && depth === 0) {
          pixelOffset = cur;
          pixelLength = valLen;
          return endPos;
        }
        cur = valEnd;
      }
      return cur;
    }

    scanRange(pos, u8.length, 0);

    if (meta.rows < 1 || meta.cols < 1) {
      throw new Error('Invalid DICOM file: missing image dimensions (0028,0010 / 0028,0011).');
    }
    if (meta.samplesPerPixel !== 1) {
      throw new Error(`Unsupported DICOM SamplesPerPixel=${meta.samplesPerPixel} (expected monochrome 1).`);
    }
    if (pixelOffset < 0) {
      throw new Error('Invalid DICOM file: missing PixelData (7FE0,0010).');
    }

    const nFramePix = meta.rows * meta.cols;
    const nFrames = Math.max(1, meta.numberOfFrames);
    const totalCount = nFramePix * nFrames;
    const bpv = meta.bitsAllocated === 8 ? 1 : meta.bitsAllocated === 32 ? 4 : 2;
    if (pixelOffset + totalCount * bpv > arrayBuffer.byteLength || pixelLength < totalCount * bpv) {
      throw new Error('Truncated DICOM PixelData payload.');
    }

    const pixels = new Float32Array(totalCount);
    const slope = meta.rescaleSlope || 1.0;
    const inter = meta.rescaleIntercept || 0.0;
    let p = pixelOffset;
    for (let i = 0; i < totalCount; i++) {
      let raw = 0;
      if (bpv === 1) {
        raw = meta.pixelRepresentation ? dv.getInt8(p) : u8[p];
      } else if (bpv === 2) {
        raw = meta.pixelRepresentation ? dv.getInt16(p, littleEndian) : dv.getUint16(p, littleEndian);
      } else {
        raw = meta.pixelRepresentation ? dv.getInt32(p, littleEndian) : dv.getUint32(p, littleEndian);
      }
      pixels[i] = raw * slope + inter;
      p += bpv;
    }

    return {
      meta,
      pixels,
      littleEndian,
    };
  }

  function assembleDICOMSeriesTo4DVolume(parsedList, fallbackBValues = null) {
    if (!Array.isArray(parsedList) || !parsedList.length) {
      throw new Error('No DICOM slices supplied.');
    }
    const refMeta = parsedList[0].meta;
    const ny = refMeta.rows;
    const nx = refMeta.cols;
    const nPix = nx * ny;
    if (nPix < 1) throw new Error('Invalid DICOM slice dimensions.');

    // Expand multi-frame DICOMs into flat frame records
    const frames = [];
    for (let i = 0; i < parsedList.length; i++) {
      const item = parsedList[i];
      if (item.meta.rows !== ny || item.meta.cols !== nx) {
        throw new Error('DICOM series dimension mismatch across files.');
      }
      const nf = Math.max(1, item.meta.numberOfFrames);
      for (let f = 0; f < nf; f++) {
        const zFromPerFrame = item.meta.perFrameZ && item.meta.perFrameZ.length > f ? item.meta.perFrameZ[f] : null;
        const zVal =
          zFromPerFrame !== null
            ? zFromPerFrame
            : item.meta.imagePositionPatient
              ? item.meta.imagePositionPatient[2]
              : item.meta.sliceLocation !== null
                ? item.meta.sliceLocation
                : 0.0;
        const bVal =
          item.meta.perFrameBValues && item.meta.perFrameBValues.length > f
            ? item.meta.perFrameBValues[f]
            : item.meta.bValue;
        frames.push({
          z: zVal,
          b: bVal,
          inst: item.meta.instanceNumber + f,
          sliceData: item.pixels.subarray(f * nPix, (f + 1) * nPix),
        });
      }
    }

    // Group by slice Z position (quantized to 0.05 mm)
    const sliceGroups = new Map();
    for (let i = 0; i < frames.length; i++) {
      const fr = frames[i];
      const zKey = Math.round(fr.z * 20) / 20;
      if (!sliceGroups.has(zKey)) sliceGroups.set(zKey, []);
      sliceGroups.get(zKey).push(fr);
    }

    const sortedZ = Array.from(sliceGroups.keys()).sort((a, b) => a - b);
    const nz = sortedZ.length;
    const firstGroup = sliceGroups.get(sortedZ[0]);
    const nb = firstGroup.length;
    if (nb < 4) {
      throw new Error(`DICOM series has only ${nb} diffusion frame(s) per slice (need at least 4).`);
    }
    for (let z = 0; z < nz; z++) {
      if (sliceGroups.get(sortedZ[z]).length !== nb) {
        throw new Error('Inconsistent number of b-value frames across DICOM slices.');
      }
    }

    const allHaveB = frames.every((fr) => fr.b !== null && Number.isFinite(fr.b));
    let bValues = null;

    for (let z = 0; z < nz; z++) {
      const grp = sliceGroups.get(sortedZ[z]);
      grp.sort((a, c) => (allHaveB ? a.b - c.b || a.inst - c.inst : a.inst - c.inst));
      if (z === 0) {
        if (allHaveB) {
          bValues = grp.map((fr) => fr.b);
        } else if (Array.isArray(fallbackBValues) && fallbackBValues.length === nb) {
          bValues = fallbackBValues.slice();
        } else {
          bValues = grp.map((_, idx) => idx);
        }
      }
    }

    const totalVox = nx * ny * nz * nb;
    if (totalVox > MAX_VOXELS) {
      throw new Error(`DICOM volume exceeds max supported voxel count (${MAX_VOXELS}).`);
    }

    // Pack into NIfTI-1 layout: [b * nz * nPix + z * nPix + pix]
    const data = new Float32Array(totalVox);
    const strideB = nz * nPix;
    for (let z = 0; z < nz; z++) {
      const grp = sliceGroups.get(sortedZ[z]);
      const zOff = z * nPix;
      for (let bi = 0; bi < nb; bi++) {
        data.set(grp[bi].sliceData, bi * strideB + zOff);
      }
    }

    const dy = refMeta.pixelSpacing ? refMeta.pixelSpacing[0] : 1.0;
    const dx = refMeta.pixelSpacing ? refMeta.pixelSpacing[1] : 1.0;
    const dz = nz > 1 ? Math.max(0.5, Math.abs(sortedZ[1] - sortedZ[0])) : refMeta.sliceThickness || 1.0;
    const ox = refMeta.imagePositionPatient ? refMeta.imagePositionPatient[0] : -0.5 * nx * dx;
    const oy = refMeta.imagePositionPatient ? refMeta.imagePositionPatient[1] : -0.5 * ny * dy;
    const oz = sortedZ[0] || 0.0;

    return {
      volume: {
        header: {
          ndim: 4,
          nx,
          ny,
          nz,
          nb,
          pixdim: new Float32Array([1, dx, dy, dz, 1, 0, 0, 0]),
          dx,
          dy,
          dz,
          xyztUnits: 2,
          datatype: 16,
          bitpix: 32,
          voxOffset: 352,
          sclSlope: 1.0,
          sclInter: 0.0,
          descrip: `DICOM Part 10: ${refMeta.seriesDescription || 'DWI'} (${nz}x${nb})`.slice(0, 79),
          qformCode: 1,
          sformCode: 1,
          quaternB: 0,
          quaternC: 0,
          quaternD: 0,
          qoffsetX: ox,
          qoffsetY: oy,
          qoffsetZ: oz,
          srowX: new Float32Array([dx, 0, 0, ox]),
          srowY: new Float32Array([0, dy, 0, oy]),
          srowZ: new Float32Array([0, 0, dz, oz]),
          magic: 'dcm',
          littleEndian: true,
        },
        data,
      },
      bValues,
      hasExtractedBValues: allHaveB,
      seriesDescription: refMeta.seriesDescription || 'DICOM DWI',
    };
  }

  function buildSyntheticSampleDICOMSeries(seed = 20260618) {
    const nx = 32;
    const ny = 32;
    const nz = 3;
    const bValues = [0, 10, 20, 30, 50, 80, 100, 200, 400, 800];
    const nb = bValues.length;
    const nPix = nx * ny;
    const buffers = [];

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

    function encodeAsciiTag(chunks, g, e, vr, text) {
      let s = String(text || '');
      if (s.length % 2 === 1) s += ' ';
      const b = new Uint8Array(8 + s.length);
      const dv = new DataView(b.buffer);
      dv.setUint16(0, g, true);
      dv.setUint16(2, e, true);
      b[4] = vr.charCodeAt(0);
      b[5] = vr.charCodeAt(1);
      dv.setUint16(6, s.length, true);
      for (let i = 0; i < s.length; i++) b[8 + i] = s.charCodeAt(i) & 0x7f;
      chunks.push(b);
    }

    function encodeU16Tag(chunks, g, e, vr, val) {
      const b = new Uint8Array(10);
      const dv = new DataView(b.buffer);
      dv.setUint16(0, g, true);
      dv.setUint16(2, e, true);
      b[4] = vr.charCodeAt(0);
      b[5] = vr.charCodeAt(1);
      dv.setUint16(6, 2, true);
      dv.setUint16(8, val, true);
      chunks.push(b);
    }

    function encodeF64Tag(chunks, g, e, vr, val) {
      const b = new Uint8Array(16);
      const dv = new DataView(b.buffer);
      dv.setUint16(0, g, true);
      dv.setUint16(2, e, true);
      b[4] = vr.charCodeAt(0);
      b[5] = vr.charCodeAt(1);
      dv.setUint16(6, 8, true);
      dv.setFloat64(8, val, true);
      chunks.push(b);
    }

    const sigmaNoise = 26.0;
    let inst = 1;
    for (let z = 0; z < nz; z++) {
      const zMm = (z - 1) * 5.0;
      const lesionR = z === 1 ? 0.36 : 0.24;
      // Precompute clean params for slice z
      const sliceS0 = new Float32Array(nPix);
      const sliceD = new Float32Array(nPix);
      const sliceDs = new Float32Array(nPix);
      const sliceF = new Float32Array(nPix);
      for (let y = 0; y < ny; y++) {
        const yn = (y - 15.5) / 13.0;
        for (let x = 0; x < nx; x++) {
          const xn = (x - 15.5) / 13.5;
          const bodyDist = (xn * xn) / 0.95 + (yn * yn) / 0.82;
          const pIdx = y * nx + x;
          if (bodyDist <= 0.92) {
            const dLesion = Math.hypot(xn - 0.22, yn + 0.08);
            if (dLesion <= lesionR) {
              sliceS0[pIdx] = 1120;
              sliceD[pIdx] = 0.92e-3;
              sliceDs[pIdx] = 84e-3;
              sliceF[pIdx] = 0.30;
            } else {
              sliceS0[pIdx] = 940;
              sliceD[pIdx] = 1.12e-3;
              sliceDs[pIdx] = 42e-3;
              sliceF[pIdx] = 0.19;
            }
          }
        }
      }

      for (let bi = 0; bi < nb; bi++) {
        const bVal = bValues[bi];
        const chunks = [];
        const pre = new Uint8Array(132);
        pre[128] = 68;
        pre[129] = 73;
        pre[130] = 67;
        pre[131] = 77;
        chunks.push(pre);

        // Explicit VR Little Endian Transfer Syntax tag
        encodeAsciiTag(chunks, 0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1\0');
        encodeAsciiTag(chunks, 0x0008, 0x0060, 'CS', 'MR');
        encodeAsciiTag(chunks, 0x0008, 0x103e, 'LO', 'Synthetic Abdominal IVIM DICOM');
        encodeAsciiTag(chunks, 0x0018, 0x0050, 'DS', '5.0');
        encodeF64Tag(chunks, 0x0018, 0x9087, 'FD', bVal);
        encodeAsciiTag(chunks, 0x0020, 0x0013, 'IS', String(inst++));
        encodeAsciiTag(chunks, 0x0020, 0x0032, 'DS', `-48.0\\-48.0\\${zMm.toFixed(2)}`);
        encodeAsciiTag(chunks, 0x0020, 0x1041, 'DS', zMm.toFixed(2));
        encodeU16Tag(chunks, 0x0028, 0x0002, 'US', 1);
        encodeU16Tag(chunks, 0x0028, 0x0010, 'US', ny);
        encodeU16Tag(chunks, 0x0028, 0x0011, 'US', nx);
        encodeAsciiTag(chunks, 0x0028, 0x0030, 'DS', '3.0\\3.0');
        encodeU16Tag(chunks, 0x0028, 0x0100, 'US', 16);
        encodeU16Tag(chunks, 0x0028, 0x0103, 'US', 0);

        const pixHdr = new Uint8Array(12);
        const pixDv = new DataView(pixHdr.buffer);
        pixDv.setUint16(0, 0x7fe0, true);
        pixDv.setUint16(2, 0x0010, true);
        pixHdr[4] = 79; // 'O'
        pixHdr[5] = 87; // 'W'
        pixDv.setUint16(6, 0, true);
        pixDv.setUint32(8, nPix * 2, true);
        chunks.push(pixHdr);

        const pixBytes = new Uint8Array(nPix * 2);
        const pDv = new DataView(pixBytes.buffer);
        for (let i = 0; i < nPix; i++) {
          const s0 = sliceS0[i];
          const clean =
            s0 > 0
              ? s0 * (sliceF[i] * Math.exp(-bVal * sliceDs[i]) + (1.0 - sliceF[i]) * Math.exp(-bVal * sliceD[i]))
              : 0;
          const noisy = Math.round(Math.max(0, Math.min(65535, Math.hypot(clean + randn() * sigmaNoise, randn() * sigmaNoise))));
          pDv.setUint16(i * 2, noisy, true);
        }
        chunks.push(pixBytes);

        const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
        const out = new Uint8Array(totalLen);
        let offset = 0;
        for (let k = 0; k < chunks.length; k++) {
          out.set(chunks[k], offset);
          offset += chunks[k].byteLength;
        }
        buffers.push(out.buffer);
      }
    }
    return { buffers, bValues, nx, ny, nz, nb };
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
    isDICOMBuffer,
    parseDICOMPart10,
    assembleDICOMSeriesTo4DVolume,
    buildSyntheticSampleDICOMSeries,
  };
});
