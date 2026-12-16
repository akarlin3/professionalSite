/* ============================================================================
 * IVIM UQ Explorer v5 — Web Worker & Shared Quantitative MRI Physics Engine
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
    let latestVolumeId = 0;
    let latestActiveId = 0;
    let latestCondDiagId = 0;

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
        } else if (type === 'condDiag') {
          latestCondDiagId = Math.max(latestCondDiagId, reqId || 0);
          if ((reqId || 0) < latestCondDiagId) return;
          const result = api.runConditionalDiagnostics(payload || {});
          if ((reqId || 0) < latestCondDiagId) return;
          self.postMessage({ type: 'condDiagResult', reqId, result });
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
        } else if (type === 'auditVolume') {
          latestVolumeId = Math.max(latestVolumeId, reqId || 0);
          if ((reqId || 0) < latestVolumeId) return;
          const result = api.auditClinicalVolume(payload || {}, (pct) => {
            if ((reqId || 0) >= latestVolumeId) {
              self.postMessage({ type: 'auditVolumeProgress', reqId, progress: pct });
            }
          });
          if ((reqId || 0) < latestVolumeId) return;
          self.postMessage({ type: 'auditVolumeResult', reqId, result });
        } else if (type === 'activeSim') {
          latestActiveId = Math.max(latestActiveId, reqId || 0);
          if ((reqId || 0) < latestActiveId) return;
          const result = api.runActiveAcquisitionSimulation(payload || {});
          if ((reqId || 0) < latestActiveId) return;
          self.postMessage({ type: 'activeSimResult', reqId, result });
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
  // 4. Exact Fisher Information: 3x3 Gaussian, Exact Rician & 5x5 Joint-T2
  // --------------------------------------------------------------------------
  // Abramowitz & Stegun (9.8.1–9.8.4) exponentially scaled I0(z)*exp(-|z|) & I1(z)*exp(-|z|)
  function besselI0Scaled(z) {
    const ax = Math.abs(z);
    if (ax <= 3.75) {
      const y = (ax / 3.75) * (ax / 3.75);
      const i0 =
        1.0 +
        y * (3.5156229 +
          y * (3.0899424 +
            y * (1.2067492 +
              y * (0.2659732 +
                y * (0.0360768 + y * 0.0045813)))));
      return i0 * Math.exp(-ax);
    }
    const y = 3.75 / ax;
    const ans =
      0.39894228 +
      y * (0.01328592 +
        y * (0.00225319 +
          y * (-0.00157565 +
            y * (0.00916281 +
              y * (-0.02057706 +
                y * (0.02635537 + y * (-0.01647633 + y * 0.00392377)))))));
    return ans / Math.sqrt(ax);
  }

  function besselI1Scaled(z) {
    const ax = Math.abs(z);
    if (ax <= 3.75) {
      const y = (ax / 3.75) * (ax / 3.75);
      const i1OverX =
        0.5 +
        y * (0.87890594 +
          y * (0.51498869 +
            y * (0.15084934 +
              y * (0.02658733 +
                y * (0.00301532 + y * 0.00032411)))));
      return (z >= 0 ? ax : -ax) * i1OverX * Math.exp(-ax);
    }
    const y = 3.75 / ax;
    const ans =
      0.39894228 +
      y * (-0.03988024 +
        y * (-0.00362018 +
          y * (0.00163801 +
            y * (-0.01031555 +
              y * (0.02282967 +
                y * (-0.02895312 + y * (0.01787654 - y * 0.00420059)))))));
    const val = ans / Math.sqrt(ax);
    return z >= 0 ? val : -val;
  }

  // 16-point Gauss-Legendre positive half-nodes/weights (applied on 2 panels -> 32-pt quadrature)
  const GL16_X = Object.freeze([
    0.09501250983763744, 0.2816035507792589, 0.45801677765722737, 0.6178762444026438,
    0.755404408355003, 0.8656312023878318, 0.9445750230732326, 0.9894009349916499,
  ]);
  const GL16_W = Object.freeze([
    0.1894506104550685, 0.18260341504492358, 0.16915651939500254, 0.14959598881657674,
    0.12462897125553388, 0.09515851168249279, 0.062253523938647894, 0.027152459411754096,
  ]);

  function integrateRicianPanel(lo, hi, nu) {
    const mid = 0.5 * (lo + hi);
    const half = 0.5 * (hi - lo);
    let acc = 0.0;
    for (let k = 0; k < 8; k++) {
      const dx = half * GL16_X[k];
      const w = GL16_W[k];
      for (const sgn of [-1, 1]) {
        const m = mid + sgn * dx;
        if (m <= 0.0) continue;
        const vm = nu * m;
        const i0s = besselI0Scaled(vm);
        const i1s = besselI1Scaled(vm);
        const ratio = i0s > 1e-300 ? i1s / i0s : 0.0;
        const score = m * ratio - nu;
        const dm = m - nu;
        const pdfScaled = m * Math.exp(-0.5 * dm * dm) * i0s;
        acc += w * pdfScaled * score * score;
      }
    }
    return acc * half;
  }

  function ricianFisherEfficiencyQuadrature(nu) {
    if (!(nu > 0)) return 0.0;
    if (nu >= 14.0) {
      const inv2 = 1.0 / (nu * nu);
      return clamp(1.0 - 0.5 * inv2 - 0.375 * inv2 * inv2, 0.0, 1.0);
    }
    const lo = Math.max(0.0, nu - 7.5);
    const hi = nu + 7.5;
    const mid = 0.5 * (lo + hi);
    return clamp(integrateRicianPanel(lo, mid, nu) + integrateRicianPanel(mid, hi, nu), 0.0, 1.0);
  }

  const RICIAN_ETA_STEP = 0.05;
  const RICIAN_ETA_MAX = 14.0;
  const RICIAN_ETA_LEN = Math.round(RICIAN_ETA_MAX / RICIAN_ETA_STEP) + 1;
  const RICIAN_ETA_TABLE = new Float64Array(RICIAN_ETA_LEN);
  for (let i = 0; i < RICIAN_ETA_LEN; i++) {
    RICIAN_ETA_TABLE[i] = ricianFisherEfficiencyQuadrature(i * RICIAN_ETA_STEP);
  }

  function ricianFisherEfficiency(nu) {
    if (!(nu > 0)) return 0.0;
    if (nu >= RICIAN_ETA_MAX) {
      const inv2 = 1.0 / (nu * nu);
      return clamp(1.0 - 0.5 * inv2 - 0.375 * inv2 * inv2, 0.0, 1.0);
    }
    const pos = nu / RICIAN_ETA_STEP;
    const idx = Math.min(RICIAN_ETA_LEN - 2, Math.floor(pos));
    const frac = pos - idx;
    return RICIAN_ETA_TABLE[idx] * (1.0 - frac) + RICIAN_ETA_TABLE[idx + 1] * frac;
  }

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

  function invertMatrixNxN(srcMat, n) {
    const a = new Float64Array(n * n);
    const inv = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        a[i * n + j] = srcMat[i * n + j];
      }
      inv[i * n + i] = 1.0;
    }
    for (let col = 0; col < n; col++) {
      let piv = col;
      let maxAbs = Math.abs(a[col * n + col]);
      for (let r = col + 1; r < n; r++) {
        const av = Math.abs(a[r * n + col]);
        if (av > maxAbs) {
          maxAbs = av;
          piv = r;
        }
      }
      if (!Number.isFinite(maxAbs) || maxAbs < 1e-18) return null;
      if (piv !== col) {
        for (let k = 0; k < n; k++) {
          const t1 = a[col * n + k];
          a[col * n + k] = a[piv * n + k];
          a[piv * n + k] = t1;
          const t2 = inv[col * n + k];
          inv[col * n + k] = inv[piv * n + k];
          inv[piv * n + k] = t2;
        }
      }
      const diagInv = 1.0 / a[col * n + col];
      for (let k = 0; k < n; k++) {
        a[col * n + k] *= diagInv;
        inv[col * n + k] *= diagInv;
      }
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = a[r * n + col];
        if (f === 0.0) continue;
        for (let k = 0; k < n; k++) {
          a[r * n + k] -= f * a[col * n + k];
          inv[r * n + k] -= f * inv[col * n + k];
        }
      }
    }
    return inv;
  }

  function computeFisherCRLB(schedule, D, Ds, f, sigma, opts = {}) {
    const bArr = schedule.b;
    const teArr = schedule.te;
    const wp = schedule.wp;
    const wt = schedule.wt;
    const n = bArr.length;
    const oneMinusF = 1.0 - f;
    const sigSafe = Math.max(sigma, 1e-8);
    const invSig2 = 1.0 / (sigSafe * sigSafe);
    const useRician = opts && opts.crlbMode === 'rician';
    const isJoint5 =
      opts &&
      opts.t2Mode === 'joint5' &&
      schedule.is2D &&
      teArr &&
      schedule.uniqueTE &&
      schedule.uniqueTE.length >= 2;
    const t2t = schedule.t2t || T2_T_MS;
    const t2p = schedule.t2p || T2_P_MS;

    if (isJoint5) {
      const fim5 = new Float64Array(25);
      const g = new Float64Array(5);
      for (let i = 0; i < n; i++) {
        const b = bArr[i];
        const te = teArr[i];
        const bScaled = b * 1e-3;
        const ed = wt[i] * Math.exp(-b * D);
        const eds = wp[i] * Math.exp(-b * Ds);
        const amp = f * eds + oneMinusF * ed;
        const eta = useRician ? ricianFisherEfficiency(amp / sigSafe) : 1.0;
        const w = eta * invSig2;

        g[0] = -oneMinusF * bScaled * ed;
        g[1] = -f * bScaled * eds;
        g[2] = eds - ed;
        g[3] = oneMinusF * ed * (te / (t2t * t2t)) * 100.0; // wrt (T2t / 100ms)
        g[4] = f * eds * (te / (t2p * t2p)) * 100.0;        // wrt (T2p / 100ms)

        for (let r = 0; r < 5; r++) {
          for (let c = 0; c < 5; c++) {
            fim5[r * 5 + c] += w * g[r] * g[c];
          }
        }
      }

      const inv5 = invertMatrixNxN(fim5, 5);
      const fim3 = [
        fim5[0], fim5[1], fim5[2],
        fim5[6], fim5[7], fim5[12],
      ];
      if (!inv5 || inv5[0] <= 0 || inv5[6] <= 0 || inv5[12] <= 0) {
        return {
          D: Infinity,
          Ds: Infinity,
          f: Infinity,
          T2t: Infinity,
          T2p: Infinity,
          tercileRatio: Infinity,
          isJoint5: true,
          crlbMode: useRician ? 'rician' : 'gaussian',
          fimScaled: fim3,
        };
      }
      const crlbDs = Math.sqrt(inv5[6]) * 1e-3;
      return {
        D: Math.sqrt(inv5[0]) * 1e-3,
        Ds: crlbDs,
        f: Math.sqrt(inv5[12]),
        T2t: inv5[18] > 0 ? Math.sqrt(inv5[18]) * 100.0 : Infinity,
        T2p: inv5[24] > 0 ? Math.sqrt(inv5[24]) * 100.0 : Infinity,
        tercileRatio: crlbDs / BOUNDS.TERCILE_WIDTH,
        isJoint5: true,
        crlbMode: useRician ? 'rician' : 'gaussian',
        fimScaled: fim3,
      };
    }

    let j00 = 0.0, j01 = 0.0, j02 = 0.0;
    let j11 = 0.0, j12 = 0.0, j22 = 0.0;

    for (let i = 0; i < n; i++) {
      const b = bArr[i];
      const bScaled = b * 1e-3;
      const ed = wt[i] * Math.exp(-b * D);
      const eds = wp[i] * Math.exp(-b * Ds);
      const amp = f * eds + oneMinusF * ed;
      const eta = useRician ? ricianFisherEfficiency(amp / sigSafe) : 1.0;

      const g0 = -oneMinusF * bScaled * ed;
      const g1 = -f * bScaled * eds;
      const g2 = eds - ed;

      j00 += eta * g0 * g0;
      j01 += eta * g0 * g1;
      j02 += eta * g0 * g2;
      j11 += eta * g1 * g1;
      j12 += eta * g1 * g2;
      j22 += eta * g2 * g2;
    }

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
        T2t: null,
        T2p: null,
        tercileRatio: Infinity,
        isJoint5: false,
        crlbMode: useRician ? 'rician' : 'gaussian',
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
      T2t: null,
      T2p: null,
      tercileRatio: crlbDs / BOUNDS.TERCILE_WIDTH,
      isJoint5: false,
      crlbMode: useRician ? 'rician' : 'gaussian',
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

  function erfApprox(x) {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t = 1.0 / (1.0 + 0.3275911 * ax);
    const y =
      1.0 -
      (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
        Math.exp(-ax * ax);
    return sign * y;
  }

  function normalCDF(z) {
    return 0.5 * (1.0 + erfApprox(z * 0.7071067811865475));
  }

  function chi2PValueDf4(x) {
    if (!(x > 0)) return 1.0;
    return clamp(Math.exp(-0.5 * x) * (1.0 + 0.5 * x), 0.0, 1.0);
  }

  function extractObservableFeatureMatrix(cohort, signals, schedule) {
    const n = cohort.length;
    const bArr = schedule.b;
    const mLen = bArr.length;
    const feats = new Array(n);

    for (let i = 0; i < n; i++) {
      const y = signals[i];
      const s0 = Math.max(y[0] || 1.0, 1e-4);
      let lowSum = 0.0, lowCnt = 0;
      let midSum = 0.0, midCnt = 0;
      let highSum = 0.0, highCnt = 0;
      for (let k = 0; k < mLen; k++) {
        const b = bArr[k];
        const normY = y[k] / s0;
        if (b >= 5 && b <= 55) {
          lowSum += normY;
          lowCnt++;
        } else if (b > 55 && b <= 220) {
          midSum += normY;
          midCnt++;
        } else if (b > 220) {
          highSum += normY;
          highCnt++;
        }
      }
      const fLow = lowCnt > 0 ? lowSum / lowCnt : midCnt > 0 ? midSum / midCnt : 1.0;
      const fMid = midCnt > 0 ? midSum / midCnt : fLow;
      const fHigh = highCnt > 0 ? highSum / highCnt : fMid;
      const logSig = Math.log(Math.max(cohort[i].fit.sigmaHat, 1e-4));
      feats[i] = [fLow, fMid, fHigh, logSig];
    }
    return feats;
  }

  function computeImportanceWeights(calCohort, testCohort, calSignals, testSignals, calSchedule, testSchedule) {
    const nCal = calCohort.length;
    const nTest = testCohort.length;
    const fCal = extractObservableFeatureMatrix(calCohort, calSignals, calSchedule);
    const fTest = extractObservableFeatureMatrix(testCohort, testSignals, testSchedule);
    const dim = 4;

    const mean = new Float64Array(dim);
    const sd = new Float64Array(dim);
    for (let d = 0; d < dim; d++) {
      let s = 0.0;
      for (let i = 0; i < nCal; i++) s += fCal[i][d];
      mean[d] = s / Math.max(nCal, 1);
      let v = 0.0;
      for (let i = 0; i < nCal; i++) {
        const diff = fCal[i][d] - mean[d];
        v += diff * diff;
      }
      sd[d] = Math.max(Math.sqrt(v / Math.max(nCal - 1, 1)), 1e-4);
    }

    const nAll = nCal + nTest;
    const X = new Array(nAll);
    const yLbl = new Float64Array(nAll);
    for (let i = 0; i < nCal; i++) {
      X[i] = [
        1.0,
        clamp((fCal[i][0] - mean[0]) / sd[0], -5, 5),
        clamp((fCal[i][1] - mean[1]) / sd[1], -5, 5),
        clamp((fCal[i][2] - mean[2]) / sd[2], -5, 5),
        clamp((fCal[i][3] - mean[3]) / sd[3], -5, 5),
      ];
      yLbl[i] = 0.0;
    }
    for (let j = 0; j < nTest; j++) {
      X[nCal + j] = [
        1.0,
        clamp((fTest[j][0] - mean[0]) / sd[0], -5, 5),
        clamp((fTest[j][1] - mean[1]) / sd[1], -5, 5),
        clamp((fTest[j][2] - mean[2]) / sd[2], -5, 5),
        clamp((fTest[j][3] - mean[3]) / sd[3], -5, 5),
      ];
      yLbl[nCal + j] = 1.0;
    }

    // Fast L2-regularized Newton-IRLS logistic domain classifier separating cal (0) vs test (1)
    const pDim = 5;
    const w = new Float64Array(pDim);
    const regLambda = 1.4;
    const grad = new Float64Array(pDim);
    const H = new Float64Array(pDim * pDim);

    for (let it = 0; it < 14; it++) {
      grad.fill(0.0);
      H.fill(0.0);
      for (let i = 0; i < nAll; i++) {
        const row = X[i];
        let eta = 0.0;
        for (let k = 0; k < pDim; k++) eta += w[k] * row[k];
        const p = 1.0 / (1.0 + Math.exp(-clamp(eta, -12, 12)));
        const g = p - yLbl[i];
        const wt = Math.max(p * (1.0 - p), 1e-4);
        for (let r = 0; r < pDim; r++) {
          grad[r] += g * row[r];
          for (let c = 0; c < pDim; c++) {
            H[r * pDim + c] += wt * row[r] * row[c];
          }
        }
      }
      for (let k = 0; k < pDim; k++) {
        const pen = k === 0 ? 0.15 : regLambda;
        grad[k] += pen * w[k];
        H[k * pDim + k] += pen;
      }
      const invH = invertMatrixNxN(H, pDim);
      if (!invH) break;
      let stepNorm = 0.0;
      for (let r = 0; r < pDim; r++) {
        let delta = 0.0;
        for (let c = 0; c < pDim; c++) delta += invH[r * pDim + c] * grad[c];
        w[r] -= delta;
        stepNorm += delta * delta;
      }
      if (stepNorm < 1e-8) break;
    }

    const wCal = new Float64Array(nCal);
    const wTest = new Float64Array(nTest);
    const priorScale = nCal / Math.max(nTest, 1);
    let sumW = 0.0;
    let sumW2 = 0.0;

    for (let i = 0; i < nCal; i++) {
      const row = X[i];
      let eta = 0.0;
      for (let k = 0; k < pDim; k++) eta += w[k] * row[k];
      const ratio = clamp(priorScale * Math.exp(clamp(eta, -2.5, 2.5)), 0.18, 6.5);
      wCal[i] = ratio;
      sumW += ratio;
      sumW2 += ratio * ratio;
    }
    for (let j = 0; j < nTest; j++) {
      const row = X[nCal + j];
      let eta = 0.0;
      for (let k = 0; k < pDim; k++) eta += w[k] * row[k];
      wTest[j] = clamp(priorScale * Math.exp(clamp(eta, -2.5, 2.5)), 0.18, 6.5);
    }

    const ess = sumW2 > 1e-12 ? (sumW * sumW) / sumW2 : nCal;
    return {
      wCal,
      wTest,
      ess,
      essRatio: ess / Math.max(nCal, 1),
    };
  }

  function computeShiftMonitor(
    calCohort,
    testCohort,
    calSchedule,
    testSchedule,
    calSignals,
    testSignals,
    targetCoverage,
    activeConfCovPct,
    nTestBatch = 120
  ) {
    const nCal = calCohort.length;
    const nTest = testCohort.length;
    const nBatchEff = clamp(Number(nTestBatch) || 120, 50, 2000);

    // ── Family 2 (Residual / Misspecification Shift) ────────────────────────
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

    // ── Family 1 (Observable Signal Feature-Space Mahalanobis / Hotelling T^2) ─
    const fCal = extractObservableFeatureMatrix(calCohort, calSignals, calSchedule);
    const fTest = extractObservableFeatureMatrix(testCohort, testSignals, testSchedule);
    const mCal = [0, 0, 0, 0];
    const mTest = [0, 0, 0, 0];
    for (let i = 0; i < nCal; i++) {
      for (let d = 0; d < 4; d++) mCal[d] += fCal[i][d] / Math.max(nCal, 1);
    }
    for (let j = 0; j < nTest; j++) {
      for (let d = 0; d < 4; d++) mTest[d] += fTest[j][d] / Math.max(nTest, 1);
    }
    const pooled = new Float64Array(16);
    const denom = Math.max(nCal + nTest - 2, 1);
    for (let i = 0; i < nCal; i++) {
      for (let r = 0; r < 4; r++) {
        const dr = fCal[i][r] - mCal[r];
        for (let c = 0; c < 4; c++) {
          pooled[r * 4 + c] += (dr * (fCal[i][c] - mCal[c])) / denom;
        }
      }
    }
    for (let j = 0; j < nTest; j++) {
      for (let r = 0; r < 4; r++) {
        const dr = fTest[j][r] - mTest[r];
        for (let c = 0; c < 4; c++) {
          pooled[r * 4 + c] += (dr * (fTest[j][c] - mTest[c])) / denom;
        }
      }
    }
    for (let d = 0; d < 4; d++) {
      pooled[d * 4 + d] = Math.max(pooled[d * 4 + d], 1e-6) + 0.015 * pooled[d * 4 + d];
    }
    const invCov = invertMatrixNxN(pooled, 4);
    let d2Raw = 0.0;
    const diffVec = [mTest[0] - mCal[0], mTest[1] - mCal[1], mTest[2] - mCal[2], mTest[3] - mCal[3]];
    if (invCov) {
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          d2Raw += diffVec[r] * invCov[r * 4 + c] * diffVec[c];
        }
      }
    }
    const schedLenShift = calSchedule.b.length !== testSchedule.b.length ? 0.55 : 0.0;
    if (schedLenShift > 0) d2Raw += 1.65;
    d2Raw = Math.max(0.0, d2Raw);

    // Debiased effect distance (null expectation subtracted so exchangeable cohorts stay ~0)
    const nullBias = 4.0 * (1.0 / Math.max(nCal, 1) + 1.0 / Math.max(nTest, 1));
    const d2Eff = Math.max(0.0, d2Raw - 0.90 * nullBias);
    const aucSingleVoxel = normalCDF(Math.sqrt(d2Eff * 0.5));

    // Hotelling T^2 scaled across active N_test (vs calibration bank of N_ref = 600)
    const nCalRef = 600.0;
    const scaleN = (n) => (nCalRef * n) / (nCalRef + n);
    const t2Stat120 = (nCal * nTest) / Math.max(nCal + nTest, 1) * d2Raw;
    const t2StatBatch = scaleN(nBatchEff) * d2Eff;
    const pValueFam1 = chi2PValueDf4(Math.max(t2StatBatch, t2Stat120 * (nBatchEff / 120.0) * (d2Eff > 0 ? 1 : 0.25)));

    // Family 2 residual shift effect size & batch power
    const ksResEff = Math.max(0.0, ksResidual - 0.11);
    const fam2Stat = Math.max(
      ksResidual * Math.sqrt((nCal * nBatchEff) / Math.max(nCal + nBatchEff, 1)),
      zGofTest * Math.sqrt(nBatchEff / 120.0)
    );
    const fam2PValue = clamp(2.0 * (1.0 - normalCDF(fam2Stat * 0.85)), 0.0, 1.0);

    const N_GRID = [50, 120, 500, 2000];
    const critChi2 = 13.277; // chi2_{df=4, alpha=0.01}
    const zCrit = 2.576;     // two-sided alpha=0.01
    const powerCurve = N_GRID.map((nT) => {
      const lam1 = scaleN(nT) * d2Eff;
      const p1 = 100.0 * (1.0 - normalCDF((critChi2 - (4.0 + lam1)) / Math.sqrt(8.0 + 4.0 * lam1)));
      const muZ = Math.max(ksResEff * Math.sqrt(nT * 0.45) * 2.1, (zGofTest * Math.sqrt(nT / 120.0)) * 0.72);
      const p2 = 100.0 * (1.0 - normalCDF(zCrit - muZ) + normalCDF(-zCrit - muZ));
      const comb = 100.0 * (1.0 - (1.0 - clamp(p1 / 100.0, 0, 1)) * (1.0 - clamp(p2 / 100.0, 0, 1)));
      return {
        nTest: nT,
        fam1PowerPct: clamp(p1, 1.0, 100.0),
        fam2PowerPct: clamp(p2, 1.0, 100.0),
        combinedPowerPct: clamp(comb, 1.0, 100.0),
      };
    });
    const matchedPowerRow =
      powerCurve.find((pt) => pt.nTest === nBatchEff) || powerCurve[1];

    const ksStat = Math.max(ksResidual, ksShape * 0.92, ksDispersion * 0.85);
    const batchMod = nBatchEff === 120 ? 1.0 : Math.sqrt(nBatchEff / 120.0);
    const shiftScore = Math.max(
      ksStat / 0.25,
      (railDelta + 0.5 * ksResidual) / 0.17,
      (zGofTest * batchMod) / 2.80,
      (Math.sqrt(d2Eff) * batchMod) / 0.72,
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

    const fam1Triggered = t2StatBatch >= 9.49 || schedLenShift > 0 || aucSingleVoxel >= 0.58;
    const fam2Triggered = ksResidual >= 0.21 || zGofTest >= 2.6;
    const coverageDropPct = targetCoverage * 100.0 - activeConfCovPct;

    return {
      status,
      level,
      nTestBatch: nBatchEff,
      ksStat,
      ksResidual,
      ksShape,
      ksDispersion,
      railDeltaPct: railDelta * 100.0,
      zGofTest,
      shiftScore,
      coverageDropPct,
      family1: {
        name: 'Feature Hotelling T²',
        d2Raw,
        d2Eff,
        aucSingleVoxel,
        t2Stat120,
        t2StatBatch,
        pValue: pValueFam1,
        triggered: fam1Triggered,
      },
      family2: {
        name: 'Residual KS / GOF',
        ksResidual,
        zGofTest,
        statBatch: fam2Stat,
        pValue: fam2PValue,
        triggered: fam2Triggered,
      },
      powerCurve,
      powerAtActiveBatchPct: matchedPowerRow.combinedPowerPct,
    };
  }

  function computeCohortBayesianIntervals(testCohort, testSchedule, targetCoverage, seed) {
    const nTest = testCohort.length;
    const zVal = zQuantileForCoverage(targetCoverage);
    const bArr = testSchedule.b;
    const wp = testSchedule.wp;
    const wt = testSchedule.wt;
    const nb = bArr.length;
    const rand = mulberry32(((seed ^ 0x517cc1b7) >>> 0) || 7919);

    function nextNorm() {
      const u1 = Math.max(rand(), 1e-12);
      const u2 = rand();
      return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    }

    // Weakly informative clinical log-normal / logit-normal priors matching liver/body range
    const muLogD = Math.log(1.1);
    const sdLogD = 0.55;
    const muLogDs = Math.log(28.0);
    const sdLogDs = 0.65;
    const muLogitF = Math.log(0.20 / 0.80);
    const sdLogitF = 0.80;

    const lbD = Math.log(BOUNDS.D_MIN * 1e3);
    const ubD = Math.log(BOUNDS.D_MAX * 1e3);
    const lbDs = Math.log(BOUNDS.DS_MIN * 1e3);
    const ubDs = Math.log(BOUNDS.DS_MAX * 1e3);

    function logPost(theta, y, invSig2) {
      const ld = theta[0], lds = theta[1], ltf = theta[2];
      const D = Math.exp(ld) * 1e-3;
      const Ds = Math.exp(lds) * 1e-3;
      const f = 1.0 / (1.0 + Math.exp(-ltf));
      if (f < 0.002 || f > 0.72) return -1e12;
      let rss = 0.0;
      for (let i = 0; i < nb; i++) {
        const pred = f * wp[i] * Math.exp(-bArr[i] * Ds) + (1.0 - f) * wt[i] * Math.exp(-bArr[i] * D);
        const r = pred - y[i];
        rss += r * r;
      }
      const pd = (ld - muLogD) / sdLogD;
      const pds = (lds - muLogDs) / sdLogDs;
      const pf = (ltf - muLogitF) / sdLogitF;
      return -0.5 * rss * invSig2 - 0.5 * (pd * pd + pds * pds + pf * pf);
    }

    const qLoIdx = Math.floor((1.0 - targetCoverage) * 0.5 * 48);
    const qHiIdx = Math.min(47, Math.ceil((1.0 - (1.0 - targetCoverage) * 0.5) * 48));

    const results = new Array(nTest);
    for (let j = 0; j < nTest; j++) {
      const item = testCohort[j];
      const y = item.yNoisy;
      const f0 = item.fit;
      const sig = Math.max(f0.sigmaHat, 0.015);
      const invSig2 = 1.0 / (sig * sig);

      // Laplace mode refined near weakly informative MAP
      let cur = [
        clamp(Math.log(Math.max(f0.D * 1e3, 0.15)), lbD, ubD),
        clamp(Math.log(Math.max(f0.Ds * 1e3, 4.0)), lbDs, ubDs),
        clamp(Math.log(clamp(f0.f, 0.015, 0.65) / (1.0 - clamp(f0.f, 0.015, 0.65))), -4.2, 0.65),
      ];
      let lpCur = logPost(cur, y, invSig2);

      // Short adaptive random-walk MH warm-up + posterior trace (fast, exact shrinkage)
      const stepSd = [0.06, 0.18, 0.12];
      for (let bStep = 0; bStep < 24; bStep++) {
        const cand = [
          clamp(cur[0] + nextNorm() * stepSd[0], lbD, ubD),
          clamp(cur[1] + nextNorm() * stepSd[1], lbDs, ubDs),
          clamp(cur[2] + nextNorm() * stepSd[2], -4.5, 0.85),
        ];
        const lpCand = logPost(cand, y, invSig2);
        if (lpCand - lpCur >= Math.log(Math.max(rand(), 1e-12))) {
          cur = cand;
          lpCur = lpCand;
        }
      }

      const drawsD = new Float64Array(48);
      const drawsDs = new Float64Array(48);
      const drawsF = new Float64Array(48);
      let sD = 0.0, sDs = 0.0, sF = 0.0;
      for (let s = 0; s < 48; s++) {
        const cand = [
          clamp(cur[0] + nextNorm() * stepSd[0], lbD, ubD),
          clamp(cur[1] + nextNorm() * stepSd[1], lbDs, ubDs),
          clamp(cur[2] + nextNorm() * stepSd[2], -4.5, 0.85),
        ];
        const lpCand = logPost(cand, y, invSig2);
        if (lpCand - lpCur >= Math.log(Math.max(rand(), 1e-12))) {
          cur = cand;
          lpCur = lpCand;
        }
        const dv = Math.exp(cur[0]) * 1e-3;
        const dsv = Math.exp(cur[1]) * 1e-3;
        const fv = 1.0 / (1.0 + Math.exp(-cur[2]));
        drawsD[s] = dv;
        drawsDs[s] = dsv;
        drawsF[s] = fv;
        sD += dv;
        sDs += dsv;
        sF += fv;
      }

      drawsD.sort();
      drawsDs.sort();
      drawsF.sort();

      // Blend slightly with normal quantile fallback so zero-step acceptance never collapses width to 0
      const floorD = Math.max(drawsD[qHiIdx] - drawsD[qLoIdx], 0.05 * 1e-3);
      const floorDs = Math.max(drawsDs[qHiIdx] - drawsDs[qLoIdx], 1.5 * 1e-3);
      const floorF = Math.max(drawsF[qHiIdx] - drawsF[qLoIdx], 0.012);
      const mD = sD / 48, mDs = sDs / 48, mF = sF / 48;

      results[j] = {
        D: {
          hat: mD,
          lo: clamp(Math.min(drawsD[qLoIdx], mD - 0.5 * floorD), BOUNDS.D_MIN, BOUNDS.D_MAX),
          hi: clamp(Math.max(drawsD[qHiIdx], mD + 0.5 * floorD), BOUNDS.D_MIN, BOUNDS.D_MAX),
        },
        Ds: {
          hat: mDs,
          lo: clamp(Math.min(drawsDs[qLoIdx], mDs - 0.5 * floorDs), BOUNDS.DS_MIN, BOUNDS.DS_MAX),
          hi: clamp(Math.max(drawsDs[qHiIdx], mDs + 0.5 * floorDs), BOUNDS.DS_MIN, BOUNDS.DS_MAX),
        },
        f: {
          hat: mF,
          lo: clamp(Math.min(drawsF[qLoIdx], mF - 0.5 * floorF), BOUNDS.F_MIN, BOUNDS.F_MAX),
          hi: clamp(Math.max(drawsF[qHiIdx], mF + 0.5 * floorF), BOUNDS.F_MIN, BOUNDS.F_MAX),
        },
      };
    }
    return { zVal, results };
  }

  // --------------------------------------------------------------------------
  // 7. Monte Carlo Cohort Experiment & Split/Adaptive/IW Conformal Calibration
  // --------------------------------------------------------------------------
  function buildParamSummary(paramKey, calCohort, testCohort, trueVal, targetCoverage, zVal, iwObj = null, bayesObj = null) {
    const meta = PARAM_META[paramKey];
    const nCal = calCohort.length;
    const nTest = testCohort.length;
    const rankIdx = Math.min(Math.ceil((nCal + 1) * targetCoverage) - 1, nCal - 1);

    const constScores = new Float64Array(nCal);
    const adaptScores = new Float64Array(nCal);
    const adaptIndexed = new Array(nCal);

    for (let i = 0; i < nCal; i++) {
      const c = calCohort[i];
      const err = Math.abs(c.fit[paramKey] - trueVal);
      constScores[i] = err;
      const sc = Math.min(Math.hypot(c.seLocal[paramKey], meta.epsSqrt), meta.seCap);
      const aScore = err / Math.max(sc, 1e-9);
      adaptScores[i] = aScore;
      adaptIndexed[i] = {
        score: aScore,
        w: iwObj ? iwObj.wCal[i] : 1.0,
      };
    }
    constScores.sort();
    adaptScores.sort();
    adaptIndexed.sort((a, b) => a.score - b.score);

    const qConst = constScores[Math.max(0, rankIdx)];
    const qAdapt = adaptScores[Math.max(0, rankIdx)];

    let iwSumCalW = 0.0;
    for (let i = 0; i < nCal; i++) iwSumCalW += adaptIndexed[i].w;

    function weightedQuantileForTestW(wTestJ) {
      const targetMass = targetCoverage * (iwSumCalW + wTestJ);
      let acc = 0.0;
      for (let i = 0; i < nCal; i++) {
        acc += adaptIndexed[i].w;
        if (acc >= targetMass) return adaptIndexed[i].score;
      }
      return adaptIndexed[nCal - 1].score;
    }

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
    let iwHits = 0;
    let bayesHits = 0;
    let naiveWSum = 0.0;
    let constWSum = 0.0;
    let adaptWSum = 0.0;
    let iwWSum = 0.0;
    let iwQSum = 0.0;
    let bayesWSum = 0.0;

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

      const scaleLocal = Math.min(Math.hypot(se, meta.epsSqrt), meta.seCap);
      const adaptHalf = qAdapt * scaleLocal;
      const adaptLo = Math.max(meta.min, hat - adaptHalf);
      const adaptHi = Math.min(meta.max, hat + adaptHalf);

      const wTJ = iwObj ? iwObj.wTest[j] : 1.0;
      const qIwJ = iwObj ? weightedQuantileForTestW(wTJ) : qAdapt;
      const iwHalf = qIwJ * scaleLocal;
      const iwLo = Math.max(meta.min, hat - iwHalf);
      const iwHi = Math.min(meta.max, hat + iwHalf);
      iwQSum += qIwJ;

      const bayesIv = bayesObj && bayesObj.results[j] ? bayesObj.results[j][paramKey] : null;
      const bayesHit = bayesIv
        ? testTrue >= bayesIv.lo - 1e-12 && testTrue <= bayesIv.hi + 1e-12
        : false;
      if (bayesIv) {
        if (bayesHit) bayesHits++;
        bayesWSum += bayesIv.hi - bayesIv.lo;
      }

      const naiveHit = testTrue >= naiveLo - 1e-12 && testTrue <= naiveHi + 1e-12;
      const constHit = testTrue >= constLo - 1e-12 && testTrue <= constHi + 1e-12;
      const adaptHit = testTrue >= adaptLo - 1e-12 && testTrue <= adaptHi + 1e-12;
      const iwHit = testTrue >= iwLo - 1e-12 && testTrue <= iwHi + 1e-12;

      if (naiveHit) naiveHits++;
      if (constHit) constHits++;
      if (adaptHit) adaptHits++;
      if (iwHit) iwHits++;

      naiveWSum += naiveHi - naiveLo;
      constWSum += constHi - constLo;
      adaptWSum += adaptHi - adaptLo;
      iwWSum += iwHi - iwLo;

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
        iwLo,
        iwHi,
        iwHit,
        bayesHat: bayesIv ? bayesIv.hat : null,
        bayesLo: bayesIv ? bayesIv.lo : null,
        bayesHi: bayesIv ? bayesIv.hi : null,
        bayesHit,
      };
    }

    const nAll = allCohort.length;
    const meanConstW = (constWSum / nTest) * meta.scale;
    const meanAdaptW = (adaptWSum / nTest) * meta.scale;
    const meanIwW = (iwWSum / nTest) * meta.scale;
    const meanIwQ = iwQSum / nTest;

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
      iw: {
        qHat: meanIwQ,
        qHatScaled: meanIwQ,
        coveragePct: (100.0 * iwHits) / nTest,
        meanWidthScaled: meanIwW,
        ess: iwObj ? iwObj.ess : nCal,
        essRatio: iwObj ? iwObj.essRatio : 1.0,
      },
      bayes: bayesObj
        ? {
            coveragePct: (100.0 * bayesHits) / nTest,
            meanWidthScaled: (bayesWSum / nTest) * meta.scale,
          }
        : null,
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
    const conformalMode = ['constant', 'adaptive', 'iw'].includes(params.conformalMode)
      ? params.conformalMode
      : 'constant';
    const crlbMode = params.crlbMode === 'rician' ? 'rician' : 'gaussian';
    const t2Mode = params.t2Mode === 'joint5' && schedule.is2D ? 'joint5' : 'fixed3';
    const nTestBatch = clamp(Number(params.nTestBatch) || 120, 50, 2000);
    const bayesOverlay = Boolean(params.bayesOverlay);
    const activeParam = ['Ds', 'f', 'D'].includes(params.activeParam) ? params.activeParam : 'Ds';
    const seed = (Number(params.seed) >>> 0) || 20260613;

    const nCal = 60;
    const nTest = 60;
    const nTotal = nCal + nTest;
    const zVal = zQuantileForCoverage(targetCoverage);
    const crlbOpts = { crlbMode, t2Mode };

    const sRef = referenceSignal(schedule, trueF);
    const sigmaTrue = sRef / snr;
    const cleanCurve = forwardRealitySignal(schedule, trueD, trueDs, trueF, reality);
    const trueCRLB = computeFisherCRLB(schedule, trueD, trueDs, trueF, sigmaTrue, crlbOpts);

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

      const localCRLB = computeFisherCRLB(voxFitSchedule, fit.D, fit.Ds, fit.f, fit.sigmaHat, { crlbMode });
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

    const iwObj =
      conformalMode === 'iw'
        ? computeImportanceWeights(calCohort, testCohort, calSignals, testSignals, schedule, shiftCfg.fitSchedule)
        : null;
    const bayesObj = bayesOverlay
      ? computeCohortBayesianIntervals(testCohort, shiftCfg.fitSchedule, targetCoverage, seed)
      : null;

    const paramSummaries = {
      Ds: buildParamSummary('Ds', calCohort, testCohort, trueDs, targetCoverage, zVal, iwObj, bayesObj),
      f: buildParamSummary('f', calCohort, testCohort, trueF, targetCoverage, zVal, iwObj, bayesObj),
      D: buildParamSummary('D', calCohort, testCohort, trueD, targetCoverage, zVal, iwObj, bayesObj),
    };

    const pickConf = (sum) =>
      conformalMode === 'iw' ? sum.iw : conformalMode === 'adaptive' ? sum.adaptive : sum.constant;

    const dsSummary = paramSummaries.Ds;
    const activeSummary = paramSummaries[activeParam];
    const activeConfSummary = pickConf(activeSummary);
    const dsConfSummary = pickConf(dsSummary);

    const shiftMonitor = computeShiftMonitor(
      calCohort,
      testCohort,
      schedule,
      shiftCfg.fitSchedule,
      calSignals,
      testSignals,
      targetCoverage,
      activeConfSummary.coveragePct,
      nTestBatch
    );

    const testResults = new Array(nTest);
    for (let j = 0; j < nTest; j++) {
      const item = testCohort[j];
      const ivDs = dsSummary.testIntervals[j];
      const ivF = paramSummaries.f.testIntervals[j];
      const ivD = paramSummaries.D.testIntervals[j];

      const pickLo = (iv) =>
        conformalMode === 'iw' ? iv.iwLo : conformalMode === 'adaptive' ? iv.adaptLo : iv.constLo;
      const pickHi = (iv) =>
        conformalMode === 'iw' ? iv.iwHi : conformalMode === 'adaptive' ? iv.adaptHi : iv.constHi;
      const pickHit = (iv) =>
        conformalMode === 'iw' ? iv.iwHit : conformalMode === 'adaptive' ? iv.adaptHit : iv.constHit;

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
        confLo: pickLo(ivDs),
        confHi: pickHi(ivDs),
        confHit: pickHit(ivDs),
        yNoisy: Array.from(item.yNoisy),
        byParam: {
          Ds: {
            ...ivDs,
            confLo: pickLo(ivDs),
            confHi: pickHi(ivDs),
            confHit: pickHit(ivDs),
          },
          f: {
            ...ivF,
            confLo: pickLo(ivF),
            confHi: pickHi(ivF),
            confHit: pickHit(ivF),
          },
          D: {
            ...ivD,
            confLo: pickLo(ivD),
            confHi: pickHi(ivD),
            confHit: pickHit(ivD),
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
        const confSumP = pickConf(sumP);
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
        crlbMode,
        t2Mode,
        nTestBatch,
        bayesOverlay,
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
        iwEss: iwObj ? iwObj.ess : nCal,
        iwEssRatio: iwObj ? iwObj.essRatio : 1.0,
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
        crlbT2t_ms: trueCRLB.T2t,
        crlbT2p_ms: trueCRLB.T2p,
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
    const crlbMode = params.crlbMode === 'rician' ? 'rician' : 'gaussian';
    const t2Mode = params.t2Mode === 'joint5' && schedule.is2D ? 'joint5' : 'fixed3';
    const crlbOpts = { crlbMode, t2Mode };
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
      if (crlbMode === 'gaussian') {
        const crlbUnit = computeFisherCRLB(schedule, trueD, dsVal, trueF, sRef, crlbOpts);
        const baseCrlb = crlbUnit.Ds;
        contourSnr[r] = Number.isFinite(baseCrlb) ? baseCrlb / (0.50 * dsVal) : Infinity;
        for (let c = 0; c < nCols; c++) {
          const snrVal = snrMin + (c / (nCols - 1)) * (snrMax - snrMin);
          const rel = Number.isFinite(baseCrlb) ? baseCrlb / (snrVal * dsVal) : 10.0;
          relCrlbGrid[r * nCols + c] = Math.min(rel, 10.0);
        }
      } else {
        let crossSnr = Infinity;
        let prevRel = null;
        let prevSnr = snrMin;
        for (let c = 0; c < nCols; c++) {
          const snrVal = snrMin + (c / (nCols - 1)) * (snrMax - snrMin);
          const cr = computeFisherCRLB(schedule, trueD, dsVal, trueF, sRef / snrVal, crlbOpts);
          const rel = Number.isFinite(cr.Ds) ? Math.min(cr.Ds / dsVal, 10.0) : 10.0;
          relCrlbGrid[r * nCols + c] = rel;
          if (prevRel !== null && prevRel >= 0.50 && rel < 0.50 && crossSnr === Infinity) {
            const frac = (prevRel - 0.50) / Math.max(prevRel - rel, 1e-9);
            crossSnr = prevSnr + frac * (snrVal - prevSnr);
          }
          prevRel = rel;
          prevSnr = snrVal;
        }
        if (crossSnr === Infinity) {
          const crLast = relCrlbGrid[r * nCols + nCols - 1];
          crossSnr = crLast >= 0.50 ? Infinity : snrMin;
        }
        contourSnr[r] = crossSnr;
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
      crlbMode,
      t2Mode,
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

  function buildPhantomSignalCube(params = {}) {
    const schedule = resolveSchedule(params);
    const snr = clamp(Number(params.snr) || 30, 10, 100);
    const baseD_e3 = clamp(Number(params.D_e3) || 1.1, 0.4, 2.5);
    const baseDs_e3 = clamp(Number(params.Ds_e3) || 45, 5, 100);
    const baseF = clamp(Number(params.f) || 0.20, 0.03, 0.45);
    const estimator = ['nlls', 'segmented', 'map'].includes(params.estimator) ? params.estimator : 'nlls';
    const shift = ['none', 'snr_drop', 'drop_low_b', 'perfusion_drift'].includes(params.shift)
      ? params.shift
      : 'none';
    const reality = ['biexp', 'triexp', 'kurtosis'].includes(params.reality) ? params.reality : 'biexp';
    const smoothSigmaPx = clamp(Number(params.smoothSigmaPx) || 0.0, 0.0, 2.0);
    const wholeRoiAverage = Boolean(params.wholeRoiAverage);
    const seed = ((Number(params.seed) >>> 0) || 20260613) + 911;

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

    const fgSignals = new Float32Array(nFg * nMeasTest);
    for (let k = 0; k < nFg; k++) {
      const idx = fgPixels[k];
      const srcOff = idx * nMeasTest;
      const dstOff = k * nMeasTest;
      for (let m = 0; m < nMeasTest; m++) {
        fgSignals[dstOff + m] = fitCube[srcOff + m];
      }
    }

    return {
      N,
      nPixels,
      schedule,
      testSchedule,
      nMeasTest,
      estimator,
      snr,
      reality,
      shift,
      seed,
      smoothSigmaPx,
      wholeRoiAverage,
      calSnrBoost,
      regionMask,
      trueD,
      trueDs,
      trueF,
      fgPixels,
      fgIndexByPixel,
      nFg,
      truthTestD,
      truthTestDs,
      truthTestF,
      fitCube,
      fgSignals,
    };
  }

  function preparePhantomBatch(params = {}) {
    const cube = buildPhantomSignalCube(params);
    return {
      schedule: cube.schedule,
      testSchedule: cube.testSchedule,
      estimator: cube.estimator,
      nFg: cube.nFg,
      nMeasTest: cube.nMeasTest,
      fgSignals: cube.fgSignals,
    };
  }

  function runPhantomExperiment(params = {}, onProgress = null) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cube = buildPhantomSignalCube(params);
    const {
      N,
      nPixels,
      schedule,
      testSchedule,
      nMeasTest,
      estimator,
      snr,
      reality,
      seed,
      calSnrBoost,
      regionMask,
      trueD,
      trueDs,
      trueF,
      fgPixels,
      fgIndexByPixel,
      nFg,
      truthTestD,
      truthTestDs,
      truthTestF,
      fitCube,
    } = cube;

    const targetCoverage = [0.80, 0.90, 0.95].includes(Number(params.coverage))
      ? Number(params.coverage)
      : 0.90;
    const conformalMode = ['adaptive', 'iw'].includes(params.conformalMode) ? params.conformalMode : 'constant';
    const crlbMode = params.crlbMode === 'rician' ? 'rician' : 'gaussian';
    const t2Mode = params.t2Mode === 'joint5' && schedule.is2D ? 'joint5' : 'fixed3';
    const crlbOptsCal = { crlbMode, t2Mode };
    const crlbOptsTest = { crlbMode, t2Mode: params.t2Mode === 'joint5' && schedule.is2D ? 'joint5' : 'fixed3' };
    const zVal = zQuantileForCoverage(targetCoverage);
    const precomputed = params.precomputedFits && params.precomputedFits.Ds && params.precomputedFits.Ds.length === nFg
      ? params.precomputedFits
      : null;

    // Held-out calibration cohort matching pre-fit SNR regime
    const nCal = 150;
    const calRows = new Array(nCal);
    const calSignals = conformalMode === 'iw' ? new Array(nCal) : null;
    const randCal = mulberry32(seed + 17);
    const randnCal = createNormalGenerator(seed + 53);
    for (let i = 0; i < nCal; i++) {
      const pix = fgPixels[Math.floor(randCal() * fgPixels.length)];
      const tr = { D: trueD[pix], Ds: trueDs[pix], f: trueF[pix] };
      const clean = forwardRealitySignal(schedule, tr.D, tr.Ds, tr.f, reality);
      const sigma = referenceSignal(schedule, tr.f) / (snr * calSnrBoost);
      const yNoisy = addRicianNoise(clean, sigma, randnCal);
      const fit = fitVoxel(schedule, yNoisy, estimator);
      const lc = computeFisherCRLB(schedule, fit.D, fit.Ds, fit.f, fit.sigmaHat, crlbOptsCal);
      calRows[i] = {
        tr,
        fit,
        seLocal: {
          Ds: Number.isFinite(lc.Ds) ? Math.min(lc.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN) : BOUNDS.DS_MAX - BOUNDS.DS_MIN,
          f: Number.isFinite(lc.f) ? Math.min(lc.f, BOUNDS.F_MAX - BOUNDS.F_MIN) : BOUNDS.F_MAX - BOUNDS.F_MIN,
          D: Number.isFinite(lc.D) ? Math.min(lc.D, BOUNDS.D_MAX - BOUNDS.D_MIN) : BOUNDS.D_MAX - BOUNDS.D_MIN,
        },
      };
      if (calSignals) calSignals[i] = yNoisy;
    }

    const rankIdx = Math.min(Math.ceil((nCal + 1) * targetCoverage) - 1, nCal - 1);
    const qCal = { constant: {}, adaptive: {}, scores: {} };
    for (const pKey of ['Ds', 'f', 'D']) {
      const meta = PARAM_META[pKey];
      const scConst = new Float64Array(nCal);
      const scAdapt = new Float64Array(nCal);
      const adaptIndexed = new Array(nCal);
      for (let i = 0; i < nCal; i++) {
        const err = Math.abs(calRows[i].fit[pKey] - calRows[i].tr[pKey]);
        scConst[i] = err;
        const scale = Math.min(Math.hypot(calRows[i].seLocal[pKey], meta.epsSqrt), meta.seCap);
        const aScore = err / Math.max(scale, 1e-9);
        scAdapt[i] = aScore;
        adaptIndexed[i] = { score: aScore, idx: i };
      }
      scConst.sort();
      scAdapt.sort();
      adaptIndexed.sort((a, b) => a.score - b.score);
      qCal.constant[pKey] = scConst[Math.max(0, rankIdx)];
      qCal.adaptive[pKey] = scAdapt[Math.max(0, rankIdx)];
      qCal.scores[pKey] = adaptIndexed;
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
    const seMaps = {
      Ds: new Float32Array(nPixels),
      f: new Float32Array(nPixels),
      D: new Float32Array(nPixels),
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

    const fgCohort = conformalMode === 'iw' ? new Array(nFg) : null;
    const fgSignals = conformalMode === 'iw' ? new Array(nFg) : null;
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

      const fit = precomputed
        ? (() => {
            const dV = precomputed.D[k];
            const dsV = precomputed.Ds[k];
            const fV = precomputed.f[k];
            const rLo = Boolean(precomputed.railedLo ? precomputed.railedLo[k] : dsV <= BOUNDS.DS_MIN + 0.05e-3);
            const rHi = Boolean(precomputed.railedHi ? precomputed.railedHi[k] : dsV >= BOUNDS.DS_MAX - 0.5e-3);
            return {
              D: dV,
              Ds: dsV,
              f: fV,
              sigmaHat: precomputed.sigmaHat ? precomputed.sigmaHat[k] : 0.03,
              railedLo: rLo,
              railedHi: rHi,
              railed: rLo || rHi,
              railedFLo: fV <= BOUNDS.F_MIN + 0.002,
              railedFHi: fV >= BOUNDS.F_MAX - 0.005,
              railedDLo: dV <= BOUNDS.D_MIN + 0.02e-3,
              railedDHi: dV >= BOUNDS.D_MAX - 0.05e-3,
            };
          })()
        : fitVoxel(testSchedule, yBuf, estimator);
      const lc = computeFisherCRLB(testSchedule, fit.D, fit.Ds, fit.f, fit.sigmaHat, crlbOptsTest);
      const seLocal = {
        Ds: Number.isFinite(lc.Ds) ? Math.min(lc.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN) : BOUNDS.DS_MAX - BOUNDS.DS_MIN,
        f: Number.isFinite(lc.f) ? Math.min(lc.f, BOUNDS.F_MAX - BOUNDS.F_MIN) : BOUNDS.F_MAX - BOUNDS.F_MIN,
        D: Number.isFinite(lc.D) ? Math.min(lc.D, BOUNDS.D_MAX - BOUNDS.D_MIN) : BOUNDS.D_MAX - BOUNDS.D_MIN,
      };
      if (fgCohort) {
        fgCohort[k] = { fit };
        fgSignals[k] = Float64Array.from(yBuf);
      }

      fitMaps.Ds[idx] = fit.Ds;
      fitMaps.f[idx] = fit.f;
      fitMaps.D[idx] = fit.D;

      seMaps.Ds[idx] = seLocal.Ds;
      seMaps.f[idx] = seLocal.f;
      seMaps.D[idx] = seLocal.D;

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

      for (const pKey of ['Ds', 'f', 'D']) {
        const meta = PARAM_META[pKey];
        const hat = fit[pKey];
        const se = seLocal[pKey];
        const nHalf = zVal * se;
        naiveLoMaps[pKey][idx] = Math.max(meta.min, hat - nHalf);
        naiveHiMaps[pKey][idx] = Math.min(meta.max, hat + nHalf);
      }

      if (onProgress && (k + 1) % progQuarter === 0) {
        onProgress(Math.min(92, Math.round(((k + 1) / nFg) * 92)));
      }
    }

    let iwObj = null;
    const iwCumW = {};
    const iwSumW = {};
    if (conformalMode === 'iw' && fgCohort && calSignals) {
      iwObj = computeImportanceWeights(calRows, fgCohort, calSignals, fgSignals, schedule, testSchedule);
      for (const pKey of ['Ds', 'f', 'D']) {
        const sortedRows = qCal.scores[pKey];
        const cum = new Float64Array(nCal);
        let acc = 0.0;
        for (let i = 0; i < nCal; i++) {
          acc += iwObj.wCal[sortedRows[i].idx];
          cum[i] = acc;
        }
        iwCumW[pKey] = cum;
        iwSumW[pKey] = acc;
      }
    }

    function lookupIWQuantile(pKey, wTestK) {
      const cum = iwCumW[pKey];
      const sortedRows = qCal.scores[pKey];
      const targetMass = targetCoverage * (iwSumW[pKey] + wTestK);
      let lo = 0;
      let hi = nCal - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] >= targetMass) hi = mid;
        else lo = mid + 1;
      }
      return sortedRows[lo].score;
    }

    for (let k = 0; k < nFg; k++) {
      const idx = fgPixels[k];
      const reg = regionMask[idx];
      const truthArr = { Ds: truthTestDs[idx], f: truthTestF[idx], D: truthTestD[idx] };
      for (const pKey of ['Ds', 'f', 'D']) {
        const meta = PARAM_META[pKey];
        const hat = fitMaps[pKey][idx];
        const se = seMaps[pKey][idx];
        let cHalf;
        if (conformalMode === 'iw' && iwObj) {
          const qW = lookupIWQuantile(pKey, iwObj.wTest[k]);
          cHalf = qW * Math.min(Math.hypot(se, meta.epsSqrt), meta.seCap);
        } else if (conformalMode === 'adaptive') {
          cHalf = qCal.adaptive[pKey] * Math.min(Math.hypot(se, meta.epsSqrt), meta.seCap);
        } else {
          cHalf = qCal.constant[pKey];
        }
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
      crlbMode,
      t2Mode,
      shift,
      smoothSigmaPx,
      wholeRoiAverage,
      coverage: targetCoverage,
      iwMeta: iwObj ? { ess: iwObj.ess, essRatio: iwObj.essRatio } : null,
      regionMask,
      fgIndexByPixel,
      noisySignals,
      nMeasTest,
      trueMaps: { Ds: trueDs, f: trueF, D: trueD },
      fitMaps,
      seMaps,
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

  function computeDecisionCurveAnalysis(phantom, paramKey, cutoffScaled) {
    if (!phantom) return null;
    const meta = PARAM_META[paramKey] || PARAM_META.Ds;
    const nPix = phantom.regionMask.length;
    const trueArr = phantom.trueMaps[paramKey];
    const fitArr = phantom.fitMaps[paramKey];
    const loArr = phantom.confLoMaps[paramKey];

    let nFg = 0;
    let totalPos = 0;
    let naiveTP = 0;
    let naiveFP = 0;
    let confTP = 0;
    let confFP = 0;

    for (let i = 0; i < nPix; i++) {
      if (phantom.regionMask[i] === 0) continue;
      nFg++;
      const tPos = trueArr[i] * meta.scale > cutoffScaled;
      if (tPos) totalPos++;
      const nPos = fitArr[i] * meta.scale > cutoffScaled;
      if (nPos) {
        if (tPos) naiveTP++;
        else naiveFP++;
      }
      const cPos = loArr[i] * meta.scale > cutoffScaled;
      if (cPos) {
        if (tPos) confTP++;
        else confFP++;
      }
    }

    const invN = 1.0 / Math.max(nFg, 1);
    const prevalence = totalPos * invN;
    const nSteps = 26; // p_t in [0.05, 0.80]
    const points = new Array(nSteps);
    let deltaNbPeak = -Infinity;
    let peakPt = 0.35;

    for (let s = 0; s < nSteps; s++) {
      const pt = 0.05 + (s / (nSteps - 1)) * 0.75;
      const odds = pt / (1.0 - pt);
      const treatAll = prevalence - (1.0 - prevalence) * odds;
      const naive = naiveTP * invN - naiveFP * invN * odds;
      const conformalAbstain = confTP * invN - confFP * invN * odds;
      const deltaVsNaive = conformalAbstain - naive;
      if (deltaVsNaive > deltaNbPeak) {
        deltaNbPeak = deltaVsNaive;
        peakPt = pt;
      }
      points[s] = {
        pt,
        treatNone: 0.0,
        treatAll,
        naive,
        conformalAbstain,
      };
    }

    return {
      nFg,
      prevalence,
      cutoffScaled,
      paramKey,
      naiveTP,
      naiveFP,
      confTP,
      confFP,
      avoidedFP: Math.max(0, naiveFP - confFP),
      deltaNbPeak: Number.isFinite(deltaNbPeak) ? deltaNbPeak : 0.0,
      peakPt,
      points,
    };
  }

  // --------------------------------------------------------------------------
  // 10. Tab 5: Live Step-by-Step Active Acquisition Simulator
  // --------------------------------------------------------------------------
  const ACTIVE_CANDIDATE_B = Object.freeze([
    5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 400, 600, 800, 1000,
  ]);

  function buildUniformBSchedule(totalMeas) {
    const kTotal = clamp(totalMeas | 0, 4, 16);
    const bArr = new Float64Array(kTotal);
    bArr[0] = 0;
    const bLowMin = 8;
    const bHighMax = 800;
    const ratio = bHighMax / bLowMin;
    for (let i = 1; i < kTotal; i++) {
      const frac = kTotal > 2 ? (i - 1) / (kTotal - 2) : 1.0;
      bArr[i] = Math.round(bLowMin * Math.pow(ratio, frac));
    }
    return build1DSchedule(`uniform_${kTotal}`, `Fixed Uniform ${kTotal}-b`, `Unif ${kTotal}`, Array.from(bArr));
  }

  function simulateSequentialVoxelPath(
    trueD,
    trueDs,
    trueF,
    snr,
    estimator,
    reality,
    crlbMode,
    nfGuard,
    seed,
    recordDetails = false
  ) {
    const randn = createNormalGenerator(seed);
    const sigma = 1.0 / snr;
    const invSig2 = snr * snr;
    const floorThresh = 2.0 * sigma;
    const oneMinusF = 1.0 - trueF;

    const bList = [0];
    const clean0 = forwardRealitySignal({ is2D: false, b: bList, wp: [1.0], wt: [1.0] }, trueD, trueDs, trueF, reality);
    const yList = [addRicianNoise(clean0, sigma, randn)[0]];

    let thetaHat = { D: 1.1e-3, Ds: 30e-3, f: 0.20, railed: false };
    const candCounts = new Int32Array(ACTIVE_CANDIDATE_B.length);
    const stepSnapshots = recordDetails ? new Array(17) : null;
    const budgetFits = new Array(17);

    if (recordDetails) {
      stepSnapshots[0] = {
        k: 0,
        totalMeas: 1,
        chosenB: null,
        acquiredB: bList.slice(),
        acquiredY: yList.slice(),
        fit: { ...thetaHat },
        blockedCount: 0,
        candidateBars: [],
        relErrDs: Math.abs(thetaHat.Ds - trueDs) / trueDs,
        railed: false,
      };
    }

    for (let step = 1; step <= 16; step++) {
      // Build current normalized 3x3 Fisher Information I(thetaHat)
      let f00 = 5e-4, f01 = 0.0, f02 = 0.0, f11 = 5e-4, f12 = 0.0, f22 = 5e-4;
      const dH = thetaHat.D;
      const dsH = thetaHat.Ds;
      const fH = thetaHat.f;
      const omfH = 1.0 - fH;

      for (let m = 0; m < bList.length; m++) {
        const bm = bList[m];
        const ed = Math.exp(-bm * dH);
        const eds = Math.exp(-bm * dsH);
        const sP = clamp(fH * eds + omfH * ed, 0.0, 1.5);
        const bs = bm * 1e-3;
        const g0 = -omfH * bs * ed;
        const g1 = -fH * bs * eds;
        const g2 = eds - ed;
        const wEff =
          nfGuard && sP < floorThresh
            ? 0.0
            : nfGuard && crlbMode === 'rician'
              ? ricianFisherEfficiency(sP / sigma)
              : 1.0;
        const wt = wEff * invSig2;
        f00 += g0 * g0 * wt;
        f01 += g0 * g1 * wt;
        f02 += g0 * g2 * wt;
        f11 += g1 * g1 * wt;
        f12 += g1 * g2 * wt;
        f22 += g2 * g2 * wt;
      }

      const fInv = invertSymmetric3x3(f00, f01, f02, f11, f12, f22);
      let bestCandIdx = 0;
      let bestChoiceGain = -Infinity;
      let fallbackIdx = 0;
      let bestSPred = -Infinity;
      let blockedCount = 0;
      const bars = recordDetails ? new Array(ACTIVE_CANDIDATE_B.length) : null;

      for (let c = 0; c < ACTIVE_CANDIDATE_B.length; c++) {
        const bc = ACTIVE_CANDIDATE_B[c];
        const ed = Math.exp(-bc * dH);
        const eds = Math.exp(-bc * dsH);
        const sPred = clamp(fH * eds + omfH * ed, 0.0, 1.5);
        const blocked = sPred < floorThresh;
        if (blocked) blockedCount++;
        if (sPred > bestSPred) {
          bestSPred = sPred;
          fallbackIdx = c;
        }

        const bs = bc * 1e-3;
        const g0 = -omfH * bs * ed;
        const g1 = -fH * bs * eds;
        const g2 = eds - ed;

        let qForm = 0.0;
        if (fInv) {
          const v0 = fInv[0] * g0 + fInv[1] * g1 + fInv[2] * g2;
          const v1 = fInv[1] * g0 + fInv[3] * g1 + fInv[4] * g2;
          const v2 = fInv[2] * g0 + fInv[4] * g1 + fInv[5] * g2;
          qForm = Math.max(0.0, (g0 * v0 + g1 * v1 + g2 * v2) * invSig2);
        } else {
          qForm = (g0 * g0 + g1 * g1 + g2 * g2) * invSig2;
        }

        const naiveGain = Math.log(1.0 + qForm);
        const eta = crlbMode === 'rician' ? ricianFisherEfficiency(sPred / sigma) : 1.0;
        const effMult = nfGuard ? (blocked ? 0.0 : eta) : 1.0;
        const effGain = Math.log(1.0 + effMult * qForm);
        const repeatDamp = 1.0 / (1.0 + 0.35 * candCounts[c]);
        const selectScore = (blocked && nfGuard ? -1.0 : effGain) * repeatDamp;

        if (selectScore > bestChoiceGain) {
          bestChoiceGain = selectScore;
          bestCandIdx = c;
        }

        if (bars) {
          bars[c] = {
            b: bc,
            sPred,
            blocked,
            naiveGain,
            effectiveGain: effGain,
            selectedCount: candCounts[c],
            isNext: false,
          };
        }
      }

      if (nfGuard && bestChoiceGain < 0.0) {
        bestCandIdx = fallbackIdx;
      }
      if (bars) bars[bestCandIdx].isNext = true;

      const chosenB = ACTIVE_CANDIDATE_B[bestCandIdx];
      candCounts[bestCandIdx]++;
      const cleanPt = forwardRealitySignal({ is2D: false, b: [chosenB], wp: [1.0], wt: [1.0] }, trueD, trueDs, trueF, reality);
      const yPt = addRicianNoise(cleanPt, sigma, randn)[0];

      bList.push(chosenB);
      yList.push(yPt);

      const pairs = bList.map((bv, idx) => ({ b: bv, y: yList[idx] })).sort((a, c) => a.b - c.b);
      const sortedB = pairs.map((p) => p.b);
      const sortedY = pairs.map((p) => p.y);
      const curSched = build1DSchedule(`act_${step}`, 'Active Sequential', 'Active', sortedB);
      // Use regularized MAP fit until >= 4 measurements are collected to prevent singular jumps
      const effEst = bList.length < 4 ? 'map' : estimator;
      thetaHat = fitVoxel(curSched, sortedY, effEst);
      budgetFits[step] = thetaHat;

      if (stepSnapshots) {
        stepSnapshots[step] = {
          k: step,
          totalMeas: bList.length,
          chosenB,
          acquiredB: bList.slice(),
          acquiredY: yList.slice(),
          fit: { ...thetaHat },
          blockedCount,
          candidateBars: bars,
          relErrDs: Math.abs(thetaHat.Ds - trueDs) / Math.max(trueDs, 1e-6),
          railed: Boolean(thetaHat.railed),
        };
      }
    }

    return {
      stepSnapshots,
      budgetFits,
      sigma,
      floorThresh,
      oneMinusF,
    };
  }

  function runActiveAcquisitionSimulation(params = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const snr = clamp(Number(params.snr) || 30, 10, 100);
    const D_e3 = clamp(Number(params.D_e3) || 1.1, 0.4, 2.5);
    const Ds_e3 = clamp(Number(params.Ds_e3) || 45, 5, 100);
    const f = clamp(Number(params.f) || 0.20, 0.03, 0.45);
    const trueD = D_e3 * 1e-3;
    const trueDs = Ds_e3 * 1e-3;
    const trueF = f;
    const estimator = ['nlls', 'segmented', 'map'].includes(params.estimator) ? params.estimator : 'nlls';
    const reality = ['biexp', 'triexp', 'kurtosis'].includes(params.reality) ? params.reality : 'biexp';
    const crlbMode = params.crlbMode === 'rician' ? 'rician' : 'gaussian';
    const nfGuard = params.nfGuard !== false;
    const seed = ((Number(params.seed) >>> 0) || 20260613) + 409;

    // Part A: Primary interactive single-voxel trajectory (b_0 = 0 -> K = 16 steps)
    const primary = simulateSequentialVoxelPath(
      trueD,
      trueDs,
      trueF,
      snr,
      estimator,
      reality,
      crlbMode,
      nfGuard,
      seed,
      true
    );

    // Part B: 20-realization cohort Pareto curve for k = 4..16 total measurements
    // comparing Active Sequential vs. Fixed Uniform vs. 10-point OSIPI TF2.4 baseline
    const nCoh = 20;
    const activeSqErr = new Float64Array(17);
    const activeRailCnt = new Int32Array(17);
    const unifSqErr = new Float64Array(17);
    const unifRailCnt = new Int32Array(17);
    let osipiSqErr = 0.0;
    let osipiRailCnt = 0;

    const unifSchedules = {};
    for (let kTotal = 4; kTotal <= 16; kTotal++) {
      unifSchedules[kTotal] = buildUniformBSchedule(kTotal);
    }
    const osipiSched = SCHEDULES.osipi_10b;
    const sigma = 1.0 / snr;

    for (let v = 0; v < nCoh; v++) {
      const vSeed = seed + 1009 + v * 37;
      const seq = simulateSequentialVoxelPath(
        trueD,
        trueDs,
        trueF,
        snr,
        estimator,
        reality,
        crlbMode,
        nfGuard,
        vSeed,
        false
      );

      for (let kTotal = 4; kTotal <= 16; kTotal++) {
        // step kTotal - 1 has totalMeas === kTotal (1 anchor b=0 + kTotal-1 added points)
        const fitA = seq.budgetFits[kTotal - 1];
        const eA = (fitA.Ds - trueDs) * 1e3;
        activeSqErr[kTotal] += eA * eA;
        if (fitA.railed) activeRailCnt[kTotal]++;
      }

      const randnU = createNormalGenerator(vSeed + 991);
      for (let kTotal = 4; kTotal <= 16; kTotal++) {
        const uSched = unifSchedules[kTotal];
        const yU = addRicianNoise(forwardRealitySignal(uSched, trueD, trueDs, trueF, reality), sigma, randnU);
        const fitU = fitVoxel(uSched, yU, estimator);
        const eU = (fitU.Ds - trueDs) * 1e3;
        unifSqErr[kTotal] += eU * eU;
        if (fitU.railed) unifRailCnt[kTotal]++;
      }

      const randnO = createNormalGenerator(vSeed + 1993);
      const yO = addRicianNoise(forwardRealitySignal(osipiSched, trueD, trueDs, trueF, reality), sigma, randnO);
      const fitO = fitVoxel(osipiSched, yO, estimator);
      const eO = (fitO.Ds - trueDs) * 1e3;
      osipiSqErr += eO * eO;
      if (fitO.railed) osipiRailCnt++;
    }

    const osipiBenchmark = {
      nMeas: osipiSched.b.length,
      rmseDs_e3: Math.sqrt(osipiSqErr / nCoh),
      railingPct: (100.0 * osipiRailCnt) / nCoh,
    };

    const pareto = [];
    let kMatchOsipi = null;
    for (let kTotal = 4; kTotal <= 16; kTotal++) {
      const aRmse = Math.sqrt(activeSqErr[kTotal] / nCoh);
      const uRmse = Math.sqrt(unifSqErr[kTotal] / nCoh);
      const aRail = (100.0 * activeRailCnt[kTotal]) / nCoh;
      const uRail = (100.0 * unifRailCnt[kTotal]) / nCoh;
      if (kMatchOsipi === null && aRmse <= osipiBenchmark.rmseDs_e3 * 1.02) {
        kMatchOsipi = kTotal;
      }
      pareto.push({
        kTotal,
        activeRmseDs_e3: aRmse,
        activeRailingPct: aRail,
        uniformRmseDs_e3: uRmse,
        uniformRailingPct: uRail,
      });
    }

    const at10 = pareto.find((p) => p.kTotal === 10) || pareto[pareto.length - 1];
    let headlineText = '';
    if (kMatchOsipi !== null && kMatchOsipi < 10) {
      const pctSaved = Math.round(((10 - kMatchOsipi) / 10) * 100);
      headlineText = `Matched OSIPI RMSE at k = ${kMatchOsipi} (-${pctSaved}% scan time)`;
    } else if (kMatchOsipi === 10) {
      headlineText = `Matched OSIPI RMSE at k = 10 (${at10.activeRailingPct.toFixed(0)}% vs ${osipiBenchmark.railingPct.toFixed(0)}% rail)`;
    } else {
      headlineText = `Active vs OSIPI at k = 10: RMSE ${at10.activeRmseDs_e3.toFixed(1)} vs ${osipiBenchmark.rmseDs_e3.toFixed(1)} ×10⁻³`;
    }

    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

    return {
      elapsedMs,
      snr,
      D_e3,
      Ds_e3,
      f,
      estimator,
      reality,
      crlbMode,
      nfGuard,
      sigma,
      floorThresh: primary.floorThresh,
      candidateB: Array.from(ACTIVE_CANDIDATE_B),
      steps: primary.stepSnapshots,
      pareto,
      osipiBenchmark,
      kMatchOsipi,
      headlineText,
    };
  }

  function prepareClinicalSliceBatch(payload = {}) {
    const nx = Math.max(1, payload.nx | 0);
    const ny = Math.max(1, payload.ny | 0);
    const nPix = nx * ny;
    const bValues = Array.isArray(payload.bValues) ? payload.bValues.map(Number) : Array.from(OSIPI_B);
    const nb = bValues.length;
    const sliceSignals = payload.sliceSignals;
    const estimator = ['nlls', 'segmented', 'map'].includes(payload.estimator) ? payload.estimator : 'nlls';
    const smoothSigmaPx = clamp(Number(payload.smoothSigmaPx) || 0, 0, 2.0);
    const autoMask = payload.autoMask !== false;

    if (!sliceSignals || sliceSignals.length < nPix * nb) {
      throw new Error('Slice signal payload length does not match dimensions and b-values.');
    }

    const schedule = build1DSchedule('clinical_audit', 'Clinical Audit Slice', 'Audit', bValues);
    const minBIdx = bValues.indexOf(Math.min(...bValues));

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

    const targets = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * nx + x;
        if (fgMask[idx]) targets.push(idx);
      }
    }

    const nAudited = targets.length;
    const normSignals = new Float32Array(nAudited * nb);
    const s0Targets = new Float32Array(nAudited);
    for (let k = 0; k < nAudited; k++) {
      const idx = targets[k];
      const baseOff = idx * nb;
      const s0 = Math.max(workSignals[baseOff + minBIdx], 1e-6);
      s0Targets[k] = s0;
      for (let b = 0; b < nb; b++) {
        normSignals[k * nb + b] = workSignals[baseOff + b] / s0;
      }
    }

    return {
      nx,
      ny,
      nPix,
      nb,
      bValues,
      schedule,
      minBIdx,
      estimator,
      smoothSigmaPx,
      roiBox: { x0, y0, x1, y1 },
      fgMask,
      workSignals,
      targets,
      nAudited,
      s0Targets,
      normSignals,
    };
  }

  function auditClinicalSlice(payload = {}, onProgress = null) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prep = payload._prepared || prepareClinicalSliceBatch(payload);
    const {
      nx,
      ny,
      nPix,
      nb,
      bValues,
      schedule,
      estimator,
      smoothSigmaPx,
      roiBox,
      fgMask,
      targets,
      nAudited,
      s0Targets,
      normSignals,
    } = prep;

    const precomputed = payload.precomputedFits && payload.precomputedFits.Ds && payload.precomputedFits.Ds.length === nAudited
      ? payload.precomputedFits
      : null;

    const auditedMask = new Uint8Array(nPix);
    const s0Map = new Float32Array(nPix);
    const dMap = new Float32Array(nPix);
    const fMap = new Float32Array(nPix);
    const dsMap = new Float32Array(nPix);
    const railedMap = new Int8Array(nPix);
    const sigmaHatMap = new Float32Array(nPix);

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
      s0Map[idx] = s0Targets[k];
      auditedMask[idx] = 1;
      normIndexByPixel[idx] = k;

      let fit;
      if (precomputed) {
        const dV = precomputed.D[k];
        const dsV = precomputed.Ds[k];
        const fV = precomputed.f[k];
        const rLo = Boolean(precomputed.railedLo ? precomputed.railedLo[k] : dsV <= BOUNDS.DS_MIN + 0.05e-3);
        const rHi = Boolean(precomputed.railedHi ? precomputed.railedHi[k] : dsV >= BOUNDS.DS_MAX - 0.5e-3);
        fit = {
          D: dV,
          Ds: dsV,
          f: fV,
          sigmaHat: precomputed.sigmaHat ? precomputed.sigmaHat[k] : 0.03,
          railedLo: rLo,
          railedHi: rHi,
          railed: rLo || rHi,
        };
      } else {
        for (let b = 0; b < nb; b++) yBuf[b] = normSignals[k * nb + b];
        fit = fitVoxel(schedule, yBuf, estimator);
      }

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

      if (!precomputed && onProgress && (k + 1) % progStep === 0) {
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
      roiBox,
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

  function auditClinicalVolume(payload = {}, onProgress = null) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const nx = Math.max(1, payload.nx | 0);
    const ny = Math.max(1, payload.ny | 0);
    const nz = Math.max(1, payload.nz | 0);
    const nb = Math.max(1, payload.nb | 0);
    const volData = payload.volumeData;
    if (!volData || volData.length < nx * ny * nz * nb) {
      throw new Error('Volume payload length does not match 4D dimensions.');
    }

    const slicePix = nx * ny;
    const volStride = slicePix * nz;
    const sliceAudits = new Array(nz);
    let totalVoxelsFitted = 0;

    for (let z = 0; z < nz; z++) {
      const sliceSignals = new Float32Array(slicePix * nb);
      const zOff = z * slicePix;
      for (let bi = 0; bi < nb; bi++) {
        const bOff = bi * volStride + zOff;
        for (let p = 0; p < slicePix; p++) {
          sliceSignals[p * nb + bi] = volData[bOff + p];
        }
      }
      const audit = auditClinicalSlice({
        nx,
        ny,
        bValues: payload.bValues,
        sliceSignals,
        fgMask: payload.customFgMask || null,
        roiBox: payload.roiBox || null,
        estimator: payload.estimator,
        smoothSigmaPx: payload.smoothSigmaPx,
        autoMask: payload.autoMask !== false,
      });
      sliceAudits[z] = audit;
      totalVoxelsFitted += audit.summary.nAudited;
      if (onProgress) onProgress(Math.round(((z + 1) / nz) * 100));
    }

    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return {
      backend: 'CPU Web Worker',
      nz,
      totalVoxelsFitted,
      elapsedMs,
      voxelsPerSec: elapsedMs > 0 ? (1000.0 * totalVoxelsFitted) / elapsedMs : 0,
      sliceAudits,
    };
  }

  // --------------------------------------------------------------------------
  // 9B. Continuous Coverage/Bias vs. True D* & Observable-Signal Regime Routing
  // --------------------------------------------------------------------------
  const CONDITIONAL_DSTAR_BINS_E3 = Object.freeze([10, 20, 30, 45, 60, 80, 100]);
  const HIGH_DSTAR_THRESHOLD_E3 = 50.0;

  function extractObservableRoutingFeatures(schedule, y, snrFallback = 30) {
    const bArr = schedule.b;
    const n = bArr.length;
    let minB = Infinity;
    for (let i = 0; i < n; i++) if (bArr[i] < minB) minB = bArr[i];

    let s0Sum = 0.0, s0Cnt = 0;
    let sVeryEarlySum = 0.0, sVeryEarlyCnt = 0, bVeryEarlySum = 0.0;
    let sLowMidSum = 0.0, sLowMidCnt = 0, bLowMidSum = 0.0;
    const highPts = [];
    const lowPosPts = [];
    let yMinBPos = Infinity, yLowTarget = null, bLowTarget = 0;

    for (let i = 0; i < n; i++) {
      const b = bArr[i];
      const val = Math.max(y[i], 1e-5);
      if (Math.abs(b - minB) <= 1e-6) {
        s0Sum += val;
        s0Cnt++;
      } else {
        if (b > 0 && b <= 60) {
          lowPosPts.push({ b, y: val });
        }
        if (b < yMinBPos) {
          yMinBPos = b;
          yLowTarget = val;
          bLowTarget = b;
        }
        if (b >= 5 && b <= 35) {
          sVeryEarlySum += val;
          bVeryEarlySum += b;
          sVeryEarlyCnt++;
        }
        if (b >= 50 && b <= 125) {
          sLowMidSum += val;
          bLowMidSum += b;
          sLowMidCnt++;
        }
        if (b >= 200) {
          highPts.push({ b, lny: Math.log(val) });
        }
      }
    }

    const s0 = s0Cnt > 0 ? s0Sum / s0Cnt : 1.0;
    const sEarly = sVeryEarlyCnt > 0 ? sVeryEarlySum / sVeryEarlyCnt : (yLowTarget !== null ? yLowTarget : s0);
    const bEarly = sVeryEarlyCnt > 0 ? bVeryEarlySum / sVeryEarlyCnt : Math.max(bLowTarget, 10.0);
    const sMid = sLowMidCnt > 0 ? sLowMidSum / sLowMidCnt : sEarly;
    const bMid = sLowMidCnt > 0 ? bLowMidSum / sLowMidCnt : Math.max(bEarly * 2.2, 60.0);

    // High-b parenchymal tail log-linear extrapolation S_slow(b) = A_slow * exp(-b * D_tail)
    let slopeTail = 1.1e-3;
    let interceptTail = Math.log(Math.max(0.8 * s0, 1e-4));
    let tailRmse = 1.0 / clamp(snrFallback, 5, 200);
    if (highPts.length >= 2) {
      let mb = 0.0, my = 0.0;
      for (let i = 0; i < highPts.length; i++) {
        mb += highPts[i].b / highPts.length;
        my += highPts[i].lny / highPts.length;
      }
      let sbb = 0.0, sby = 0.0;
      for (let i = 0; i < highPts.length; i++) {
        const db = highPts[i].b - mb;
        sbb += db * db;
        sby += db * (highPts[i].lny - my);
      }
      if (sbb > 1e-6) {
        slopeTail = clamp(-sby / sbb, 0.1e-3, 4.0e-3);
      }
      interceptTail = Math.min(Math.log(s0 * 0.99), my + slopeTail * mb);
      let rss = 0.0;
      for (let i = 0; i < highPts.length; i++) {
        const pred = Math.exp(interceptTail - slopeTail * highPts[i].b);
        const orig = Math.exp(highPts[i].lny);
        rss += (pred - orig) * (pred - orig);
      }
      if (highPts.length > 2) {
        tailRmse = clamp(Math.sqrt(rss / (highPts.length - 2)), 0.004, 0.25);
      }
    }

    const sSlow0 = clamp(Math.exp(interceptTail), 0.25 * s0, 0.99 * s0);
    const p0 = Math.max(s0 - sSlow0, 0.025 * s0);
    let fastDecayRatio = 0.0;
    if (lowPosPts.length > 0) {
      let sumP = 0.0;
      for (let i = 0; i < lowPosPts.length; i++) {
        const pt = lowPosPts[i];
        const sSlowB = Math.exp(interceptTail - slopeTail * pt.b);
        sumP += pt.y - sSlowB;
      }
      fastDecayRatio = clamp(1.0 - (sumP / lowPosPts.length) / p0, -0.4, 1.4);
    } else {
      const sSlowEarly = Math.exp(interceptTail - slopeTail * bEarly);
      fastDecayRatio = clamp(1.0 - (sEarly - sSlowEarly) / p0, -0.4, 1.4);
    }

    // Purely observable, label-free low-b curvature & early attenuation features
    const rEarly = clamp((s0 - sEarly) / Math.max(s0, 1e-6), -0.3, 0.9);
    const earlyLogSlope = -Math.log(clamp(sEarly / s0, 1e-4, 1.5)) / Math.max(bEarly, 1.0);
    const midLogSlope = -Math.log(clamp(sMid / Math.max(sEarly, 1e-4), 1e-4, 1.5)) / Math.max(bMid - bEarly, 15.0);
    const lowBCurvature = clamp((earlyLogSlope - midLogSlope) * 100.0, -3.0, 6.0);
    const logSnrEst = Math.log(clamp(s0 / Math.max(tailRmse, 1e-4), 5.0, 200.0));

    return {
      rEarly,
      lowBCurvature,
      fastDecayRatio,
      logSnrEst,
      vec: [rEarly, lowBCurvature, fastDecayRatio, logSnrEst],
    };
  }

  function fitObservableLogistic4D(rows) {
    const dim = 4;
    const n = rows.length;
    const means = new Float64Array(dim);
    const sds = new Float64Array(dim).fill(1.0);
    if (n === 0) return { w: new Float64Array(dim + 1), means, sds };

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < dim; j++) means[j] += rows[i].feats[j] / n;
    }
    const v = new Float64Array(dim);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < dim; j++) {
        const d = rows[i].feats[j] - means[j];
        v[j] += d * d;
      }
    }
    for (let j = 0; j < dim; j++) sds[j] = Math.max(Math.sqrt(v[j] / Math.max(n - 1, 1)), 1e-4);

    const w = new Float64Array(dim + 1); // bias + 4 normalized features
    const l2 = 0.12;
    const lr = 0.25;
    for (let step = 0; step < 50; step++) {
      const grad = new Float64Array(dim + 1);
      for (let i = 0; i < n; i++) {
        let z = w[0];
        for (let j = 0; j < dim; j++) z += w[j + 1] * ((rows[i].feats[j] - means[j]) / sds[j]);
        const p = 1.0 / (1.0 + Math.exp(-clamp(z, -20, 20)));
        const err = p - rows[i].yHigh;
        grad[0] += err / n;
        for (let j = 0; j < dim; j++) {
          grad[j + 1] += (err * ((rows[i].feats[j] - means[j]) / sds[j])) / n;
        }
      }
      w[0] -= lr * grad[0];
      for (let j = 0; j < dim; j++) {
        w[j + 1] -= lr * (grad[j + 1] + (l2 * w[j + 1]) / Math.max(n, 1));
      }
    }
    return { w, means, sds };
  }

  function predictObservableLogistic4D(model, feats) {
    let z = model.w[0];
    for (let j = 0; j < 4; j++) {
      z += model.w[j + 1] * ((feats[j] - model.means[j]) / model.sds[j]);
    }
    return 1.0 / (1.0 + Math.exp(-clamp(z, -20, 20)));
  }

  function conformalQuantileSorted(arr, targetCoverage) {
    if (!arr.length) return 0.0;
    const sorted = arr.slice().sort((a, b) => a - b);
    const n = sorted.length;
    const idx = clamp(Math.ceil((n + 1) * targetCoverage) - 1, 0, n - 1);
    return sorted[idx];
  }

  function runConditionalDiagnostics(params = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const schedule = resolveSchedule(params);
    const shift = ['none', 'snr_drop', 'drop_low_b', 'perfusion_drift'].includes(params.shift)
      ? params.shift
      : 'none';
    const testSchedule = shift === 'drop_low_b' ? omitLowBFromSchedule(schedule) : schedule;
    const snr = clamp(Number(params.snr) || 30, 10, 100);
    const trueD = clamp((Number(params.D_e3) || 1.1) * 1e-3, 0.4e-3, 2.5e-3);
    const trueF = clamp(Number(params.f) || 0.20, 0.03, 0.45);
    const targetCoverage = [0.80, 0.90, 0.95].includes(Number(params.coverage))
      ? Number(params.coverage)
      : 0.90;
    const estimator = ['nlls', 'segmented', 'map'].includes(params.estimator) ? params.estimator : 'nlls';
    const crlbMode = params.crlbMode === 'rician' ? 'rician' : 'gaussian';
    const reality = ['biexp', 'triexp', 'kurtosis'].includes(params.reality) ? params.reality : 'biexp';
    const conformalMode = ['adaptive', 'iw'].includes(params.conformalMode) ? params.conformalMode : 'constant';
    const zVal = zQuantileForCoverage(targetCoverage);
    const seed = ((Number(params.seed) >>> 0) || 20260613) + 4242;

    const randnCal = createNormalGenerator(seed);
    const randnTest = createNormalGenerator(seed + 7717);
    const bins = CONDITIONAL_DSTAR_BINS_E3;
    const nCalPerBin = 22;
    const nTestPerBin = 60;
    const dsMeta = PARAM_META.Ds;

    // 1. Simulate stratified calibration set across D* bins
    const calItems = [];
    for (let bi = 0; bi < bins.length; bi++) {
      const dsE3 = bins[bi];
      const dsVal = dsE3 * 1e-3;
      const cleanCal = forwardRealitySignal(schedule, trueD, dsVal, trueF, reality);
      const sigCal = referenceSignal(schedule, trueF) / snr;
      for (let i = 0; i < nCalPerBin; i++) {
        const y = addRicianNoise(cleanCal, sigCal, randnCal);
        const fit = fitVoxel(schedule, y, estimator);
        const crlb = computeFisherCRLB(schedule, fit.D, fit.Ds, fit.f, fit.sigmaHat, { crlbMode });
        const seLocal = Number.isFinite(crlb.Ds) ? Math.min(crlb.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN) : BOUNDS.DS_MAX - BOUNDS.DS_MIN;
        const scale = Math.min(Math.hypot(seLocal, dsMeta.epsSqrt), dsMeta.seCap);
        const absErr = Math.abs(fit.Ds - dsVal);
        const feats = extractObservableRoutingFeatures(schedule, y, snr).vec;
        const yHigh = dsE3 >= HIGH_DSTAR_THRESHOLD_E3 ? 1 : 0;
        const plugRoute = fit.Ds * 1e3 >= HIGH_DSTAR_THRESHOLD_E3 || fit.railedHi ? 1 : 0;
        calItems.push({
          trueDs: dsVal,
          trueDs_e3: dsE3,
          yHigh,
          fit,
          seLocal,
          scale,
          absErr,
          adaptScore: absErr / Math.max(scale, 1e-9),
          feats,
          plugRoute,
          obsRoute: 0,
        });
      }
    }

    // 5-fold out-of-fold observable logistic routing on calibration cohort (prevents in-sample over-optimism)
    for (let fold = 0; fold < 5; fold++) {
      const tr = calItems.filter((_, idx) => idx % 5 !== fold);
      const clf = fitObservableLogistic4D(tr);
      for (let idx = fold; idx < calItems.length; idx += 5) {
        calItems[idx].obsRoute = predictObservableLogistic4D(clf, calItems[idx].feats) >= 0.5 ? 1 : 0;
      }
    }
    const finalObsClf = fitObservableLogistic4D(calItems);

    const useAdaptiveScores = conformalMode === 'adaptive';
    const scoreOf = (it) => (useAdaptiveScores ? it.adaptScore : it.absErr);

    const qConstAll = conformalQuantileSorted(calItems.map((it) => it.absErr), targetCoverage);
    const qAdaptAll = conformalQuantileSorted(calItems.map((it) => it.adaptScore), targetCoverage);

    const plugLowScores = calItems.filter((it) => it.plugRoute === 0).map((it) => scoreOf(it));
    const plugHighScores = calItems.filter((it) => it.plugRoute === 1).map((it) => scoreOf(it));
    const qPlugFallback = useAdaptiveScores ? qAdaptAll : qConstAll;
    const qPlugLow = plugLowScores.length >= 10 ? conformalQuantileSorted(plugLowScores, targetCoverage) : qPlugFallback;
    const qPlugHigh = plugHighScores.length >= 10 ? conformalQuantileSorted(plugHighScores, targetCoverage) : qPlugFallback;

    const obsLowScores = calItems.filter((it) => it.obsRoute === 0).map((it) => scoreOf(it));
    const obsHighScores = calItems.filter((it) => it.obsRoute === 1).map((it) => scoreOf(it));
    const qObsLow = obsLowScores.length >= 10 ? conformalQuantileSorted(obsLowScores, targetCoverage) : qPlugFallback;
    const qObsHigh = obsHighScores.length >= 10 ? conformalQuantileSorted(obsHighScores, targetCoverage) : qPlugFallback;

    // 2. Stratified held-out sweep across true D* continuum
    const binResults = [];
    let totalTest = 0;
    let plugCorrect = 0;
    let obsCorrect = 0;
    let highDsCount = 0;
    let highDsNaiveHit = 0;
    let highDsPlugHit = 0;
    let highDsObsHit = 0;
    let highDsRailedCount = 0;
    let highDsRailedPlugMisroute = 0;
    let highDsRailedObsMisroute = 0;

    let forwardTestSched = testSchedule;
    if (shift === 'perfusion_drift' && schedule.is2D && schedule.te) {
      const driftedWt = new Float64Array(schedule.te.length);
      const t2tDrift = (schedule.t2t || T2_T_MS) * 0.85;
      for (let m = 0; m < driftedWt.length; m++) driftedWt[m] = Math.exp(-schedule.te[m] / t2tDrift);
      forwardTestSched = { ...schedule, wt: driftedWt };
    }

    for (let bi = 0; bi < bins.length; bi++) {
      const trueDs_e3 = bins[bi];
      let simDs_e3 = trueDs_e3;
      let simF = trueF;
      let simSnr = snr;
      if (shift === 'snr_drop') simSnr = snr * 0.60;
      if (shift === 'perfusion_drift') {
        simDs_e3 = clamp(trueDs_e3 * 1.35, 5.0, 145.0);
        simF = clamp(trueF * 0.75, 0.03, 0.45);
      }
      const simDs = simDs_e3 * 1e-3;
      const evalDs = shift === 'perfusion_drift' ? simDs : trueDs_e3 * 1e-3;
      const isHigh = trueDs_e3 >= HIGH_DSTAR_THRESHOLD_E3 ? 1 : 0;

      const cleanT = forwardRealitySignal(forwardTestSched, trueD, simDs, simF, reality);
      const sigT = referenceSignal(forwardTestSched, simF) / simSnr;

      let nHitNaive = 0;
      let nHitSplit = 0;
      let nHitAdapt = 0;
      let nHitPlug = 0;
      let nHitObs = 0;
      let nRail = 0;
      let nBelowLoPlug = 0;
      let nAboveHiPlug = 0;
      let nBelowLoObs = 0;
      let nAboveHiObs = 0;
      let sumBias = 0.0;
      const errs = [];

      for (let i = 0; i < nTestPerBin; i++) {
        const y = addRicianNoise(cleanT, sigT, randnTest);
        const fit = fitVoxel(testSchedule, y, estimator);
        const crlb = computeFisherCRLB(testSchedule, fit.D, fit.Ds, fit.f, fit.sigmaHat, { crlbMode });
        const seLocal = Number.isFinite(crlb.Ds) ? Math.min(crlb.Ds, BOUNDS.DS_MAX - BOUNDS.DS_MIN) : BOUNDS.DS_MAX - BOUNDS.DS_MIN;
        const scale = Math.min(Math.hypot(seLocal, dsMeta.epsSqrt), dsMeta.seCap);

        const bias_e3 = (fit.Ds - evalDs) * 1e3;
        errs.push(bias_e3);
        sumBias += bias_e3;
        if (fit.railed) nRail++;

        // Naive asymptotic interval
        const nLo = Math.max(BOUNDS.DS_MIN, fit.Ds - zVal * seLocal);
        const nHi = Math.min(BOUNDS.DS_MAX, fit.Ds + zVal * seLocal);
        const naiveOk = evalDs >= nLo - 1e-9 && evalDs <= nHi + 1e-9;
        if (naiveOk) nHitNaive++;

        // Marginal Split-Conformal & Adaptive CRLB-Weighted
        const sLo = Math.max(BOUNDS.DS_MIN, fit.Ds - qConstAll);
        const sHi = Math.min(BOUNDS.DS_MAX, fit.Ds + qConstAll);
        if (evalDs >= sLo - 1e-9 && evalDs <= sHi + 1e-9) nHitSplit++;

        const aLo = Math.max(BOUNDS.DS_MIN, fit.Ds - qAdaptAll * scale);
        const aHi = Math.min(BOUNDS.DS_MAX, fit.Ds + qAdaptAll * scale);
        if (evalDs >= aLo - 1e-9 && evalDs <= aHi + 1e-9) nHitAdapt++;

        // Plug-in D*_hat routing vs Observable-Signal Classifier routing
        const plugPredHigh = fit.Ds * 1e3 >= HIGH_DSTAR_THRESHOLD_E3 || fit.railedHi ? 1 : 0;
        const obsFeats = extractObservableRoutingFeatures(testSchedule, y, simSnr).vec;
        const obsPredHigh = predictObservableLogistic4D(finalObsClf, obsFeats) >= 0.5 ? 1 : 0;

        totalTest++;
        if (plugPredHigh === isHigh) plugCorrect++;
        if (obsPredHigh === isHigh) obsCorrect++;

        const qp = plugPredHigh ? qPlugHigh : qPlugLow;
        const hp = useAdaptiveScores ? qp * scale : qp;
        const pLo = Math.max(BOUNDS.DS_MIN, fit.Ds - hp);
        const pHi = Math.min(BOUNDS.DS_MAX, fit.Ds + hp);
        const pOk = evalDs >= pLo - 1e-9 && evalDs <= pHi + 1e-9;
        if (pOk) nHitPlug++;
        if (evalDs < pLo - 1e-9) nBelowLoPlug++;
        if (evalDs > pHi + 1e-9) nAboveHiPlug++;

        const qo = obsPredHigh ? qObsHigh : qObsLow;
        const ho = useAdaptiveScores ? qo * scale : qo;
        const oLo = Math.max(BOUNDS.DS_MIN, fit.Ds - ho);
        const oHi = Math.min(BOUNDS.DS_MAX, fit.Ds + ho);
        const oOk = evalDs >= oLo - 1e-9 && evalDs <= oHi + 1e-9;
        if (oOk) nHitObs++;
        if (evalDs < oLo - 1e-9) nBelowLoObs++;
        if (evalDs > oHi + 1e-9) nAboveHiObs++;

        if (isHigh) {
          highDsCount++;
          if (naiveOk) highDsNaiveHit++;
          if (pOk) highDsPlugHit++;
          if (oOk) highDsObsHit++;
        }
        if (fit.railed) {
          highDsRailedCount++;
          if (plugPredHigh !== isHigh) highDsRailedPlugMisroute++;
          if (obsPredHigh !== isHigh) highDsRailedObsMisroute++;
        }
      }

      errs.sort((a, b) => a - b);
      binResults.push({
        trueDs_e3,
        nTest: nTestPerBin,
        naiveCovPct: (100.0 * nHitNaive) / nTestPerBin,
        splitCovPct: (100.0 * nHitSplit) / nTestPerBin,
        adaptiveCovPct: (100.0 * nHitAdapt) / nTestPerBin,
        pluginRoutedCovPct: (100.0 * nHitPlug) / nTestPerBin,
        observableRoutedCovPct: (100.0 * nHitObs) / nTestPerBin,
        meanBias_e3: sumBias / nTestPerBin,
        p25Bias_e3: errs[Math.floor(0.25 * (errs.length - 1))] || 0,
        p75Bias_e3: errs[Math.floor(0.75 * (errs.length - 1))] || 0,
        railingPct: (100.0 * nRail) / nTestPerBin,
        belowLowerPlugPct: (100.0 * nBelowLoPlug) / nTestPerBin,
        aboveUpperPlugPct: (100.0 * nAboveHiPlug) / nTestPerBin,
        belowLowerObsPct: (100.0 * nBelowLoObs) / nTestPerBin,
        aboveUpperObsPct: (100.0 * nAboveHiObs) / nTestPerBin,
      });
    }

    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return {
      elapsedMs,
      targetCoveragePct: targetCoverage * 100.0,
      thresholdDs_e3: HIGH_DSTAR_THRESHOLD_E3,
      bins: binResults,
      routing: {
        pluginAccPct: (100.0 * plugCorrect) / Math.max(totalTest, 1),
        observableAccPct: (100.0 * obsCorrect) / Math.max(totalTest, 1),
        highDsNaiveCovPct: (100.0 * highDsNaiveHit) / Math.max(highDsCount, 1),
        highDsPluginCovPct: (100.0 * highDsPlugHit) / Math.max(highDsCount, 1),
        highDsObservableCovPct: (100.0 * highDsObsHit) / Math.max(highDsCount, 1),
        railedHighCount: highDsRailedCount,
        railingMisroutePluginPct:
          highDsRailedCount > 0 ? (100.0 * highDsRailedPlugMisroute) / highDsRailedCount : 0.0,
        railingMisrouteObservablePct:
          highDsRailedCount > 0 ? (100.0 * highDsRailedObsMisroute) / highDsRailedCount : 0.0,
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
    const cmode = ['adaptive', 'iw'].includes(params.conformalMode) ? params.conformalMode : 'constant';
    const confA = cmode === 'iw' && sumA.iw ? sumA.iw : cmode === 'adaptive' ? sumA.adaptive : sumA.constant;
    const confB = cmode === 'iw' && sumB.iw ? sumB.iw : cmode === 'adaptive' ? sumB.adaptive : sumB.constant;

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
    ricianFisherEfficiency,
    computeImportanceWeights,
    computeCohortBayesianIntervals,
    parseCustomSchedule,
    resolveSchedule,
    runCohortExperiment,
    computeIdentifiabilityWallMap,
    PHANTOM_SIZE,
    PHANTOM_REGION_NAMES,
    medianOf,
    smoothSlice2DGaussian,
    preparePhantomBatch,
    runPhantomExperiment,
    computeAbstentionMetrics,
    computeDecisionCurveAnalysis,
    ACTIVE_CANDIDATE_B,
    runActiveAcquisitionSimulation,
    prepareClinicalSliceBatch,
    auditClinicalSlice,
    auditClinicalVolume,
    CONDITIONAL_DSTAR_BINS_E3,
    extractObservableRoutingFeatures,
    runConditionalDiagnostics,
    runABProtocolComparison,
    optimizeBScheduleDOptimal,
    parseAndFitUserVoxel,
  };
});
