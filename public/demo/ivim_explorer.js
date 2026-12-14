/* ============================================================================
 * IVIM UQ Explorer — Deterministic Quantitative MRI Physics, CRLB & Conformal Engine
 * Pure vanilla ES6 JavaScript · Zero external dependencies · Zero API calls
 * Companion interactive sandbox for sextantIVIM, conformalIVIM & IVIMBench
 * ============================================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.IVIMExplorer = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // --------------------------------------------------------------------------
  // 1. Physical Constants, Bounds & Acquisition Schedules
  // --------------------------------------------------------------------------
  const T2_P_MS = 150.0; // Microvascular blood / pseudo-diffusion T2 (ms)
  const T2_T_MS = 45.0;  // Parenchymal tissue T2 (ms)
  const TE_MULTI_MS = Object.freeze([50.0, 80.0, 110.0]);

  const BOUNDS = Object.freeze({
    D_MIN: 0.1e-3,
    D_MAX: 4.0e-3,
    DS_MIN: 3.0e-3,
    DS_MAX: 150.0e-3,
    F_MIN: 0.0,
    F_MAX: 0.7,
    RAIL_LO: 3.05e-3,
    RAIL_HI: 149.5e-3,
    TERCILE_WIDTH: 30.0e-3, // Physiological D* tercile width (30 x 10^-3 mm^2/s across [10, 100])
  });

  const OSIPI_B = Object.freeze([0, 10, 20, 30, 50, 80, 100, 200, 400, 800]);
  const SPARSE_B = Object.freeze([0, 20, 50, 150, 400, 800]);

  function makeOnes(n) {
    const arr = new Float64Array(n);
    arr.fill(1.0);
    return arr;
  }

  function buildMultiEchoSchedule() {
    const b = [];
    const te = [];
    const wp = [];
    const wt = [];
    for (let i = 0; i < TE_MULTI_MS.length; i++) {
      const teVal = TE_MULTI_MS[i];
      const wBlood = Math.exp(-teVal / T2_P_MS);
      const wTissue = Math.exp(-teVal / T2_T_MS);
      for (let j = 0; j < OSIPI_B.length; j++) {
        b.push(OSIPI_B[j]);
        te.push(teVal);
        wp.push(wBlood);
        wt.push(wTissue);
      }
    }
    return {
      id: 'multi_echo_2d',
      label: '2D Multi-Echo (b, TE)',
      shortLabel: '2D (b, TE) · 30 pts',
      is2D: true,
      b: Object.freeze(b),
      te: Object.freeze(te),
      wp: new Float64Array(wp),
      wt: new Float64Array(wt),
      uniqueB: OSIPI_B,
      uniqueTE: TE_MULTI_MS,
      description: 'OSIPI 10-b paired across TE = [50, 80, 110] ms (T2,p = 150 ms, T2,t = 45 ms)',
    };
  }

  const SCHEDULES = Object.freeze({
    osipi_10b: {
      id: 'osipi_10b',
      label: 'OSIPI TF2.4 (Abdominal 10-b)',
      shortLabel: 'OSIPI 10-b',
      is2D: false,
      b: OSIPI_B,
      te: null,
      wp: makeOnes(OSIPI_B.length),
      wt: makeOnes(OSIPI_B.length),
      uniqueB: OSIPI_B,
      uniqueTE: null,
      description: 'b = [0, 10, 20, 30, 50, 80, 100, 200, 400, 800] s/mm²',
    },
    clinical_sparse_6b: {
      id: 'clinical_sparse_6b',
      label: 'Clinical Sparse (6-b)',
      shortLabel: 'Sparse 6-b',
      is2D: false,
      b: SPARSE_B,
      te: null,
      wp: makeOnes(SPARSE_B.length),
      wt: makeOnes(SPARSE_B.length),
      uniqueB: SPARSE_B,
      uniqueTE: null,
      description: 'b = [0, 20, 50, 150, 400, 800] s/mm²',
    },
    multi_echo_2d: buildMultiEchoSchedule(),
  });

  const SCENARIOS = Object.freeze({
    healthy_liver: {
      id: 'healthy_liver',
      label: 'Healthy Liver (Moderate D*)',
      scheduleId: 'osipi_10b',
      snr: 40,
      D_e3: 1.10,
      Ds_e3: 35,
      f: 0.22,
      coverage: 0.90,
      summary: 'Dense low-b sampling at moderate D* = 35 × 10⁻³ mm²/s keeps NLLS fits interior (0% railing) and Fisher–CRLB well-conditioned.',
    },
    high_dstar_wall: {
      id: 'high_dstar_wall',
      label: 'High-D* Wall (Single-Echo Collapse)',
      scheduleId: 'clinical_sparse_6b',
      snr: 24,
      D_e3: 1.10,
      Ds_e3: 85,
      f: 0.16,
      coverage: 0.90,
      summary: 'At D* = 85 × 10⁻³ mm²/s, vascular signal decays 82% before b = 20 s/mm²: NLLS pins to bounds and naive CRLB intervals under-cover, while Split-Conformal maintains finite-sample validity.',
    },
    multi_echo_rescue: {
      id: 'multi_echo_rescue',
      label: '2D Multi-Echo Rescue',
      scheduleId: 'multi_echo_2d',
      snr: 24,
      D_e3: 1.10,
      Ds_e3: 85,
      f: 0.16,
      coverage: 0.90,
      summary: 'Pairing b-values across TE ∈ [50, 80, 110] ms leverages blood-vs-tissue T2 contrast (150 vs. 45 ms), eliminating boundary-railing and cutting CRLB(D*) by 6×.',
    },
  });

  const Z_TABLE = Object.freeze({
    0.80: 1.2815515655446004,
    0.90: 1.6448536269514722,
    0.95: 1.959963984540054,
  });

  function zQuantileForCoverage(targetCoverage) {
    const key = Number(targetCoverage).toFixed(2);
    if (key === '0.80') return Z_TABLE[0.80];
    if (key === '0.95') return Z_TABLE[0.95];
    return Z_TABLE[0.90];
  }

  // --------------------------------------------------------------------------
  // 2. Deterministic Seeded PRNG (Mulberry32 + Box-Muller Normal Generator)
  // --------------------------------------------------------------------------
  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function nextUniform() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createNormalGenerator(seed) {
    const rand = mulberry32(seed);
    let spare = 0.0;
    let hasSpare = false;
    return function randn() {
      if (hasSpare) {
        hasSpare = false;
        return spare;
      }
      let u1 = rand();
      if (u1 < 1e-12) u1 = 1e-12;
      const u2 = rand();
      const mag = Math.sqrt(-2.0 * Math.log(u1));
      const angle = 2.0 * Math.PI * u2;
      spare = mag * Math.sin(angle);
      hasSpare = true;
      return mag * Math.cos(angle);
    };
  }

  // --------------------------------------------------------------------------
  // 3. Forward Models & Rician Magnitude Noise
  // --------------------------------------------------------------------------
  function signal1D(bArr, D, Ds, f) {
    const n = bArr.length;
    const out = new Float64Array(n);
    const oneMinusF = 1.0 - f;
    for (let i = 0; i < n; i++) {
      const b = bArr[i];
      out[i] = f * Math.exp(-b * Ds) + oneMinusF * Math.exp(-b * D);
    }
    return out;
  }

  function signal2D(bArr, teArr, D, Ds, f, t2p = T2_P_MS, t2t = T2_T_MS) {
    const n = bArr.length;
    const out = new Float64Array(n);
    const oneMinusF = 1.0 - f;
    for (let i = 0; i < n; i++) {
      const b = bArr[i];
      const te = teArr[i];
      out[i] =
        f * Math.exp(-te / t2p) * Math.exp(-b * Ds) +
        oneMinusF * Math.exp(-te / t2t) * Math.exp(-b * D);
    }
    return out;
  }

  function referenceSignal(schedule, f) {
    if (!schedule.is2D) return 1.0;
    const teMin = TE_MULTI_MS[0];
    return f * Math.exp(-teMin / T2_P_MS) + (1.0 - f) * Math.exp(-teMin / T2_T_MS);
  }

  function forwardSignal(schedule, D, Ds, f) {
    const bArr = schedule.b;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const n = bArr.length;
    const out = new Float64Array(n);
    const oneMinusF = 1.0 - f;
    for (let i = 0; i < n; i++) {
      const b = bArr[i];
      out[i] = f * wp[i] * Math.exp(-b * Ds) + oneMinusF * wt[i] * Math.exp(-b * D);
    }
    return out;
  }

  function addRicianNoise(cleanSignal, sigma, randn) {
    const n = cleanSignal.length;
    const noisy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const e1 = randn() * sigma;
      const e2 = randn() * sigma;
      noisy[i] = Math.hypot(cleanSignal[i] + e1, e2);
    }
    return noisy;
  }

  // --------------------------------------------------------------------------
  // 4. Exact 3x3 Fisher Information Matrix & Cramér-Rao Lower Bounds
  // --------------------------------------------------------------------------
  function invertSymmetric3x3(m00, m01, m02, m11, m12, m22) {
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m12 * m02);
    const c02 = m01 * m12 - m11 * m02;
    const c11 = m00 * m22 - m02 * m02;
    const c12 = -(m00 * m12 - m01 * m02);
    const c22 = m00 * m11 - m01 * m01;

    const det = m00 * c00 + m01 * c01 + m02 * c02;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-22) {
      return null;
    }
    const invDet = 1.0 / det;
    return [
      c00 * invDet, c01 * invDet, c02 * invDet,
      c11 * invDet, c12 * invDet, c22 * invDet,
    ];
  }

  function computeFisherCRLB(schedule, D, Ds, f, sigma) {
    const bArr = schedule.b;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const n = bArr.length;
    const oneMinusF = 1.0 - f;

    let j00 = 0.0, j01 = 0.0, j02 = 0.0;
    let j11 = 0.0, j12 = 0.0, j22 = 0.0;

    for (let i = 0; i < n; i++) {
      const b = bArr[i];
      const bScaled = b * 1e-3;
      const ed = wt[i] * Math.exp(-b * D);
      const eds = wp[i] * Math.exp(-b * Ds);

      const g0 = -oneMinusF * bScaled * ed;
      const g1 = -f * bScaled * eds;
      const g2 = eds - ed;

      j00 += g0 * g0;
      j01 += g0 * g1;
      j02 += g0 * g2;
      j11 += g1 * g1;
      j12 += g1 * g2;
      j22 += g2 * g2;
    }

    const invSig2 = 1.0 / Math.max(sigma * sigma, 1e-16);
    const f00 = j00 * invSig2;
    const f01 = j01 * invSig2;
    const f02 = j02 * invSig2;
    const f11 = j11 * invSig2;
    const f12 = j12 * invSig2;
    const f22 = j22 * invSig2;

    const inv = invertSymmetric3x3(f00, f01, f02, f11, f12, f22);
    if (!inv || inv[0] <= 0 || inv[3] <= 0 || inv[5] <= 0) {
      return {
        D: Infinity,
        Ds: Infinity,
        f: Infinity,
        tercileRatio: Infinity,
        fimScaled: [f00, f01, f02, f11, f12, f22],
      };
    }

    const crlbD = Math.sqrt(inv[0]) * 1e-3;
    const crlbDs = Math.sqrt(inv[3]) * 1e-3;
    const crlbF = Math.sqrt(inv[5]);

    return {
      D: crlbD,
      Ds: crlbDs,
      f: crlbF,
      tercileRatio: crlbDs / BOUNDS.TERCILE_WIDTH,
      fimScaled: [f00, f01, f02, f11, f12, f22],
    };
  }

  // --------------------------------------------------------------------------
  // 5. Fast Two-Step Segmented + Bounded Levenberg-Marquardt NLLS Estimator
  // --------------------------------------------------------------------------
  const DS_GRID_E3 = Object.freeze([
    3.5, 6.0, 10.0, 15.0, 22.0, 32.0, 45.0, 62.0, 82.0, 108.0, 140.0,
  ]);

  function clamp(val, lo, hi) {
    return val < lo ? lo : val > hi ? hi : val;
  }

  function solve3x3Linear(a00, a01, a02, a11, a12, a22, b0, b1, b2) {
    const inv = invertSymmetric3x3(a00, a01, a02, a11, a12, a22);
    if (!inv) return null;
    return [
      inv[0] * b0 + inv[1] * b1 + inv[2] * b2,
      inv[1] * b0 + inv[3] * b1 + inv[4] * b2,
      inv[2] * b0 + inv[4] * b1 + inv[5] * b2,
    ];
  }

  function computeRSS(schedule, y, D, Ds, f) {
    const bArr = schedule.b;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const oneMinusF = 1.0 - f;
    let rss = 0.0;
    for (let i = 0; i < bArr.length; i++) {
      const b = bArr[i];
      const pred = f * wp[i] * Math.exp(-b * Ds) + oneMinusF * wt[i] * Math.exp(-b * D);
      const r = pred - y[i];
      rss += r * r;
    }
    return rss;
  }

  function segmentedSeed(schedule, y) {
    const bArr = schedule.b;
    const teArr = schedule.te;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const is2D = schedule.is2D;

    let sumB = 0.0, sumLog = 0.0, count = 0;
    const tailIdx = [];
    for (let i = 0; i < bArr.length; i++) {
      if (bArr[i] >= 150 && (!is2D || teArr[i] === TE_MULTI_MS[0])) {
        const val = Math.max(y[i] / wt[i], 1e-4);
        tailIdx.push(i);
        sumB += bArr[i];
        sumLog += Math.log(val);
        count++;
      }
    }

    let dInit = 1.1e-3;
    let fInit = 0.18;
    if (count >= 2) {
      const meanB = sumB / count;
      const meanLog = sumLog / count;
      let num = 0.0, den = 0.0;
      for (let k = 0; k < tailIdx.length; k++) {
        const idx = tailIdx[k];
        const val = Math.max(y[idx] / wt[idx], 1e-4);
        const db = bArr[idx] - meanB;
        num += db * (Math.log(val) - meanLog);
        den += db * db;
      }
      const slope = den > 1e-9 ? num / den : -1.1e-3;
      dInit = clamp(-slope, 0.2e-3, 3.4e-3);
      const intercept = Math.exp(meanLog - slope * meanB);
      fInit = clamp(1.0 - intercept, 0.02, 0.60);
    }

    const n = bArr.length;
    const edCache = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      edCache[i] = wt[i] * Math.exp(-bArr[i] * dInit);
    }

    let bestDs = 25.0e-3;
    let bestF = fInit;
    let bestRss = Infinity;
    for (let g = 0; g < DS_GRID_E3.length; g++) {
      const dsCand = DS_GRID_E3[g] * 1e-3;
      let numF = 0.0, denF = 0.0;
      for (let i = 0; i < n; i++) {
        const ed = edCache[i];
        const diff = wp[i] * Math.exp(-bArr[i] * dsCand) - ed;
        numF += diff * (y[i] - ed);
        denF += diff * diff;
      }
      const fCand = denF > 1e-10 ? clamp(numF / denF, 0.01, 0.65) : fInit;
      const rss = computeRSS(schedule, y, dInit, dsCand, fCand);
      if (rss < bestRss) {
        bestRss = rss;
        bestDs = dsCand;
        bestF = fCand;
      }
    }

    return [dInit * 1e3, bestDs * 1e3, bestF];
  }

  function fitBoundedNLLS(schedule, y) {
    const lb0 = BOUNDS.D_MIN * 1e3;
    const ub0 = BOUNDS.D_MAX * 1e3;
    const lb1 = BOUNDS.DS_MIN * 1e3;
    const ub1 = BOUNDS.DS_MAX * 1e3;
    const lb2 = BOUNDS.F_MIN;
    const ub2 = BOUNDS.F_MAX;

    let [u0, u1, u2] = segmentedSeed(schedule, y);
    u0 = clamp(u0, lb0, ub0);
    u1 = clamp(u1, lb1, ub1);
    u2 = clamp(u2, lb2, ub2);

    const bArr = schedule.b;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const n = bArr.length;

    let rss = computeRSS(schedule, y, u0 * 1e-3, u1 * 1e-3, u2);
    let lambda = 1e-3;

    for (let iter = 0; iter < 26; iter++) {
      const D = u0 * 1e-3;
      const Ds = u1 * 1e-3;
      const f = u2;
      const oneMinusF = 1.0 - f;

      let j00 = 0.0, j01 = 0.0, j02 = 0.0;
      let j11 = 0.0, j12 = 0.0, j22 = 0.0;
      let g0 = 0.0, g1 = 0.0, g2 = 0.0;

      for (let i = 0; i < n; i++) {
        const b = bArr[i];
        const bScaled = b * 1e-3;
        const ed = wt[i] * Math.exp(-b * D);
        const eds = wp[i] * Math.exp(-b * Ds);

        const pred = f * eds + oneMinusF * ed;
        const r = pred - y[i];

        const d0 = -oneMinusF * bScaled * ed;
        const d1 = -f * bScaled * eds;
        const d2 = eds - ed;

        j00 += d0 * d0;
        j01 += d0 * d1;
        j02 += d0 * d2;
        j11 += d1 * d1;
        j12 += d1 * d2;
        j22 += d2 * d2;

        g0 += d0 * r;
        g1 += d1 * r;
        g2 += d2 * r;
      }

      const lock0 = (u0 <= lb0 + 1e-9 && g0 > 0) || (u0 >= ub0 - 1e-9 && g0 < 0);
      const lock1 = (u1 <= lb1 + 1e-9 && g1 > 0) || (u1 >= ub1 - 1e-9 && g1 < 0);
      const lock2 = (u2 <= lb2 + 1e-9 && g2 > 0) || (u2 >= ub2 - 1e-9 && g2 < 0);

      const pgNorm = Math.hypot(lock0 ? 0 : g0, lock1 ? 0 : g1, lock2 ? 0 : g2);
      if (pgNorm < 1e-8) break;

      let a00 = j00 + lambda * Math.max(j00, 1e-6);
      let a11 = j11 + lambda * Math.max(j11, 1e-8);
      let a22 = j22 + lambda * Math.max(j22, 1e-6);
      let a01 = j01, a02 = j02, a12 = j12;
      let rhs0 = -g0, rhs1 = -g1, rhs2 = -g2;

      if (lock0) { a00 = 1.0; a01 = 0.0; a02 = 0.0; rhs0 = 0.0; }
      if (lock1) { a11 = 1.0; a01 = 0.0; a12 = 0.0; rhs1 = 0.0; }
      if (lock2) { a22 = 1.0; a02 = 0.0; a12 = 0.0; rhs2 = 0.0; }

      const step = solve3x3Linear(a00, a01, a02, a11, a12, a22, rhs0, rhs1, rhs2);
      if (!step) {
        lambda *= 4.0;
        if (lambda > 1e7) break;
        continue;
      }

      const cand0 = clamp(u0 + step[0], lb0, ub0);
      const cand1 = clamp(u1 + step[1], lb1, ub1);
      const cand2 = clamp(u2 + step[2], lb2, ub2);
      const candRss = computeRSS(schedule, y, cand0 * 1e-3, cand1 * 1e-3, cand2);

      if (candRss < rss - 1e-12) {
        const relMove = Math.hypot(cand0 - u0, (cand1 - u1) * 0.02, cand2 - u2);
        u0 = cand0;
        u1 = cand1;
        u2 = cand2;
        rss = candRss;
        lambda = Math.max(lambda * 0.35, 1e-7);
        if (relMove < 1e-5) break;
      } else {
        lambda *= 3.5;
        if (lambda > 1e7) break;
      }
    }

    const D_hat = u0 * 1e-3;
    const Ds_hat = u1 * 1e-3;
    const f_hat = u2;
    const dof = Math.max(n - 3, 1);
    const sigmaHat = Math.max(Math.sqrt(rss / dof), 1e-4);
    const railedLo = Ds_hat <= BOUNDS.RAIL_LO;
    const railedHi = Ds_hat >= BOUNDS.RAIL_HI;

    return {
      D: D_hat,
      Ds: Ds_hat,
      f: f_hat,
      rss,
      sigmaHat,
      railedLo,
      railedHi,
      railed: railedLo || railedHi,
    };
  }

  // --------------------------------------------------------------------------
  // 6. Monte Carlo Cohort Simulation & Split-Conformal vs. Naive UQ Calibration
  // --------------------------------------------------------------------------
  function runCohortExperiment(params) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const schedule = SCHEDULES[params.scheduleId] || SCHEDULES.osipi_10b;
    const snr = clamp(Number(params.snr) || 30, 10, 100);
    const trueD = clamp((Number(params.D_e3) || 1.1) * 1e-3, 0.5e-3, 2.5e-3);
    const trueDs = clamp((Number(params.Ds_e3) || 45) * 1e-3, 5.0e-3, 100.0e-3);
    const trueF = clamp(Number(params.f) || 0.20, 0.05, 0.40);
    const targetCoverage = [0.80, 0.90, 0.95].includes(Number(params.coverage))
      ? Number(params.coverage)
      : 0.90;
    const seed = (Number(params.seed) >>> 0) || 20260613;

    const nCal = 60;
    const nTest = 60;
    const nTotal = nCal + nTest;
    const zVal = zQuantileForCoverage(targetCoverage);

    const sRef = referenceSignal(schedule, trueF);
    const sigmaTrue = sRef / snr;
    const cleanCurve = forwardSignal(schedule, trueD, trueDs, trueF);
    const trueCRLB = computeFisherCRLB(schedule, trueD, trueDs, trueF, sigmaTrue);

    const randn = createNormalGenerator(seed);

    const cohort = new Array(nTotal);
    let railedCount = 0;
    let railedLoCount = 0;
    let railedHiCount = 0;

    for (let i = 0; i < nTotal; i++) {
      const yNoisy = addRicianNoise(cleanCurve, sigmaTrue, randn);
      const fit = fitBoundedNLLS(schedule, yNoisy);
      if (fit.railed) railedCount++;
      if (fit.railedLo) railedLoCount++;
      if (fit.railedHi) railedHiCount++;

      const localCRLB = computeFisherCRLB(schedule, fit.D, fit.Ds, fit.f, fit.sigmaHat);
      const seLocalDs = Number.isFinite(localCRLB.Ds)
        ? Math.min(localCRLB.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN)
        : BOUNDS.DS_MAX - BOUNDS.DS_MIN;

      const naiveHalf = zVal * seLocalDs;
      const naiveLo = Math.max(BOUNDS.DS_MIN, fit.Ds - naiveHalf);
      const naiveHi = Math.min(BOUNDS.DS_MAX, fit.Ds + naiveHalf);

      cohort[i] = {
        index: i,
        split: i < nCal ? 'cal' : 'test',
        yNoisy: i === 0 ? yNoisy : null,
        fit,
        seLocalDs,
        naiveLo,
        naiveHi,
      };
    }

    const calScores = new Float64Array(nCal);
    for (let i = 0; i < nCal; i++) {
      calScores[i] = Math.abs(cohort[i].fit.Ds - trueDs);
    }
    calScores.sort();
    const rankIdx = Math.min(Math.ceil((nCal + 1) * targetCoverage) - 1, nCal - 1);
    const qHatDs = calScores[Math.max(0, rankIdx)];

    let naiveHits = 0;
    let conformalHits = 0;
    let naiveWidthSum = 0.0;
    let conformalWidthSum = 0.0;
    const testResults = new Array(nTest);

    for (let j = 0; j < nTest; j++) {
      const item = cohort[nCal + j];
      const confLo = Math.max(BOUNDS.DS_MIN, item.fit.Ds - qHatDs);
      const confHi = Math.min(BOUNDS.DS_MAX, item.fit.Ds + qHatDs);

      const naiveHit = trueDs >= item.naiveLo - 1e-12 && trueDs <= item.naiveHi + 1e-12;
      const confHit = trueDs >= confLo - 1e-12 && trueDs <= confHi + 1e-12;

      if (naiveHit) naiveHits++;
      if (confHit) conformalHits++;

      naiveWidthSum += item.naiveHi - item.naiveLo;
      conformalWidthSum += confHi - confLo;

      testResults[j] = {
        testIndex: j + 1,
        DsHat: item.fit.Ds,
        DHat: item.fit.D,
        fHat: item.fit.f,
        railed: item.fit.railed,
        railedLo: item.fit.railedLo,
        railedHi: item.fit.railedHi,
        naiveLo: item.naiveLo,
        naiveHi: item.naiveHi,
        naiveHit,
        confLo,
        confHi,
        confHit,
      };
    }

    const sampleFit = cohort[0].fit;
    const sampleFitCurve = forwardSignal(schedule, sampleFit.D, sampleFit.Ds, sampleFit.f);
    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

    return {
      schedule,
      elapsedMs,
      params: {
        scheduleId: schedule.id,
        snr,
        trueD,
        trueDs,
        trueF,
        D_e3: trueD * 1e3,
        Ds_e3: trueDs * 1e3,
        coverage: targetCoverage,
        seed,
      },
      noise: {
        sRef,
        sigmaTrue,
      },
      trueCRLB,
      sample: {
        b: schedule.b,
        te: schedule.te,
        cleanCurve,
        noisyPoints: cohort[0].yNoisy,
        fittedCurve: sampleFitCurve,
        fit: sampleFit,
      },
      cohortFitsDs: cohort.map((c) => c.fit.Ds),
      cohortRailedFlags: cohort.map((c) => (c.fit.railedLo ? -1 : c.fit.railedHi ? 1 : 0)),
      conformal: {
        nCal,
        nTest,
        rankOrderStatistic: rankIdx + 1,
        qHatDs,
      },
      metrics: {
        nTotal,
        railedCount,
        railedLoCount,
        railedHiCount,
        railingPct: (100.0 * railedCount) / nTotal,
        railingLoPct: (100.0 * railedLoCount) / nTotal,
        railingHiPct: (100.0 * railedHiCount) / nTotal,
        crlbDs_e3: trueCRLB.Ds * 1e3,
        crlbD_e3: trueCRLB.D * 1e3,
        crlbF: trueCRLB.f,
        crlbTercileRatio: trueCRLB.tercileRatio,
        naiveCoveragePct: (100.0 * naiveHits) / nTest,
        conformalCoveragePct: (100.0 * conformalHits) / nTest,
        meanNaiveWidth_e3: (naiveWidthSum / nTest) * 1e3,
        meanConformalWidth_e3: (conformalWidthSum / nTest) * 1e3,
      },
      testResults,
    };
  }

  // --------------------------------------------------------------------------
  // 7. Interactive Browser UI & High-DPI HTML5 Canvas Renderer
  // --------------------------------------------------------------------------
  const PALETTE = Object.freeze({
    navyAbyss: '#090e18',
    navyDeep: '#0d1423',
    navy: '#121b2d',
    navyCard: '#141e31',
    gold: '#d4af37',
    goldBright: '#e6c55a',
    goldPale: '#f4e3a4',
    teal: '#2dd4bf',
    emerald: '#34d399',
    sky: '#7dd3fc',
    amber: '#f59e0b',
    coral: '#fb7185',
    coralDim: 'rgba(251, 113, 133, 0.16)',
    goldDim: 'rgba(212, 175, 55, 0.16)',
    tealDim: 'rgba(45, 212, 191, 0.18)',
    ink: '#f7f4ec',
    ink2: '#d7d1c4',
    ink3: '#97a2b8',
    ink4: '#636f88',
    grid: 'rgba(148, 163, 184, 0.12)',
    axis: 'rgba(212, 175, 55, 0.28)',
    mono: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
    sans: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
  });

  function setupHiDPICanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(Math.round(rect.width), 280);
    const h = Math.max(Math.round(rect.height), 180);
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function renderDecayPanel(canvas, exp, logScale) {
    if (!canvas) return;
    const { ctx, w, h } = setupHiDPICanvas(canvas);
    const pad = { top: 24, right: 20, bottom: 40, left: 52 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const bMax = 800;
    const xOfB = (b) => pad.left + (b / bMax) * pw;

    const minLogY = -3.2;
    const maxLogY = 0.12;
    const yOfS = (s) => {
      if (logScale) {
        const lv = Math.log(Math.max(s, Math.exp(minLogY)));
        const t = (lv - minLogY) / (maxLogY - minLogY);
        return pad.top + ph * (1 - clamp(t, 0, 1));
      }
      return pad.top + ph * (1 - clamp(s / 1.12, 0, 1));
    };

    // Gridlines & Axes
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = 1;
    ctx.font = `11px ${PALETTE.mono}`;
    ctx.fillStyle = PALETTE.ink3;

    const bTicks = [0, 100, 200, 400, 600, 800];
    ctx.textAlign = 'center';
    for (let i = 0; i < bTicks.length; i++) {
      const bt = bTicks[i];
      const x = xOfB(bt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(bt), x, pad.top + ph + 16);
    }

    // Highlight low-b perfusion window [0, 80] s/mm^2
    const xPerf = xOfB(80);
    ctx.fillStyle = 'rgba(212, 175, 55, 0.05)';
    ctx.fillRect(pad.left, pad.top, xPerf - pad.left, ph);

    const yTicks = logScale ? [0.05, 0.1, 0.25, 0.5, 1.0] : [0.0, 0.25, 0.5, 0.75, 1.0];
    ctx.textAlign = 'right';
    for (let i = 0; i < yTicks.length; i++) {
      const yt = yTicks[i];
      const y = yOfS(yt);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(yt.toFixed(2), pad.left - 8, y + 4);
    }

    // Axes frame
    ctx.strokeStyle = PALETTE.axis;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, pad.top + ph);
    ctx.lineTo(pad.left + pw, pad.top + ph);
    ctx.stroke();

    // Axis titles
    ctx.fillStyle = PALETTE.ink3;
    ctx.textAlign = 'center';
    ctx.fillText('Diffusion Weighting b (s/mm²)', pad.left + pw / 2, h - 6);
    ctx.save();
    ctx.translate(14, pad.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(logScale ? 'Signal S(b) [log scale]' : 'Normalized Signal S(b)', 0, 0);
    ctx.restore();

    // Rician 2*sigma floor reference line
    const floorVal = 2.0 * exp.noise.sigmaTrue;
    if (floorVal < 1.05) {
      const yFloor = yOfS(floorVal);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.45)';
      ctx.beginPath();
      ctx.moveTo(pad.left, yFloor);
      ctx.lineTo(pad.left + pw, yFloor);
      ctx.stroke();
      ctx.fillStyle = PALETTE.coral;
      ctx.textAlign = 'right';
      ctx.font = `10px ${PALETTE.mono}`;
      ctx.fillText(`2σ Rician floor (${floorVal.toFixed(3)})`, pad.left + pw - 4, yFloor - 5);
      ctx.restore();
    }

    const { trueD, trueDs, trueF } = exp.params;
    const fit = exp.sample.fit;
    const denseN = 140;

    if (!exp.schedule.is2D) {
      // Continuous True Curve (Gold)
      ctx.strokeStyle = PALETTE.gold;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let k = 0; k <= denseN; k++) {
        const b = (k / denseN) * bMax;
        const s = trueF * Math.exp(-b * trueDs) + (1 - trueF) * Math.exp(-b * trueD);
        const x = xOfB(b);
        const y = yOfS(s);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Continuous NLLS Fitted Curve (Teal dashed)
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = fit.railed ? PALETTE.coral : PALETTE.teal;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let k = 0; k <= denseN; k++) {
        const b = (k / denseN) * bMax;
        const s = fit.f * Math.exp(-b * fit.Ds) + (1 - fit.f) * Math.exp(-b * fit.D);
        const x = xOfB(b);
        const y = yOfS(s);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // Noisy Rician Sample Dots
      const bArr = exp.sample.b;
      const pts = exp.sample.noisyPoints;
      for (let i = 0; i < bArr.length; i++) {
        const x = xOfB(bArr[i]);
        const y = yOfS(pts[i]);
        ctx.fillStyle = PALETTE.navyAbyss;
        ctx.strokeStyle = PALETTE.goldPale;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(x, y, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      // 2D Multi-Echo: plot each TE in [50, 80, 110] ms
      const teColors = [PALETTE.gold, PALETTE.teal, PALETTE.sky];
      for (let tIdx = 0; tIdx < TE_MULTI_MS.length; tIdx++) {
        const te = TE_MULTI_MS[tIdx];
        const col = teColors[tIdx];
        const wp = Math.exp(-te / T2_P_MS);
        const wt = Math.exp(-te / T2_T_MS);

        // True curve
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (let k = 0; k <= denseN; k++) {
          const b = (k / denseN) * bMax;
          const s = trueF * wp * Math.exp(-b * trueDs) + (1 - trueF) * wt * Math.exp(-b * trueD);
          const x = xOfB(b);
          const y = yOfS(s);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Fitted curve (dashed)
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let k = 0; k <= denseN; k++) {
          const b = (k / denseN) * bMax;
          const s = fit.f * wp * Math.exp(-b * fit.Ds) + (1 - fit.f) * wt * Math.exp(-b * fit.D);
          const x = xOfB(b);
          const y = yOfS(s);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Noisy points across all 3 TEs
      const bArr = exp.sample.b;
      const teArr = exp.sample.te;
      const pts = exp.sample.noisyPoints;
      for (let i = 0; i < bArr.length; i++) {
        const tIdx = TE_MULTI_MS.indexOf(teArr[i]);
        const col = teColors[Math.max(0, tIdx)];
        const x = xOfB(bArr[i]);
        const y = yOfS(pts[i]);
        ctx.fillStyle = PALETTE.navyAbyss;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(x, y, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  function renderHistogramPanel(canvas, exp) {
    if (!canvas) return;
    const { ctx, w, h } = setupHiDPICanvas(canvas);
    const pad = { top: 42, right: 22, bottom: 42, left: 46 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const minDs = 0;
    const maxDs = 155;
    const xOfDs = (dsE3) => pad.left + ((dsE3 - minDs) / (maxDs - minDs)) * pw;

    // Highlight Lower & Upper Bound-Railing Zones
    const xLoWall = xOfDs(3.05);
    const xHiWall = xOfDs(149.5);
    ctx.fillStyle = PALETTE.coralDim;
    ctx.fillRect(pad.left, pad.top, Math.max(xLoWall - pad.left + 4, 6), ph);
    ctx.fillRect(xHiWall - 3, pad.top, pad.left + pw - xHiWall + 3, ph);

    // Bin cohort D* fits (in 10^-3 mm^2/s)
    const nBins = 31; // 5-unit bins across [0, 155]
    const binWidth = (maxDs - minDs) / nBins;
    const countsInterior = new Array(nBins).fill(0);
    const countsRailed = new Array(nBins).fill(0);

    const fitsE3 = exp.cohortFitsDs.map((v) => v * 1e3);
    for (let i = 0; i < fitsE3.length; i++) {
      const idx = clamp(Math.floor((fitsE3[i] - minDs) / binWidth), 0, nBins - 1);
      if (exp.cohortRailedFlags[i] !== 0) {
        countsRailed[idx]++;
      } else {
        countsInterior[idx]++;
      }
    }

    let maxBin = 8;
    for (let b = 0; b < nBins; b++) {
      maxBin = Math.max(maxBin, countsInterior[b] + countsRailed[b]);
    }

    const histH = ph * 0.72;
    const histBottom = pad.top + histH;
    const stripTop = histBottom + 8;
    const stripH = ph - histH - 10;

    // Gridlines
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = 1;
    ctx.font = `11px ${PALETTE.mono}`;
    ctx.fillStyle = PALETTE.ink3;
    const dsTicks = [3, 25, 50, 75, 100, 125, 150];
    ctx.textAlign = 'center';
    for (let i = 0; i < dsTicks.length; i++) {
      const t = dsTicks[i];
      const x = xOfDs(t);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(t), x, pad.top + ph + 16);
    }

    // Histogram stacked bars
    for (let b = 0; b < nBins; b++) {
      const cInt = countsInterior[b];
      const cRail = countsRailed[b];
      if (cInt + cRail === 0) continue;
      const x0 = xOfDs(minDs + b * binWidth) + 1;
      const bw = Math.max((binWidth / (maxDs - minDs)) * pw - 2, 2);

      const hInt = (cInt / maxBin) * (histH - 8);
      const hRail = (cRail / maxBin) * (histH - 8);

      if (hInt > 0) {
        ctx.fillStyle = 'rgba(212, 175, 55, 0.58)';
        ctx.strokeStyle = PALETTE.gold;
        ctx.lineWidth = 1;
        ctx.fillRect(x0, histBottom - hInt, bw, hInt);
        ctx.strokeRect(x0, histBottom - hInt, bw, hInt);
      }
      if (hRail > 0) {
        ctx.fillStyle = 'rgba(251, 113, 133, 0.80)';
        ctx.strokeStyle = PALETTE.coral;
        ctx.lineWidth = 1;
        ctx.fillRect(x0, histBottom - hInt - hRail, bw, hRail);
        ctx.strokeRect(x0, histBottom - hInt - hRail, bw, hRail);
      }
    }

    // Separator between histogram and jittered dot-strip
    ctx.strokeStyle = PALETTE.axis;
    ctx.beginPath();
    ctx.moveTo(pad.left, histBottom);
    ctx.lineTo(pad.left + pw, histBottom);
    ctx.stroke();

    // Deterministic jittered dot-strip of all N = 120 realizations
    for (let i = 0; i < fitsE3.length; i++) {
      const x = xOfDs(fitsE3[i]);
      const jitter = ((i * 37) % 19) / 18;
      const y = stripTop + 3 + jitter * Math.max(stripH - 6, 4);
      const isRailed = exp.cohortRailedFlags[i] !== 0;
      ctx.fillStyle = isRailed ? PALETTE.coral : PALETTE.goldPale;
      ctx.globalAlpha = isRailed ? 0.92 : 0.75;
      ctx.beginPath();
      ctx.arc(x, y, isRailed ? 2.8 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1.0;

    // True D* vertical reference line
    const trueDsE3 = exp.params.Ds_e3;
    const xTrue = xOfDs(trueDsE3);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = PALETTE.goldBright;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(xTrue, pad.top - 6);
    ctx.lineTo(xTrue, pad.top + ph);
    ctx.stroke();
    ctx.restore();

    // Exact Fisher-CRLB +/- 1 SD Horizontal Bar at top of plot
    const crlbE3 = exp.metrics.crlbDs_e3;
    const barY = 26;
    const loCrlb = Math.max(minDs, trueDsE3 - crlbE3);
    const hiCrlb = Math.min(maxDs, trueDsE3 + crlbE3);
    const xLoC = xOfDs(loCrlb);
    const xHiC = xOfDs(hiCrlb);
    const crlbOverflow = crlbE3 > 30;

    ctx.strokeStyle = crlbOverflow ? PALETTE.amber : PALETTE.teal;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(xLoC, barY);
    ctx.lineTo(xHiC, barY);
    ctx.moveTo(xLoC, barY - 5);
    ctx.lineTo(xLoC, barY + 5);
    ctx.moveTo(xHiC, barY - 5);
    ctx.lineTo(xHiC, barY + 5);
    ctx.stroke();

    ctx.fillStyle = PALETTE.goldBright;
    ctx.beginPath();
    ctx.arc(xTrue, barY, 3.8, 0, Math.PI * 2);
    ctx.fill();

    const compactHist = pw < 420;
    ctx.font = `10px ${PALETTE.mono}`;
    ctx.fillStyle = crlbOverflow ? PALETTE.amber : PALETTE.teal;
    ctx.textAlign = 'left';
    const crlbText = Number.isFinite(crlbE3)
      ? (compactHist ? `CRLB ±${crlbE3.toFixed(1)}` : `D* ± CRLB (±${crlbE3.toFixed(1)})`)
      : 'CRLB: ∞';
    ctx.fillText(crlbText, pad.left, 14);

    // Wall labels
    ctx.fillStyle = PALETTE.coral;
    ctx.textAlign = 'right';
    const wallText = compactHist
      ? `Lo ${exp.metrics.railingLoPct.toFixed(0)}% · Hi ${exp.metrics.railingHiPct.toFixed(0)}%`
      : `Lo ≤3.05 (${exp.metrics.railingLoPct.toFixed(0)}%) · Hi ≥149.5 (${exp.metrics.railingHiPct.toFixed(0)}%)`;
    ctx.fillText(wallText, pad.left + pw, 14);

    // Frame & Axis labels
    ctx.strokeStyle = PALETTE.axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, pad.top + ph);
    ctx.lineTo(pad.left + pw, pad.top + ph);
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink3;
    ctx.font = `11px ${PALETTE.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      compactHist ? 'Fitted D̂* (×10⁻³ mm²/s, N = 120)' : 'Fitted Pseudo-Diffusion D̂* (× 10⁻³ mm²/s) across N = 120 Cohort',
      pad.left + pw / 2,
      h - 6
    );
  }

  function renderCaterpillarPanel(canvas, exp) {
    if (!canvas) return;
    const { ctx, w, h } = setupHiDPICanvas(canvas);
    const pad = { top: 22, right: 18, bottom: 34, left: 50 };
    const pw = w - pad.left - pad.right;
    const gap = 24;
    const trackH = (h - pad.top - pad.bottom - gap) / 2;
    const compactCat = pw < 520;

    // Sort held-out test realizations by fitted D* for clean caterpillar progression
    const sorted = exp.testResults.slice().sort((a, b) => a.DsHat - b.DsHat);
    const n = sorted.length;
    const trueDsE3 = exp.params.Ds_e3;
    const minY = 0;
    const maxY = 155;

    function drawTrack(topY, title, shortTitle, isConformal) {
      const yOfVal = (vE3) => topY + trackH * (1 - clamp((vE3 - minY) / (maxY - minY), 0, 1));

      // Background & horizontal gridlines
      ctx.fillStyle = 'rgba(9, 14, 24, 0.42)';
      ctx.fillRect(pad.left, topY, pw, trackH);

      ctx.strokeStyle = PALETTE.grid;
      ctx.lineWidth = 1;
      ctx.font = `10px ${PALETTE.mono}`;
      ctx.fillStyle = PALETTE.ink3;
      ctx.textAlign = 'right';
      const yTicks = [3, 50, 100, 150];
      for (let t = 0; t < yTicks.length; t++) {
        const y = yOfVal(yTicks[t]);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + pw, y);
        ctx.stroke();
        ctx.fillText(String(yTicks[t]), pad.left - 7, y + 3);
      }

      // Track header badge
      const covPct = isConformal ? exp.metrics.conformalCoveragePct : exp.metrics.naiveCoveragePct;
      const targetPct = exp.params.coverage * 100;
      const widthE3 = isConformal ? exp.metrics.meanConformalWidth_e3 : exp.metrics.meanNaiveWidth_e3;
      const healthy = covPct >= targetPct - 5.0;

      ctx.textAlign = 'left';
      ctx.font = `600 ${compactCat ? '10px' : '11px'} ${PALETTE.mono}`;
      ctx.fillStyle = isConformal ? PALETTE.teal : PALETTE.goldPale;
      ctx.fillText(compactCat ? shortTitle : title, pad.left + 6, topY + 13);

      ctx.textAlign = 'right';
      ctx.fillStyle = healthy ? PALETTE.emerald : PALETTE.coral;
      ctx.fillText(
        compactCat
          ? `Cov ${covPct.toFixed(0)}% · W ${widthE3.toFixed(0)}`
          : `Empirical: ${covPct.toFixed(1)}% (target ${targetPct.toFixed(0)}%) · Mean width: ${widthE3.toFixed(1)}`,
        pad.left + pw - 6,
        topY + 13
      );

      // Error bars for each of the n = 60 held-out test voxels
      for (let i = 0; i < n; i++) {
        const item = sorted[i];
        const x = pad.left + ((i + 0.5) / n) * pw;
        const lo = (isConformal ? item.confLo : item.naiveLo) * 1e3;
        const hi = (isConformal ? item.confHi : item.naiveHi) * 1e3;
        const hit = isConformal ? item.confHit : item.naiveHit;
        const hat = item.DsHat * 1e3;

        const yLo = yOfVal(lo);
        const yHi = yOfVal(hi);
        const yHat = yOfVal(hat);

        ctx.strokeStyle = hit
          ? (isConformal ? 'rgba(45, 212, 191, 0.78)' : 'rgba(212, 175, 55, 0.78)')
          : PALETTE.coral;
        ctx.lineWidth = hit ? 1.6 : 2.1;
        ctx.beginPath();
        ctx.moveTo(x, yHi);
        ctx.lineTo(x, yLo);
        ctx.stroke();

        // Point estimate tick/dot
        ctx.fillStyle = hit
          ? (isConformal ? PALETTE.teal : PALETTE.goldPale)
          : PALETTE.coral;
        ctx.beginPath();
        ctx.arc(x, yHat, hit ? 2.1 : 2.7, 0, Math.PI * 2);
        ctx.fill();
      }

      // True D* horizontal gold dashed line
      const yTrue = yOfVal(trueDsE3);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = PALETTE.goldBright;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(pad.left, yTrue);
      ctx.lineTo(pad.left + pw, yTrue);
      ctx.stroke();
      ctx.restore();

      // Border
      ctx.strokeStyle = PALETTE.axis;
      ctx.lineWidth = 1;
      ctx.strokeRect(pad.left, topY, pw, trackH);
    }

    drawTrack(
      pad.top,
      'A. Naive Asymptotic Intervals  [D̂* ± z · √CRLB_local]',
      'A. Naive CRLB',
      false
    );
    drawTrack(
      pad.top + trackH + gap,
      `B. Split-Conformal Intervals   [D̂* ± q̂_cal,  q̂ = ${(exp.conformal.qHatDs * 1e3).toFixed(1)}]`,
      `B. Conformal (q̂=${(exp.conformal.qHatDs * 1e3).toFixed(1)})`,
      true
    );

    ctx.fillStyle = PALETTE.ink3;
    ctx.font = `11px ${PALETTE.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      compactCat
        ? '60 Test Voxels (sorted by D̂*) — Gold/Teal Hit · Coral Miss'
        : 'Held-Out Test Voxels (n = 60, sorted by D̂*) — Gold/Teal = Covers True D* · Coral = Miss',
      pad.left + pw / 2,
      h - 8
    );
  }

  function setStatusClass(el, level) {
    if (!el) return;
    el.classList.remove('status-good', 'status-warn', 'status-bad');
    el.classList.add(`status-${level}`);
  }

  function initExplorerApp() {
    const rootEl = document.getElementById('ivim-explorer-app');
    if (!rootEl) return;

    // When served from a demo.<domain> subdomain, point the back-link to the parent <domain>
    if (typeof window !== 'undefined' && window.location && /^demo\./i.test(window.location.hostname)) {
      const parentHost = window.location.hostname.replace(/^demo\./i, '');
      const backLink = document.querySelector('.nav-pill-primary');
      if (backLink && parentHost) {
        backLink.setAttribute('href', `${window.location.protocol}//${parentHost}/#software`);
      }
    }

    const state = {
      scheduleId: 'osipi_10b',
      snr: 30,
      D_e3: 1.10,
      Ds_e3: 45,
      f: 0.20,
      coverage: 0.90,
      seed: 20260613,
      logScale: false,
      activeScenario: null,
      lastResult: null,
    };

    const els = {
      scheduleBtns: Array.from(document.querySelectorAll('[data-schedule]')),
      scenarioBtns: Array.from(document.querySelectorAll('[data-scenario]')),
      covBtns: Array.from(document.querySelectorAll('[data-coverage]')),
      snrInput: document.getElementById('ctrl-snr'),
      dInput: document.getElementById('ctrl-d'),
      dsInput: document.getElementById('ctrl-ds'),
      fInput: document.getElementById('ctrl-f'),
      snrVal: document.getElementById('val-snr'),
      dVal: document.getElementById('val-d'),
      dsVal: document.getElementById('val-ds'),
      fVal: document.getElementById('val-f'),
      scheduleDesc: document.getElementById('schedule-desc'),
      scenarioNote: document.getElementById('scenario-note'),
      resampleBtn: document.getElementById('btn-resample'),
      seedReadout: document.getElementById('seed-readout'),
      copyBtn: document.getElementById('btn-copy-pip'),
      logToggleBtn: document.getElementById('btn-toggle-log'),

      kpiRailCard: document.getElementById('kpi-card-rail'),
      kpiRailVal: document.getElementById('kpi-rail-val'),
      kpiRailSub: document.getElementById('kpi-rail-sub'),

      kpiCrlbCard: document.getElementById('kpi-card-crlb'),
      kpiCrlbVal: document.getElementById('kpi-crlb-val'),
      kpiCrlbSub: document.getElementById('kpi-crlb-sub'),

      kpiNaiveCard: document.getElementById('kpi-card-naive'),
      kpiNaiveVal: document.getElementById('kpi-naive-val'),
      kpiNaiveSub: document.getElementById('kpi-naive-sub'),

      kpiConfCard: document.getElementById('kpi-card-conf'),
      kpiConfVal: document.getElementById('kpi-conf-val'),
      kpiConfSub: document.getElementById('kpi-conf-sub'),

      kpiWidthCard: document.getElementById('kpi-card-width'),
      kpiWidthVal: document.getElementById('kpi-width-val'),
      kpiWidthSub: document.getElementById('kpi-width-sub'),

      sampleReadout: document.getElementById('panel1-fit-readout'),
      canvasDecay: document.getElementById('canvas-decay'),
      canvasHist: document.getElementById('canvas-hist'),
      canvasCat: document.getElementById('canvas-caterpillar'),
    };

    function syncControlsFromState() {
      if (els.snrInput) els.snrInput.value = String(state.snr);
      if (els.dInput) els.dInput.value = String(state.D_e3);
      if (els.dsInput) els.dsInput.value = String(state.Ds_e3);
      if (els.fInput) els.fInput.value = String(state.f);

      if (els.snrVal) els.snrVal.textContent = `${state.snr}`;
      if (els.dVal) els.dVal.textContent = `${Number(state.D_e3).toFixed(2)} × 10⁻³`;
      if (els.dsVal) els.dsVal.textContent = `${Number(state.Ds_e3).toFixed(0)} × 10⁻³`;
      if (els.fVal) els.fVal.textContent = `${Number(state.f).toFixed(2)}`;

      els.scheduleBtns.forEach((btn) => {
        const active = btn.getAttribute('data-schedule') === state.scheduleId;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.covBtns.forEach((btn) => {
        const active = Math.abs(Number(btn.getAttribute('data-coverage')) - state.coverage) < 1e-6;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.scenarioBtns.forEach((btn) => {
        const active = btn.getAttribute('data-scenario') === state.activeScenario;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      const sched = SCHEDULES[state.scheduleId] || SCHEDULES.osipi_10b;
      if (els.scheduleDesc) {
        els.scheduleDesc.textContent = `${sched.b.length} measurements · ${sched.description}`;
      }

      if (els.scenarioNote) {
        if (state.activeScenario && SCENARIOS[state.activeScenario]) {
          els.scenarioNote.textContent = SCENARIOS[state.activeScenario].summary;
        } else {
          els.scenarioNote.textContent = 'Custom parameter regime — adjust acquisition schedule, SNR, or diffusivity sliders to probe identifiability walls.';
        }
      }
    }

    function updateDashboard() {
      syncControlsFromState();
      const exp = runCohortExperiment(state);
      state.lastResult = exp;
      const m = exp.metrics;
      const targetPct = state.coverage * 100;

      // 1. Boundary-Railing KPI
      if (els.kpiRailVal) els.kpiRailVal.textContent = `${m.railingPct.toFixed(1)}%`;
      if (els.kpiRailSub) {
        els.kpiRailSub.textContent = `${m.railedCount}/${m.nTotal} pinned (Lo ${m.railingLoPct.toFixed(0)}% · Hi ${m.railingHiPct.toFixed(0)}%)`;
      }
      setStatusClass(
        els.kpiRailCard,
        m.railingPct <= 5.0 ? 'good' : m.railingPct <= 20.0 ? 'warn' : 'bad'
      );

      // 2. Fisher-CRLB(D*) KPI
      if (els.kpiCrlbVal) {
        els.kpiCrlbVal.textContent = Number.isFinite(m.crlbDs_e3)
          ? `±${m.crlbDs_e3.toFixed(1)}`
          : '∞';
      }
      if (els.kpiCrlbSub) {
        const ratioTxt = Number.isFinite(m.crlbTercileRatio)
          ? `${m.crlbTercileRatio.toFixed(2)}× tercile`
          : 'Non-identifiable';
        els.kpiCrlbSub.textContent = `×10⁻³ mm²/s (${ratioTxt})`;
      }
      setStatusClass(
        els.kpiCrlbCard,
        m.crlbTercileRatio <= 0.65 ? 'good' : m.crlbTercileRatio <= 1.15 ? 'warn' : 'bad'
      );

      // 3. Naive Coverage KPI
      if (els.kpiNaiveVal) els.kpiNaiveVal.textContent = `${m.naiveCoveragePct.toFixed(1)}%`;
      if (els.kpiNaiveSub) {
        const delta = m.naiveCoveragePct - targetPct;
        const sign = delta >= 0 ? '+' : '';
        els.kpiNaiveSub.textContent = `${sign}${delta.toFixed(1)}% vs ${targetPct.toFixed(0)}% target`;
      }
      const naiveGap = targetPct - m.naiveCoveragePct;
      setStatusClass(
        els.kpiNaiveCard,
        naiveGap <= 5.0 ? 'good' : naiveGap <= 12.0 ? 'warn' : 'bad'
      );

      // 4. Split-Conformal Coverage KPI
      if (els.kpiConfVal) els.kpiConfVal.textContent = `${m.conformalCoveragePct.toFixed(1)}%`;
      if (els.kpiConfSub) {
        els.kpiConfSub.textContent = `q̂ = ±${(exp.conformal.qHatDs * 1e3).toFixed(1)} (rank ${exp.conformal.rankOrderStatistic}/${exp.conformal.nCal})`;
      }
      const confGap = targetPct - m.conformalCoveragePct;
      setStatusClass(
        els.kpiConfCard,
        confGap <= 6.0 ? 'good' : confGap <= 11.0 ? 'warn' : 'bad'
      );

      // 5. Mean Interval Width KPI
      if (els.kpiWidthVal) els.kpiWidthVal.textContent = `${m.meanConformalWidth_e3.toFixed(1)}`;
      if (els.kpiWidthSub) {
        els.kpiWidthSub.textContent = `Conformal vs ${m.meanNaiveWidth_e3.toFixed(1)} Naive (×10⁻³)`;
      }
      setStatusClass(
        els.kpiWidthCard,
        m.meanConformalWidth_e3 <= 60 ? 'good' : m.meanConformalWidth_e3 <= 95 ? 'warn' : 'bad'
      );

      // Seed + Latency Footer
      if (els.seedReadout) {
        els.seedReadout.textContent = `Mulberry32 seed #${state.seed} · N = 120 (60 cal / 60 test) · solved in ${exp.elapsedMs.toFixed(1)} ms`;
      }

      // Panel 1 sample readout
      if (els.sampleReadout) {
        const sf = exp.sample.fit;
        const railBadge = sf.railed ? ' [RAILED]' : '';
        els.sampleReadout.textContent = `Voxel #1 fit: D̂ = ${(sf.D * 1e3).toFixed(2)}, D̂* = ${(sf.Ds * 1e3).toFixed(1)}${railBadge}, f̂ = ${sf.f.toFixed(2)}`;
      }

      renderCanvases();
    }

    function renderCanvases() {
      if (!state.lastResult) return;
      renderDecayPanel(els.canvasDecay, state.lastResult, state.logScale);
      renderHistogramPanel(els.canvasHist, state.lastResult);
      renderCaterpillarPanel(els.canvasCat, state.lastResult);
    }

    // Event bindings
    els.scheduleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.scheduleId = btn.getAttribute('data-schedule');
        state.activeScenario = null;
        updateDashboard();
      });
    });

    els.scenarioBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-scenario');
        const sc = SCENARIOS[key];
        if (!sc) return;
        state.scheduleId = sc.scheduleId;
        state.snr = sc.snr;
        state.D_e3 = sc.D_e3;
        state.Ds_e3 = sc.Ds_e3;
        state.f = sc.f;
        state.coverage = sc.coverage;
        state.activeScenario = key;
        updateDashboard();
      });
    });

    els.covBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.coverage = Number(btn.getAttribute('data-coverage'));
        state.activeScenario = null;
        updateDashboard();
      });
    });

    function bindSlider(inputEl, prop, parser) {
      if (!inputEl) return;
      inputEl.addEventListener('input', () => {
        state[prop] = parser(inputEl.value);
        state.activeScenario = null;
        updateDashboard();
      });
    }

    bindSlider(els.snrInput, 'snr', (v) => parseInt(v, 10));
    bindSlider(els.dInput, 'D_e3', (v) => parseFloat(v));
    bindSlider(els.dsInput, 'Ds_e3', (v) => parseFloat(v));
    bindSlider(els.fInput, 'f', (v) => parseFloat(v));

    if (els.resampleBtn) {
      els.resampleBtn.addEventListener('click', () => {
        state.seed = ((state.seed + 104729) >>> 0) || 20260613;
        updateDashboard();
      });
    }

    if (els.logToggleBtn) {
      els.logToggleBtn.addEventListener('click', () => {
        state.logScale = !state.logScale;
        els.logToggleBtn.setAttribute('aria-pressed', state.logScale ? 'true' : 'false');
        els.logToggleBtn.textContent = state.logScale ? 'Scale: Log ln S' : 'Scale: Linear S';
        renderCanvases();
      });
    }

    if (els.copyBtn) {
      els.copyBtn.addEventListener('click', () => {
        const cmd = els.copyBtn.getAttribute('data-copy') || 'pip install conformal-ivim ivimbench';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(cmd).catch(() => {});
        }
        const prev = els.copyBtn.textContent;
        els.copyBtn.textContent = 'Copied ✓';
        els.copyBtn.classList.add('is-copied');
        setTimeout(() => {
          els.copyBtn.textContent = prev;
          els.copyBtn.classList.remove('is-copied');
        }, 1600);
      });
    }

    let resizeRaf = 0;
    window.addEventListener('resize', () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(renderCanvases);
    });

    updateDashboard();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initExplorerApp);
    } else {
      initExplorerApp();
    }
  }

  return {
    T2_P_MS,
    T2_T_MS,
    TE_MULTI_MS,
    BOUNDS,
    SCHEDULES,
    SCENARIOS,
    mulberry32,
    createNormalGenerator,
    signal1D,
    signal2D,
    forwardSignal,
    addRicianNoise,
    computeFisherCRLB,
    fitBoundedNLLS,
    runCohortExperiment,
    initExplorerApp,
  };
});
