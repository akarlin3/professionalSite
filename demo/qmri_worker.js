/* ============================================================================
 * Medical Physics UQ Explorer — Multi-Modality Web Worker Engine (v8)
 * Modalities: DCE-MRI Perfusion · Anomalous Diffusion · CPMG T2 · Spectral CT · RT Motion
 * 100% client-side deterministic Mulberry32 · Analytical CRLB · Split-Conformal
 * Zero external dependencies · Zero API calls
 * ============================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.QMRIEngine = api;
  }

  // Register Worker message handler when running inside a Dedicated Web Worker
  if (
    typeof self !== 'undefined' &&
    typeof document === 'undefined' &&
    typeof self.postMessage === 'function' &&
    typeof self.importScripts === 'function'
  ) {
    self.onmessage = function (ev) {
      const msg = ev && ev.data ? ev.data : {};
      const { type, reqId, payload } = msg;
      try {
        if (type === 'dce') {
          const result = api.runDCEExperiment(payload || {});
          self.postMessage({ type: 'dceResult', reqId, result });
        } else if (type === 'anomalous') {
          const result = api.runAnomalousExperiment(payload || {});
          self.postMessage({ type: 'anomalousResult', reqId, result });
        } else if (type === 'cpmg') {
          const result = api.runCPMGExperiment(payload || {});
          self.postMessage({ type: 'cpmgResult', reqId, result });
        } else if (type === 'spectral_ct') {
          const result = api.runSpectralCTExperiment(payload || {});
          self.postMessage({ type: 'spectralCtResult', reqId, result });
        } else if (type === 'rt_motion') {
          const result = api.runRTMotionExperiment(payload || {});
          self.postMessage({ type: 'rtMotionResult', reqId, result });
        }
      } catch (err) {
        self.postMessage({
          type: 'workerError',
          reqId,
          error: err && err.message ? err.message : String(err),
        });
      }
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // --------------------------------------------------------------------------
  // 0. Shared Math, Deterministic PRNG, Linear Algebra & Split-Conformal Core
  // --------------------------------------------------------------------------
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      let t = (a += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createNormalGenerator(seed) {
    const rand = mulberry32(seed);
    let spare = null;
    return function () {
      if (spare !== null) {
        const val = spare;
        spare = null;
        return val;
      }
      let u1 = 0;
      let u2 = 0;
      do {
        u1 = rand();
      } while (u1 <= 1e-12);
      u2 = rand();
      const mag = Math.sqrt(-2.0 * Math.log(u1));
      spare = mag * Math.sin(2.0 * Math.PI * u2);
      return mag * Math.cos(2.0 * Math.PI * u2);
    };
  }

  function zQuantileFromCoverage(coverage) {
    if (Math.abs(coverage - 0.8) < 0.02) return 1.28155;
    if (Math.abs(coverage - 0.95) < 0.02) return 1.95996;
    return 1.64485; // 90% two-sided
  }

  function calibrateSplitConformal(calAbsResiduals, coverage) {
    const sorted = Array.from(calAbsResiduals).sort((a, b) => a - b);
    const n = sorted.length;
    if (!n) return 0;
    const rank = Math.min(n, Math.max(1, Math.ceil((n + 1) * coverage)));
    return sorted[rank - 1];
  }

  // Symmetric positive-definite linear solver (Gaussian elimination with partial pivoting)
  function solveSymmetric(matIn, rhsIn, dim) {
    const a = new Float64Array(dim * dim);
    const b = new Float64Array(dim);
    for (let i = 0; i < dim; i++) {
      b[i] = rhsIn[i];
      for (let j = 0; j < dim; j++) a[i * dim + j] = matIn[i * dim + j];
    }
    for (let k = 0; k < dim; k++) {
      let maxRow = k;
      let maxVal = Math.abs(a[k * dim + k]);
      for (let r = k + 1; r < dim; r++) {
        const v = Math.abs(a[r * dim + k]);
        if (v > maxVal) {
          maxVal = v;
          maxRow = r;
        }
      }
      if (maxVal < 1e-14) return null;
      if (maxRow !== k) {
        for (let c = k; c < dim; c++) {
          const tmp = a[k * dim + c];
          a[k * dim + c] = a[maxRow * dim + c];
          a[maxRow * dim + c] = tmp;
        }
        const tb = b[k];
        b[k] = b[maxRow];
        b[maxRow] = tb;
      }
      const diag = a[k * dim + k];
      for (let r = k + 1; r < dim; r++) {
        const fac = a[r * dim + k] / diag;
        if (fac === 0) continue;
        for (let c = k; c < dim; c++) a[r * dim + c] -= fac * a[k * dim + c];
        b[r] -= fac * b[k];
      }
    }
    const x = new Float64Array(dim);
    for (let i = dim - 1; i >= 0; i--) {
      let s = b[i];
      for (let j = i + 1; j < dim; j++) s -= a[i * dim + j] * x[j];
      x[i] = s / a[i * dim + i];
    }
    return x;
  }

  function invertSymmetric(mat, dim) {
    const inv = new Float64Array(dim * dim);
    const rhs = new Float64Array(dim);
    for (let c = 0; c < dim; c++) {
      rhs.fill(0);
      rhs[c] = 1.0;
      const col = solveSymmetric(mat, rhs, dim);
      if (!col) return null;
      for (let r = 0; r < dim; r++) inv[r * dim + c] = col[r];
    }
    return inv;
  }

  function computeCRLBFromJacobian(jacRows, sigma, dim) {
    if (!Number.isFinite(sigma) || sigma <= 0 || jacRows.length < dim) {
      return new Float64Array(dim).fill(Infinity);
    }
    const fim = new Float64Array(dim * dim);
    const invVar = 1.0 / (sigma * sigma);
    for (let m = 0; m < jacRows.length; m++) {
      const g = jacRows[m];
      for (let i = 0; i < dim; i++) {
        for (let j = i; j < dim; j++) {
          fim[i * dim + j] += invVar * g[i] * g[j];
        }
      }
    }
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j < i; j++) fim[i * dim + j] = fim[j * dim + i];
      fim[i * dim + i] += 1e-11;
    }
    const cov = invertSymmetric(fim, dim);
    const out = new Float64Array(dim);
    for (let i = 0; i < dim; i++) {
      if (!cov || !Number.isFinite(cov[i * dim + i]) || cov[i * dim + i] < 0) {
        out[i] = Infinity;
      } else {
        out[i] = Math.sqrt(cov[i * dim + i]);
      }
    }
    return out;
  }

  // Exact Gauss-Legendre nodes/weights on [-1, 1] (n = 16 for Pollard integral)
  const GL16_X = new Float64Array([
    -0.9894009349916499, -0.9445750230732326, -0.8656312023878318, -0.755404408355003,
    -0.6178762444026438, -0.4580167776572274, -0.2816035507792589, -0.09501250983763744,
    0.09501250983763744, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438,
    0.755404408355003, 0.8656312023878318, 0.9445750230732326, 0.9894009349916499,
  ]);
  const GL16_W = new Float64Array([
    0.027152459411754095, 0.06225352393864789, 0.09515851168249278, 0.12462897125553387,
    0.14959598881657673, 0.16915651939500254, 0.18260341504492358, 0.1894506104550685,
    0.1894506104550685, 0.18260341504492358, 0.16915651939500254, 0.14959598881657673,
    0.12462897125553387, 0.09515851168249278, 0.06225352393864789, 0.027152459411754095,
  ]);

  function addRicianNoise(cleanArr, sigma, randn) {
    const out = new Float64Array(cleanArr.length);
    for (let i = 0; i < cleanArr.length; i++) {
      const mu = cleanArr[i];
      const n1 = randn() * sigma;
      const n2 = randn() * sigma;
      out[i] = Math.hypot(mu + n1, n2);
    }
    return out;
  }

  function ricianFisherEfficiency(mu, sigma) {
    if (!(sigma > 0)) return 1.0;
    const nu = Math.abs(mu) / sigma;
    if (nu >= 8.0) return 1.0 - 1.0 / (nu * nu);
    if (nu <= 0.12) return 0.5 * nu * nu;
    // Fast accurate rational approximation to exact Rice Fisher efficiency E[(d log p / d mu)^2]*sigma^2
    const x = nu * nu;
    return clamp((0.5 * x + 0.12 * x * x) / (1.0 + 0.72 * x + 0.12 * x * x), 0.01, 1.0);
  }

  // ==========================================================================
  // 1. MODALITY 2: DCE-MRI PERFUSION ENGINE (Parker AIF + Extended-Tofts)
  // ==========================================================================
  const DCE_T_MAX_S = 300.0;
  const DCE_FINE_DT = 0.25; // 0.25 s continuous physiology grid (1201 samples)
  const DCE_BOUNDS = Object.freeze({
    ktransMin: 0.005,
    ktransMax: 1.5,
    veMin: 0.02,
    veMax: 0.95,
    vpMin: 0.0,
    vpMax: 0.3,
    kepMin: 0.02,
    kepMax: 8.0,
  });

  const DCE_PRESETS = Object.freeze({
    fast_matched: {
      id: 'fast_matched',
      label: 'Native Fast Sampling (dt = 2 s, Matched AIF)',
      fitModel: 'extended',
      aifMode: 'true',
      dt: 2.0,
      tLag: 0.0,
      tauDisp: 0.0,
      ktrans: 0.25,
      ve: 0.35,
      vp: 0.05,
      snr: 35,
    },
    temporal_ceiling: {
      id: 'temporal_ceiling',
      label: 'Temporal Ceiling Collapse (dt = 15 s)',
      fitModel: 'extended',
      aifMode: 'true',
      dt: 15.0,
      tLag: 0.0,
      tauDisp: 0.0,
      ktrans: 0.40,
      ve: 0.30,
      vp: 0.06,
      snr: 24,
    },
    parker_shift: {
      id: 'parker_shift',
      label: 'Population Parker AIF Shift (Lag = 4 s, Disp = 4 s)',
      fitModel: 'extended',
      aifMode: 'parker',
      dt: 2.0,
      tLag: 4.0,
      tauDisp: 4.0,
      ktrans: 0.25,
      ve: 0.35,
      vp: 0.05,
      snr: 35,
    },
  });

  function parkerBloodAIF(tSec, tInjSec) {
    const u = (tSec - tInjSec) / 60.0; // minutes post bolus arrival
    if (u <= 0) return 0.0;
    const sqrt2Pi = 2.506628274631;
    const g1 = (0.809 / (0.0563 * sqrt2Pi)) * Math.exp(-0.5 * ((u - 0.17046) / 0.0563) ** 2);
    const g2 = (0.33 / (0.132 * sqrt2Pi)) * Math.exp(-0.5 * ((u - 0.365) / 0.132) ** 2);
    const tail = (1.05 * Math.exp(-0.1685 * u)) / (1.0 + Math.exp(-38.078 * (u - 0.483)));
    return (g1 + g2 + tail) / (1.0 - 0.42); // plasma concentration (mM), Hct = 0.42
  }

  function buildFineParkerAIF(tLagSec, tauDispSec) {
    const nFine = Math.round(DCE_T_MAX_S / DCE_FINE_DT) + 1;
    const tFine = new Float64Array(nFine);
    const cp = new Float64Array(nFine);
    const t0 = 11.5 + Math.max(0, tLagSec || 0);
    for (let i = 0; i < nFine; i++) {
      const t = i * DCE_FINE_DT;
      tFine[i] = t;
      cp[i] = parkerBloodAIF(t, t0);
    }
    // Causal exponential vascular dispersion filter: dC_disp/dt = (C_p - C_disp) / tau_disp
    if (tauDispSec > 0.05) {
      const alpha = Math.exp(-DCE_FINE_DT / tauDispSec);
      const disp = new Float64Array(nFine);
      for (let i = 1; i < nFine; i++) {
        disp[i] = alpha * disp[i - 1] + (1.0 - alpha) * 0.5 * (cp[i] + cp[i - 1]);
      }
      return { tFine, cp: disp };
    }
    return { tFine, cp };
  }

  // Exact Extended-Tofts forward simulation on 0.25 s continuous grid, returning sampled points
  function forwardDCECurveFine(tFine, cpFine, dtSec, ktrans, ve, vp) {
    const nFine = tFine.length;
    const kep = ktrans / Math.max(0.01, ve); // min^-1
    const ctFine = new Float64Array(nFine);
    let conv = 0.0;
    const stepMin = DCE_FINE_DT / 60.0;
    const decay = Math.exp(-kep * stepMin);
    for (let i = 0; i < nFine; i++) {
      if (i > 0) {
        conv = decay * conv + 0.5 * stepMin * (cpFine[i] + decay * cpFine[i - 1]);
      }
      ctFine[i] = vp * cpFine[i] + ktrans * conv;
    }

    const stride = Math.max(1, Math.round(dtSec / DCE_FINE_DT));
    const tSampled = [];
    const ctSampled = [];
    const cpSampled = [];
    for (let i = 0; i < nFine; i += stride) {
      tSampled.push(tFine[i]);
      ctSampled.push(ctFine[i]);
      cpSampled.push(cpFine[i]);
    }
    return {
      ctFine,
      tSampled: Float64Array.from(tSampled),
      ctSampled: Float64Array.from(ctSampled),
      cpSampled: Float64Array.from(cpSampled),
    };
  }

  // Evaluate model prediction & derivatives on the AIF sampled at acquisition dt (clinical protocol view)
  function evaluateDCEModelOnGrid(tSampled, cpSampled, ktrans, ve, vp, fitModel, withSens) {
    const n = tSampled.length;
    const kep = clamp(ktrans / Math.max(0.01, ve), DCE_BOUNDS.kepMin, DCE_BOUNDS.kepMax);
    const conv = new Float64Array(n);
    const convT = withSens ? new Float64Array(n) : null;
    const pred = new Float64Array(n);
    const vpEff = fitModel === 'standard' ? 0.0 : vp;

    for (let i = 0; i < n; i++) {
      if (i > 0) {
        const dtMin = (tSampled[i] - tSampled[i - 1]) / 60.0;
        const dec = Math.exp(-kep * dtMin);
        conv[i] = dec * conv[i - 1] + 0.5 * dtMin * (cpSampled[i] + dec * cpSampled[i - 1]);
        if (withSens) {
          // derivative d/dkep(-conv) = int u_lag * Cp * exp(-kep*u_lag) du
          convT[i] = dec * (convT[i - 1] + dtMin * conv[i - 1]) + 0.5 * dtMin * dtMin * dec * cpSampled[i - 1];
        }
      }
      pred[i] = vpEff * cpSampled[i] + ktrans * conv[i];
    }

    if (!withSens) return { pred, conv };

    const dim = fitModel === 'standard' ? 2 : 3;
    const jacRows = new Array(n);
    for (let i = 0; i < n; i++) {
      const dKtrans = conv[i] - (ktrans / ve) * convT[i];
      const dVe = ((ktrans * ktrans) / (ve * ve)) * convT[i];
      jacRows[i] = dim === 2 ? [dKtrans, dVe] : [dKtrans, dVe, cpSampled[i]];
    }
    return { pred, conv, jacRows };
  }

  function solveBounded2x2NNLS(g, p, y, kMax, vpMax) {
    const n = y.length;
    let sgg = 0;
    let sgp = 0;
    let spp = 0;
    let sgy = 0;
    let spy = 0;
    for (let i = 0; i < n; i++) {
      sgg += g[i] * g[i];
      sgp += g[i] * p[i];
      spp += p[i] * p[i];
      sgy += g[i] * y[i];
      spy += p[i] * y[i];
    }
    const det = sgg * spp - sgp * sgp;
    let bestK = DCE_BOUNDS.ktransMin;
    let bestVp = 0.0;
    let bestErr = Infinity;

    const evalCandidate = (k, vp) => {
      const kc = clamp(k, DCE_BOUNDS.ktransMin, kMax);
      const vc = clamp(vp, 0.0, vpMax);
      let err = 0;
      for (let i = 0; i < n; i++) {
        const d = kc * g[i] + vc * p[i] - y[i];
        err += d * d;
      }
      if (err < bestErr) {
        bestErr = err;
        bestK = kc;
        bestVp = vc;
      }
    };

    if (det > 1e-12) {
      evalCandidate((spp * sgy - sgp * spy) / det, (sgg * spy - sgp * sgy) / det);
    }
    if (sgg > 1e-12) evalCandidate(sgy / sgg, 0.0);
    if (sgg > 1e-12) evalCandidate((sgy - vpMax * sgp) / sgg, vpMax);
    if (spp > 1e-12) evalCandidate(DCE_BOUNDS.ktransMin, (spy - DCE_BOUNDS.ktransMin * sgp) / spp);
    if (spp > 1e-12) evalCandidate(kMax, (spy - kMax * sgp) / spp);
    return { ktrans: bestK, vp: bestVp, sse: bestErr };
  }

  function fitDCEVoxel(tSampled, cpSampled, y, fitModel) {
    const n = tSampled.length;
    const convAtKep = (kep) => {
      const conv = new Float64Array(n);
      for (let i = 1; i < n; i++) {
        const dtMin = (tSampled[i] - tSampled[i - 1]) / 60.0;
        const dec = Math.exp(-kep * dtMin);
        conv[i] = dec * conv[i - 1] + 0.5 * dtMin * (cpSampled[i] + dec * cpSampled[i - 1]);
      }
      return conv;
    };

    const scoreKep = (kep) => {
      const g = convAtKep(kep);
      if (fitModel === 'standard') {
        let sgg = 0;
        let sgy = 0;
        for (let i = 0; i < n; i++) {
          sgg += g[i] * g[i];
          sgy += g[i] * y[i];
        }
        const k = clamp(sgg > 1e-12 ? sgy / sgg : 0.2, DCE_BOUNDS.ktransMin, DCE_BOUNDS.ktransMax);
        let err = 0;
        for (let i = 0; i < n; i++) {
          const d = k * g[i] - y[i];
          err += d * d;
        }
        return { ktrans: k, vp: 0.0, ve: clamp(k / kep, DCE_BOUNDS.veMin, DCE_BOUNDS.veMax), sse: err };
      }
      const sol = solveBounded2x2NNLS(g, cpSampled, y, DCE_BOUNDS.ktransMax, DCE_BOUNDS.vpMax);
      return {
        ktrans: sol.ktrans,
        vp: sol.vp,
        ve: clamp(sol.ktrans / kep, DCE_BOUNDS.veMin, DCE_BOUNDS.veMax),
        sse: sol.sse,
      };
    };

    // Coarse log-grid scan over kep in [0.08, 4.5] min^-1
    const kepGrid = [0.08, 0.14, 0.24, 0.4, 0.65, 1.0, 1.5, 2.3, 3.6];
    let bestKep = 0.7;
    let bestRes = { ktrans: 0.25, ve: 0.35, vp: 0.05, sse: Infinity };
    for (let g = 0; g < kepGrid.length; g++) {
      const res = scoreKep(kepGrid[g]);
      if (res.sse < bestRes.sse) {
        bestRes = res;
        bestKep = kepGrid[g];
      }
    }

    // Fine damped Gauss-Newton / Levenberg-Marquardt polish in (Ktrans, ve[, vp])
    let th =
      fitModel === 'standard'
        ? [bestRes.ktrans, bestRes.ve]
        : [bestRes.ktrans, bestRes.ve, bestRes.vp];
    const dim = th.length;
    const lo = fitModel === 'standard' ? [DCE_BOUNDS.ktransMin, DCE_BOUNDS.veMin] : [DCE_BOUNDS.ktransMin, DCE_BOUNDS.veMin, DCE_BOUNDS.vpMin];
    const hi = fitModel === 'standard' ? [DCE_BOUNDS.ktransMax, DCE_BOUNDS.veMax] : [DCE_BOUNDS.ktransMax, DCE_BOUNDS.veMax, DCE_BOUNDS.vpMax];
    let lambda = 1e-3;
    let curEval = evaluateDCEModelOnGrid(tSampled, cpSampled, th[0], th[1], dim === 3 ? th[2] : 0, fitModel, true);
    let curErr = 0;
    for (let i = 0; i < n; i++) curErr += (curEval.pred[i] - y[i]) ** 2;

    for (let it = 0; it < 10; it++) {
      const jtj = new Float64Array(dim * dim);
      const jtr = new Float64Array(dim);
      for (let i = 0; i < n; i++) {
        const res = y[i] - curEval.pred[i];
        const row = curEval.jacRows[i];
        for (let a = 0; a < dim; a++) {
          jtr[a] += row[a] * res;
          for (let b = a; b < dim; b++) jtj[a * dim + b] += row[a] * row[b];
        }
      }
      for (let a = 0; a < dim; a++) {
        for (let b = 0; b < a; b++) jtj[a * dim + b] = jtj[b * dim + a];
        jtj[a * dim + a] = jtj[a * dim + a] * (1 + lambda) + lambda * 1e-4;
      }
      const step = solveSymmetric(jtj, jtr, dim);
      if (!step) {
        lambda *= 10;
        continue;
      }
      const cand = th.map((v, idx) => clamp(v + step[idx], lo[idx], hi[idx]));
      const nextEval = evaluateDCEModelOnGrid(tSampled, cpSampled, cand[0], cand[1], dim === 3 ? cand[2] : 0, fitModel, true);
      let nextErr = 0;
      for (let i = 0; i < n; i++) nextErr += (nextEval.pred[i] - y[i]) ** 2;
      if (nextErr < curErr) {
        const relImp = (curErr - nextErr) / (curErr + 1e-12);
        th = cand;
        curEval = nextEval;
        curErr = nextErr;
        lambda = Math.max(1e-6, lambda * 0.4);
        if (relImp < 1e-6) break;
      } else {
        lambda = Math.min(1e3, lambda * 5);
      }
    }

    const ktransHat = th[0];
    const veHat = th[1];
    const vpHat = dim === 3 ? th[2] : 0.0;
    const vpZeroRailed = fitModel === 'extended' && vpHat <= 5e-4;
    const ktransRailed = ktransHat <= DCE_BOUNDS.ktransMin + 1e-3 || ktransHat >= DCE_BOUNDS.ktransMax - 0.01;
    return {
      ktransHat,
      veHat,
      vpHat,
      pred: curEval.pred,
      jacRows: curEval.jacRows,
      vpZeroRailed,
      ktransRailed,
    };
  }

  function runDCEExperiment(rawParams = {}) {
    const t0Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const fitModel = rawParams.fitModel === 'standard' ? 'standard' : 'extended';
    const aifMode = rawParams.aifMode === 'parker' ? 'parker' : 'true';
    const dt = clamp(Number(rawParams.dt) || 2.0, 0.5, 20.0);
    const tLag = clamp(Number(rawParams.tLag ?? 0), 0, 10);
    const tauDisp = clamp(Number(rawParams.tauDisp ?? 0), 0, 10);
    const trueKtrans = clamp(Number(rawParams.ktrans ?? 0.25), 0.05, 0.8);
    const trueVe = clamp(Number(rawParams.ve ?? 0.35), 0.1, 0.7);
    const trueVp = clamp(Number(rawParams.vp ?? 0.05), 0.0, 0.2);
    const snr = clamp(Number(rawParams.snr ?? 35), 10, 80);
    const coverage = clamp(Number(rawParams.coverage ?? 0.9), 0.5, 0.99);
    const seed = (Number(rawParams.seed) >>> 0) || 20260616;

    const { tFine, cp: cpTrueFine } = buildFineParkerAIF(tLag, tauDisp);
    const cpAssumedFine =
      aifMode === 'parker' ? buildFineParkerAIF(8.0, 8.0).cp : cpTrueFine;

    const trueSim = forwardDCECurveFine(tFine, cpTrueFine, dt, trueKtrans, trueVe, trueVp);
    const assumedSim = forwardDCECurveFine(tFine, cpAssumedFine, dt, trueKtrans, trueVe, trueVp);

    let peakTrueCt = 0;
    for (let i = 0; i < trueSim.ctFine.length; i++) {
      if (trueSim.ctFine[i] > peakTrueCt) peakTrueCt = trueSim.ctFine[i];
    }
    const sigma = Math.max(1e-5, peakTrueCt / snr);

    // Analytical reference CRLB evaluated at true parameters & active AIF assumption
    const trueEval = evaluateDCEModelOnGrid(
      trueSim.tSampled,
      assumedSim.cpSampled,
      trueKtrans,
      trueVe,
      trueVp,
      fitModel,
      true
    );
    const refCrlb = computeCRLBFromJacobian(
      trueEval.jacRows,
      sigma,
      fitModel === 'standard' ? 2 : 3
    );

    const randn = createNormalGenerator(seed ^ 0x44434531);
    const zStar = zQuantileFromCoverage(coverage);
    const nCal = 60;
    const nTest = 60;
    const calRes = [];
    const testResults = [];

    let sumKtrans = 0;
    let sumSqErr = 0;
    let vpRailCount = 0;
    let naiveHitCount = 0;

    for (let i = 0; i < nCal + nTest; i++) {
      const yNoisy = new Float64Array(trueSim.ctSampled.length);
      for (let m = 0; m < yNoisy.length; m++) {
        yNoisy[m] = Math.max(0, trueSim.ctSampled[m] + randn() * sigma);
      }
      const fit = fitDCEVoxel(trueSim.tSampled, assumedSim.cpSampled, yNoisy, fitModel);
      const localCrlb = computeCRLBFromJacobian(
        fit.jacRows,
        sigma,
        fitModel === 'standard' ? 2 : 3
      );
      const seK = Number.isFinite(localCrlb[0]) ? localCrlb[0] : 0.25;
      if (i < nCal) {
        calRes.push(Math.abs(trueKtrans - fit.ktransHat));
      } else {
        sumKtrans += fit.ktransHat;
        sumSqErr += (fit.ktransHat - trueKtrans) ** 2;
        if (fit.vpZeroRailed) vpRailCount += 1;
        const nLo = Math.max(0, fit.ktransHat - zStar * seK);
        const nHi = fit.ktransHat + zStar * seK;
        const nHit = trueKtrans >= nLo && trueKtrans <= nHi;
        if (nHit) naiveHitCount += 1;

        testResults.push({
          testIndex: i - nCal + 1,
          trueVal: trueKtrans,
          hat: fit.ktransHat,
          veHat: fit.veHat,
          vpHat: fit.vpHat,
          vpZeroRailed: fit.vpZeroRailed,
          ktransRailed: fit.ktransRailed,
          seKtrans: seK,
          naiveLo: nLo,
          naiveHi: nHi,
          naiveHit: nHit,
          confLo: 0,
          confHi: 0,
          confHit: false,
          yNoisy: Array.from(yNoisy),
          yPred: Array.from(fit.pred),
        });
      }
    }

    const qHat = calibrateSplitConformal(calRes, coverage);
    let confHitCount = 0;
    let sumNaiveW = 0;
    let sumConfW = 0;
    for (let i = 0; i < testResults.length; i++) {
      const t = testResults[i];
      t.confLo = Math.max(0, t.hat - qHat);
      t.confHi = t.hat + qHat;
      t.confHit = trueKtrans >= t.confLo && trueKtrans <= t.confHi;
      if (t.confHit) confHitCount += 1;
      sumNaiveW += t.naiveHi - t.naiveLo;
      sumConfW += t.confHi - t.confLo;
    }

    const meanKtransHat = sumKtrans / nTest;
    const ktransBiasPct = ((meanKtransHat - trueKtrans) / trueKtrans) * 100;
    const rmseKtrans = Math.sqrt(sumSqErr / nTest);
    const crlbKtrans = refCrlb[0];
    const rmseVsCrlb = Number.isFinite(crlbKtrans) && crlbKtrans > 0 ? rmseKtrans / crlbKtrans : Infinity;

    // Companion model comparison on noiseless sampled data (shows opposite-sign Standard vs Extended Tofts shift bias)
    const companionModel = fitModel === 'extended' ? 'standard' : 'extended';
    const compFit = fitDCEVoxel(trueSim.tSampled, assumedSim.cpSampled, trueSim.ctSampled, companionModel);
    const companionBiasPct = ((compFit.ktransHat - trueKtrans) / trueKtrans) * 100;

    // Downsample fine truth curve for fast canvas plotting (151 points @ 2 s)
    const plotT = [];
    const plotCtTrue = [];
    const plotCpTrue = [];
    const plotCpAssumed = [];
    for (let i = 0; i < tFine.length; i += 8) {
      plotT.push(tFine[i]);
      plotCtTrue.push(trueSim.ctFine[i]);
      plotCpTrue.push(cpTrueFine[i]);
      plotCpAssumed.push(cpAssumedFine[i]);
    }

    const t1Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      modality: 'dce',
      elapsedMs: t1Perf - t0Perf,
      params: {
        fitModel,
        aifMode,
        dt,
        tLag,
        tauDisp,
        ktrans: trueKtrans,
        ve: trueVe,
        vp: trueVp,
        snr,
        coverage,
        seed,
      },
      curves: {
        plotT,
        plotCtTrue,
        plotCpTrue,
        plotCpAssumed,
        tSampled: Array.from(trueSim.tSampled),
        ctSampledTrue: Array.from(trueSim.ctSampled),
      },
      metrics: {
        nMeas: trueSim.tSampled.length,
        meanKtransHat,
        ktransBiasPct,
        companionModel,
        companionKtransHat: compFit.ktransHat,
        companionBiasPct,
        vpZeroRailPct: (vpRailCount / nTest) * 100,
        crlbKtrans,
        rmseKtrans,
        rmseVsCrlb,
        naiveCoveragePct: (naiveHitCount / nTest) * 100,
        conformalCoveragePct: (confHitCount / nTest) * 100,
        qHat,
        meanNaiveWidth: sumNaiveW / nTest,
        meanConfWidth: sumConfW / nTest,
        temporalCeilingWarning: dt > 5.0,
      },
      testResults,
    };
  }

  // ==========================================================================
  // 2. MODALITY 3: ANOMALOUS DIFFUSION MRI (Stretched-Exp KWW & Fractional CTRW)
  // ==========================================================================
  const ANOMALOUS_SCHEDULES = Object.freeze({
    clinical_10b: {
      id: 'clinical_10b',
      label: 'Clinical 10-b (b_max = 1000)',
      ratios: [0, 0.02, 0.05, 0.1, 0.15, 0.25, 0.4, 0.6, 0.8, 1.0],
    },
    extended_16b: {
      id: 'extended_16b',
      label: 'Extended 16-Shell (b_max = 3000)',
      ratios: [0, 0.015, 0.03, 0.05, 0.08, 0.12, 0.17, 0.23, 0.3, 0.38, 0.47, 0.57, 0.68, 0.79, 0.9, 1.0],
    },
    ultrahigh_18b: {
      id: 'ultrahigh_18b',
      label: 'Ultra-High b 18-Shell (b_max = 5000)',
      ratios: [0, 0.01, 0.02, 0.04, 0.06, 0.09, 0.13, 0.18, 0.24, 0.31, 0.39, 0.48, 0.57, 0.66, 0.75, 0.84, 0.92, 1.0],
    },
  });

  const ANOMALOUS_PRESETS = Object.freeze({
    clinical_ceiling: {
      id: 'clinical_ceiling',
      label: 'Clinical Ceiling (b_max = 1000)',
      model: 'kww',
      scheduleId: 'clinical_10b',
      bMax: 1000,
      alpha: 0.88,
      ddc_e3: 0.85,
      snr: 20,
    },
    multishell_rescue: {
      id: 'multishell_rescue',
      label: 'Full Multi-Shell Rescue (b_max = 3000)',
      model: 'kww',
      scheduleId: 'extended_16b',
      bMax: 3000,
      alpha: 0.88,
      ddc_e3: 0.85,
      snr: 20,
    },
    strong_tail: {
      id: 'strong_tail',
      label: 'Strong Anomalous Tail (alpha = 0.55)',
      model: 'kww',
      scheduleId: 'extended_16b',
      bMax: 3000,
      alpha: 0.55,
      ddc_e3: 1.1,
      snr: 35,
    },
  });

  function logGamma(z) {
    const c = [
      76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
    ];
    let x = z;
    let y = z;
    let tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (let j = 0; j < 6; j++) ser += c[j] / ++y;
    return -tmp + Math.log((2.5066282746310005 * ser) / x);
  }

  // Exact Pollard spectral Mittag-Leffler E_alpha(-z) for z >= 0, alpha in (0.05, 1]
  function mittagLefflerExact(alpha, z) {
    if (z <= 0) return 1.0;
    if (alpha >= 0.999) return Math.exp(-z);
    if (z <= 0.35) {
      let sum = 1.0;
      let sign = -1;
      let zPow = z;
      for (let k = 1; k <= 16; k++) {
        const term = Math.exp(Math.log(zPow) - logGamma(alpha * k + 1.0));
        sum += sign * term;
        if (term < 1e-12) break;
        sign = -sign;
        zPow *= z;
      }
      return clamp(sum, 0.0, 1.0);
    }
    const sinA = Math.sin(alpha * Math.PI);
    const cosA = Math.cos(alpha * Math.PI);
    const zPowInv = Math.pow(z, 1.0 / alpha);
    const halfPi = 0.5 * Math.PI;
    const h = 0.5 * halfPi;
    let total = 0.0;
    for (let i = 0; i < 16; i++) {
      const th = h * (GL16_X[i] + 1.0);
      const sec2 = 1.0 / (Math.cos(th) ** 2);
      const u = Math.tan(th);
      if (u <= 1e-12) continue;
      const ex = zPowInv * u;
      if (ex > 60) continue;
      const ua = Math.pow(u, alpha);
      const denom = ua * ua + 2.0 * ua * cosA + 1.0;
      const val = ((ua / u) * Math.exp(-ex)) / denom;
      total += GL16_W[i] * val * sec2;
    }
    return clamp((sinA / Math.PI) * h * total, 0.0, 1.0);
  }

  const ML_NA = 44;
  const ML_NZ = 84;
  const ML_ZLOG_MAX = 5.5;
  let ML_TABLE = null;

  function ensureMLTable() {
    if (ML_TABLE) return ML_TABLE;
    const tbl = new Float64Array(ML_NA * ML_NZ);
    for (let i = 0; i < ML_NA; i++) {
      const a = Math.min(1.0, 0.18 + i * 0.02);
      for (let j = 0; j < ML_NZ; j++) {
        const z = Math.exp((j / (ML_NZ - 1)) * ML_ZLOG_MAX) - 1.0;
        tbl[i * ML_NZ + j] = mittagLefflerExact(a, z);
      }
    }
    ML_TABLE = tbl;
    return tbl;
  }

  function mittagLefflerNeg(alpha, z) {
    if (z <= 0) return 1.0;
    if (alpha >= 0.999) return Math.exp(-z);
    const lz = Math.log(1.0 + z);
    if (lz >= ML_ZLOG_MAX) return mittagLefflerExact(alpha, z);
    const tbl = ensureMLTable();
    const fi = clamp((alpha - 0.18) / 0.02, 0.0, ML_NA - 1.0001);
    const fj = clamp((lz / ML_ZLOG_MAX) * (ML_NZ - 1), 0.0, ML_NZ - 1.0001);
    const i0 = fi | 0;
    const j0 = fj | 0;
    const da = fi - i0;
    const dz = fj - j0;
    const r0 = i0 * ML_NZ + j0;
    const r1 = r0 + ML_NZ;
    const v0 = tbl[r0] * (1.0 - dz) + tbl[r0 + 1] * dz;
    const v1 = tbl[r1] * (1.0 - dz) + tbl[r1 + 1] * dz;
    return v0 * (1.0 - da) + v1 * da;
  }

  function buildAnomalousBValues(scheduleId, bMax) {
    const tmpl = ANOMALOUS_SCHEDULES[scheduleId] || ANOMALOUS_SCHEDULES.clinical_10b;
    return Float64Array.from(tmpl.ratios, (r) => Math.round(r * bMax));
  }

  function anomalousSignal(bArr, ddc, alpha, beta, model) {
    const out = new Float64Array(bArr.length);
    for (let i = 0; i < bArr.length; i++) {
      const b = bArr[i];
      if (b <= 0) {
        out[i] = 1.0;
      } else if (model === 'ctrw') {
        out[i] = mittagLefflerNeg(alpha, Math.pow(b * ddc, beta));
      } else {
        out[i] = Math.exp(-Math.pow(b * ddc, alpha));
      }
    }
    return out;
  }

  function anomalousJacobian(bArr, ddc, alpha, beta, model, sigma) {
    const n = bArr.length;
    const jacRows = new Array(n);
    const effWeights = new Float64Array(n);
    if (model === 'ctrw') {
      const base = anomalousSignal(bArr, ddc, alpha, beta, 'ctrw');
      const hD = 8e-6;
      const hA = 8e-3;
      const hB = 8e-3;
      const pD = anomalousSignal(bArr, ddc + hD, alpha, beta, 'ctrw');
      const pA = anomalousSignal(bArr, ddc, Math.min(0.9999, alpha + hA), beta, 'ctrw');
      const mA = anomalousSignal(bArr, ddc, Math.max(0.18, alpha - hA), beta, 'ctrw');
      const pB = anomalousSignal(bArr, ddc, alpha, Math.min(0.9999, beta + hB), 'ctrw');
      const dAstep = Math.min(0.9999, alpha + hA) - Math.max(0.18, alpha - hA);
      for (let i = 0; i < n; i++) {
        effWeights[i] = ricianFisherEfficiency(base[i], sigma);
        jacRows[i] = [
          (pD[i] - base[i]) / hD,
          (pA[i] - mA[i]) / dAstep,
          (pB[i] - base[i]) / hB,
        ];
      }
      return { pred: base, jacRows, effWeights };
    }

    const pred = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const b = bArr[i];
      if (b <= 0) {
        pred[i] = 1.0;
        effWeights[i] = ricianFisherEfficiency(1.0, sigma);
        jacRows[i] = [0.0, 0.0];
        continue;
      }
      const x = Math.max(1e-12, b * ddc);
      const xa = Math.pow(x, alpha);
      const s = Math.exp(-xa);
      pred[i] = s;
      effWeights[i] = ricianFisherEfficiency(s, sigma);
      const dDdc = -s * (alpha * xa / ddc);
      const dAlpha = -s * xa * Math.log(x);
      jacRows[i] = [dDdc, dAlpha];
    }
    return { pred, jacRows, effWeights };
  }

  function computeAnomalousCRLB(bArr, ddc, alpha, beta, model, sigma) {
    const ev = anomalousJacobian(bArr, ddc, alpha, beta, model, sigma);
    const dim = model === 'ctrw' ? 3 : 2;
    const invVar = 1.0 / (sigma * sigma);
    const fim = new Float64Array(dim * dim);
    for (let i = 0; i < bArr.length; i++) {
      const w = invVar * ev.effWeights[i];
      const g = ev.jacRows[i];
      for (let a = 0; a < dim; a++) {
        for (let b = a; b < dim; b++) fim[a * dim + b] += w * g[a] * g[b];
      }
    }
    for (let a = 0; a < dim; a++) {
      for (let b = 0; b < a; b++) fim[a * dim + b] = fim[b * dim + a];
      fim[a * dim + a] += 1e-12;
    }
    const cov = invertSymmetric(fim, dim);
    if (!cov) return { crlbDdc: Infinity, crlbAlpha: Infinity, crlbBeta: Infinity };
    return {
      crlbDdc: cov[0] > 0 ? Math.sqrt(cov[0]) : Infinity,
      crlbAlpha: cov[dim + 1] > 0 ? Math.sqrt(cov[dim + 1]) : Infinity,
      crlbBeta: dim === 3 && cov[8] > 0 ? Math.sqrt(cov[8]) : 0,
    };
  }

  function fitAnomalousVoxel(bArr, y, model) {
    const isCtrw = model === 'ctrw';
    const starts = isCtrw
      ? [
          [1.1e-3, 0.72, 0.86],
          [0.65e-3, 0.52, 0.72],
        ]
      : [
          [1.1e-3, 0.75],
          [0.65e-3, 0.52],
          [1.6e-3, 0.94],
        ];
    const lo = isCtrw ? [0.1e-3, 0.2, 0.5] : [0.1e-3, 0.2];
    const hi = isCtrw ? [3.5e-3, 1.0, 1.0] : [3.5e-3, 1.0];
    const dim = isCtrw ? 3 : 2;
    const scales = isCtrw ? [1e-3, 1.0, 1.0] : [1e-3, 1.0];

    let bestTh = starts[0];
    let bestErr = Infinity;
    let bestPred = null;

    for (let sIdx = 0; sIdx < starts.length; sIdx++) {
      let th = starts[sIdx].slice();
      let lam = 1e-3;
      let pred = anomalousSignal(bArr, th[0], th[1], isCtrw ? th[2] : 1.0, model);
      let err = 0;
      for (let i = 0; i < y.length; i++) err += (pred[i] - y[i]) ** 2;

      const maxIt = isCtrw ? 9 : 16;
      for (let it = 0; it < maxIt; it++) {
        const jData = anomalousJacobian(bArr, th[0], th[1], isCtrw ? th[2] : 1.0, model, 0.03);
        const jtj = new Float64Array(dim * dim);
        const jtr = new Float64Array(dim);
        for (let i = 0; i < bArr.length; i++) {
          const r = y[i] - pred[i];
          const g = jData.jacRows[i];
          for (let a = 0; a < dim; a++) {
            const ga = g[a] * scales[a];
            jtr[a] += ga * r;
            for (let b = a; b < dim; b++) jtj[a * dim + b] += ga * (g[b] * scales[b]);
          }
        }
        for (let a = 0; a < dim; a++) {
          for (let b = 0; b < a; b++) jtj[a * dim + b] = jtj[b * dim + a];
          jtj[a * dim + a] = jtj[a * dim + a] * (1 + lam) + lam * 1e-4;
        }
        const stepScaled = solveSymmetric(jtj, jtr, dim);
        if (!stepScaled) {
          lam *= 10;
          continue;
        }
        const cand = th.map((v, idx) => clamp(v + stepScaled[idx] * scales[idx], lo[idx], hi[idx]));
        const nextPred = anomalousSignal(bArr, cand[0], cand[1], isCtrw ? cand[2] : 1.0, model);
        let nextErr = 0;
        for (let i = 0; i < y.length; i++) nextErr += (nextPred[i] - y[i]) ** 2;
        if (nextErr < err) {
          const rel = (err - nextErr) / (err + 1e-12);
          th = cand;
          pred = nextPred;
          err = nextErr;
          lam = Math.max(1e-6, lam * 0.4);
          if (rel < 1e-6) break;
        } else {
          lam = Math.min(1e3, lam * 5);
        }
      }
      if (err < bestErr) {
        bestErr = err;
        bestTh = th;
        bestPred = pred;
      }
    }

    const alphaHat = bestTh[1];
    const railedAlpha = alphaHat <= 0.205 || alphaHat >= 0.995;
    return {
      ddcHat: bestTh[0],
      alphaHat,
      betaHat: isCtrw ? bestTh[2] : 1.0,
      railedAlpha,
      railedLo: alphaHat <= 0.205,
      railedHi: alphaHat >= 0.995,
      pred: bestPred,
    };
  }

  function runAnomalousExperiment(rawParams = {}) {
    const t0Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const model = rawParams.model === 'ctrw' ? 'ctrw' : 'kww';
    const scheduleId = ANOMALOUS_SCHEDULES[rawParams.scheduleId] ? rawParams.scheduleId : 'clinical_10b';
    const bMax = clamp(Number(rawParams.bMax ?? 1000), 800, 5000);
    const trueAlpha = clamp(Number(rawParams.alpha ?? 0.78), 0.4, 0.95);
    const trueDdc_e3 = clamp(Number(rawParams.ddc_e3 ?? 1.1), 0.5, 2.0);
    const trueDdc = trueDdc_e3 * 1e-3;
    const trueBeta = model === 'ctrw' ? clamp(0.5 + 0.5 * trueAlpha, 0.55, 0.98) : 1.0;
    const snr = clamp(Number(rawParams.snr ?? 28), 15, 80);
    const coverage = clamp(Number(rawParams.coverage ?? 0.9), 0.5, 0.99);
    const seed = (Number(rawParams.seed) >>> 0) || 20260616;

    const bArr = buildAnomalousBValues(scheduleId, bMax);
    const sigma = 1.0 / snr;
    const cleanSig = anomalousSignal(bArr, trueDdc, trueAlpha, trueBeta, model);
    const refCrlb = computeAnomalousCRLB(bArr, trueDdc, trueAlpha, trueBeta, model, sigma);

    const randn = createNormalGenerator(seed ^ 0x414e4f4d);
    const zStar = zQuantileFromCoverage(coverage);
    const nCal = 60;
    const nTest = 60;
    const calRes = [];
    const testResults = [];
    let railCount = 0;
    let naiveHitCount = 0;

    for (let i = 0; i < nCal + nTest; i++) {
      const yNoisy = addRicianNoise(cleanSig, sigma, randn);
      const fit = fitAnomalousVoxel(bArr, yNoisy, model);
      const localCrlb = computeAnomalousCRLB(bArr, fit.ddcHat, fit.alphaHat, fit.betaHat, model, sigma);
      const seAlpha = Number.isFinite(localCrlb.crlbAlpha) ? localCrlb.crlbAlpha : 0.35;
      if (i < nCal) {
        calRes.push(Math.abs(trueAlpha - fit.alphaHat));
      } else {
        if (fit.railedAlpha) railCount += 1;
        const nLo = clamp(fit.alphaHat - zStar * seAlpha, 0.15, 1.05);
        const nHi = clamp(fit.alphaHat + zStar * seAlpha, 0.15, 1.15);
        const nHit = trueAlpha >= nLo && trueAlpha <= nHi;
        if (nHit) naiveHitCount += 1;
        testResults.push({
          testIndex: i - nCal + 1,
          trueVal: trueAlpha,
          hat: fit.alphaHat,
          ddcHat_e3: fit.ddcHat * 1e3,
          betaHat: fit.betaHat,
          railedAlpha: fit.railedAlpha,
          seAlpha,
          naiveLo: nLo,
          naiveHi: nHi,
          naiveHit: nHit,
          confLo: 0,
          confHi: 0,
          confHit: false,
          yNoisy: Array.from(yNoisy),
          yPred: Array.from(fit.pred),
        });
      }
    }

    const qHat = calibrateSplitConformal(calRes, coverage);
    let confHitCount = 0;
    let sumConfW = 0;
    for (let i = 0; i < testResults.length; i++) {
      const t = testResults[i];
      t.confLo = clamp(t.hat - qHat, 0.15, 1.05);
      t.confHi = clamp(t.hat + qHat, 0.15, 1.15);
      t.confHit = trueAlpha >= t.confLo && trueAlpha <= t.confHi;
      if (t.confHit) confHitCount += 1;
      sumConfW += t.confHi - t.confLo;
    }

    // Panel 2: Phase Transition Sweep across b_max in [800 .. 5000]
    const bMaxGrid =
      model === 'ctrw'
        ? [800, 1000, 1500, 2000, 3000, 4000, 5000]
        : [800, 1000, 1250, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000];
    const sweepRandn = createNormalGenerator(seed ^ 0x50484153);
    const phaseTransition = [];
    const nMini = model === 'ctrw' ? 8 : 18;
    for (let g = 0; g < bMaxGrid.length; g++) {
      const bm = bMaxGrid[g];
      const bGrid = buildAnomalousBValues(scheduleId, bm);
      const cGrid = computeAnomalousCRLB(bGrid, trueDdc, trueAlpha, trueBeta, model, sigma);
      const sigGrid = anomalousSignal(bGrid, trueDdc, trueAlpha, trueBeta, model);
      let rCnt = 0;
      for (let v = 0; v < nMini; v++) {
        const yMini = addRicianNoise(sigGrid, sigma, sweepRandn);
        if (fitAnomalousVoxel(bGrid, yMini, model).railedAlpha) rCnt += 1;
      }
      phaseTransition.push({
        bMax: bm,
        crlbAlpha: Number.isFinite(cGrid.crlbAlpha) ? Math.min(cGrid.crlbAlpha, 0.6) : 0.6,
        railingPct: (rCnt / nMini) * 100,
      });
    }

    // Smooth reference curves for Panel 1
    const fineB = [];
    const fineTrue = [];
    const fineMono = [];
    for (let k = 0; k <= 60; k++) {
      const b = (k / 60) * bMax;
      fineB.push(b);
      fineTrue.push(
        b <= 0
          ? 1.0
          : model === 'ctrw'
            ? mittagLefflerNeg(trueAlpha, Math.pow(b * trueDdc, trueBeta))
            : Math.exp(-Math.pow(b * trueDdc, trueAlpha))
      );
      fineMono.push(Math.exp(-b * trueDdc));
    }

    const t1Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      modality: 'anomalous',
      elapsedMs: t1Perf - t0Perf,
      params: {
        model,
        scheduleId,
        bMax,
        alpha: trueAlpha,
        ddc_e3: trueDdc_e3,
        beta: trueBeta,
        snr,
        coverage,
        seed,
      },
      bValues: Array.from(bArr),
      curves: {
        fineB,
        fineTrue,
        fineMono,
      },
      phaseTransition,
      metrics: {
        nMeas: bArr.length,
        railingPct: (railCount / nTest) * 100,
        crlbAlpha: refCrlb.crlbAlpha,
        crlbDdc_e3: refCrlb.crlbDdc * 1e3,
        naiveCoveragePct: (naiveHitCount / nTest) * 100,
        conformalCoveragePct: (confHitCount / nTest) * 100,
        qHat,
        meanConfWidth: sumConfW / nTest,
      },
      testResults,
    };
  }

  // ==========================================================================
  // 3. MODALITY 4: MULTI-ECHO CPMG T2 RELAXOMETRY (Exact EPG + Lawson-Hanson NNLS)
  // ==========================================================================
  const CPMG_N_ECHO = 56;
  const CPMG_DTE_MS = 10.0;
  const CPMG_TE_MS = Array.from({ length: CPMG_N_ECHO }, (_, n) => (n + 1) * CPMG_DTE_MS);
  const CPMG_T2_BINS = 36;
  const CPMG_T2_GRID = Float64Array.from(
    { length: CPMG_T2_BINS },
    (_, j) => 10.0 * Math.pow(2000.0 / 10.0, j / (CPMG_T2_BINS - 1))
  );
  const CPMG_MYELIN_CUTOFF_MS = 40.0;

  const CPMG_PRESETS = Object.freeze({
    pure_csf: {
      id: 'pure_csf',
      label: 'Pure CSF Phantom (MWF = 0.00, Flip = 160°)',
      tissueMode: 'csf',
      trueMwf: 0.0,
      flipDeg: 160,
      mu: 0.015,
      method: 'drop1_nnls',
      snr: 120,
    },
    wm_dropout: {
      id: 'wm_dropout',
      label: 'White Matter Transmit Drop-Out (MWF = 0.12, Flip = 165°)',
      tissueMode: 'wm',
      trueMwf: 0.12,
      flipDeg: 165,
      mu: 0.01,
      method: 'epg_nnls',
      snr: 100,
    },
    tikhonov_leakage: {
      id: 'tikhonov_leakage',
      label: 'Tikhonov Leakage Trap (mu = 0.35)',
      tissueMode: 'wm',
      trueMwf: 0.12,
      flipDeg: 165,
      mu: 0.35,
      method: 'epg_nnls',
      snr: 100,
    },
  });

  // Exact real-valued CPMG Extended Phase Graph recurrence for single (T2, T1, beta)
  function epgSingleFlip(t2Ms, t1Ms, flipDeg) {
    const beta = (flipDeg * Math.PI) / 180.0;
    const cb = Math.cos(beta);
    const sb = Math.sin(beta);
    const cb2 = Math.cos(0.5 * beta) ** 2;
    const sb2 = Math.sin(0.5 * beta) ** 2;
    const e2 = Math.exp(-CPMG_DTE_MS / (2.0 * t2Ms));
    const e1 = Math.exp(-CPMG_DTE_MS / (2.0 * t1Ms));

    const nMax = CPMG_N_ECHO + 2;
    const Fp = new Float64Array(nMax);
    const Fm = new Float64Array(nMax);
    const Z = new Float64Array(nMax);
    Fp[0] = 1.0;

    const out = new Float64Array(CPMG_N_ECHO);
    for (let n = 0; n < CPMG_N_ECHO; n++) {
      for (let k = n + 1; k >= 1; k--) Fp[k] = Fp[k - 1] * e2;
      Fp[0] = Fm[1] * e2;
      for (let k = 0; k <= n + 1; k++) {
        Fm[k] = Fm[k + 1] * e2;
        Z[k] *= e1;
      }

      for (let k = 0; k <= n + 1; k++) {
        const fp = Fp[k];
        const fm = Fm[k];
        const z = Z[k];
        Fp[k] = cb2 * fp + sb2 * fm + sb * z;
        Fm[k] = sb2 * fp + cb2 * fm - sb * z;
        Z[k] = -0.5 * sb * fp + 0.5 * sb * fm + cb * z;
      }
      Fm[0] = Fp[0];

      for (let k = n + 2; k >= 1; k--) Fp[k] = Fp[k - 1] * e2;
      Fp[0] = Fm[1] * e2;
      for (let k = 0; k <= n + 1; k++) {
        Fm[k] = Fm[k + 1] * e2;
        Z[k] *= e1;
      }
      Fm[0] = Fp[0];
      out[n] = Math.abs(Fp[0]);
    }
    return out;
  }

  // Slice-profile averaged CPMG EPG signal across central + RF slice flanks
  function epgSliceProfile(t2Ms, flipDeg) {
    const t1Ms = Math.max(1000.0, 2.5 * t2Ms);
    const profile = [
      [1.0, 0.55],
      [0.86, 0.3],
      [0.68, 0.15],
    ];
    const out = new Float64Array(CPMG_N_ECHO);
    for (let p = 0; p < profile.length; p++) {
      const curve = epgSingleFlip(t2Ms, t1Ms, flipDeg * profile[p][0]);
      const w = profile[p][1];
      for (let n = 0; n < CPMG_N_ECHO; n++) out[n] += w * curve[n];
    }
    return out;
  }

  const EXP_DICT = Array.from(CPMG_T2_GRID, (t2) =>
    Float64Array.from(CPMG_TE_MS, (te) => Math.exp(-te / t2))
  );
  const EPG_DICT_CACHE = new Map();

  function getEPGDictionary(flipDeg) {
    const key = Math.round(flipDeg * 10);
    if (EPG_DICT_CACHE.has(key)) return EPG_DICT_CACHE.get(key);
    const dict = Array.from(CPMG_T2_GRID, (t2) => epgSliceProfile(t2, key / 10));
    if (EPG_DICT_CACHE.size > 48) EPG_DICT_CACHE.clear();
    EPG_DICT_CACHE.set(key, dict);
    return dict;
  }

  // Exact Active-Set Lawson-Hanson NNLS on normal equations: min 0.5*w^T G w - c^T w s.t. w >= 0
  function solveActiveSetNNLS(G, c, M) {
    const x = new Float64Array(M);
    const passive = new Uint8Array(M); // 1 = active set P (positive), 0 = Z (clamped at 0)
    const grad = new Float64Array(M);

    const computeGrad = () => {
      for (let i = 0; i < M; i++) {
        let g = -c[i];
        const row = i * M;
        for (let j = 0; j < M; j++) {
          if (x[j] > 0) g += G[row + j] * x[j];
        }
        grad[i] = g;
      }
    };

    for (let outer = 0; outer < M * 3; outer++) {
      computeGrad();
      let bestIdx = -1;
      let mostNeg = -1e-10;
      for (let i = 0; i < M; i++) {
        if (!passive[i] && grad[i] < mostNeg) {
          mostNeg = grad[i];
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;
      passive[bestIdx] = 1;

      for (let inner = 0; inner < M * 2; inner++) {
        const pIndices = [];
        for (let i = 0; i < M; i++) if (passive[i]) pIndices.push(i);
        const np = pIndices.length;
        if (np === 0) break;

        const Gp = new Float64Array(np * np);
        const cp = new Float64Array(np);
        for (let a = 0; a < np; a++) {
          const ia = pIndices[a];
          cp[a] = c[ia];
          for (let b = 0; b < np; b++) Gp[a * np + b] = G[ia * M + pIndices[b]];
        }
        const zp = solveSymmetric(Gp, cp, np);
        if (!zp) break;

        let allPos = true;
        let minRatio = Infinity;
        for (let a = 0; a < np; a++) {
          if (zp[a] <= 1e-12) {
            allPos = false;
            const xi = x[pIndices[a]];
            const denom = xi - zp[a];
            if (denom > 1e-14) {
              const r = xi / denom;
              if (r < minRatio) minRatio = r;
            }
          }
        }
        if (allPos) {
          for (let a = 0; a < np; a++) x[pIndices[a]] = zp[a];
          break;
        }
        const alpha = clamp(minRatio, 0.0, 1.0);
        for (let a = 0; a < np; a++) {
          const idx = pIndices[a];
          x[idx] += alpha * (zp[a] - x[idx]);
          if (x[idx] <= 1e-12) {
            x[idx] = 0.0;
            passive[idx] = 0;
          }
        }
      }
    }
    return x;
  }

  function buildCPMGNormals(dict, mu, startEcho) {
    const M = CPMG_T2_BINS;
    const G = new Float64Array(M * M);
    for (let i = 0; i < M; i++) {
      for (let j = i; j < M; j++) {
        let s = 0;
        for (let n = startEcho; n < CPMG_N_ECHO; n++) s += dict[i][n] * dict[j][n];
        G[i * M + j] = s;
        G[j * M + i] = s;
      }
    }
    // Smooth curvature penalty: gentle stability at small mu (<=0.02), strong IE->myelin leakage at mu >= 0.25
    const lam = mu * mu * (0.4 + 360.0 * mu * mu);
    if (lam > 0) {
      for (let k = 0; k < M - 2; k++) {
        const idx = [k, k + 1, k + 2];
        const c = [1, -2, 1];
        for (let a = 0; a < 3; a++) {
          for (let b = 0; b < 3; b++) G[idx[a] * M + idx[b]] += lam * c[a] * c[b];
        }
      }
    }
    for (let i = 0; i < M; i++) G[i * M + i] += 1e-7;
    return G;
  }

  function invertCPMGNormal(y, dict, G, startEcho) {
    const M = CPMG_T2_BINS;
    const c = new Float64Array(M);
    for (let i = 0; i < M; i++) {
      let s = 0;
      for (let n = startEcho; n < CPMG_N_ECHO; n++) s += dict[i][n] * y[n];
      c[i] = s;
    }
    const w = solveActiveSetNNLS(G, c, M);
    let total = 0;
    let mwfNum = 0;
    for (let i = 0; i < M; i++) {
      total += w[i];
      if (CPMG_T2_GRID[i] <= CPMG_MYELIN_CUTOFF_MS) mwfNum += w[i];
    }
    const pred = new Float64Array(CPMG_N_ECHO);
    for (let n = 0; n < CPMG_N_ECHO; n++) {
      let s = 0;
      for (let i = 0; i < M; i++) s += dict[i][n] * w[i];
      pred[n] = s;
    }
    const spectrum = new Float64Array(M);
    if (total > 1e-12) {
      for (let i = 0; i < M; i++) spectrum[i] = w[i] / total;
    }
    return {
      mwf: total > 1e-12 ? mwfNum / total : 0.0,
      totalAmp: total,
      spectrum,
      pred,
    };
  }

  function runCPMGExperiment(rawParams = {}) {
    const t0Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tissueMode = rawParams.tissueMode === 'csf' ? 'csf' : 'wm';
    const method = ['naive_nnls', 'drop1_nnls', 'epg_nnls'].includes(rawParams.method)
      ? rawParams.method
      : 'epg_nnls';
    const flipDeg = clamp(Number(rawParams.flipDeg ?? 165), 120, 180);
    const trueMwf = tissueMode === 'csf' ? 0.0 : clamp(Number(rawParams.trueMwf ?? 0.12), 0.0, 0.25);
    const mu = clamp(Number(rawParams.mu ?? 0.015), 0.0, 0.4);
    const snr = clamp(Number(rawParams.snr ?? 100), 30, 200);
    const coverage = clamp(Number(rawParams.coverage ?? 0.9), 0.5, 0.99);
    const seed = (Number(rawParams.seed) >>> 0) || 20260616;

    // Tissue fractions: Pure CSF (100% T2=1500ms) vs White Matter (MWF*20ms + (0.95-MWF)*75ms + 0.05*1500ms)
    const cMy = epgSliceProfile(20.0, flipDeg);
    const cIE = epgSliceProfile(75.0, flipDeg);
    const cCS = epgSliceProfile(1500.0, flipDeg);

    const fMy = tissueMode === 'csf' ? 0.0 : trueMwf;
    const fCS = tissueMode === 'csf' ? 1.0 : 0.05;
    const fIE = tissueMode === 'csf' ? 0.0 : Math.max(0.0, 0.95 - fMy);

    const cleanSig = new Float64Array(CPMG_N_ECHO);
    for (let n = 0; n < CPMG_N_ECHO; n++) {
      cleanSig[n] = fMy * cMy[n] + fIE * cIE[n] + fCS * cCS[n];
    }

    const s2s1Ratio = cleanSig[0] > 1e-9 ? cleanSig[1] / cleanSig[0] : 1.0;
    const sigma = 1.0 / snr;

    const epgDict = getEPGDictionary(flipDeg);
    const activeDict = method === 'epg_nnls' ? epgDict : EXP_DICT;
    const startEcho = method === 'drop1_nnls' ? 1 : 0;
    const GActive = buildCPMGNormals(activeDict, mu, startEcho);

    // Precompute companion dictionaries on representative clean signal for Panel 2 spectrum overlay
    const GNaive = buildCPMGNormals(EXP_DICT, mu, 0);
    const GDrop1 = buildCPMGNormals(EXP_DICT, mu, 1);
    const GEPG = buildCPMGNormals(epgDict, mu, 0);
    const specNaive = invertCPMGNormal(cleanSig, EXP_DICT, GNaive, 0);
    const specDrop1 = invertCPMGNormal(cleanSig, EXP_DICT, GDrop1, 1);
    const specEPG = invertCPMGNormal(cleanSig, epgDict, GEPG, 0);

    // Compute analytical local-linear Fisher CRLB for MWF using 3-pool active basis curves
    const jacRows3 = [];
    for (let n = startEcho; n < CPMG_N_ECHO; n++) {
      if (method === 'epg_nnls') {
        jacRows3.push([cMy[n] - cIE[n], cIE[n], cCS[n] - cIE[n]]);
      } else {
        const te = CPMG_TE_MS[n];
        const eM = Math.exp(-te / 20.0);
        const eI = Math.exp(-te / 75.0);
        const eC = Math.exp(-te / 1500.0);
        jacRows3.push([eM - eI, eI, eC - eI]);
      }
    }
    const baseCrlb3 = computeCRLBFromJacobian(jacRows3, sigma, 3);
    const seMwfBase = Number.isFinite(baseCrlb3[0]) ? baseCrlb3[0] : 0.03;

    const randn = createNormalGenerator(seed ^ 0x43504d47);
    const zStar = zQuantileFromCoverage(coverage);
    const nCal = 60;
    const nTest = 60;
    const calRes = [];
    const testResults = [];
    let sumMwf = 0;
    let naiveHitCount = 0;

    for (let i = 0; i < nCal + nTest; i++) {
      const yNoisy = addRicianNoise(cleanSig, sigma, randn);
      const fit = invertCPMGNormal(yNoisy, activeDict, GActive, startEcho);
      if (i < nCal) {
        calRes.push(Math.abs(fMy - fit.mwf));
      } else {
        sumMwf += fit.mwf;
        const nLo = Math.max(0.0, fit.mwf - zStar * seMwfBase);
        const nHi = Math.min(0.6, fit.mwf + zStar * seMwfBase);
        const nHit = fMy >= nLo && fMy <= nHi;
        if (nHit) naiveHitCount += 1;

        testResults.push({
          testIndex: i - nCal + 1,
          trueVal: fMy,
          hat: fit.mwf,
          seMwf: seMwfBase,
          naiveLo: nLo,
          naiveHi: nHi,
          naiveHit: nHit,
          confLo: 0,
          confHi: 0,
          confHit: false,
          yNoisy: Array.from(yNoisy),
          yPred: Array.from(fit.pred),
          spectrum: Array.from(fit.spectrum),
        });
      }
    }

    const qHat = calibrateSplitConformal(calRes, coverage);
    let confHitCount = 0;
    let sumConfW = 0;
    for (let i = 0; i < testResults.length; i++) {
      const t = testResults[i];
      t.confLo = Math.max(0.0, t.hat - qHat);
      t.confHi = Math.min(0.6, t.hat + qHat);
      t.confHit = fMy >= t.confLo && fMy <= t.confHi;
      if (t.confHit) confHitCount += 1;
      sumConfW += t.confHi - t.confLo;
    }

    const meanFitMwf = sumMwf / nTest;
    const mwfBias = meanFitMwf - fMy;
    let leakageFlag = 'NOMINAL';
    let leakageSeverity = 'good';
    if (fMy <= 1e-4 && meanFitMwf > 0.015) {
      leakageFlag = 'FALSE-POSITIVE MWF';
      leakageSeverity = 'bad';
    } else if (mu >= 0.2 && mwfBias > 0.025) {
      leakageFlag = 'TIKHONOV LEAKAGE';
      leakageSeverity = 'bad';
    } else if (Math.abs(mwfBias) > 0.025) {
      leakageFlag = method !== 'epg_nnls' && flipDeg < 176 ? 'STIMULATED-ECHO BIAS' : 'BIAS DETECTED';
      leakageSeverity = 'warn';
    } else if (s2s1Ratio > 1.01) {
      leakageFlag = 'EPG REBOUND HANDLED';
      leakageSeverity = 'good';
    }

    const t1Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      modality: 'cpmg',
      elapsedMs: t1Perf - t0Perf,
      params: {
        tissueMode,
        method,
        flipDeg,
        trueMwf: fMy,
        mu,
        snr,
        coverage,
        seed,
      },
      teMs: CPMG_TE_MS,
      t2Grid: Array.from(CPMG_T2_GRID),
      cleanSig: Array.from(cleanSig),
      spectra: {
        active: Array.from(method === 'epg_nnls' ? specEPG.spectrum : method === 'drop1_nnls' ? specDrop1.spectrum : specNaive.spectrum),
        naive: Array.from(specNaive.spectrum),
        drop1: Array.from(specDrop1.spectrum),
        epg: Array.from(specEPG.spectrum),
        naiveMwf: specNaive.mwf,
        drop1Mwf: specDrop1.mwf,
        epgMwf: specEPG.mwf,
      },
      metrics: {
        s2s1Ratio,
        trueMwf: fMy,
        meanFitMwf,
        mwfBias,
        crlbMwf: seMwfBase,
        leakageFlag,
        leakageSeverity,
        naiveCoveragePct: (naiveHitCount / nTest) * 100,
        conformalCoveragePct: (confHitCount / nTest) * 100,
        qHat,
        meanConfWidth: sumConfW / nTest,
      },
      testResults,
    };
  }

  // ==========================================================================
  // 4. MODALITY 5: SPECTRAL CT MATERIAL DECOMPOSITION (Polychromatic DECT)
  // ==========================================================================
  const SPECTRAL_CONFIGS = Object.freeze({
    '80_140_sn04': { id: '80_140_sn04', label: '80/140 kVp + 0.4 mm Sn', kvpLow: 80, kvpHigh: 140, snMm: 0.4 },
    '80_140': { id: '80_140', label: '80/140 kVp (Unfiltered)', kvpLow: 80, kvpHigh: 140, snMm: 0.0 },
    '80_120': { id: '80_120', label: '80/120 kVp (Narrow Sep.)', kvpLow: 80, kvpHigh: 120, snMm: 0.0 },
    '70_150_sn06': { id: '70_150_sn06', label: '70/150 kVp + 0.6 mm Sn', kvpLow: 70, kvpHigh: 150, snMm: 0.6 },
  });

  const SPECTRAL_PRESETS = Object.freeze({
    clinical_tin: {
      id: 'clinical_tin',
      label: 'Tin-Filtered Clinical Dose (80/140+0.4Sn)',
      pairId: '80_140_sn04',
      constraintMode: 'constrained',
      log10Flux: 6.18,
      aWater: 24.0,
      aIodineMg: 25.0,
      aCalcium: 0.0,
    },
    photon_starved: {
      id: 'photon_starved',
      label: 'Photon-Starvation Wall (80/120, N0=5e4)',
      pairId: '80_120',
      constraintMode: 'constrained',
      log10Flux: 4.70,
      aWater: 28.0,
      aIodineMg: 12.0,
      aCalcium: 0.0,
    },
    calcium_hardening: {
      id: 'calcium_hardening',
      label: 'Unmodeled Bone Beam Hardening (+0.45 g/cm²)',
      pairId: '80_140_sn04',
      constraintMode: 'constrained',
      log10Flux: 6.18,
      aWater: 24.0,
      aIodineMg: 25.0,
      aCalcium: 0.45,
    },
  });

  const DECT_ENERGIES = (() => {
    const arr = new Float64Array(131); // 20..150 keV
    for (let i = 0; i < 131; i++) arr[i] = 20.0 + i;
    return arr;
  })();

  function kleinNishinaScaled(e) {
    const a = e / 511.0;
    const t1 = ((1.0 + a) / (a * a)) * ((2.0 * (1.0 + a)) / (1.0 + 2.0 * a) - Math.log(1.0 + 2.0 * a) / a);
    const t2 = Math.log(1.0 + 2.0 * a) / (2.0 * a);
    const t3 = -(1.0 + 3.0 * a) / ((1.0 + 2.0 * a) * (1.0 + 2.0 * a));
    const a50 = 50.0 / 511.0;
    const ref =
      ((1.0 + a50) / (a50 * a50)) * ((2.0 * (1.0 + a50)) / (1.0 + 2.0 * a50) - Math.log(1.0 + 2.0 * a50) / a50) +
      Math.log(1.0 + 2.0 * a50) / (2.0 * a50) -
      (1.0 + 3.0 * a50) / ((1.0 + 2.0 * a50) * (1.0 + 2.0 * a50));
    return (t1 + t2 + t3) / ref;
  }

  const DECT_MU = (() => {
    const n = DECT_ENERGIES.length;
    const water = new Float64Array(n);
    const iodine = new Float64Array(n);
    const calcium = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const e = DECT_ENERGIES[i];
      const kn = kleinNishinaScaled(e);
      water[i] = 0.032 * Math.pow(50.0 / e, 3.05) + 0.195 * kn;
      const iodPe = e >= 33.2 ? 34.5 * Math.pow(33.2 / e, 2.75) : 4.2 * Math.pow(30.0 / e, 2.85);
      iodine[i] = iodPe + 0.155 * kn;
      calcium[i] = 0.56 * Math.pow(50.0 / e, 3.05) + 0.188 * kn;
    }
    return { water, iodine, calcium };
  })();

  function buildKramersSpectrum(kvp, alMm, snMm) {
    const n = DECT_ENERGIES.length;
    const spec = new Float64Array(n);
    let sum = 0.0;
    for (let i = 0; i < n; i++) {
      const e = DECT_ENERGIES[i];
      const raw = e < kvp ? (kvp - e) / e : 0.0;
      if (raw <= 0.0) continue;
      const muAl = 0.095 * Math.pow(50.0 / e, 2.95) + 0.055;
      const muSn = e >= 29.2 ? 42.0 * Math.pow(29.2 / e, 2.7) : 6.0 * Math.pow(29.2 / e, 2.8);
      const val = raw * Math.exp(-muAl * (alMm * 0.27) - muSn * (snMm * 0.73));
      spec[i] = val;
      sum += val;
    }
    if (sum > 0) {
      for (let i = 0; i < n; i++) spec[i] /= sum;
    }
    return spec;
  }

  function spectralForward(specLow, specHigh, n0, aW, aI, aCa = 0.0) {
    const n = DECT_ENERGIES.length;
    let muL = 0.0, muH = 0.0;
    let jLW = 0.0, jLI = 0.0, jHW = 0.0, jHI = 0.0;
    const transL = new Float64Array(n);
    const transH = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const att = Math.exp(-(aW * DECT_MU.water[i] + aI * DECT_MU.iodine[i] + aCa * DECT_MU.calcium[i]));
      const wL = n0 * specLow[i] * att;
      const wH = n0 * specHigh[i] * att;
      transL[i] = wL;
      transH[i] = wH;
      muL += wL;
      muH += wH;
      jLW -= wL * DECT_MU.water[i];
      jLI -= wL * DECT_MU.iodine[i];
      jHW -= wH * DECT_MU.water[i];
      jHI -= wH * DECT_MU.iodine[i];
    }
    return {
      muL,
      muH,
      jac: [
        [jLW, jLI],
        [jHW, jHI],
      ],
      transL,
      transH,
    };
  }

  function fitSpectralVoxelWNLS(specLow, specHigh, n0, yL, yH, constraintMode) {
    const sigElec2 = 144.0; // 12.0^2
    const constrained = constraintMode !== 'unconstrained';
    const loW = constrained ? 0.0 : -8.0;
    const hiW = 60.0;
    const loI = constrained ? 0.0 : -0.25;
    const hiI = 0.4;

    const evalCost = (aw, ai) => {
      const fw = spectralForward(specLow, specHigh, n0, aw, ai, 0.0);
      const rL = fw.muL - yL;
      const rH = fw.muH - yH;
      const wL = 1.0 / (Math.max(fw.muL, 1.0) + sigElec2);
      const wH = 1.0 / (Math.max(fw.muH, 1.0) + sigElec2);
      return {
        cost: 0.5 * (wL * rL * rL + wH * rH * rH),
        rL,
        rH,
        wL,
        wH,
        fw,
      };
    };

    // Smart initial seed from effective ~50 & ~90 keV attenuation ratios
    let aw = 24.0;
    let ai = 0.02;
    let cur = evalCost(aw, ai);
    let lambda = 1e-4;

    for (let it = 0; it < 22; it++) {
      const j00 = cur.fw.jac[0][0], j01 = cur.fw.jac[0][1];
      const j10 = cur.fw.jac[1][0], j11 = cur.fw.jac[1][1];
      const h00 = cur.wL * j00 * j00 + cur.wH * j10 * j10 + lambda;
      const h01 = cur.wL * j00 * j01 + cur.wH * j10 * j11;
      const h11 = cur.wL * j01 * j01 + cur.wH * j11 * j11 + lambda * 1e-2;
      const g0 = -(cur.wL * j00 * cur.rL + cur.wH * j10 * cur.rH);
      const g1 = -(cur.wL * j01 * cur.rL + cur.wH * j11 * cur.rH);
      const det = h00 * h11 - h01 * h01;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-18) {
        lambda *= 4.0;
        continue;
      }
      const dW = (h11 * g0 - h01 * g1) / det;
      const dI = (h00 * g1 - h01 * g0) / det;
      if (Math.abs(dW) < 1e-5 && Math.abs(dI) < 1e-6) break;

      const candW = clamp(aw + dW, loW, hiW);
      const candI = clamp(ai + dI, loI, hiI);
      const next = evalCost(candW, candI);
      if (next.cost <= cur.cost + 1e-12) {
        aw = candW;
        ai = candI;
        cur = next;
        lambda = Math.max(lambda * 0.35, 1e-7);
      } else {
        lambda *= 4.0;
        if (lambda > 1e6) break;
      }
    }

    // Check boundary at ai = 0 for constrained mode to guarantee exact boundary optimum
    if (constrained && ai < 0.004) {
      let bw = aw;
      let bCur = evalCost(bw, 0.0);
      for (let it = 0; it < 6; it++) {
        const jwL = bCur.fw.jac[0][0];
        const jwH = bCur.fw.jac[1][0];
        const hw = bCur.wL * jwL * jwL + bCur.wH * jwH * jwH + 1e-6;
        const gw = -(bCur.wL * jwL * bCur.rL + bCur.wH * jwH * bCur.rH);
        const stepW = gw / hw;
        bw = clamp(bw + stepW, loW, hiW);
        bCur = evalCost(bw, 0.0);
        if (Math.abs(stepW) < 1e-5) break;
      }
      if (bCur.cost <= cur.cost) {
        aw = bw;
        ai = 0.0;
        cur = bCur;
      }
    }

    // Compute local CRLB at fitted (aw, ai)
    const sigL = Math.sqrt(Math.max(cur.fw.muL, 1.0) + sigElec2);
    const sigH = Math.sqrt(Math.max(cur.fw.muH, 1.0) + sigElec2);
    const crlb = computeCRLBFromJacobian(
      [
        [cur.fw.jac[0][0] / sigL, cur.fw.jac[0][1] / sigL],
        [cur.fw.jac[1][0] / sigH, cur.fw.jac[1][1] / sigH],
      ],
      1.0,
      2
    );

    return {
      aW: aw,
      aI: ai,
      muLHat: cur.fw.muL,
      muHHat: cur.fw.muH,
      zeroRailed: constrained && ai <= 1e-4,
      negativeEst: ai < 0.0,
      crlbAI: Number.isFinite(crlb[1]) ? clamp(crlb[1], 0.0005, 0.25) : 0.25,
    };
  }

  function runSpectralCTExperiment(rawParams = {}) {
    const t0Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pairId = SPECTRAL_CONFIGS[rawParams.pairId] ? rawParams.pairId : '80_140_sn04';
    const cfg = SPECTRAL_CONFIGS[pairId];
    const constraintMode = rawParams.constraintMode === 'unconstrained' ? 'unconstrained' : 'constrained';
    const log10Flux = clamp(Number(rawParams.log10Flux ?? 6.18), 4.7, 6.7);
    const n0 = Math.pow(10.0, log10Flux);
    const aWater = clamp(Number(rawParams.aWater ?? 24.0), 10.0, 40.0);
    const aIodineMg = clamp(Number(rawParams.aIodineMg ?? 25.0), 0.0, 80.0);
    const aIodine = aIodineMg * 1e-3; // g/cm^2
    const aCalcium = clamp(Number(rawParams.aCalcium ?? 0.0), 0.0, 1.0);
    const coverage = clamp(Number(rawParams.coverage ?? 0.9), 0.5, 0.99);
    const seed = (Number(rawParams.seed) >>> 0) || 20260616;

    const specLow = buildKramersSpectrum(cfg.kvpLow, 3.5, 0.0);
    const specHigh = buildKramersSpectrum(cfg.kvpHigh, 3.5, cfg.snMm);
    const fwTrue = spectralForward(specLow, specHigh, n0, aWater, aIodine, aCalcium);

    const sigElec2 = 144.0;
    const sdL = Math.sqrt(Math.max(fwTrue.muL, 1.0) + sigElec2);
    const sdH = Math.sqrt(Math.max(fwTrue.muH, 1.0) + sigElec2);

    // True analytical 2x2 CRLB (at true water/iodine)
    const fwPure = spectralForward(specLow, specHigh, n0, aWater, aIodine, 0.0);
    const sdPureL = Math.sqrt(Math.max(fwPure.muL, 1.0) + sigElec2);
    const sdPureH = Math.sqrt(Math.max(fwPure.muH, 1.0) + sigElec2);
    const crlbTrueArr = computeCRLBFromJacobian(
      [
        [fwPure.jac[0][0] / sdPureL, fwPure.jac[0][1] / sdPureL],
        [fwPure.jac[1][0] / sdPureH, fwPure.jac[1][1] / sdPureH],
      ],
      1.0,
      2
    );
    const crlbIodineMg = Number.isFinite(crlbTrueArr[1]) ? crlbTrueArr[1] * 1000.0 : Infinity;

    const randn = createNormalGenerator(seed ^ 0x53504354);
    const zStar = zQuantileFromCoverage(coverage);
    const nCal = 60;
    const nTest = 60;
    const calRes = [];
    const testResults = [];
    let railCount = 0;
    let negCount = 0;
    let naiveHitCount = 0;
    let sumI = 0.0;
    let sumSqErr = 0.0;

    for (let i = 0; i < nCal + nTest; i++) {
      const yL = Math.max(0.5, fwTrue.muL + sdL * randn());
      const yH = Math.max(0.5, fwTrue.muH + sdH * randn());
      const fit = fitSpectralVoxelWNLS(specLow, specHigh, n0, yL, yH, constraintMode);
      const err = Math.abs(fit.aI - aIodine);
      if (i < nCal) {
        calRes.push(err);
      } else {
        sumI += fit.aI;
        sumSqErr += (fit.aI - aIodine) ** 2;
        if (fit.zeroRailed) railCount++;
        if (fit.negativeEst) negCount++;

        const nLo = constraintMode === 'constrained' ? Math.max(0.0, fit.aI - zStar * fit.crlbAI) : fit.aI - zStar * fit.crlbAI;
        const nHi = fit.aI + zStar * fit.crlbAI;
        const nHit = aIodine >= nLo - 1e-9 && aIodine <= nHi + 1e-9;
        if (nHit) naiveHitCount++;

        testResults.push({
          testIndex: i - nCal + 1,
          trueVal: aIodine,
          hat: fit.aI,
          aWHat: fit.aW,
          yL,
          yH,
          muLHat: fit.muLHat,
          muHHat: fit.muHHat,
          zeroRailed: fit.zeroRailed,
          negativeEst: fit.negativeEst,
          naiveLo: nLo,
          naiveHi: nHi,
          naiveHit: nHit,
          confLo: 0,
          confHi: 0,
          confHit: false,
        });
      }
    }

    const qHat = calibrateSplitConformal(calRes, coverage);
    let confHitCount = 0;
    let sumConfW = 0.0;
    for (let i = 0; i < testResults.length; i++) {
      const t = testResults[i];
      t.confLo = constraintMode === 'constrained' ? Math.max(0.0, t.hat - qHat) : t.hat - qHat;
      t.confHi = t.hat + qHat;
      t.confHit = aIodine >= t.confLo - 1e-9 && aIodine <= t.confHi + 1e-9;
      if (t.confHit) confHitCount++;
      sumConfW += t.confHi - t.confLo;
    }

    // Photon-flux phase curve across 5 flux stops (CRLB + empirical railing %)
    const fluxGrid = [4.7, 5.2, 5.7, 6.2, 6.7];
    const fluxSweep = [];
    const randnSw = createNormalGenerator(seed ^ 0x464c5558);
    for (let k = 0; k < fluxGrid.length; k++) {
      const n0Sw = Math.pow(10.0, fluxGrid[k]);
      const fwSw = spectralForward(specLow, specHigh, n0Sw, aWater, aIodine, 0.0);
      const sLSw = Math.sqrt(Math.max(fwSw.muL, 1.0) + sigElec2);
      const sHSw = Math.sqrt(Math.max(fwSw.muH, 1.0) + sigElec2);
      const cSw = computeCRLBFromJacobian(
        [
          [fwSw.jac[0][0] / sLSw, fwSw.jac[0][1] / sLSw],
          [fwSw.jac[1][0] / sHSw, fwSw.jac[1][1] / sHSw],
        ],
        1.0,
        2
      );
      let swRail = 0;
      const nQuick = 16;
      for (let q = 0; q < nQuick; q++) {
        const yyL = Math.max(0.5, fwSw.muL + sLSw * randnSw());
        const yyH = Math.max(0.5, fwSw.muH + sHSw * randnSw());
        const fSw = fitSpectralVoxelWNLS(specLow, specHigh, n0Sw, yyL, yyH, 'constrained');
        if (fSw.zeroRailed) swRail++;
      }
      fluxSweep.push({
        log10Flux: fluxGrid[k],
        n0: n0Sw,
        crlbMg: Number.isFinite(cSw[1]) ? cSw[1] * 1000.0 : 250.0,
        railingPct: (100.0 * swRail) / nQuick,
      });
    }

    const meanBiasMg = (sumI / nTest - aIodine) * 1000.0;
    const rmseMg = Math.sqrt(sumSqErr / nTest) * 1000.0;
    const t1Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();

    return {
      modality: 'spectral_ct',
      elapsedMs: t1Perf - t0Perf,
      params: {
        pairId,
        pairLabel: cfg.label,
        constraintMode,
        log10Flux,
        n0,
        aWater,
        aIodineMg,
        aCalcium,
        coverage,
        seed,
      },
      energiesKev: Array.from(DECT_ENERGIES),
      spectra: {
        transLow: Array.from(fwTrue.transL),
        transHigh: Array.from(fwTrue.transH),
        muLowTrue: fwTrue.muL,
        muHighTrue: fwTrue.muH,
      },
      fluxSweep,
      metrics: {
        crlbIodineMg,
        rmseMg,
        meanBiasMg,
        zeroRailingPct: (100.0 * railCount) / nTest,
        negativePct: (100.0 * negCount) / nTest,
        naiveCoveragePct: (100.0 * naiveHitCount) / nTest,
        conformalCoveragePct: (100.0 * confHitCount) / nTest,
        qHatMg: qHat * 1000.0,
        meanConfWidthMg: (sumConfW / nTest) * 1000.0,
        photonStarved: log10Flux <= 5.15 || fwTrue.muL < 220.0,
      },
      testResults,
    };
  }

  // ==========================================================================
  // 5. MODALITY 6: RADIOTHERAPY MOTION & CAUSAL DRIFT-AWARE CONTROL (RT Motion)
  // ==========================================================================
  const RT_PRESETS = Object.freeze({
    stationary_nominal: {
      id: 'stationary_nominal',
      label: 'Stationary Periodic (van Herk Nominal)',
      regime: 'stationary',
      policy: 'van_herk',
      driftMm: 0.0,
      ampMm: 6.0,
      gateMm: 7.5,
      mlcWidthMm: 12.0,
    },
    drift_breakdown: {
      id: 'drift_breakdown',
      label: 'Non-Stationary Baseline Drift Breakdown',
      regime: 'baseline_drift',
      policy: 'van_herk',
      driftMm: 8.5,
      ampMm: 6.0,
      gateMm: 7.5,
      mlcWidthMm: 12.0,
    },
    causal_gate_rescue: {
      id: 'causal_gate_rescue',
      label: 'Cough + Drift: Causal Tracker & Gate Rescue',
      regime: 'cough_transient',
      policy: 'causal_drift',
      driftMm: 7.5,
      ampMm: 6.5,
      gateMm: 6.5,
      mlcWidthMm: 12.0,
    },
  });

  const RT_Z_GRID = (() => {
    const arr = new Float64Array(91); // -45..+45 mm (1 mm step)
    for (let i = 0; i < 91; i++) arr[i] = -45.0 + i;
    return arr;
  })();

  function rtErf(x) {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t = 1.0 / (1.0 + 0.3275911 * ax);
    const y =
      1.0 -
      (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
        Math.exp(-ax * ax);
    return sign * y;
  }

  function simulateRespiratoryTrace(regime, driftMm, ampMm, randn, randU) {
    const nSteps = 120; // 60 s at dt = 0.5 s
    const tArr = new Float64Array(nSteps);
    const xArr = new Float64Array(nSteps);
    const period = 3.8 + 0.7 * (randU() - 0.5);
    const phi = randU() * Math.PI;
    const coughTime = 16.0 + randU() * 26.0;
    const driftSign = 1.0; // Superior/OAR-adjacent or target boundary drift direction
    let rw = 0.0;

    for (let k = 0; k < nSteps; k++) {
      const t = k * 0.5;
      tArr[k] = t;
      const frac = t / 60.0;
      const c = Math.cos((Math.PI * t) / period + phi);
      const asym = Math.pow(c, 4) - 0.375;
      const ampScale = regime === 'amplitude_fatigue' ? Math.exp(-0.48 * frac) : 1.0;
      const wave = ampMm * ampScale * asym * 1.35 + randn() * 0.35;

      let driftTerm = 0.0;
      if (regime === 'baseline_drift') {
        rw += randn() * 0.22;
        driftTerm = driftSign * driftMm * frac + 0.6 * rw;
      } else if (regime === 'amplitude_fatigue') {
        driftTerm = driftSign * 0.65 * driftMm * frac;
      } else if (regime === 'cough_transient') {
        const dtC = t - coughTime;
        const burst = 11.5 * Math.exp(-0.5 * (dtC / 1.1) * (dtC / 1.1));
        const postStep = dtC > 0 ? driftSign * driftMm * 0.85 : 0.0;
        driftTerm = burst + postStep;
      }
      xArr[k] = wave + driftTerm;
    }
    return { tArr, xArr };
  }

  function evaluateCausalTracker(xArr, gateMm) {
    const n = xArr.length;
    const muHat = new Float64Array(n);
    const beamOn = new Uint8Array(n);
    let runMu = xArr[0];
    for (let k = 0; k < n; k++) {
      const xk = xArr[k];
      if (k > 0) {
        // Strictly causal zero-lookahead exponential baseline tracking (only sees x[0..k])
        const err = Math.abs(xk - runMu);
        const alpha = err > gateMm ? 0.015 : 0.085;
        runMu = (1.0 - alpha) * runMu + alpha * xk;
      }
      muHat[k] = runMu;
      beamOn[k] = Math.abs(xk - runMu) <= gateMm ? 1 : 0;
    }
    return { muHat, beamOn };
  }

  function deliverDynamicMLCDose(xArr, policy, vanHerkM, gateMm, mlcWidthMm) {
    const nZ = RT_Z_GRID.length;
    const nSteps = xArr.length;
    const penDenom = Math.SQRT2 * 3.2; // sigma_p = 3.2 mm
    const { muHat, beamOn } =
      policy === 'causal_drift'
        ? evaluateCausalTracker(xArr, gateMm)
        : { muHat: new Float64Array(nSteps), beamOn: new Uint8Array(nSteps).fill(1) };

    const mLeft = policy === 'static_1p5x' ? 1.5 * vanHerkM : vanHerkM;
    const mRight = policy === 'static_1p5x' ? 1.5 * vanHerkM : policy === 'causal_drift' ? 0.72 * vanHerkM : vanHerkM;
    const ptvL = -(15.0 + mLeft);
    const ptvR = 15.0 + mRight;
    const halfA = 0.5 * mlcWidthMm;
    const sweepStart = ptvL - halfA;
    const sweepEnd = ptvR + halfA;

    // Static reference normalization so static zero-motion CTV center receives 100% Rx
    let refCenterDose = 0.0;
    let activeSteps = 0;
    for (let k = 0; k < nSteps; k++) {
      const frac = k / Math.max(nSteps - 1, 1);
      const center = sweepStart + frac * (sweepEnd - sweepStart);
      const flu0 = 0.5 * (rtErf((0.0 - (center - halfA)) / penDenom) - rtErf((0.0 - (center + halfA)) / penDenom));
      refCenterDose += flu0;
      if (beamOn[k]) activeSteps++;
    }
    const normFactor = 100.0 / Math.max((refCenterDose * Math.max(activeSteps, 1)) / nSteps, 1e-6);

    const dose = new Float64Array(nZ);
    const activeIndices = [];
    for (let k = 0; k < nSteps; k++) {
      if (beamOn[k]) activeIndices.push(k);
    }
    if (!activeIndices.length) activeIndices.push(0);

    for (let aIdx = 0; aIdx < activeIndices.length; aIdx++) {
      const k = activeIndices[aIdx];
      const frac = aIdx / Math.max(activeIndices.length - 1, 1);
      const mlcCenter = sweepStart + frac * (sweepEnd - sweepStart);
      const apLeft = mlcCenter - halfA;
      const apRight = mlcCenter + halfA;
      const trackOffset = policy === 'causal_drift' ? 0.88 * muHat[k] : 0.0;
      const motionErr = xArr[k] - trackOffset;

      for (let zi = 0; zi < nZ; zi++) {
        const zShift = RT_Z_GRID[zi] - motionErr;
        const flu = 0.5 * (rtErf((zShift - apLeft) / penDenom) - rtErf((zShift - apRight) / penDenom));
        dose[zi] += flu;
      }
    }

    for (let zi = 0; zi < nZ; zi++) dose[zi] *= normFactor;

    const ctvDoses = [];
    let oarSum = 0.0;
    let oarCnt = 0;
    for (let zi = 0; zi < nZ; zi++) {
      const z = RT_Z_GRID[zi];
      if (Math.abs(z) <= 15.0) ctvDoses.push(dose[zi]);
      if (z >= 21.0 && z <= 36.0) {
        oarSum += dose[zi];
        oarCnt++;
      }
    }
    ctvDoses.sort((a, b) => a - b);
    const d95 = ctvDoses[Math.max(0, Math.floor(0.05 * (ctvDoses.length - 1)))];
    const oarMean = oarSum / Math.max(oarCnt, 1);
    const dutyCyclePct = (100.0 * activeSteps) / nSteps;
    const d95Deficit = Math.max(0.0, 95.0 - d95);
    const regret = 4.0 * d95Deficit + oarMean;

    return {
      dose,
      muHat,
      beamOn,
      d95,
      d95Deficit,
      oarMean,
      dutyCyclePct,
      regret,
    };
  }

  function runRTMotionExperiment(rawParams = {}) {
    const t0Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const regime = ['stationary', 'baseline_drift', 'amplitude_fatigue', 'cough_transient'].includes(rawParams.regime)
      ? rawParams.regime
      : 'baseline_drift';
    const policy = ['van_herk', 'static_1p5x', 'causal_drift'].includes(rawParams.policy)
      ? rawParams.policy
      : 'van_herk';
    const driftMm = clamp(Number(rawParams.driftMm ?? 7.5), 0.0, 12.0);
    const ampMm = clamp(Number(rawParams.ampMm ?? 6.0), 2.0, 12.0);
    const gateMm = clamp(Number(rawParams.gateMm ?? 7.5), 3.0, 12.0);
    const mlcWidthMm = clamp(Number(rawParams.mlcWidthMm ?? 12.0), 8.0, 24.0);
    const coverage = clamp(Number(rawParams.coverage ?? 0.9), 0.5, 0.99);
    const seed = (Number(rawParams.seed) >>> 0) || 20260616;

    const vanHerkM = 2.5 * 1.5 + 0.7 * 2.5; // 5.50 mm nominal margin
    const randU = mulberry32(seed ^ 0x52544d4f);
    const randn = createNormalGenerator(seed ^ 0x4d4c4331);
    const zStar = zQuantileFromCoverage(coverage);

    // Calibrate stationary baseline expectation D95_nom (~98%) and stationary std (~1.7%)
    const statD95 = [];
    for (let s = 0; s < 30; s++) {
      const tr = simulateRespiratoryTrace('stationary', 0.0, ampMm, randn, randU);
      const del = deliverDynamicMLCDose(tr.xArr, policy, vanHerkM, gateMm, mlcWidthMm);
      statD95.push(del.d95);
    }
    const statMeanD95 = statD95.reduce((a, b) => a + b, 0) / statD95.length;
    const statSdD95 = Math.max(
      1.1,
      Math.sqrt(statD95.reduce((a, v) => a + (v - statMeanD95) ** 2, 0) / Math.max(statD95.length - 1, 1))
    );

    const nCal = 60;
    const nTest = 60;
    const calItems = [];
    const testItems = [];

    for (let i = 0; i < nCal + nTest; i++) {
      const tr = simulateRespiratoryTrace(regime, driftMm, ampMm, randn, randU);
      const del = deliverDynamicMLCDose(tr.xArr, policy, vanHerkM, gateMm, mlcWidthMm);
      // Observable early-vs-late mean shift feature for predicting fraction D95
      let sumFirst = 0.0, sumLast = 0.0;
      for (let k = 0; k < 20; k++) sumFirst += tr.xArr[k];
      for (let k = 100; k < 120; k++) sumLast += tr.xArr[k];
      const obsDrift = Math.abs(sumLast / 20.0 - sumFirst / 20.0);
      const row = { tr, del, obsDrift };
      if (i < nCal) calItems.push(row);
      else testItems.push(row);
    }

    // Fit simple linear predictor D95_hat = b0 + b1 * obsDrift on calibration cohort
    let mX = 0.0, mY = 0.0;
    for (let i = 0; i < nCal; i++) {
      mX += calItems[i].obsDrift / nCal;
      mY += calItems[i].del.d95 / nCal;
    }
    let sxx = 0.0, sxy = 0.0;
    for (let i = 0; i < nCal; i++) {
      const dx = calItems[i].obsDrift - mX;
      sxx += dx * dx;
      sxy += dx * (calItems[i].del.d95 - mY);
    }
    const b1 = sxx > 1e-6 ? sxy / sxx : 0.0;
    const b0 = mY - b1 * mX;

    const calAbsRes = [];
    for (let i = 0; i < nCal; i++) {
      const hat = clamp(b0 + b1 * calItems[i].obsDrift, 40.0, 105.0);
      calAbsRes.push(Math.abs(calItems[i].del.d95 - hat));
    }
    const qHat = calibrateSplitConformal(calAbsRes, coverage);

    let sumD95 = 0.0, sumDeficit = 0.0, sumOar = 0.0, sumDuty = 0.0, sumRegret = 0.0;
    let naiveHitCount = 0, confHitCount = 0, sumConfW = 0.0;
    const testResults = [];

    for (let i = 0; i < nTest; i++) {
      const it = testItems[i];
      const trueD95 = it.del.d95;
      const hatD95 = clamp(b0 + b1 * it.obsDrift, 40.0, 105.0);

      // Naive Stationary-Assumption Interval around statMeanD95
      const nLo = clamp(statMeanD95 - zStar * statSdD95, 40.0, 105.0);
      const nHi = clamp(statMeanD95 + zStar * statSdD95, 40.0, 105.0);
      const nHit = trueD95 >= nLo && trueD95 <= nHi;
      if (nHit) naiveHitCount++;

      // Distribution-Free Split-Conformal Interval around observable drift predictor
      const cLo = clamp(hatD95 - qHat, 35.0, 105.0);
      const cHi = clamp(hatD95 + qHat, 35.0, 105.0);
      const cHit = trueD95 >= cLo && trueD95 <= cHi;
      if (cHit) confHitCount++;

      sumD95 += trueD95;
      sumDeficit += it.del.d95Deficit;
      sumOar += it.del.oarMean;
      sumDuty += it.del.dutyCyclePct;
      sumRegret += it.del.regret;
      sumConfW += cHi - cLo;

      testResults.push({
        testIndex: i + 1,
        trueVal: trueD95,
        hat: hatD95,
        d95Deficit: it.del.d95Deficit,
        oarMean: it.del.oarMean,
        dutyCyclePct: it.del.dutyCyclePct,
        naiveLo: nLo,
        naiveHi: nHi,
        naiveHit: nHit,
        confLo: cLo,
        confHi: cHi,
        confHit: cHit,
        xTrace: Array.from(it.tr.xArr),
        muHat: Array.from(it.del.muHat),
        beamOn: Array.from(it.del.beamOn),
        doseProfile: Array.from(it.del.dose),
      });
    }

    // Companion comparison profiles on test realization #0 (van Herk vs Causal Drift-Aware)
    const repTrace = testItems[0].tr.xArr;
    const compVanHerk = deliverDynamicMLCDose(repTrace, 'van_herk', vanHerkM, gateMm, mlcWidthMm);
    const compCausal = deliverDynamicMLCDose(repTrace, 'causal_drift', vanHerkM, gateMm, mlcWidthMm);

    const t1Perf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      modality: 'rt_motion',
      elapsedMs: t1Perf - t0Perf,
      params: {
        regime,
        policy,
        driftMm,
        ampMm,
        gateMm,
        mlcWidthMm,
        vanHerkM,
        coverage,
        seed,
      },
      tGrid: Array.from(testItems[0].tr.tArr),
      zGrid: Array.from(RT_Z_GRID),
      comparison: {
        vanHerkDose: Array.from(compVanHerk.dose),
        causalDose: Array.from(compCausal.dose),
        vanHerkD95: compVanHerk.d95,
        causalD95: compCausal.d95,
        vanHerkOar: compVanHerk.oarMean,
        causalOar: compCausal.oarMean,
      },
      metrics: {
        meanD95Pct: sumD95 / nTest,
        meanDeficitPct: sumDeficit / nTest,
        meanOarPct: sumOar / nTest,
        meanDutyPct: sumDuty / nTest,
        meanRegret: sumRegret / nTest,
        naiveCoveragePct: (100.0 * naiveHitCount) / nTest,
        conformalCoveragePct: (100.0 * confHitCount) / nTest,
        qHat,
        meanConfWidth: sumConfW / nTest,
        vanHerkM,
      },
      testResults,
    };
  }

  return {
    DCE_PRESETS,
    DCE_BOUNDS,
    ANOMALOUS_SCHEDULES,
    ANOMALOUS_PRESETS,
    CPMG_PRESETS,
    CPMG_TE_MS,
    CPMG_T2_GRID,
    CPMG_MYELIN_CUTOFF_MS,
    SPECTRAL_CONFIGS,
    SPECTRAL_PRESETS,
    RT_PRESETS,
    clamp,
    mulberry32,
    parkerBloodAIF,
    buildFineParkerAIF,
    mittagLefflerNeg,
    epgSliceProfile,
    runDCEExperiment,
    runAnomalousExperiment,
    runCPMGExperiment,
    runSpectralCTExperiment,
    runRTMotionExperiment,
  };
});
