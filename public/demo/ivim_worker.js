/* ============================================================================
 * IVIM UQ Explorer v3 — Web Worker & Shared Quantitative MRI Physics Engine
 * Pure vanilla ES6 JavaScript · Zero external dependencies · Zero API calls
 * Runs in Web Worker (with request-ID cancellation) or Main Thread / Node.js
 * ============================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.IVIMEngine = api;

  // Register Web Worker message handler only inside a dedicated WorkerGlobalScope
  const inWorker =
    typeof WorkerGlobalScope !== 'undefined' &&
    typeof self !== 'undefined' &&
    self instanceof WorkerGlobalScope;

  if (inWorker) {
    let latestCohortId = 0;
    let latestPhantomId = 0;
    let latestABId = 0;
    let latestOptId = 0;
    let latestAuditId = 0;

    self.onmessage = function (ev) {
      const msg = ev && ev.data ? ev.data : {};
      const { type, reqId, payload } = msg;
      try {
        if (type === 'cohort') {
          latestCohortId = Math.max(latestCohortId, reqId || 0);
          if ((reqId || 0) < latestCohortId) return;
          const result = api.runCohortExperiment(payload || {});
          if ((reqId || 0) < latestCohortId) return;
          const wallMap = api.computeIdentifiabilityWallMap(payload || {});
          self.postMessage({ type: 'cohortResult', reqId, result, wallMap });
        } else if (type === 'phantom') {
          latestPhantomId = Math.max(latestPhantomId, reqId || 0);
          if ((reqId || 0) < latestPhantomId) return;
          const result = api.runPhantomExperiment(payload || {}, (pct) => {
            if ((reqId || 0) >= latestPhantomId) {
              self.postMessage({ type: 'phantomProgress', reqId, progress: pct });
            }
          });
          if ((reqId || 0) < latestPhantomId) return;
          self.postMessage({ type: 'phantomResult', reqId, result });
        } else if (type === 'abdiff') {
          latestABId = Math.max(latestABId, reqId || 0);
          if ((reqId || 0) < latestABId) return;
          const result = api.runABProtocolComparison(payload || {});
          if ((reqId || 0) < latestABId) return;
          self.postMessage({ type: 'abdiffResult', reqId, result });
        } else if (type === 'optimize') {
          latestOptId = Math.max(latestOptId, reqId || 0);
          if ((reqId || 0) < latestOptId) return;
          const result = api.optimizeBScheduleDOptimal(payload || {});
          if ((reqId || 0) < latestOptId) return;
          self.postMessage({ type: 'optimizeResult', reqId, result });
        } else if (type === 'auditSlice') {
          latestAuditId = Math.max(latestAuditId, reqId || 0);
          if ((reqId || 0) < latestAuditId) return;
          const result = api.auditClinicalSlice(payload || {}, (pct) => {
            if ((reqId || 0) >= latestAuditId) {
              self.postMessage({ type: 'auditProgress', reqId, progress: pct });
            }
          });
          if ((reqId || 0) < latestAuditId) return;
          self.postMessage({ type: 'auditResult', reqId, result });
        }
      } catch (err) {
        self.postMessage({
          type: 'error',
          reqId,
          error: err && err.message ? err.message : String(err),
        });
      }
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // --------------------------------------------------------------------------
  // 1. Physical Constants, Bounds, Tissue Presets, Schedules & Scenarios
  // --------------------------------------------------------------------------
  const T2_P_MS = 150.0; // Microvascular blood / pseudo-diffusion T2 (ms)
  const T2_T_MS = 45.0;  // Parenchymal tissue T2 (ms)
  const TE_MULTI_MS = Object.freeze([50.0, 80.0, 110.0]);

  const BOUNDS = Object.freeze({
    D_MIN: 0.1e-3,
    D_MAX: 4.0e-3,
    RAIL_D_LO: 0.12e-3,
    RAIL_D_HI: 3.98e-3,
    DS_MIN: 3.0e-3,
    DS_MAX: 150.0e-3,
    RAIL_LO: 3.05e-3,
    RAIL_HI: 149.5e-3,
    TERCILE_WIDTH: 30.0e-3, // Physiological D* tercile width (30 x 10^-3 mm^2/s)
    F_MIN: 0.0,
    F_MAX: 0.7,
    RAIL_F_LO: 0.005,
    RAIL_F_HI: 0.695,
  });

  const PARAM_META = Object.freeze({
    Ds: {
      key: 'Ds',
      symbol: 'D*',
      hatSymbol: 'D̂*',
      label: 'Pseudo-Diffusion D*',
      unit: '×10⁻³ mm²/s',
      scale: 1e3,
      min: BOUNDS.DS_MIN,
      max: BOUNDS.DS_MAX,
      plotMin: 0,
      plotMax: 155,
      ticks: [3, 25, 50, 75, 100, 125, 150],
      catTicks: [3, 50, 100, 150],
      decimals: 1,
      epsSqrt: 14.0e-3,
      seCap: 95.0e-3,
      widthWarn: 60.0,
      widthBad: 95.0,
    },
    f: {
      key: 'f',
      symbol: 'f',
      hatSymbol: 'f̂',
      label: 'Perfusion Fraction f',
      unit: 'fraction',
      scale: 1,
      min: BOUNDS.F_MIN,
      max: BOUNDS.F_MAX,
      plotMin: 0,
      plotMax: 0.72,
      ticks: [0.0, 0.15, 0.30, 0.45, 0.60, 0.70],
      catTicks: [0.0, 0.2, 0.4, 0.7],
      decimals: 3,
      epsSqrt: 0.035,
      seCap: 0.35,
      widthWarn: 0.18,
      widthBad: 0.32,
    },
    D: {
      key: 'D',
      symbol: 'D',
      hatSymbol: 'D̂',
      label: 'Tissue Diffusivity D',
      unit: '×10⁻³ mm²/s',
      scale: 1e3,
      min: BOUNDS.D_MIN,
      max: BOUNDS.D_MAX,
      plotMin: 0,
      plotMax: 4.1,
      ticks: [0.1, 1.0, 2.0, 3.0, 4.0],
      catTicks: [0.1, 1.5, 2.8, 4.0],
      decimals: 2,
      epsSqrt: 0.12e-3,
      seCap: 1.5e-3,
      widthWarn: 0.55,
      widthBad: 1.0,
    },
  });

  const TISSUE_PRESETS = Object.freeze({
    healthy_liver: {
      id: 'healthy_liver',
      label: 'Healthy Liver',
      D_e3: 1.10,
      Ds_e3: 45,
      f: 0.20,
      t2t: 45,
      t2p: 150,
    },
    pancreatic_tumor: {
      id: 'pancreatic_tumor',
      label: 'Pancreatic Tumor',
      D_e3: 1.20,
      Ds_e3: 35,
      f: 0.10,
      t2t: 55,
      t2p: 150,
    },
    renal_cortex: {
      id: 'renal_cortex',
      label: 'Renal Cortex',
      D_e3: 1.90,
      Ds_e3: 55,
      f: 0.25,
      t2t: 70,
      t2p: 150,
    },
    prostate_lesion: {
      id: 'prostate_lesion',
      label: 'Prostate Lesion',
      D_e3: 0.85,
      Ds_e3: 25,
      f: 0.12,
      t2t: 65,
      t2p: 150,
    },
    brain_wm: {
      id: 'brain_wm',
      label: 'Brain White Matter',
      D_e3: 0.75,
      Ds_e3: 18,
      f: 0.06,
      t2t: 75,
      t2p: 150,
    },
  });

  const OSIPI_B = Object.freeze([0, 10, 20, 30, 50, 80, 100, 200, 400, 800]);
  const SPARSE_B = Object.freeze([0, 20, 50, 150, 400, 800]);
  const CANDIDATE_OPTIM_B = Object.freeze([
    0, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 400, 600, 800, 1000,
  ]);

  function makeOnes(n) {
    const arr = new Float64Array(n);
    arr.fill(1.0);
    return arr;
  }

  function build2DSchedule(id, label, shortLabel, uniqueB, uniqueTE, t2t, t2p) {
    const b = [];
    const te = [];
    const wp = [];
    const wt = [];
    const teSorted = uniqueTE.slice().sort((a, c) => a - c);
    const bSorted = uniqueB.slice().sort((a, c) => a - c);
    for (let i = 0; i < teSorted.length; i++) {
      const teVal = teSorted[i];
      const wBlood = Math.exp(-teVal / t2p);
      const wTissue = Math.exp(-teVal / t2t);
      for (let j = 0; j < bSorted.length; j++) {
        b.push(bSorted[j]);
        te.push(teVal);
        wp.push(wBlood);
        wt.push(wTissue);
      }
    }
    return {
      id,
      label,
      shortLabel,
      is2D: true,
      t2t,
      t2p,
      b: Object.freeze(b),
      te: Object.freeze(te),
      wp: new Float64Array(wp),
      wt: new Float64Array(wt),
      uniqueB: Object.freeze(bSorted),
      uniqueTE: Object.freeze(teSorted),
      description: `${bSorted.length}-b [${bSorted.join(', ')}] × TE = [${teSorted.join(', ')}] ms (T2,p=${t2p}, T2,t=${t2t} ms)`,
    };
  }

  function build1DSchedule(id, label, shortLabel, bList, singleTeMs) {
    const bSorted = bList.slice().sort((a, c) => a - c);
    const teNote = singleTeMs ? ` · TE = ${singleTeMs} ms` : '';
    return {
      id,
      label,
      shortLabel,
      is2D: false,
      t2t: T2_T_MS,
      t2p: T2_P_MS,
      b: Object.freeze(bSorted),
      te: null,
      wp: makeOnes(bSorted.length),
      wt: makeOnes(bSorted.length),
      uniqueB: Object.freeze(bSorted),
      uniqueTE: singleTeMs ? Object.freeze([singleTeMs]) : null,
      description: `b = [${bSorted.join(', ')}] s/mm²${teNote}`,
    };
  }

  const SCHEDULES = Object.freeze({
    osipi_10b: build1DSchedule(
      'osipi_10b',
      'OSIPI TF2.4 (Abdominal 10-b)',
      'OSIPI 10-b',
      OSIPI_B
    ),
    clinical_sparse_6b: build1DSchedule(
      'clinical_sparse_6b',
      'Clinical Sparse (6-b)',
      'Sparse 6-b',
      SPARSE_B
    ),
    multi_echo_2d: {
      ...build2DSchedule(
        'multi_echo_2d',
        '2D Multi-Echo (b, TE)',
        '2D (b, TE) · 30 pts',
        OSIPI_B,
        TE_MULTI_MS,
        T2_T_MS,
        T2_P_MS
      ),
      description: 'OSIPI 10-b paired across TE = [50, 80, 110] ms (T2,p = 150 ms, T2,t = 45 ms)',
    },
  });

  function parseNumericList(text) {
    const raw = String(text || '').trim();
    if (!raw) return { ok: true, values: [] };
    const tokens = raw.split(/[\s,;]+/).filter(Boolean);
    const values = [];
    for (let i = 0; i < tokens.length; i++) {
      const num = Number(tokens[i]);
      if (!Number.isFinite(num)) {
        return { ok: false, error: `Invalid numeric token: "${tokens[i]}"` };
      }
      values.push(num);
    }
    return { ok: true, values };
  }

  function parseCustomSchedule(bText, teText, t2t = T2_T_MS, t2p = T2_P_MS) {
    const parsedB = parseNumericList(bText);
    if (!parsedB.ok) {
      return { ok: false, error: `b-values: ${parsedB.error}` };
    }
    const bVals = parsedB.values;
    if (bVals.length < 4) {
      return { ok: false, error: 'Enter at least 4 non-negative b-values (e.g., 0, 20, 50, 200, 800).' };
    }
    for (let i = 0; i < bVals.length; i++) {
      if (bVals[i] < 0 || bVals[i] > 5000) {
        return { ok: false, error: 'All b-values must lie within [0, 5000] s/mm².' };
      }
    }
    const distinctB = new Set(bVals.map((v) => Number(v.toFixed(4))));
    if (distinctB.size < 2 || Math.max(...bVals) <= 0) {
      return { ok: false, error: 'Include at least 2 distinct b-values with max(b) > 0.' };
    }
    const bSorted = bVals.slice().sort((a, c) => a - c);

    const parsedTE = parseNumericList(teText);
    if (!parsedTE.ok) {
      return { ok: false, error: `TE values: ${parsedTE.error}` };
    }
    const teVals = parsedTE.values;
    for (let i = 0; i < teVals.length; i++) {
      if (teVals[i] <= 0 || teVals[i] > 500) {
        return { ok: false, error: 'Echo times TE must lie within (0, 500] ms.' };
      }
    }

    const uniqueTE = Array.from(new Set(teVals.map((v) => Math.round(v * 100) / 100))).sort(
      (a, c) => a - c
    );

    if (uniqueTE.length >= 2) {
      return {
        ok: true,
        schedule: build2DSchedule(
          'custom',
          `Custom 2D (${bSorted.length}-b × ${uniqueTE.length}-TE)`,
          `Custom ${bSorted.length * uniqueTE.length} pts`,
          bSorted,
          uniqueTE,
          t2t,
          t2p
        ),
      };
    }

    return {
      ok: true,
      schedule: build1DSchedule(
        'custom',
        `Custom 1D (${bSorted.length}-b)`,
        `Custom ${bSorted.length}-b`,
        bSorted,
        uniqueTE.length === 1 ? uniqueTE[0] : null
      ),
    };
  }

  function resolveSchedule(params = {}, overrideId = null) {
    const id = overrideId || params.scheduleId || 'osipi_10b';
    const t2t = clamp(Number(params.t2t) || T2_T_MS, 15, 250);
    const t2p = clamp(Number(params.t2p) || T2_P_MS, 40, 400);

    if (id === 'custom') {
      const bInput =
        Array.isArray(params.customB) ? params.customB.join(', ') : params.customBText || '0, 10, 20, 30, 50, 80, 100, 200, 400, 800';
      const teInput =
        Array.isArray(params.customTE) ? params.customTE.join(', ') : params.customTEText || '';
      const parsed = parseCustomSchedule(bInput, teInput, t2t, t2p);
      if (parsed.ok) return parsed.schedule;
      return SCHEDULES.osipi_10b;
    }

    if (id === 'multi_echo_2d') {
      if (Math.abs(t2t - T2_T_MS) < 1e-6 && Math.abs(t2p - T2_P_MS) < 1e-6) {
        return SCHEDULES.multi_echo_2d;
      }
      return build2DSchedule(
        'multi_echo_2d',
        '2D Multi-Echo (b, TE)',
        '2D (b, TE) · 30 pts',
        OSIPI_B,
        TE_MULTI_MS,
        t2t,
        t2p
      );
    }

    return SCHEDULES[id] || SCHEDULES.osipi_10b;
  }

  const SCENARIOS = Object.freeze({
    healthy_liver: {
      id: 'healthy_liver',
      label: 'Healthy Liver (Moderate D*)',
      scheduleId: 'osipi_10b',
      tissuePreset: 'healthy_liver',
      snr: 40,
      D_e3: 1.10,
      Ds_e3: 35,
      f: 0.22,
      t2t: 45,
      t2p: 150,
      coverage: 0.90,
      shift: 'none',
      reality: 'biexp',
      estimator: 'nlls',
      conformalMode: 'constant',
      summary:
        'Dense low-b sampling at moderate D* = 35 × 10⁻³ mm²/s keeps NLLS fits interior (0% railing) and Fisher–CRLB well-conditioned.',
    },
    high_dstar_wall: {
      id: 'high_dstar_wall',
      label: 'High-D* Wall (Single-Echo Collapse)',
      scheduleId: 'clinical_sparse_6b',
      tissuePreset: 'healthy_liver',
      snr: 24,
      D_e3: 1.10,
      Ds_e3: 85,
      f: 0.16,
      t2t: 45,
      t2p: 150,
      coverage: 0.90,
      shift: 'none',
      reality: 'biexp',
      estimator: 'nlls',
      conformalMode: 'constant',
      summary:
        'At D* = 85 × 10⁻³ mm²/s, vascular signal decays 82% before b = 20 s/mm²: NLLS pins to bounds and naive CRLB intervals under-cover, while Split-Conformal maintains finite-sample validity.',
    },
    multi_echo_rescue: {
      id: 'multi_echo_rescue',
      label: '2D Multi-Echo Rescue',
      scheduleId: 'multi_echo_2d',
      tissuePreset: 'healthy_liver',
      snr: 24,
      D_e3: 1.10,
      Ds_e3: 85,
      f: 0.16,
      t2t: 45,
      t2p: 150,
      coverage: 0.90,
      shift: 'none',
      reality: 'biexp',
      estimator: 'nlls',
      conformalMode: 'constant',
      summary:
        'Pairing b-values across TE ∈ [50, 80, 110] ms leverages blood-vs-tissue T2 contrast (150 vs. 45 ms), eliminating boundary-railing and cutting CRLB(D*) by 6×.',
    },
    catch_test_shift: {
      id: 'catch_test_shift',
      label: 'Catch Test-Time Shift',
      scheduleId: 'osipi_10b',
      tissuePreset: 'healthy_liver',
      snr: 36,
      D_e3: 1.10,
      Ds_e3: 45,
      f: 0.20,
      t2t: 45,
      t2p: 150,
      coverage: 0.90,
      shift: 'snr_drop',
      reality: 'biexp',
      estimator: 'nlls',
      conformalMode: 'constant',
      summary:
        'Injecting a −40% SNR drop on held-out test voxels breaks exchangeability; the label-free DeploymentValidityMonitor catches the residual shift before intervals silently fail.',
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
  // 3. Forward Models (Bi-Exp, Tri-Exp & Kurtosis Reality) + Rician Noise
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
    return f * schedule.wp[0] + (1.0 - f) * schedule.wt[0];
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

  function forwardRealitySignal(schedule, D, Ds, f, reality = 'biexp') {
    if (!reality || reality === 'biexp') {
      return forwardSignal(schedule, D, Ds, f);
    }
    const bArr = schedule.b;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const n = bArr.length;
    const out = new Float64Array(n);

    if (reality === 'triexp') {
      const fMid = Math.min(0.15, Math.max(0.0, 0.90 - f));
      const fSlow = Math.max(0.0, 1.0 - f - fMid);
      const dMid = 8.0e-3;
      const teArr = schedule.te;
      const t2Mid = 0.5 * ((schedule.t2t || T2_T_MS) + (schedule.t2p || T2_P_MS));
      for (let i = 0; i < n; i++) {
        const b = bArr[i];
        const wMid = schedule.is2D && teArr ? Math.exp(-teArr[i] / t2Mid) : 1.0;
        out[i] =
          f * wp[i] * Math.exp(-b * Ds) +
          fMid * wMid * Math.exp(-b * dMid) +
          fSlow * wt[i] * Math.exp(-b * D);
      }
      return out;
    }

    if (reality === 'kurtosis') {
      const K = 0.8;
      const oneMinusF = 1.0 - f;
      for (let i = 0; i < n; i++) {
        const b = bArr[i];
        const bd = b * D;
        const arg = Math.min(-0.18 * bd, -bd + (1.0 / 6.0) * bd * bd * K);
        out[i] = f * wp[i] * Math.exp(-b * Ds) + oneMinusF * wt[i] * Math.exp(arg);
      }
      return out;
    }

    return forwardSignal(schedule, D, Ds, f);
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

  function detSymmetric3x3(m00, m01, m02, m11, m12, m22) {
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m12 * m02);
    const c02 = m01 * m12 - m11 * m02;
    return m00 * c00 + m01 * c01 + m02 * c02;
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
  // 5. Estimators: Bounded NLLS (LM), Two-Step Segmented, Prior-Regularized MAP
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
    const minTe = is2D && schedule.uniqueTE && schedule.uniqueTE.length ? schedule.uniqueTE[0] : TE_MULTI_MS[0];

    let sumB = 0.0, sumLog = 0.0, count = 0;
    const tailIdx = [];
    for (let i = 0; i < bArr.length; i++) {
      if (bArr[i] >= 150 && (!is2D || Math.abs(teArr[i] - minTe) < 1e-6)) {
        const val = Math.max(y[i] / wt[i], 1e-4);
        tailIdx.push(i);
        sumB += bArr[i];
        sumLog += Math.log(val);
        count++;
      }
    }

    // Fallback for custom small-b schedules lacking >=2 points at b >= 150
    if (count < 2) {
      tailIdx.length = 0;
      sumB = 0.0;
      sumLog = 0.0;
      count = 0;
      const cand = [];
      for (let i = 0; i < bArr.length; i++) {
        if (!is2D || Math.abs(teArr[i] - minTe) < 1e-6) {
          cand.push(i);
        }
      }
      cand.sort((ia, ib) => bArr[ia] - bArr[ib]);
      const start = Math.max(0, Math.floor(cand.length / 2));
      for (let k = start; k < cand.length; k++) {
        const idx = cand[k];
        const val = Math.max(y[idx] / wt[idx], 1e-4);
        tailIdx.push(idx);
        sumB += bArr[idx];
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

  function buildFitResult(D_hat, Ds_hat, f_hat, rss, n) {
    const dof = Math.max(n - 3, 1);
    const sigmaHat = Math.max(Math.sqrt(rss / dof), 1e-4);
    const railedLo = Ds_hat <= BOUNDS.RAIL_LO;
    const railedHi = Ds_hat >= BOUNDS.RAIL_HI;
    const railedDLo = D_hat <= BOUNDS.RAIL_D_LO;
    const railedDHi = D_hat >= BOUNDS.RAIL_D_HI;
    const railedFLo = f_hat <= BOUNDS.RAIL_F_LO;
    const railedFHi = f_hat >= BOUNDS.RAIL_F_HI;

    return {
      D: D_hat,
      Ds: Ds_hat,
      f: f_hat,
      rss,
      sigmaHat,
      railedLo,
      railedHi,
      railed: railedLo || railedHi,
      railedD: railedDLo || railedDHi,
      railedDLo,
      railedDHi,
      railedF: railedFLo || railedFHi,
      railedFLo,
      railedFHi,
    };
  }

  function fitBoundedNLLS(schedule, y, priorWeight = 0.0) {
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
    const priorCenter = 25.0;
    const usePrior = priorWeight > 0.0;
    const sqrtPrior = usePrior ? Math.sqrt(priorWeight) : 0.0;

    let rssData = computeRSS(schedule, y, u0 * 1e-3, u1 * 1e-3, u2);
    let obj = rssData + (usePrior ? priorWeight * Math.pow(Math.log(u1 / priorCenter), 2) : 0.0);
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

      if (usePrior) {
        const rPrior = sqrtPrior * Math.log(u1 / priorCenter);
        const dPrior = sqrtPrior / Math.max(u1, 1.0);
        j11 += dPrior * dPrior;
        g1 += dPrior * rPrior;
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
      const candRssData = computeRSS(schedule, y, cand0 * 1e-3, cand1 * 1e-3, cand2);
      const candObj = candRssData + (usePrior ? priorWeight * Math.pow(Math.log(cand1 / priorCenter), 2) : 0.0);

      if (candObj < obj - 1e-12) {
        const relMove = Math.hypot(cand0 - u0, (cand1 - u1) * 0.02, cand2 - u2);
        u0 = cand0;
        u1 = cand1;
        u2 = cand2;
        rssData = candRssData;
        obj = candObj;
        lambda = Math.max(lambda * 0.35, 1e-7);
        if (relMove < 1e-5) break;
      } else {
        lambda *= 3.5;
        if (lambda > 1e7) break;
      }
    }

    return buildFitResult(u0 * 1e-3, u1 * 1e-3, u2, rssData, n);
  }

  function fitTwoStepSegmented(schedule, y) {
    const bArr = schedule.b;
    const teArr = schedule.te;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const is2D = schedule.is2D;
    const n = bArr.length;
    const minTe = is2D && schedule.uniqueTE && schedule.uniqueTE.length ? schedule.uniqueTE[0] : TE_MULTI_MS[0];

    // Step 1: High-b log-linear fit for (D, f)
    const tailIdx = [];
    for (let i = 0; i < n; i++) {
      if (bArr[i] >= 150 && (!is2D || Math.abs(teArr[i] - minTe) < 1e-6)) {
        tailIdx.push(i);
      }
    }
    if (tailIdx.length < 2) {
      tailIdx.length = 0;
      const cand = [];
      for (let i = 0; i < n; i++) {
        if (!is2D || Math.abs(teArr[i] - minTe) < 1e-6) cand.push(i);
      }
      cand.sort((ia, ib) => bArr[ia] - bArr[ib]);
      const start = Math.max(0, Math.floor(cand.length / 2));
      for (let k = start; k < cand.length; k++) tailIdx.push(cand[k]);
    }

    let dFixed = 1.1e-3;
    let fFixed = 0.18;
    if (tailIdx.length >= 2) {
      let sumB = 0.0, sumLog = 0.0;
      for (let k = 0; k < tailIdx.length; k++) {
        const idx = tailIdx[k];
        sumB += bArr[idx];
        sumLog += Math.log(Math.max(y[idx] / wt[idx], 1e-4));
      }
      const meanB = sumB / tailIdx.length;
      const meanLog = sumLog / tailIdx.length;
      let num = 0.0, den = 0.0;
      for (let k = 0; k < tailIdx.length; k++) {
        const idx = tailIdx[k];
        const db = bArr[idx] - meanB;
        num += db * (Math.log(Math.max(y[idx] / wt[idx], 1e-4)) - meanLog);
        den += db * db;
      }
      const slope = den > 1e-9 ? num / den : -1.1e-3;
      dFixed = clamp(-slope, BOUNDS.D_MIN, BOUNDS.D_MAX);
      const intercept = Math.exp(meanLog - slope * meanB);
      fFixed = clamp(1.0 - intercept, BOUNDS.F_MIN, BOUNDS.F_MAX);
    }

    // Step 2: 1D bounded grid + Gauss-Newton fit for D* with (D, f) fixed
    const lb1 = BOUNDS.DS_MIN * 1e3;
    const ub1 = BOUNDS.DS_MAX * 1e3;
    let bestU1 = 25.0;
    let bestRss = Infinity;
    for (let g = 0; g < DS_GRID_E3.length; g++) {
      const dsCand = DS_GRID_E3[g] * 1e-3;
      const r = computeRSS(schedule, y, dFixed, dsCand, fFixed);
      if (r < bestRss) {
        bestRss = r;
        bestU1 = DS_GRID_E3[g];
      }
    }

    let lambda = 1e-3;
    const oneMinusF = 1.0 - fFixed;
    for (let iter = 0; iter < 16; iter++) {
      const Ds = bestU1 * 1e-3;
      let j11 = 0.0, g1 = 0.0;
      for (let i = 0; i < n; i++) {
        const b = bArr[i];
        const ed = wt[i] * Math.exp(-b * dFixed);
        const eds = wp[i] * Math.exp(-b * Ds);
        const pred = fFixed * eds + oneMinusF * ed;
        const r = pred - y[i];
        const d1 = -fFixed * (b * 1e-3) * eds;
        j11 += d1 * d1;
        g1 += d1 * r;
      }
      if (Math.abs(g1) < 1e-8) break;
      const step = -g1 / (j11 + lambda * Math.max(j11, 1e-8));
      const candU1 = clamp(bestU1 + step, lb1, ub1);
      const candRss = computeRSS(schedule, y, dFixed, candU1 * 1e-3, fFixed);
      if (candRss < bestRss - 1e-12) {
        const moved = Math.abs(candU1 - bestU1);
        bestU1 = candU1;
        bestRss = candRss;
        lambda = Math.max(lambda * 0.35, 1e-7);
        if (moved < 1e-4) break;
      } else {
        lambda *= 3.5;
        if (lambda > 1e7) break;
      }
    }

    return buildFitResult(dFixed, bestU1 * 1e-3, fFixed, bestRss, n);
  }

  function fitVoxel(schedule, y, estimator = 'nlls') {
    if (estimator === 'segmented') {
      return fitTwoStepSegmented(schedule, y);
    }
    if (estimator === 'map') {
      return fitBoundedNLLS(schedule, y, 2.5e-4);
    }
    return fitBoundedNLLS(schedule, y, 0.0);
  }

  // --------------------------------------------------------------------------
  // 6. Test-Time Shift Transformations & Label-Free Shift Monitor
  // --------------------------------------------------------------------------
  function omitLowBFromSchedule(baseSchedule) {
    const bArr = baseSchedule.b;
    const teArr = baseSchedule.te;
    const wp = baseSchedule.wp;
    const wt = baseSchedule.wt;
    const n = bArr.length;

    let keepIdx = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(bArr[i] - 10) > 1e-6 && Math.abs(bArr[i] - 20) > 1e-6) {
        keepIdx.push(i);
      }
    }
    if (keepIdx.length === n) {
      keepIdx = [];
      for (let i = 0; i < n; i++) {
        if (!(bArr[i] > 0 && bArr[i] < 35)) keepIdx.push(i);
      }
    }
    if (keepIdx.length < 4) {
      return baseSchedule;
    }

    const subB = new Array(keepIdx.length);
    const subTe = baseSchedule.is2D && teArr ? new Array(keepIdx.length) : null;
    const subWp = new Float64Array(keepIdx.length);
    const subWt = new Float64Array(keepIdx.length);
    for (let k = 0; k < keepIdx.length; k++) {
      const idx = keepIdx[k];
      subB[k] = bArr[idx];
      if (subTe) subTe[k] = teArr[idx];
      subWp[k] = wp[idx];
      subWt[k] = wt[idx];
    }

    const uniqueB = Array.from(new Set(subB)).sort((a, c) => a - c);
    return {
      ...baseSchedule,
      b: Object.freeze(subB),
      te: subTe ? Object.freeze(subTe) : null,
      wp: subWp,
      wt: subWt,
      uniqueB: Object.freeze(uniqueB),
    };
  }

  function buildTestShiftConfig(baseSchedule, shift, snr, trueD, trueDs, trueF, reality) {
    let testSchedule = baseSchedule;
    let snrTest = snr;
    let trueDTest = trueD;
    let trueDsTest = trueDs;
    let trueFTest = trueF;

    if (shift === 'snr_drop') {
      snrTest = snr * 0.60;
    } else if (shift === 'drop_low_b') {
      testSchedule = omitLowBFromSchedule(baseSchedule);
    } else if (shift === 'perfusion_drift') {
      trueDsTest = clamp(trueDs * 1.35, 3.5e-3, 145.0e-3);
      trueFTest = clamp(trueF * 0.75, 0.02, 0.65);
      if (baseSchedule.is2D && baseSchedule.te) {
        const driftedWt = new Float64Array(baseSchedule.te.length);
        const t2tDrift = (baseSchedule.t2t || T2_T_MS) * 0.85;
        for (let i = 0; i < driftedWt.length; i++) {
          driftedWt[i] = Math.exp(-baseSchedule.te[i] / t2tDrift);
        }
        testSchedule = { ...baseSchedule, wt: driftedWt };
      }
    }

    const sRefTest = referenceSignal(testSchedule, trueFTest);
    const sigmaTest = sRefTest / snrTest;
    const cleanTestCurve = forwardRealitySignal(testSchedule, trueDTest, trueDsTest, trueFTest, reality);

    return {
      testSchedule,
      fitSchedule: shift === 'drop_low_b' ? testSchedule : baseSchedule,
      snrTest,
      sigmaTest,
      trueDTest,
      trueDsTest,
      trueFTest,
      cleanTestCurve,
    };
  }

  function twoSampleKS(arrA, arrB) {
    const a = Array.from(arrA).sort((x, y) => x - y);
    const b = Array.from(arrB).sort((x, y) => x - y);
    const na = a.length;
    const nb = b.length;
    if (!na || !nb) return 0.0;
    let i = 0;
    let j = 0;
    let maxD = 0.0;
    while (i < na && j < nb) {
      if (a[i] <= b[j]) {
        const val = a[i];
        while (i < na && a[i] <= val) i++;
        while (j < nb && b[j] <= val) j++;
      } else {
        const val = b[j];
        while (j < nb && b[j] <= val) j++;
        while (i < na && a[i] <= val) i++;
      }
      const d = Math.abs(i / na - j / nb);
      if (d > maxD) maxD = d;
    }
    return maxD;
  }

  function computeBandResidualTStat(schedule, signalsList, fitsList, bMin, bMax) {
    const bArr = schedule.b;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const bandIdx = [];
    for (let i = 0; i < bArr.length; i++) {
      if (bArr[i] >= bMin && bArr[i] <= bMax) bandIdx.push(i);
    }
    if (!bandIdx.length || !signalsList.length) return 0.0;
    const means = new Float64Array(signalsList.length);
    for (let v = 0; v < signalsList.length; v++) {
      const y = signalsList[v];
      const fit = fitsList[v];
      let sum = 0.0;
      for (let m = 0; m < bandIdx.length; m++) {
        const idx = bandIdx[m];
        const pred = fit.f * wp[idx] * Math.exp(-bArr[idx] * fit.Ds) + (1.0 - fit.f) * wt[idx] * Math.exp(-bArr[idx] * fit.D);
        sum += (y[idx] - pred) / Math.max(fit.sigmaHat, 1e-4);
      }
      means[v] = sum / bandIdx.length;
    }
    let mu = 0.0;
    for (let v = 0; v < means.length; v++) mu += means[v];
    mu /= means.length;
    let vSum = 0.0;
    for (let v = 0; v < means.length; v++) {
      const d = means[v] - mu;
      vSum += d * d;
    }
    const sd = Math.sqrt(vSum / Math.max(means.length - 1, 1));
    return sd > 1e-9 ? Math.abs(mu) / (sd / Math.sqrt(means.length)) : 0.0;
  }

  function computeTailCurvatureTStat(schedule, signalsList, fitsList) {
    const minTe = schedule.is2D && schedule.uniqueTE && schedule.uniqueTE.length ? schedule.uniqueTE[0] : null;
    let maxB = 0;
    for (let i = 0; i < schedule.b.length; i++) {
      if (!schedule.is2D || Math.abs(schedule.te[i] - minTe) < 1e-6) {
        if (schedule.b[i] > maxB) maxB = schedule.b[i];
      }
    }
    const idxMidHigh = [];
    const idxMax = [];
    for (let i = 0; i < schedule.b.length; i++) {
      if (schedule.is2D && Math.abs(schedule.te[i] - minTe) > 1e-6) continue;
      const b = schedule.b[i];
      if (b >= 150 && b < maxB - 50) idxMidHigh.push(i);
      if (b >= maxB - 50) idxMax.push(i);
    }
    if (!idxMidHigh.length || !idxMax.length) return 0.0;

    // Restrict to moderate/high SNR regimes above Rician floor (batch mean sigmaHat <= 0.036)
    let meanSigma = 0.0;
    for (let v = 0; v < fitsList.length; v++) meanSigma += fitsList[v].sigmaHat;
    meanSigma /= Math.max(fitsList.length, 1);
    if (meanSigma > 0.036) return 0.0;

    const vals = [];
    for (let v = 0; v < signalsList.length; v++) {
      const fit = fitsList[v];
      if (fit.railed) continue;
      const y = signalsList[v];
      let sumMax = 0.0;
      for (let m = 0; m < idxMax.length; m++) {
        const idx = idxMax[m];
        const pred = fit.f * schedule.wp[idx] * Math.exp(-schedule.b[idx] * fit.Ds) + (1.0 - fit.f) * schedule.wt[idx] * Math.exp(-schedule.b[idx] * fit.D);
        sumMax += (y[idx] - pred) / Math.max(fit.sigmaHat, 1e-4);
      }
      let sumMid = 0.0;
      for (let m = 0; m < idxMidHigh.length; m++) {
        const idx = idxMidHigh[m];
        const pred = fit.f * schedule.wp[idx] * Math.exp(-schedule.b[idx] * fit.Ds) + (1.0 - fit.f) * schedule.wt[idx] * Math.exp(-schedule.b[idx] * fit.D);
        sumMid += (y[idx] - pred) / Math.max(fit.sigmaHat, 1e-4);
      }
      vals.push(sumMax / idxMax.length - sumMid / idxMidHigh.length);
    }
    if (vals.length < 15) return 0.0;
    let mu = 0.0;
    for (let v = 0; v < vals.length; v++) mu += vals[v];
    mu /= vals.length;
    let vSum = 0.0;
    for (let v = 0; v < vals.length; v++) {
      const d = vals[v] - mu;
      vSum += d * d;
    }
    const sd = Math.sqrt(vSum / Math.max(vals.length - 1, 1));
    return sd > 1e-9 ? Math.abs(mu) / (sd / Math.sqrt(vals.length)) : 0.0;
  }

  function computeShiftMonitor(calCohort, testCohort, calSchedule, testSchedule, calSignals, testSignals, targetCoverage, activeConfCovPct) {
    const nCal = calCohort.length;
    const nTest = testCohort.length;

    const calSigmas = calCohort.map((c) => c.fit.sigmaHat);
    const testSigmas = testCohort.map((c) => c.fit.sigmaHat);
    const ksResidual = twoSampleKS(calSigmas, testSigmas);

    const calShape = calCohort.map((c) => c.fit.f * (1.0 - Math.exp(-30.0 * c.fit.Ds)));
    const testShape = testCohort.map((c) => c.fit.f * (1.0 - Math.exp(-30.0 * c.fit.Ds)));
    const ksShape = twoSampleKS(calShape, testShape);

    const calDs = calCohort.map((c) => c.fit.Ds);
    const testDs = testCohort.map((c) => c.fit.Ds);
    const ksDispersion = twoSampleKS(calDs, testDs);

    let calRail = 0;
    let testRail = 0;
    for (let i = 0; i < nCal; i++) if (calCohort[i].fit.railed) calRail++;
    for (let i = 0; i < nTest; i++) if (testCohort[i].fit.railed) testRail++;
    const calRailRate = calRail / Math.max(nCal, 1);
    const testRailRate = testRail / Math.max(nTest, 1);
    const railDelta = Math.abs(testRailRate - calRailRate);

    const testFits = testCohort.map((c) => c.fit);
    const hasEnoughDofForGof = testSchedule.uniqueB && testSchedule.uniqueB.length >= 8;
    const zGofMid = hasEnoughDofForGof ? computeBandResidualTStat(testSchedule, testSignals, testFits, 35, 250) : 0.0;
    const zCurv = hasEnoughDofForGof ? computeTailCurvatureTStat(testSchedule, testSignals, testFits) : 0.0;
    const zGofTest = Math.max(zGofMid, zCurv);

    // Dropped measurement schedule signature (observable without labels)
    const schedLenShift = calSchedule.b.length !== testSchedule.b.length ? 0.55 : 0.0;

    const ksStat = Math.max(ksResidual, ksShape * 0.92, ksDispersion * 0.85);
    const shiftScore = Math.max(
      ksStat / 0.25,
      (railDelta + 0.5 * ksResidual) / 0.17,
      zGofTest / 2.80,
      schedLenShift / 0.35
    );

    let status = 'NOMINAL';
    let level = 'good';
    if (shiftScore >= 1.32) {
      status = 'SHIFT DETECTED';
      level = 'bad';
    } else if (shiftScore >= 0.96) {
      status = 'CAUTION';
      level = 'warn';
    }

    const coverageDropPct = targetCoverage * 100.0 - activeConfCovPct;
    return {
      status,
      level,
      ksStat,
      ksResidual,
      ksShape,
      ksDispersion,
      railDeltaPct: railDelta * 100.0,
      zGofTest,
      shiftScore,
      coverageDropPct,
    };
  }

  // --------------------------------------------------------------------------
  // 7. Monte Carlo Cohort Experiment & Split/Adaptive Conformal Calibration
  // --------------------------------------------------------------------------
  function buildParamSummary(paramKey, calCohort, testCohort, trueVal, targetCoverage, zVal) {
    const meta = PARAM_META[paramKey];
    const nCal = calCohort.length;
    const nTest = testCohort.length;
    const rankIdx = Math.min(Math.ceil((nCal + 1) * targetCoverage) - 1, nCal - 1);

    const constScores = new Float64Array(nCal);
    const adaptScores = new Float64Array(nCal);
    for (let i = 0; i < nCal; i++) {
      const c = calCohort[i];
      const err = Math.abs(c.fit[paramKey] - trueVal);
      constScores[i] = err;
      const sc = Math.min(Math.hypot(c.seLocal[paramKey], meta.epsSqrt), meta.seCap);
      adaptScores[i] = err / Math.max(sc, 1e-9);
    }
    constScores.sort();
    adaptScores.sort();

    const qConst = constScores[Math.max(0, rankIdx)];
    const qAdapt = adaptScores[Math.max(0, rankIdx)];

    let railedTotal = 0;
    let railedLoTotal = 0;
    let railedHiTotal = 0;
    const allCohort = calCohort.concat(testCohort);
    for (let i = 0; i < allCohort.length; i++) {
      const f = allCohort[i].fit;
      const loFlag = paramKey === 'Ds' ? f.railedLo : paramKey === 'f' ? f.railedFLo : f.railedDLo;
      const hiFlag = paramKey === 'Ds' ? f.railedHi : paramKey === 'f' ? f.railedFHi : f.railedDHi;
      if (loFlag || hiFlag) railedTotal++;
      if (loFlag) railedLoTotal++;
      if (hiFlag) railedHiTotal++;
    }

    let naiveHits = 0;
    let constHits = 0;
    let adaptHits = 0;
    let naiveWSum = 0.0;
    let constWSum = 0.0;
    let adaptWSum = 0.0;

    const testIntervals = new Array(nTest);
    for (let j = 0; j < nTest; j++) {
      const item = testCohort[j];
      const hat = item.fit[paramKey];
      const se = item.seLocal[paramKey];
      const testTrue = item.trueParams[paramKey];

      const naiveHalf = zVal * se;
      const naiveLo = Math.max(meta.min, hat - naiveHalf);
      const naiveHi = Math.min(meta.max, hat + naiveHalf);

      const constLo = Math.max(meta.min, hat - qConst);
      const constHi = Math.min(meta.max, hat + qConst);

      const adaptHalf = qAdapt * Math.min(Math.hypot(se, meta.epsSqrt), meta.seCap);
      const adaptLo = Math.max(meta.min, hat - adaptHalf);
      const adaptHi = Math.min(meta.max, hat + adaptHalf);

      const naiveHit = testTrue >= naiveLo - 1e-12 && testTrue <= naiveHi + 1e-12;
      const constHit = testTrue >= constLo - 1e-12 && testTrue <= constHi + 1e-12;
      const adaptHit = testTrue >= adaptLo - 1e-12 && testTrue <= adaptHi + 1e-12;

      if (naiveHit) naiveHits++;
      if (constHit) constHits++;
      if (adaptHit) adaptHits++;

      naiveWSum += naiveHi - naiveLo;
      constWSum += constHi - constLo;
      adaptWSum += adaptHi - adaptLo;

      testIntervals[j] = {
        hat,
        trueVal: testTrue,
        seLocal: se,
        naiveLo,
        naiveHi,
        naiveHit,
        constLo,
        constHi,
        constHit,
        adaptLo,
        adaptHi,
        adaptHit,
      };
    }

    const nAll = allCohort.length;
    const meanConstW = (constWSum / nTest) * meta.scale;
    const meanAdaptW = (adaptWSum / nTest) * meta.scale;

    return {
      key: paramKey,
      rankOrderStatistic: rankIdx + 1,
      nCal,
      nTest,
      railedCount: railedTotal,
      railedLoCount: railedLoTotal,
      railedHiCount: railedHiTotal,
      railingPct: (100.0 * railedTotal) / nAll,
      railingLoPct: (100.0 * railedLoTotal) / nAll,
      railingHiPct: (100.0 * railedHiTotal) / nAll,
      naiveCoveragePct: (100.0 * naiveHits) / nTest,
      meanNaiveWidthScaled: (naiveWSum / nTest) * meta.scale,
      constant: {
        qHat: qConst,
        qHatScaled: qConst * meta.scale,
        coveragePct: (100.0 * constHits) / nTest,
        meanWidthScaled: meanConstW,
      },
      adaptive: {
        qHat: qAdapt,
        qHatScaled: qAdapt,
        coveragePct: (100.0 * adaptHits) / nTest,
        meanWidthScaled: meanAdaptW,
      },
      efficiencyPct: meanConstW > 1e-9 ? ((meanAdaptW - meanConstW) / meanConstW) * 100.0 : 0.0,
      testIntervals,
    };
  }

  function runCohortExperiment(params = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const schedule = resolveSchedule(params);
    const snr = clamp(Number(params.snr) || 30, 10, 100);
    const trueD = clamp((Number(params.D_e3) || 1.1) * 1e-3, 0.4e-3, 2.5e-3);
    const trueDs = clamp((Number(params.Ds_e3) || 45) * 1e-3, 5.0e-3, 100.0e-3);
    const trueF = clamp(Number(params.f) || 0.20, 0.03, 0.45);
    const targetCoverage = [0.80, 0.90, 0.95].includes(Number(params.coverage))
      ? Number(params.coverage)
      : 0.90;
    const estimator = ['nlls', 'segmented', 'map'].includes(params.estimator)
      ? params.estimator
      : 'nlls';
    const shift = ['none', 'snr_drop', 'drop_low_b', 'perfusion_drift'].includes(params.shift)
      ? params.shift
      : 'none';
    const reality = ['biexp', 'triexp', 'kurtosis'].includes(params.reality)
      ? params.reality
      : 'biexp';
    const conformalMode = params.conformalMode === 'adaptive' ? 'adaptive' : 'constant';
    const activeParam = ['Ds', 'f', 'D'].includes(params.activeParam) ? params.activeParam : 'Ds';
    const seed = (Number(params.seed) >>> 0) || 20260613;

    const nCal = 60;
    const nTest = 60;
    const nTotal = nCal + nTest;
    const zVal = zQuantileForCoverage(targetCoverage);

    const sRef = referenceSignal(schedule, trueF);
    const sigmaTrue = sRef / snr;
    const cleanCurve = forwardRealitySignal(schedule, trueD, trueDs, trueF, reality);
    const trueCRLB = computeFisherCRLB(schedule, trueD, trueDs, trueF, sigmaTrue);

    const shiftCfg = buildTestShiftConfig(schedule, shift, snr, trueD, trueDs, trueF, reality);
    const randn = createNormalGenerator(seed);

    const cohort = new Array(nTotal);
    const calSignals = new Array(nCal);
    const testSignals = new Array(nTest);

    for (let i = 0; i < nTotal; i++) {
      const isTest = i >= nCal;
      const voxClean = isTest ? shiftCfg.cleanTestCurve : cleanCurve;
      const voxSigma = isTest ? shiftCfg.sigmaTest : sigmaTrue;
      const voxFitSchedule = isTest ? shiftCfg.fitSchedule : schedule;
      const yNoisy = addRicianNoise(voxClean, voxSigma, randn);
      const fit = fitVoxel(voxFitSchedule, yNoisy, estimator);

      if (!isTest) calSignals[i] = yNoisy;
      else testSignals[i - nCal] = yNoisy;

      const localCRLB = computeFisherCRLB(voxFitSchedule, fit.D, fit.Ds, fit.f, fit.sigmaHat);
      const seLocal = {
        Ds: Number.isFinite(localCRLB.Ds)
          ? Math.min(localCRLB.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN)
          : BOUNDS.DS_MAX - BOUNDS.DS_MIN,
        f: Number.isFinite(localCRLB.f)
          ? Math.min(localCRLB.f, BOUNDS.F_MAX - BOUNDS.F_MIN)
          : BOUNDS.F_MAX - BOUNDS.F_MIN,
        D: Number.isFinite(localCRLB.D)
          ? Math.min(localCRLB.D, BOUNDS.D_MAX - BOUNDS.D_MIN)
          : BOUNDS.D_MAX - BOUNDS.D_MIN,
      };

      cohort[i] = {
        index: i,
        split: isTest ? 'test' : 'cal',
        yNoisy,
        fit,
        seLocal,
        trueParams: {
          D: isTest ? shiftCfg.trueDTest : trueD,
          Ds: isTest ? shiftCfg.trueDsTest : trueDs,
          f: isTest ? shiftCfg.trueFTest : trueF,
        },
      };
    }

    const calCohort = cohort.slice(0, nCal);
    const testCohort = cohort.slice(nCal);

    const paramSummaries = {
      Ds: buildParamSummary('Ds', calCohort, testCohort, trueDs, targetCoverage, zVal),
      f: buildParamSummary('f', calCohort, testCohort, trueF, targetCoverage, zVal),
      D: buildParamSummary('D', calCohort, testCohort, trueD, targetCoverage, zVal),
    };

    const dsSummary = paramSummaries.Ds;
    const activeSummary = paramSummaries[activeParam];
    const activeConfSummary = conformalMode === 'adaptive' ? activeSummary.adaptive : activeSummary.constant;
    const dsConfSummary = conformalMode === 'adaptive' ? dsSummary.adaptive : dsSummary.constant;

    const shiftMonitor = computeShiftMonitor(
      calCohort,
      testCohort,
      schedule,
      shiftCfg.fitSchedule,
      calSignals,
      testSignals,
      targetCoverage,
      activeConfSummary.coveragePct
    );

    const testResults = new Array(nTest);
    for (let j = 0; j < nTest; j++) {
      const item = testCohort[j];
      const ivDs = dsSummary.testIntervals[j];
      const ivF = paramSummaries.f.testIntervals[j];
      const ivD = paramSummaries.D.testIntervals[j];

      const useAdapt = conformalMode === 'adaptive';
      testResults[j] = {
        testIndex: j + 1,
        DsHat: item.fit.Ds,
        DHat: item.fit.D,
        fHat: item.fit.f,
        sigmaHat: item.fit.sigmaHat,
        railed: item.fit.railed,
        railedLo: item.fit.railedLo,
        railedHi: item.fit.railedHi,
        railedD: item.fit.railedD,
        railedF: item.fit.railedF,
        naiveLo: ivDs.naiveLo,
        naiveHi: ivDs.naiveHi,
        naiveHit: ivDs.naiveHit,
        confLo: useAdapt ? ivDs.adaptLo : ivDs.constLo,
        confHi: useAdapt ? ivDs.adaptHi : ivDs.constHi,
        confHit: useAdapt ? ivDs.adaptHit : ivDs.constHit,
        yNoisy: Array.from(item.yNoisy),
        byParam: {
          Ds: {
            ...ivDs,
            confLo: useAdapt ? ivDs.adaptLo : ivDs.constLo,
            confHi: useAdapt ? ivDs.adaptHi : ivDs.constHi,
            confHit: useAdapt ? ivDs.adaptHit : ivDs.constHit,
          },
          f: {
            ...ivF,
            confLo: useAdapt ? ivF.adaptLo : ivF.constLo,
            confHi: useAdapt ? ivF.adaptHi : ivF.constHi,
            confHit: useAdapt ? ivF.adaptHit : ivF.constHit,
          },
          D: {
            ...ivD,
            confLo: useAdapt ? ivD.adaptLo : ivD.constLo,
            confHi: useAdapt ? ivD.adaptHi : ivD.constHi,
            confHit: useAdapt ? ivD.adaptHit : ivD.constHit,
          },
        },
      };
    }

    let scanRescan = null;
    if (params.rescan) {
      const randn2 = createNormalGenerator(((seed ^ 0x9e3779b9) >>> 0) || 1337);
      const scan2Fits = new Array(nTest);
      for (let j = 0; j < nTest; j++) {
        const y2 = addRicianNoise(shiftCfg.cleanTestCurve, shiftCfg.sigmaTest, randn2);
        scan2Fits[j] = fitVoxel(shiftCfg.fitSchedule, y2, estimator);
      }

      scanRescan = {};
      for (const pKey of ['Ds', 'f', 'D']) {
        const meta = PARAM_META[pKey];
        const sumP = paramSummaries[pKey];
        const confSumP = conformalMode === 'adaptive' ? sumP.adaptive : sumP.constant;
        const pts = new Array(nTest);
        let sumDiff = 0.0;
        let sumSqDiff = 0.0;
        let sumMean = 0.0;
        let sumSqTrueErr = 0.0;
        let sumScan1 = 0.0;
        let sumTrue = 0.0;

        for (let j = 0; j < nTest; j++) {
          const s1 = testCohort[j].fit[pKey] * meta.scale;
          const s2 = scan2Fits[j][pKey] * meta.scale;
          const trV = testCohort[j].trueParams[pKey] * meta.scale;
          const mean = 0.5 * (s1 + s2);
          const diff = s2 - s1;
          sumDiff += diff;
          sumSqDiff += diff * diff;
          sumMean += mean;
          sumSqTrueErr += (s1 - trV) * (s1 - trV);
          sumScan1 += s1;
          sumTrue += trV;

          const railed1 = pKey === 'Ds' ? testCohort[j].fit.railed : pKey === 'f' ? testCohort[j].fit.railedF : testCohort[j].fit.railedD;
          const railed2 = pKey === 'Ds' ? scan2Fits[j].railed : pKey === 'f' ? scan2Fits[j].railedF : scan2Fits[j].railedD;
          pts[j] = {
            testIndex: j + 1,
            scan1: s1,
            scan2: s2,
            mean,
            diff,
            railedEither: railed1 || railed2,
            trueVal: trV,
          };
        }

        const meanDiff = sumDiff / nTest;
        let varDiff = 0.0;
        for (let j = 0; j < nTest; j++) {
          const d = pts[j].diff - meanDiff;
          varDiff += d * d;
        }
        const sdDiff = Math.sqrt(varDiff / Math.max(nTest - 1, 1));
        const repeatabilityCoeff = 1.96 * sdDiff;
        const loaLo = meanDiff - repeatabilityCoeff;
        const loaHi = meanDiff + repeatabilityCoeff;
        const wSD = Math.sqrt(sumSqDiff / (2.0 * nTest));
        const meanOfMeans = sumMean / nTest;
        const wCVPct = (100.0 * wSD) / Math.max(Math.abs(meanOfMeans), 1e-6);
        const trueRMSE = Math.sqrt(sumSqTrueErr / nTest);
        const commonModeBias = (sumScan1 - sumTrue) / nTest;

        scanRescan[pKey] = {
          points: pts,
          meanDiff,
          sdDiff,
          loaLo,
          loaHi,
          repeatabilityCoeff,
          wSD,
          wCVPct,
          meanConformalWidth: confSumP.meanWidthScaled,
          trueRMSE,
          commonModeBias,
        };
      }
    }

    const sampleFit = cohort[0].fit;
    const sampleFitCurve = forwardSignal(schedule, sampleFit.D, sampleFit.Ds, sampleFit.f);
    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

    return {
      schedule,
      testSchedule: shiftCfg.fitSchedule,
      elapsedMs,
      params: {
        scheduleId: schedule.id,
        snr,
        trueD,
        trueDs,
        trueF,
        D_e3: trueD * 1e3,
        Ds_e3: trueDs * 1e3,
        t2t: schedule.t2t || T2_T_MS,
        t2p: schedule.t2p || T2_P_MS,
        coverage: targetCoverage,
        estimator,
        shift,
        reality,
        conformalMode,
        activeParam,
        seed,
      },
      noise: {
        sRef,
        sigmaTrue,
        sigmaTest: shiftCfg.sigmaTest,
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
      cohortFitsF: cohort.map((c) => c.fit.f),
      cohortFitsD: cohort.map((c) => c.fit.D),
      cohortRailedFlags: cohort.map((c) => (c.fit.railedLo ? -1 : c.fit.railedHi ? 1 : 0)),
      cohortRailedFlagsByParam: {
        Ds: cohort.map((c) => (c.fit.railedLo ? -1 : c.fit.railedHi ? 1 : 0)),
        f: cohort.map((c) => (c.fit.railedFLo ? -1 : c.fit.railedFHi ? 1 : 0)),
        D: cohort.map((c) => (c.fit.railedDLo ? -1 : c.fit.railedDHi ? 1 : 0)),
      },
      conformal: {
        nCal,
        nTest,
        mode: conformalMode,
        rankOrderStatistic: dsSummary.rankOrderStatistic,
        qHatDs: dsConfSummary.qHat,
        qHatActive: activeConfSummary.qHat,
      },
      paramSummaries,
      shiftMonitor,
      scanRescan,
      metrics: {
        nTotal,
        railedCount: dsSummary.railedCount,
        railedLoCount: dsSummary.railedLoCount,
        railedHiCount: dsSummary.railedHiCount,
        railingPct: dsSummary.railingPct,
        railingLoPct: dsSummary.railingLoPct,
        railingHiPct: dsSummary.railingHiPct,
        crlbDs_e3: trueCRLB.Ds * 1e3,
        crlbD_e3: trueCRLB.D * 1e3,
        crlbF: trueCRLB.f,
        crlbTercileRatio: trueCRLB.tercileRatio,
        naiveCoveragePct: dsSummary.naiveCoveragePct,
        conformalCoveragePct: dsConfSummary.coveragePct,
        meanNaiveWidth_e3: dsSummary.meanNaiveWidthScaled,
        meanConformalWidth_e3: dsConfSummary.meanWidthScaled,
        adaptiveEfficiencyPct: activeSummary.efficiencyPct,
      },
      testResults,
    };
  }

  // --------------------------------------------------------------------------
  // 8. Panel 4: 2D Identifiability Wall Map (SNR x True D*)
  // --------------------------------------------------------------------------
  function computeIdentifiabilityWallMap(params = {}) {
    const schedule = resolveSchedule(params);
    const trueD = clamp((Number(params.D_e3) || 1.1) * 1e-3, 0.4e-3, 2.5e-3);
    const trueF = clamp(Number(params.f) || 0.20, 0.03, 0.45);
    const sRef = referenceSignal(schedule, trueF);

    const nCols = 56; // SNR: 10 -> 100
    const nRows = 48; // D*: 5 -> 100 (x10^-3)
    const snrMin = 10;
    const snrMax = 100;
    const dsMin = 5;
    const dsMax = 100;

    const relCrlbGrid = new Float32Array(nRows * nCols);
    const contourSnr = new Float32Array(nRows);

    for (let r = 0; r < nRows; r++) {
      const dsE3 = dsMin + (r / (nRows - 1)) * (dsMax - dsMin);
      const dsVal = dsE3 * 1e-3;
      const crlbUnit = computeFisherCRLB(schedule, trueD, dsVal, trueF, sRef);
      const baseCrlb = crlbUnit.Ds;
      contourSnr[r] = Number.isFinite(baseCrlb) ? baseCrlb / (0.50 * dsVal) : Infinity;

      for (let c = 0; c < nCols; c++) {
        const snrVal = snrMin + (c / (nCols - 1)) * (snrMax - snrMin);
        const rel = Number.isFinite(baseCrlb) ? baseCrlb / (snrVal * dsVal) : 10.0;
        relCrlbGrid[r * nCols + c] = Math.min(rel, 10.0);
      }
    }

    return {
      nCols,
      nRows,
      snrMin,
      snrMax,
      dsMin,
      dsMax,
      relCrlbGrid,
      contourSnr,
      threshold: 0.50,
    };
  }

  // --------------------------------------------------------------------------
  // 9. Tab 2: 2D Synthetic Tissue Phantom (40x40 Abdominal Slice)
  // --------------------------------------------------------------------------
  const PHANTOM_SIZE = 40;
  const PHANTOM_REGION_NAMES = Object.freeze([
    'Background Air',
    'Healthy Parenchyma',
    'Hyper-Vascular Tumor Rim',
    'Necrotic Core',
  ]);

  function sampleRegionTruth(regionId, r, c, baseD_e3, baseDs_e3, baseF) {
    const wave = 1.0 + 0.05 * Math.sin(r * 0.24 + c * 0.17) * Math.cos(r * 0.14 - c * 0.22);
    if (regionId === 1) {
      return {
        D: clamp(baseD_e3 * 1e-3 * wave, 0.45e-3, 2.6e-3),
        Ds: clamp(baseDs_e3 * 0.78e-3 * wave, 12.0e-3, 52.0e-3),
        f: clamp(baseF * wave, 0.08, 0.34),
      };
    }
    if (regionId === 2) {
      return {
        D: clamp(baseD_e3 * 0.90e-3 * wave, 0.55e-3, 2.2e-3),
        Ds: clamp(Math.max(baseDs_e3 * 1.75, 84.0) * 1e-3 * wave, 72.0e-3, 122.0e-3),
        f: clamp((baseF + 0.12) * wave, 0.22, 0.46),
      };
    }
    // Region 3: Necrotic Core (high D, very low f -> D* unidentifiable)
    return {
      D: clamp(baseD_e3 * 1.62e-3 * wave, 1.35e-3, 2.75e-3),
      Ds: clamp(22.0e-3 * wave, 12.0e-3, 35.0e-3),
      f: clamp(0.042 * wave, 0.025, 0.065),
    };
  }

  function medianOf(arr) {
    if (!arr || !arr.length) return null;
    const s = arr.slice().sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length & 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
  }

  function smoothSlice2DGaussian(nx, ny, nMeas, rawCube, fgMask, sigmaPx) {
    if (!(sigmaPx > 0)) return { smoothed: rawCube, snrBoost: 1.0 };
    const radius = Math.max(1, Math.ceil(3.0 * sigmaPx));
    const kLen = radius * 2 + 1;
    const k1d = new Float64Array(kLen);
    let kSum = 0.0;
    let kSq = 0.0;
    const inv2s2 = 1.0 / (2.0 * sigmaPx * sigmaPx);
    for (let d = -radius; d <= radius; d++) {
      const w = Math.exp(-d * d * inv2s2);
      k1d[d + radius] = w;
      kSum += w;
      kSq += w * w;
    }

    const nPix = nx * ny;
    const tmpW = new Float32Array(nPix);
    const tmpS = new Float32Array(nPix * nMeas);
    const out = new Float32Array(nPix * nMeas);

    // Horizontal pass
    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        const idx = r * nx + c;
        let wAcc = 0.0;
        const baseOut = idx * nMeas;
        for (let dc = -radius; dc <= radius; dc++) {
          const cc = c + dc;
          if (cc < 0 || cc >= nx) continue;
          const nIdx = r * nx + cc;
          if (!fgMask[nIdx]) continue;
          const kw = k1d[dc + radius];
          wAcc += kw;
          const baseIn = nIdx * nMeas;
          for (let m = 0; m < nMeas; m++) {
            tmpS[baseOut + m] += kw * rawCube[baseIn + m];
          }
        }
        tmpW[idx] = wAcc;
      }
    }

    // Vertical pass
    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        const idx = r * nx + c;
        if (!fgMask[idx]) continue;
        let wAcc = 0.0;
        const baseOut = idx * nMeas;
        for (let dr = -radius; dr <= radius; dr++) {
          const rr = r + dr;
          if (rr < 0 || rr >= ny) continue;
          const nIdx = rr * nx + c;
          const kw = k1d[dr + radius];
          wAcc += kw * tmpW[nIdx];
          const baseIn = nIdx * nMeas;
          for (let m = 0; m < nMeas; m++) {
            out[baseOut + m] += kw * tmpS[baseIn + m];
          }
        }
        const invW = wAcc > 1e-12 ? 1.0 / wAcc : 0.0;
        for (let m = 0; m < nMeas; m++) {
          out[baseOut + m] *= invW;
        }
      }
    }

    const snrBoost = clamp((kSum * kSum) / Math.max(kSq, 1e-9), 1.0, 4.5);
    return { smoothed: out, snrBoost };
  }

  function runPhantomExperiment(params = {}, onProgress = null) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const schedule = resolveSchedule(params);
    const snr = clamp(Number(params.snr) || 30, 10, 100);
    const baseD_e3 = clamp(Number(params.D_e3) || 1.1, 0.4, 2.5);
    const baseDs_e3 = clamp(Number(params.Ds_e3) || 45, 5, 100);
    const baseF = clamp(Number(params.f) || 0.20, 0.03, 0.45);
    const targetCoverage = [0.80, 0.90, 0.95].includes(Number(params.coverage))
      ? Number(params.coverage)
      : 0.90;
    const estimator = ['nlls', 'segmented', 'map'].includes(params.estimator) ? params.estimator : 'nlls';
    const shift = ['none', 'snr_drop', 'drop_low_b', 'perfusion_drift'].includes(params.shift)
      ? params.shift
      : 'none';
    const reality = ['biexp', 'triexp', 'kurtosis'].includes(params.reality) ? params.reality : 'biexp';
    const conformalMode = params.conformalMode === 'adaptive' ? 'adaptive' : 'constant';
    const smoothSigmaPx = clamp(Number(params.smoothSigmaPx) || 0.0, 0.0, 2.0);
    const wholeRoiAverage = Boolean(params.wholeRoiAverage);
    const seed = ((Number(params.seed) >>> 0) || 20260613) + 911;
    const zVal = zQuantileForCoverage(targetCoverage);

    const N = PHANTOM_SIZE;
    const nPixels = N * N;
    const regionMask = new Uint8Array(nPixels);
    const trueD = new Float32Array(nPixels);
    const trueDs = new Float32Array(nPixels);
    const trueF = new Float32Array(nPixels);
    const fgPixels = [];
    const fgIndexByPixel = new Int16Array(nPixels);
    fgIndexByPixel.fill(-1);

    for (let r = 0; r < N; r++) {
      const y = (r - 19.5) / 16.0;
      for (let c = 0; c < N; c++) {
        const x = (c - 19.5) / 17.5;
        const idx = r * N + c;
        const organVal = x * x + (y * y) / 0.88 + 0.16 * Math.sin(2.1 * x) * y;
        if (organVal > 0.96) {
          regionMask[idx] = 0;
          continue;
        }
        const distTumor = Math.hypot((x - 0.18) / 0.54, (y + 0.05) / 0.50);
        let reg = 1;
        if (distTumor <= 0.48) reg = 3;
        else if (distTumor <= 0.94) reg = 2;

        regionMask[idx] = reg;
        const truth = sampleRegionTruth(reg, r, c, baseD_e3, baseDs_e3, baseF);
        trueD[idx] = truth.D;
        trueDs[idx] = truth.Ds;
        trueF[idx] = truth.f;
        fgIndexByPixel[idx] = fgPixels.length;
        fgPixels.push(idx);
      }
    }

    const randn = createNormalGenerator(seed);
    const testSchedule = shift === 'drop_low_b' ? omitLowBFromSchedule(schedule) : schedule;
    const nMeasTest = testSchedule.b.length;
    const nFg = fgPixels.length;
    const rawCube = new Float32Array(nPixels * nMeasTest);
    const truthTestD = new Float32Array(nPixels);
    const truthTestDs = new Float32Array(nPixels);
    const truthTestF = new Float32Array(nPixels);

    let forwardSched = testSchedule;
    if (shift === 'perfusion_drift' && schedule.is2D && schedule.te) {
      const driftedWt = new Float64Array(schedule.te.length);
      const t2tDrift = (schedule.t2t || T2_T_MS) * 0.85;
      for (let m = 0; m < driftedWt.length; m++) {
        driftedWt[m] = Math.exp(-schedule.te[m] / t2tDrift);
      }
      forwardSched = { ...schedule, wt: driftedWt };
    }

    // Generate raw noisy 2D slice signals first (for Tier 2 pre-fit curation)
    for (let k = 0; k < nFg; k++) {
      const idx = fgPixels[k];
      let vD = trueD[idx];
      let vDs = trueDs[idx];
      let vF = trueF[idx];
      let vSnr = snr;
      if (shift === 'snr_drop') vSnr = snr * 0.60;
      if (shift === 'perfusion_drift') {
        vDs = clamp(vDs * 1.35, 3.5e-3, 145e-3);
        vF = clamp(vF * 0.75, 0.02, 0.65);
      }
      truthTestD[idx] = vD;
      truthTestDs[idx] = vDs;
      truthTestF[idx] = vF;

      const clean = forwardRealitySignal(forwardSched, vD, vDs, vF, reality);
      const sigma = referenceSignal(forwardSched, vF) / vSnr;
      const yNoisy = addRicianNoise(clean, sigma, randn);
      const baseOff = idx * nMeasTest;
      for (let m = 0; m < nMeasTest; m++) {
        rawCube[baseOff + m] = yNoisy[m];
      }
    }

    // Tier 2 Pre-Fit Spatial Denoising: Whole-ROI Averaging OR 2D Normalized Gaussian
    let fitCube = rawCube;
    let calSnrBoost = 1.0;
    if (wholeRoiAverage) {
      fitCube = new Float32Array(nPixels * nMeasTest);
      const roiSums = {
        1: new Float64Array(nMeasTest),
        2: new Float64Array(nMeasTest),
        3: new Float64Array(nMeasTest),
      };
      const roiCounts = { 1: 0, 2: 0, 3: 0 };
      for (let k = 0; k < nFg; k++) {
        const idx = fgPixels[k];
        const reg = regionMask[idx];
        roiCounts[reg]++;
        const baseOff = idx * nMeasTest;
        for (let m = 0; m < nMeasTest; m++) {
          roiSums[reg][m] += rawCube[baseOff + m];
        }
      }
      for (let k = 0; k < nFg; k++) {
        const idx = fgPixels[k];
        const reg = regionMask[idx];
        const invC = 1.0 / Math.max(roiCounts[reg], 1);
        const baseOff = idx * nMeasTest;
        for (let m = 0; m < nMeasTest; m++) {
          fitCube[baseOff + m] = roiSums[reg][m] * invC;
        }
      }
      calSnrBoost = 4.5;
    } else if (smoothSigmaPx > 0.0) {
      const smRes = smoothSlice2DGaussian(N, N, nMeasTest, rawCube, regionMask, smoothSigmaPx);
      fitCube = smRes.smoothed;
      calSnrBoost = smRes.snrBoost;
    }

    // Held-out calibration cohort matching pre-fit SNR regime
    const nCal = 150;
    const calRows = new Array(nCal);
    const randCal = mulberry32(seed + 17);
    const randnCal = createNormalGenerator(seed + 53);
    for (let i = 0; i < nCal; i++) {
      const pix = fgPixels[Math.floor(randCal() * fgPixels.length)];
      const tr = { D: trueD[pix], Ds: trueDs[pix], f: trueF[pix] };
      const clean = forwardRealitySignal(schedule, tr.D, tr.Ds, tr.f, reality);
      const sigma = referenceSignal(schedule, tr.f) / (snr * calSnrBoost);
      const yNoisy = addRicianNoise(clean, sigma, randnCal);
      const fit = fitVoxel(schedule, yNoisy, estimator);
      const lc = computeFisherCRLB(schedule, fit.D, fit.Ds, fit.f, fit.sigmaHat);
      calRows[i] = {
        tr,
        fit,
        seLocal: {
          Ds: Number.isFinite(lc.Ds) ? Math.min(lc.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN) : BOUNDS.DS_MAX - BOUNDS.DS_MIN,
          f: Number.isFinite(lc.f) ? Math.min(lc.f, BOUNDS.F_MAX - BOUNDS.F_MIN) : BOUNDS.F_MAX - BOUNDS.F_MIN,
          D: Number.isFinite(lc.D) ? Math.min(lc.D, BOUNDS.D_MAX - BOUNDS.D_MIN) : BOUNDS.D_MAX - BOUNDS.D_MIN,
        },
      };
    }

    const rankIdx = Math.min(Math.ceil((nCal + 1) * targetCoverage) - 1, nCal - 1);
    const qCal = { constant: {}, adaptive: {} };
    for (const pKey of ['Ds', 'f', 'D']) {
      const meta = PARAM_META[pKey];
      const scConst = new Float64Array(nCal);
      const scAdapt = new Float64Array(nCal);
      for (let i = 0; i < nCal; i++) {
        const err = Math.abs(calRows[i].fit[pKey] - calRows[i].tr[pKey]);
        scConst[i] = err;
        const scale = Math.min(Math.hypot(calRows[i].seLocal[pKey], meta.epsSqrt), meta.seCap);
        scAdapt[i] = err / Math.max(scale, 1e-9);
      }
      scConst.sort();
      scAdapt.sort();
      qCal.constant[pKey] = scConst[Math.max(0, rankIdx)];
      qCal.adaptive[pKey] = scAdapt[Math.max(0, rankIdx)];
    }

    const noisySignals = new Float32Array(nFg * nMeasTest);
    const fitMaps = {
      Ds: new Float32Array(nPixels),
      f: new Float32Array(nPixels),
      D: new Float32Array(nPixels),
    };
    const railedMaps = {
      Ds: new Int8Array(nPixels),
      f: new Int8Array(nPixels),
      D: new Int8Array(nPixels),
    };
    const widthMaps = {
      Ds: new Float32Array(nPixels),
      f: new Float32Array(nPixels),
      D: new Float32Array(nPixels),
    };
    const hitMaps = {
      Ds: new Uint8Array(nPixels),
      f: new Uint8Array(nPixels),
      D: new Uint8Array(nPixels),
    };
    const confLoMaps = {
      Ds: new Float32Array(nPixels),
      f: new Float32Array(nPixels),
      D: new Float32Array(nPixels),
    };
    const confHiMaps = {
      Ds: new Float32Array(nPixels),
      f: new Float32Array(nPixels),
      D: new Float32Array(nPixels),
    };
    const naiveLoMaps = {
      Ds: new Float32Array(nPixels),
      f: new Float32Array(nPixels),
      D: new Float32Array(nPixels),
    };
    const naiveHiMaps = {
      Ds: new Float32Array(nPixels),
      f: new Float32Array(nPixels),
      D: new Float32Array(nPixels),
    };

    const regStats = {
      1: { count: 0, railedDs: 0, hits: { Ds: 0, f: 0, D: 0 }, trueDs: [], fitDsAll: [], fitDsInt: [], fitD: [], fitF: [] },
      2: { count: 0, railedDs: 0, hits: { Ds: 0, f: 0, D: 0 }, trueDs: [], fitDsAll: [], fitDsInt: [], fitD: [], fitF: [] },
      3: { count: 0, railedDs: 0, hits: { Ds: 0, f: 0, D: 0 }, trueDs: [], fitDsAll: [], fitDsInt: [], fitD: [], fitF: [] },
    };
    const overallHits = { Ds: 0, f: 0, D: 0 };
    let totalRailedDs = 0;

    const progQuarter = Math.max(1, Math.floor(nFg / 4));
    const yBuf = new Float64Array(nMeasTest);
    for (let k = 0; k < nFg; k++) {
      const idx = fgPixels[k];
      const reg = regionMask[idx];
      const baseOff = idx * nMeasTest;
      for (let m = 0; m < nMeasTest; m++) {
        const val = fitCube[baseOff + m];
        yBuf[m] = val;
        noisySignals[k * nMeasTest + m] = val;
      }

      const fit = fitVoxel(testSchedule, yBuf, estimator);
      const lc = computeFisherCRLB(testSchedule, fit.D, fit.Ds, fit.f, fit.sigmaHat);
      const seLocal = {
        Ds: Number.isFinite(lc.Ds) ? Math.min(lc.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN) : BOUNDS.DS_MAX - BOUNDS.DS_MIN,
        f: Number.isFinite(lc.f) ? Math.min(lc.f, BOUNDS.F_MAX - BOUNDS.F_MIN) : BOUNDS.F_MAX - BOUNDS.F_MIN,
        D: Number.isFinite(lc.D) ? Math.min(lc.D, BOUNDS.D_MAX - BOUNDS.D_MIN) : BOUNDS.D_MAX - BOUNDS.D_MIN,
      };

      fitMaps.Ds[idx] = fit.Ds;
      fitMaps.f[idx] = fit.f;
      fitMaps.D[idx] = fit.D;

      railedMaps.Ds[idx] = fit.railedLo ? -1 : fit.railedHi ? 1 : 0;
      railedMaps.f[idx] = fit.railedFLo ? -1 : fit.railedFHi ? 1 : 0;
      railedMaps.D[idx] = fit.railedDLo ? -1 : fit.railedDHi ? 1 : 0;

      const vD = truthTestD[idx];
      const vDs = truthTestDs[idx];
      const vF = truthTestF[idx];

      regStats[reg].count++;
      regStats[reg].trueDs.push(vDs * 1e3);
      regStats[reg].fitDsAll.push(fit.Ds * 1e3);
      regStats[reg].fitD.push(fit.D * 1e3);
      regStats[reg].fitF.push(fit.f);
      if (fit.railed) {
        totalRailedDs++;
        regStats[reg].railedDs++;
      } else {
        regStats[reg].fitDsInt.push(fit.Ds * 1e3);
      }

      const truthArr = { Ds: vDs, f: vF, D: vD };
      for (const pKey of ['Ds', 'f', 'D']) {
        const meta = PARAM_META[pKey];
        const hat = fit[pKey];
        const se = seLocal[pKey];
        const nHalf = zVal * se;
        naiveLoMaps[pKey][idx] = Math.max(meta.min, hat - nHalf);
        naiveHiMaps[pKey][idx] = Math.min(meta.max, hat + nHalf);

        const cHalf =
          conformalMode === 'adaptive'
            ? qCal.adaptive[pKey] * Math.min(Math.hypot(se, meta.epsSqrt), meta.seCap)
            : qCal.constant[pKey];
        const cLo = Math.max(meta.min, hat - cHalf);
        const cHi = Math.min(meta.max, hat + cHalf);
        confLoMaps[pKey][idx] = cLo;
        confHiMaps[pKey][idx] = cHi;
        widthMaps[pKey][idx] = (cHi - cLo) * meta.scale;

        const hit = truthArr[pKey] >= cLo - 1e-12 && truthArr[pKey] <= cHi + 1e-12 ? 1 : 0;
        hitMaps[pKey][idx] = hit;
        if (hit) {
          overallHits[pKey]++;
          regStats[reg].hits[pKey]++;
        }
      }

      if (onProgress && (k + 1) % progQuarter === 0) {
        onProgress(Math.min(99, Math.round(((k + 1) / nFg) * 100)));
      }
    }

    const tier1Table = [1, 2, 3].map((regId) => {
      const st = regStats[regId];
      const railPct = (100.0 * st.railedDs) / Math.max(st.count, 1);
      const trueMed = medianOf(st.trueDs) || 0;
      const unmaskedMed = medianOf(st.fitDsAll) || 0;
      const maskedMed = medianOf(st.fitDsInt);
      return {
        regionId: regId,
        label: PHANTOM_REGION_NAMES[regId],
        totalCount: st.count,
        interiorCount: st.fitDsInt.length,
        railingDsPct: railPct,
        trueMedianDs_e3: trueMed,
        unmaskedMedianDs_e3: unmaskedMed,
        unmaskedBias_e3: unmaskedMed - trueMed,
        tier1MedianDs_e3: maskedMed,
        tier1Bias_e3: maskedMed !== null ? maskedMed - trueMed : null,
        fallbackMedianD_e3: medianOf(st.fitD) || 0,
        fallbackMedianF: medianOf(st.fitF) || 0,
      };
    });

    const overallRailingPct = (100.0 * totalRailedDs) / Math.max(nFg, 1);
    const maxRegionRailingPct = Math.max(...tier1Table.map((r) => r.railingDsPct));
    const tier2Triggered = overallRailingPct > 30.0 || maxRegionRailingPct > 30.0;
    const tier3Triggered = overallRailingPct > 50.0 || maxRegionRailingPct > 50.0;

    if (onProgress) onProgress(100);
    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

    return {
      size: N,
      nFg,
      elapsedMs,
      schedule,
      testSchedule,
      reality,
      estimator,
      conformalMode,
      shift,
      smoothSigmaPx,
      wholeRoiAverage,
      coverage: targetCoverage,
      regionMask,
      fgIndexByPixel,
      noisySignals,
      nMeasTest,
      trueMaps: { Ds: trueDs, f: trueF, D: trueD },
      fitMaps,
      railedMaps,
      widthMaps,
      hitMaps,
      confLoMaps,
      confHiMaps,
      naiveLoMaps,
      naiveHiMaps,
      summary: {
        railingDsPct: overallRailingPct,
        maxRegionRailingPct,
        tier2Triggered,
        tier3Triggered,
        tier1Table,
        coveragePct: {
          Ds: (100.0 * overallHits.Ds) / Math.max(nFg, 1),
          f: (100.0 * overallHits.f) / Math.max(nFg, 1),
          D: (100.0 * overallHits.D) / Math.max(nFg, 1),
        },
        regions: {
          parenchyma: {
            label: PHANTOM_REGION_NAMES[1],
            count: regStats[1].count,
            railingDsPct: tier1Table[0].railingDsPct,
            coverageDsPct: (100.0 * regStats[1].hits.Ds) / Math.max(regStats[1].count, 1),
          },
          rim: {
            label: PHANTOM_REGION_NAMES[2],
            count: regStats[2].count,
            railingDsPct: tier1Table[1].railingDsPct,
            coverageDsPct: (100.0 * regStats[2].hits.Ds) / Math.max(regStats[2].count, 1),
          },
          core: {
            label: PHANTOM_REGION_NAMES[3],
            count: regStats[3].count,
            railingDsPct: tier1Table[2].railingDsPct,
            coverageDsPct: (100.0 * regStats[3].hits.Ds) / Math.max(regStats[3].count, 1),
          },
        },
      },
    };
  }

  function computeAbstentionMetrics(phantom, paramKey, cutoffScaled) {
    if (!phantom) return null;
    const meta = PARAM_META[paramKey] || PARAM_META.Ds;
    const nPix = phantom.regionMask.length;
    const clsMap = new Uint8Array(nPix); // 0=air, 1=confident_neg, 2=abstain, 3=confident_pos
    let nFg = 0;
    let nAbstain = 0;
    let nNonAbstain = 0;
    let naiveErrors = 0;
    let nonAbstainErrors = 0;

    const trueArr = phantom.trueMaps[paramKey];
    const fitArr = phantom.fitMaps[paramKey];
    const loArr = phantom.confLoMaps[paramKey];
    const hiArr = phantom.confHiMaps[paramKey];

    for (let i = 0; i < nPix; i++) {
      if (phantom.regionMask[i] === 0) continue;
      nFg++;
      const tPos = trueArr[i] * meta.scale > cutoffScaled;
      const fPos = fitArr[i] * meta.scale > cutoffScaled;
      if (fPos !== tPos) naiveErrors++;

      const lo = loArr[i] * meta.scale;
      const hi = hiArr[i] * meta.scale;
      if (lo > cutoffScaled) {
        clsMap[i] = 3; // Confident positive
        nNonAbstain++;
        if (!tPos) nonAbstainErrors++;
      } else if (hi < cutoffScaled) {
        clsMap[i] = 1; // Confident negative
        nNonAbstain++;
        if (tPos) nonAbstainErrors++;
      } else {
        clsMap[i] = 2; // Abstain / Flag for Review
        nAbstain++;
      }
    }

    return {
      clsMap,
      nFg,
      nAbstain,
      nNonAbstain,
      abstentionRatePct: (100.0 * nAbstain) / Math.max(nFg, 1),
      naiveErrorRatePct: (100.0 * naiveErrors) / Math.max(nFg, 1),
      nonAbstainedErrorRatePct: nNonAbstain > 0 ? (100.0 * nonAbstainErrors) / nNonAbstain : 0.0,
    };
  }

  function auditClinicalSlice(payload = {}, onProgress = null) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const nx = Math.max(1, payload.nx | 0);
    const ny = Math.max(1, payload.ny | 0);
    const nPix = nx * ny;
    const bValues = Array.isArray(payload.bValues) ? payload.bValues.map(Number) : Array.from(OSIPI_B);
    const nb = bValues.length;
    const sliceSignals = payload.sliceSignals; // Float32Array length nPix * nb
    const estimator = ['nlls', 'segmented', 'map'].includes(payload.estimator) ? payload.estimator : 'nlls';
    const smoothSigmaPx = clamp(Number(payload.smoothSigmaPx) || 0, 0, 2.0);
    const autoMask = payload.autoMask !== false;

    if (!sliceSignals || sliceSignals.length < nPix * nb) {
      throw new Error('Slice signal payload length does not match dimensions and b-values.');
    }

    const schedule = build1DSchedule('clinical_audit', 'Clinical Audit Slice', 'Audit', bValues);
    const minBIdx = bValues.indexOf(Math.min(...bValues));

    // Determine foreground mask via percentile / noise-floor threshold if not provided
    const fgMask = new Uint8Array(nPix);
    if (payload.fgMask && payload.fgMask.length === nPix) {
      fgMask.set(payload.fgMask);
    } else if (!autoMask) {
      for (let i = 0; i < nPix; i++) {
        if (sliceSignals[i * nb + minBIdx] > 0) fgMask[i] = 1;
      }
    } else {
      const s0Vals = new Float32Array(nPix);
      let sMax = 0;
      for (let i = 0; i < nPix; i++) {
        const v = Math.max(0, sliceSignals[i * nb + minBIdx]);
        s0Vals[i] = v;
        if (v > sMax) sMax = v;
      }
      const sorted = Array.from(s0Vals).sort((a, b) => a - b);
      const p15 = sorted[Math.floor(0.15 * (sorted.length - 1))] || 0;
      const thresh = Math.max(sMax * 0.10, p15 * 2.1, 1e-6);
      for (let i = 0; i < nPix; i++) {
        if (s0Vals[i] >= thresh) fgMask[i] = 1;
      }
    }

    const roi = payload.roiBox || { x0: 0, y0: 0, x1: nx - 1, y1: ny - 1 };
    const x0 = clamp(roi.x0 | 0, 0, nx - 1);
    const x1 = clamp(roi.x1 | 0, x0, nx - 1);
    const y0 = clamp(roi.y0 | 0, 0, ny - 1);
    const y1 = clamp(roi.y1 | 0, y0, ny - 1);

    const workSignals =
      smoothSigmaPx > 0
        ? smoothSlice2DGaussian(nx, ny, nb, sliceSignals, fgMask, smoothSigmaPx).smoothed
        : sliceSignals;

    const auditedMask = new Uint8Array(nPix);
    const s0Map = new Float32Array(nPix);
    const dMap = new Float32Array(nPix);
    const fMap = new Float32Array(nPix);
    const dsMap = new Float32Array(nPix);
    const railedMap = new Int8Array(nPix);
    const sigmaHatMap = new Float32Array(nPix);

    const targets = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * nx + x;
        if (fgMask[idx]) targets.push(idx);
      }
    }

    const nAudited = targets.length;
    const normSignals = new Float32Array(nAudited * nb);
    const normIndexByPixel = new Int32Array(nPix);
    normIndexByPixel.fill(-1);

    const yBuf = new Float64Array(nb);
    const progStep = Math.max(1, Math.floor(nAudited / 5));
    let railedCount = 0;
    const dAll = [];
    const fAll = [];
    const dsAll = [];
    const dsInt = [];

    for (let k = 0; k < nAudited; k++) {
      const idx = targets[k];
      const baseOff = idx * nb;
      const s0 = Math.max(workSignals[baseOff + minBIdx], 1e-6);
      s0Map[idx] = s0;
      auditedMask[idx] = 1;
      normIndexByPixel[idx] = k;

      for (let b = 0; b < nb; b++) {
        const nv = workSignals[baseOff + b] / s0;
        yBuf[b] = nv;
        normSignals[k * nb + b] = nv;
      }

      const fit = fitVoxel(schedule, yBuf, estimator);
      dMap[idx] = fit.D;
      fMap[idx] = fit.f;
      dsMap[idx] = fit.Ds;
      railedMap[idx] = fit.railedLo ? -1 : fit.railedHi ? 1 : 0;
      sigmaHatMap[idx] = fit.sigmaHat;

      dAll.push(fit.D * 1e3);
      fAll.push(fit.f);
      dsAll.push(fit.Ds * 1e3);
      if (fit.railed) railedCount++;
      else dsInt.push(fit.Ds * 1e3);

      if (onProgress && (k + 1) % progStep === 0) {
        onProgress(Math.min(99, Math.round(((k + 1) / nAudited) * 100)));
      }
    }

    if (onProgress) onProgress(100);
    const railingPct = nAudited > 0 ? (100.0 * railedCount) / nAudited : 0.0;
    const tierLevel = railingPct > 50.0 ? 3 : railingPct > 30.0 ? 2 : 1;
    const tierLabel =
      tierLevel === 3
        ? 'TIER 3 GATE (>50% Railing — Suppressing Voxel D*)'
        : tierLevel === 2
        ? 'TIER 2 ADVISORY (>30% Railing — Apply Pre-Fit Denoising)'
        : 'TIER 1 NOMINAL (Automated Railing Masking Sufficient)';

    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

    return {
      nx,
      ny,
      bValues,
      schedule,
      estimator,
      smoothSigmaPx,
      roiBox: { x0, y0, x1, y1 },
      elapsedMs,
      auditedMask,
      fgMask,
      s0Map,
      dMap,
      fMap,
      dsMap,
      railedMap,
      sigmaHatMap,
      normSignals,
      normIndexByPixel,
      summary: {
        nAudited,
        railedCount,
        railingPct,
        tierLevel,
        tierLabel,
        unmaskedMedians: {
          D_e3: medianOf(dAll) || 0,
          Ds_e3: medianOf(dsAll) || 0,
          f: medianOf(fAll) || 0,
        },
        tier1Medians: {
          D_e3: medianOf(dAll) || 0,
          Ds_e3: medianOf(dsInt),
          f: medianOf(fAll) || 0,
        },
      },
    };
  }

  // --------------------------------------------------------------------------
  // 10. Tab 3: A/B Protocol Comparator & Noise-Floor Greedy D-Optimal Search
  // --------------------------------------------------------------------------
  function runABProtocolComparison(params = {}) {
    const protoAId = params.protocolAId || 'clinical_sparse_6b';
    const protoBId = params.protocolBId || 'multi_echo_2d';
    const seed = (Number(params.seed) >>> 0) || 20260613;

    const expA = runCohortExperiment({ ...params, scheduleId: protoAId, seed });
    const expB = runCohortExperiment({ ...params, scheduleId: protoBId, seed });

    const activeParam = ['Ds', 'f', 'D'].includes(params.activeParam) ? params.activeParam : 'Ds';
    const sumA = expA.paramSummaries[activeParam];
    const sumB = expB.paramSummaries[activeParam];
    const cmode = params.conformalMode === 'adaptive' ? 'adaptive' : 'constant';
    const confA = cmode === 'adaptive' ? sumA.adaptive : sumA.constant;
    const confB = cmode === 'adaptive' ? sumB.adaptive : sumB.constant;

    const crlbA = activeParam === 'Ds' ? expA.metrics.crlbDs_e3 : activeParam === 'D' ? expA.metrics.crlbD_e3 : expA.metrics.crlbF;
    const crlbB = activeParam === 'Ds' ? expB.metrics.crlbDs_e3 : activeParam === 'D' ? expB.metrics.crlbD_e3 : expB.metrics.crlbF;

    return {
      activeParam,
      conformalMode: cmode,
      a: {
        id: expA.schedule.id,
        label: expA.schedule.label,
        shortLabel: expA.schedule.shortLabel,
        measurements: expA.schedule.b.length,
        railingDsPct: expA.metrics.railingPct,
        railingActivePct: sumA.railingPct,
        crlbDs_e3: expA.metrics.crlbDs_e3,
        crlbActive: crlbA,
        conformalCoveragePct: confA.coveragePct,
        naiveCoveragePct: sumA.naiveCoveragePct,
        meanWidthScaled: confA.meanWidthScaled,
        shiftStatus: expA.shiftMonitor.status,
      },
      b: {
        id: expB.schedule.id,
        label: expB.schedule.label,
        shortLabel: expB.schedule.shortLabel,
        measurements: expB.schedule.b.length,
        railingDsPct: expB.metrics.railingPct,
        railingActivePct: sumB.railingPct,
        crlbDs_e3: expB.metrics.crlbDs_e3,
        crlbActive: crlbB,
        conformalCoveragePct: confB.coveragePct,
        naiveCoveragePct: sumB.naiveCoveragePct,
        meanWidthScaled: confB.meanWidthScaled,
        shiftStatus: expB.shiftMonitor.status,
      },
      deltas: {
        measurements: expB.schedule.b.length - expA.schedule.b.length,
        railingDsPct: expB.metrics.railingPct - expA.metrics.railingPct,
        crlbRelPct:
          Number.isFinite(crlbA) && crlbA > 0 && Number.isFinite(crlbB)
            ? ((crlbB - crlbA) / crlbA) * 100.0
            : 0.0,
        conformalCoveragePct: confB.coveragePct - confA.coveragePct,
        meanWidthRelPct:
          confA.meanWidthScaled > 0
            ? ((confB.meanWidthScaled - confA.meanWidthScaled) / confA.meanWidthScaled) * 100.0
            : 0.0,
      },
    };
  }

  function optimizeBScheduleDOptimal(params = {}) {
    const budget = clamp(Math.round(Number(params.budget) || 10), 6, 16);
    const snr = clamp(Number(params.snr) || 30, 10, 100);
    const trueD = clamp((Number(params.D_e3) || 1.1) * 1e-3, 0.4e-3, 2.5e-3);
    const trueDs = clamp((Number(params.Ds_e3) || 45) * 1e-3, 5.0e-3, 100.0e-3);
    const trueF = clamp(Number(params.f) || 0.20, 0.03, 0.45);
    const currentSchedule = resolveSchedule(params);

    const sigmaTrue = 1.0 / snr;
    const floorThresh = 2.0 * sigmaTrue;
    const invSig2 = snr * snr;
    const oneMinusF = 1.0 - trueF;

    const candidates = CANDIDATE_OPTIM_B.map((b) => {
      const ed = Math.exp(-b * trueD);
      const eds = Math.exp(-b * trueDs);
      const sClean = trueF * eds + oneMinusF * ed;
      const belowFloor = sClean < floorThresh;
      // Smooth Rician floor attenuation penalty so deep-noise-floor points yield negligible log-det gain
      const wFloor = belowFloor ? 0.02 * Math.pow(sClean / Math.max(floorThresh, 1e-6), 4) : 1.0;

      const bScaled = b * 1e-3;
      const g0 = -oneMinusF * bScaled * ed;
      const g1 = -trueF * bScaled * eds;
      const g2 = eds - ed;
      const scale = wFloor * invSig2;

      return {
        b,
        sClean,
        belowFloor,
        wFloor,
        m00: g0 * g0 * scale,
        m01: g0 * g1 * scale,
        m02: g0 * g2 * scale,
        m11: g1 * g1 * scale,
        m12: g1 * g2 * scale,
        m22: g2 * g2 * scale,
      };
    });

    function scoreIndices(indices) {
      let f00 = 1e-9, f01 = 0, f02 = 0, f11 = 1e-9, f12 = 0, f22 = 1e-9;
      const distinct = new Set();
      for (let i = 0; i < indices.length; i++) {
        const c = candidates[indices[i]];
        f00 += c.m00;
        f01 += c.m01;
        f02 += c.m02;
        f11 += c.m11;
        f12 += c.m12;
        f22 += c.m22;
        distinct.add(indices[i]);
      }
      const det = detSymmetric3x3(f00, f01, f02, f11, f12, f22);
      // Small diversity tie-breaker only to prevent singular collapse if budget >= 4
      const diversityBonus = distinct.size >= 4 ? 0.02 * distinct.size : -50.0;
      return (det > 1e-30 ? Math.log(det) : -70.0) + diversityBonus;
    }

    // Seed with b=0 plus greedy log det I(theta) maximization
    const selected = [0];
    while (selected.length < budget) {
      let bestCand = 0;
      let bestScore = -Infinity;
      for (let c = 0; c < candidates.length; c++) {
        selected.push(c);
        const s = scoreIndices(selected);
        selected.pop();
        if (s > bestScore) {
          bestScore = s;
          bestCand = c;
        }
      }
      selected.push(bestCand);
    }

    // 2 coordinate-exchange refinement passes (keeping index 0 anchored at b = 0)
    let curScore = scoreIndices(selected);
    for (let pass = 0; pass < 2; pass++) {
      let improved = false;
      for (let pos = 1; pos < selected.length; pos++) {
        const orig = selected[pos];
        let bestC = orig;
        for (let c = 0; c < candidates.length; c++) {
          if (c === orig) continue;
          selected[pos] = c;
          const s = scoreIndices(selected);
          if (s > curScore + 1e-6) {
            curScore = s;
            bestC = c;
            improved = true;
          }
        }
        selected[pos] = bestC;
      }
      if (!improved) break;
    }

    const optimalB = selected.map((idx) => candidates[idx].b).sort((a, c) => a - c);
    const optimalSched = build1DSchedule('optimized', `D-Optimal ${budget}-b`, `Opt ${budget}-b`, optimalB);
    const crlbCurrent = computeFisherCRLB(currentSchedule, trueD, trueDs, trueF, referenceSignal(currentSchedule, trueF) / snr);
    const crlbOptimal = computeFisherCRLB(optimalSched, trueD, trueDs, trueF, 1.0 / snr);

    const discardedNoiseFloorB = candidates.filter((c) => c.belowFloor).map((c) => c.b);
    const countMap = {};
    for (let i = 0; i < optimalB.length; i++) {
      countMap[optimalB[i]] = (countMap[optimalB[i]] || 0) + 1;
    }

    return {
      budget,
      snr,
      floorThresh,
      candidates: candidates.map((c) => ({
        b: c.b,
        sClean: c.sClean,
        belowFloor: c.belowFloor,
        count: countMap[c.b] || 0,
      })),
      optimalB,
      countMap,
      discardedNoiseFloorB,
      currentB: Array.from(currentSchedule.b),
      currentIs2D: currentSchedule.is2D,
      crlbCurrentDs_e3: crlbCurrent.Ds * 1e3,
      crlbOptimalDs_e3: crlbOptimal.Ds * 1e3,
      crlbReductionPct:
        Number.isFinite(crlbCurrent.Ds) && crlbCurrent.Ds > 0 && Number.isFinite(crlbOptimal.Ds)
          ? ((crlbCurrent.Ds - crlbOptimal.Ds) / crlbCurrent.Ds) * 100.0
          : 0.0,
    };
  }

  // --------------------------------------------------------------------------
  // 11. Client-Side Voxel Paste / CSV Parser & Fitter
  // --------------------------------------------------------------------------
  function parseAndFitUserVoxel(rawText, options = {}) {
    const text = String(rawText || '').trim();
    if (!text) return { ok: false, error: 'Paste at least 4 rows of "b, S" measurements.' };

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rows = [];
    for (let i = 0; i < lines.length; i++) {
      const parts = lines[i].split(/[\s,;\t]+/).filter(Boolean);
      if (parts.length < 2) continue;
      const nums = parts.map((p) => Number(p));
      if (nums.some((v) => !Number.isFinite(v))) {
        // Skip header line on row 0 if non-numeric
        if (i === 0) continue;
        return { ok: false, error: `Line ${i + 1} contains non-numeric values: "${lines[i]}"` };
      }
      if (nums.length >= 3) {
        rows.push({ b: nums[0], te: nums[1], s: nums[2] });
      } else {
        rows.push({ b: nums[0], te: null, s: nums[1] });
      }
    }

    if (rows.length < 4) {
      return { ok: false, error: 'Need at least 4 valid numeric rows of (b, S).' };
    }
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].b < 0 || rows[i].s <= 0) {
        return { ok: false, error: 'Values must satisfy b >= 0 and signal S > 0.' };
      }
    }

    const hasTE = rows.every((r) => r.te !== null && r.te > 0);
    const t2t = clamp(Number(options.t2t) || T2_T_MS, 15, 250);
    const t2p = clamp(Number(options.t2p) || T2_P_MS, 40, 400);

    // Sort by (te, b)
    rows.sort((a, c) => ((a.te || 0) - (c.te || 0)) || (a.b - c.b));
    const uniqueTE = hasTE
      ? Array.from(new Set(rows.map((r) => r.te))).sort((a, c) => a - c)
      : [];
    const is2D = uniqueTE.length >= 2;

    // Auto-normalize by S(0) (at earliest TE if 2D; fallback to smallest b)
    const minB = Math.min(...rows.map((r) => r.b));
    const minTE = is2D ? uniqueTE[0] : null;
    const refRows = rows.filter(
      (r) => Math.abs(r.b - minB) < 1e-6 && (!is2D || Math.abs(r.te - minTE) < 1e-6)
    );
    const s0Mean = refRows.reduce((acc, r) => acc + r.s, 0) / Math.max(refRows.length, 1);
    const normFactor = is2D
      ? (s0Mean / Math.max(0.2 * Math.exp(-minTE / t2p) + 0.8 * Math.exp(-minTE / t2t), 1e-4))
      : s0Mean;

    const bArr = rows.map((r) => r.b);
    const teArr = is2D ? rows.map((r) => r.te) : null;
    const wp = new Float64Array(rows.length);
    const wt = new Float64Array(rows.length);
    const yNorm = new Float64Array(rows.length);

    for (let i = 0; i < rows.length; i++) {
      yNorm[i] = rows[i].s / normFactor;
      if (is2D) {
        wp[i] = Math.exp(-rows[i].te / t2p);
        wt[i] = Math.exp(-rows[i].te / t2t);
      } else {
        wp[i] = 1.0;
        wt[i] = 1.0;
      }
    }

    const schedule = {
      id: 'user_voxel',
      label: is2D ? 'Uploaded 2D Voxel' : 'Uploaded Voxel',
      shortLabel: 'Uploaded',
      is2D,
      t2t,
      t2p,
      b: Object.freeze(bArr),
      te: teArr ? Object.freeze(teArr) : null,
      wp,
      wt,
      uniqueB: Object.freeze(Array.from(new Set(bArr)).sort((a, c) => a - c)),
      uniqueTE: is2D ? Object.freeze(uniqueTE) : null,
      description: `${rows.length} measurements (${is2D ? '2D b-TE' : '1D'})`,
    };

    const estimator = ['nlls', 'segmented', 'map'].includes(options.estimator) ? options.estimator : 'nlls';
    const fit = fitVoxel(schedule, yNorm, estimator);
    const crlb = computeFisherCRLB(schedule, fit.D, fit.Ds, fit.f, fit.sigmaHat);
    const fitCurve = forwardSignal(schedule, fit.D, fit.Ds, fit.f);

    return {
      ok: true,
      schedule,
      s0NormalizedBy: s0Mean,
      normalizedFromB0: minB === 0,
      b: bArr,
      te: teArr,
      yNorm: Array.from(yNorm),
      fitCurve: Array.from(fitCurve),
      fit,
      crlb,
    };
  }

  return {
    T2_P_MS,
    T2_T_MS,
    TE_MULTI_MS,
    BOUNDS,
    PARAM_META,
    TISSUE_PRESETS,
    SCHEDULES,
    SCENARIOS,
    CANDIDATE_OPTIM_B,
    clamp,
    mulberry32,
    createNormalGenerator,
    signal1D,
    signal2D,
    referenceSignal,
    forwardSignal,
    forwardRealitySignal,
    addRicianNoise,
    computeFisherCRLB,
    fitBoundedNLLS,
    fitTwoStepSegmented,
    fitVoxel,
    parseCustomSchedule,
    resolveSchedule,
    runCohortExperiment,
    computeIdentifiabilityWallMap,
    PHANTOM_SIZE,
    PHANTOM_REGION_NAMES,
    medianOf,
    smoothSlice2DGaussian,
    runPhantomExperiment,
    computeAbstentionMetrics,
    auditClinicalSlice,
    runABProtocolComparison,
    optimizeBScheduleDOptimal,
    parseAndFitUserVoxel,
  };
});
