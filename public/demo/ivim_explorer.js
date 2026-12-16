/* ============================================================================
 * Medical Physics UQ Explorer v8 — IVIM Workbench, WebGPU Bridge & Canvas Renderer
 * Pure vanilla ES6 JavaScript · Zero external dependencies · Zero API calls
 * Companion interactive workbench for identifiability diagnostics, conformalIVIM & IVIMBench
 * ============================================================================ */
(function (root, factory) {
  let Engine = root.IVIMEngine;
  let NIfTI = root.NIfTIParser;
  let QRGen = root.QRCodeSVG;
  let WebGPU = root.WebGPUIVIM;
  if (typeof module === 'object' && module.exports) {
    if (!Engine) Engine = require('./ivim_worker.js');
    if (!NIfTI) NIfTI = require('./nifti_parser.js');
    if (!QRGen) QRGen = require('./qr_svg.js');
    if (!WebGPU) WebGPU = require('./webgpu_ivim.js');
  }
  const api = factory(Engine, NIfTI, QRGen, WebGPU);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.IVIMExplorer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine, NIfTI, QRGen, WebGPU) {
  'use strict';

  const {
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
  } = Engine;

  // --------------------------------------------------------------------------
  // 1. Theme-Aware Palettes (Minimalist Luxury Dark & Slide Light)
  // --------------------------------------------------------------------------
  const DARK_PALETTE = Object.freeze({
    isLight: false,
    canvasBg: '#0d1423',
    trackBg: 'rgba(9, 14, 24, 0.48)',
    exportBg: '#121b2d',
    navyAbyss: '#090e18',
    gold: '#d4af37',
    goldBright: '#e6c55a',
    goldPale: '#f4e3a4',
    teal: '#2dd4bf',
    violet: '#a78bfa',
    emerald: '#34d399',
    sky: '#7dd3fc',
    amber: '#f59e0b',
    coral: '#fb7185',
    coralDim: 'rgba(251, 113, 133, 0.16)',
    goldDim: 'rgba(212, 175, 55, 0.14)',
    goldBarFill: 'rgba(212, 175, 55, 0.56)',
    coralBarFill: 'rgba(251, 113, 133, 0.78)',
    tealLine: 'rgba(45, 212, 191, 0.80)',
    goldLine: 'rgba(212, 175, 55, 0.78)',
    ink: '#f7f4ec',
    ink2: '#d7d1c4',
    ink3: '#97a2b8',
    grid: 'rgba(148, 163, 184, 0.13)',
    axis: 'rgba(212, 175, 55, 0.30)',
    contour: '#f7f4ec',
    airBg: '#090e18',
    mono: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
    sans: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
    serif: '"Cormorant Garamond", Georgia, serif',
  });

  const LIGHT_PALETTE = Object.freeze({
    isLight: true,
    canvasBg: '#ffffff',
    trackBg: 'rgba(243, 240, 232, 0.72)',
    exportBg: '#ffffff',
    navyAbyss: '#ffffff',
    gold: '#9a7414',
    goldBright: '#b3891b',
    goldPale: '#725408',
    teal: '#0f766e',
    violet: '#7c3aed',
    emerald: '#047857',
    sky: '#0369a1',
    amber: '#b45309',
    coral: '#be123c',
    coralDim: 'rgba(190, 18, 60, 0.11)',
    goldDim: 'rgba(154, 116, 20, 0.10)',
    goldBarFill: 'rgba(154, 116, 20, 0.52)',
    coralBarFill: 'rgba(190, 18, 60, 0.72)',
    tealLine: 'rgba(15, 118, 110, 0.82)',
    goldLine: 'rgba(154, 116, 20, 0.82)',
    ink: '#121b2d',
    ink2: '#2c384e',
    ink3: '#526079',
    grid: 'rgba(18, 27, 45, 0.10)',
    axis: 'rgba(18, 27, 45, 0.32)',
    contour: '#121b2d',
    airBg: '#e5e7eb',
    mono: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
    sans: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
    serif: '"Cormorant Garamond", Georgia, serif',
  });

  function getPalette() {
    if (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light') {
      return LIGHT_PALETTE;
    }
    return DARK_PALETTE;
  }

  function setupHiDPICanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2.5);
    const w = Math.max(Math.round(rect.width), 240);
    const h = Math.max(Math.round(rect.height), 165);
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h, P: getPalette() };
  }

  // Smooth perceptual color ramps for 2D Wall Map and 40x40 Phantom Maps
  function lerpRGB(c1, c2, t) {
    const k = clamp(t, 0, 1);
    return [
      Math.round(c1[0] + (c2[0] - c1[0]) * k),
      Math.round(c1[1] + (c2[1] - c1[1]) * k),
      Math.round(c1[2] + (c2[2] - c1[2]) * k),
    ];
  }

  function wallMapRGB(relVal, isLight) {
    // Low relCRLB (<0.25 = deep navy/teal) -> 0.50 (gold) -> >=1.25 (coral)
    const stopsDark = [
      [0.08, [13, 32, 54]],
      [0.25, [35, 168, 158]],
      [0.50, [212, 175, 55]],
      [0.85, [245, 158, 11]],
      [1.40, [251, 113, 133]],
    ];
    const stopsLight = [
      [0.08, [224, 242, 241]],
      [0.25, [15, 118, 110]],
      [0.50, [202, 154, 28]],
      [0.85, [217, 119, 6]],
      [1.40, [190, 18, 60]],
    ];
    const stops = isLight ? stopsLight : stopsDark;
    if (relVal <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (relVal <= stops[i][0]) {
        const t = (relVal - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
        return lerpRGB(stops[i - 1][1], stops[i][1], t);
      }
    }
    return stops[stops.length - 1][1];
  }

  function viridisLuxuryRGB(t, isLight) {
    const stops = isLight
      ? [
          [0.0, [238, 242, 247]],
          [0.25, [15, 118, 110]],
          [0.55, [45, 158, 132]],
          [0.80, [196, 148, 28]],
          [1.0, [190, 18, 60]],
        ]
      : [
          [0.0, [14, 28, 50]],
          [0.28, [30, 132, 138]],
          [0.58, [45, 212, 191]],
          [0.80, [212, 175, 55]],
          [1.0, [251, 113, 133]],
        ];
    const k = clamp(t, 0, 1);
    for (let i = 1; i < stops.length; i++) {
      if (k <= stops[i][0]) {
        const u = (k - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
        return lerpRGB(stops[i - 1][1], stops[i][1], u);
      }
    }
    return stops[stops.length - 1][1];
  }

  // --------------------------------------------------------------------------
  // 2. Canvas Renderers — Tab 1 (Panels 01–04)
  // --------------------------------------------------------------------------
  function renderDecayPanel(canvas, exp, options = {}) {
    if (!canvas || !exp) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const logScale = Boolean(options.logScale);
    const hoveredTestIdx = options.hoveredTestIndex;
    const userVoxel = options.userVoxel;

    const pad = { top: 24, right: 18, bottom: 38, left: 50 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const schedMaxB = Math.max(800, ...exp.schedule.b, ...(userVoxel ? userVoxel.b : [0]));
    const bMax = Math.ceil(schedMaxB / 100) * 100;
    const xOfB = (b) => pad.left + (b / bMax) * pw;

    const minLogY = -3.2;
    const maxLogY = 0.14;
    const yOfS = (s) => {
      if (logScale) {
        const lv = Math.log(Math.max(s, Math.exp(minLogY)));
        const t = (lv - minLogY) / (maxLogY - minLogY);
        return pad.top + ph * (1 - clamp(t, 0, 1));
      }
      return pad.top + ph * (1 - clamp(s / 1.14, 0, 1));
    };

    // Gridlines
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10.5px ${P.mono}`;
    ctx.fillStyle = P.ink3;

    const stepB = bMax <= 800 ? 200 : 250;
    ctx.textAlign = 'center';
    for (let bt = 0; bt <= bMax; bt += stepB) {
      const x = xOfB(bt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(bt), x, pad.top + ph + 15);
    }

    // Highlight low-b perfusion window [0, 80]
    ctx.fillStyle = P.goldDim;
    ctx.fillRect(pad.left, pad.top, xOfB(80) - pad.left, ph);

    const yTicks = logScale ? [0.05, 0.1, 0.25, 0.5, 1.0] : [0.0, 0.25, 0.5, 0.75, 1.0];
    ctx.textAlign = 'right';
    for (let i = 0; i < yTicks.length; i++) {
      const yt = yTicks[i];
      const y = yOfS(yt);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(yt.toFixed(2), pad.left - 7, y + 3.5);
    }

    // Axes frame
    ctx.strokeStyle = P.axis;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, pad.top + ph);
    ctx.lineTo(pad.left + pw, pad.top + ph);
    ctx.stroke();

    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    ctx.fillText('Diffusion Weighting b (s/mm²)', pad.left + pw / 2, h - 6);
    ctx.save();
    ctx.translate(13, pad.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(logScale ? 'Signal S(b) [log]' : 'Normalized S(b)', 0, 0);
    ctx.restore();

    // Active voxel: hovered test voxel (1..60) or calibration voxel #1
    const hasHover =
      Number.isInteger(hoveredTestIdx) && hoveredTestIdx >= 0 && hoveredTestIdx < exp.testResults.length;
    const activeTest = hasHover ? exp.testResults[hoveredTestIdx] : null;
    const activeSchedule = hasHover ? exp.testSchedule : exp.schedule;
    const fit = activeTest
      ? { D: activeTest.DHat, Ds: activeTest.DsHat, f: activeTest.fHat, railed: activeTest.railed }
      : exp.sample.fit;
    const pts = activeTest ? activeTest.yNoisy : exp.sample.noisyPoints;

    // 2*sigma Rician floor line
    const activeSigma = hasHover ? exp.noise.sigmaTest : exp.noise.sigmaTrue;
    const floorVal = 2.0 * activeSigma;
    if (floorVal < 1.05) {
      const yFloor = yOfS(floorVal);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = P.coral;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(pad.left, yFloor);
      ctx.lineTo(pad.left + pw, yFloor);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = P.coral;
      ctx.textAlign = 'right';
      ctx.font = `10px ${P.mono}`;
      ctx.fillText(`2σ Rician floor (${floorVal.toFixed(3)})`, pad.left + pw - 4, yFloor - 4);
      ctx.restore();
    }

    const { trueD, trueDs, trueF, reality, t2t, t2p } = exp.params;
    const denseN = 120;
    const denseB = new Float64Array(denseN + 1);
    for (let k = 0; k <= denseN; k++) denseB[k] = (k / denseN) * bMax;

    function evalRealityCurve(bVal, teVal) {
      const wp = teVal ? Math.exp(-teVal / t2p) : 1.0;
      const wt = teVal ? Math.exp(-teVal / t2t) : 1.0;
      if (reality === 'triexp') {
        const fMid = Math.min(0.15, Math.max(0.0, 0.90 - trueF));
        const fSlow = Math.max(0.0, 1.0 - trueF - fMid);
        const wMid = teVal ? Math.exp(-teVal / (0.5 * (t2t + t2p))) : 1.0;
        return (
          trueF * wp * Math.exp(-bVal * trueDs) +
          fMid * wMid * Math.exp(-bVal * 8.0e-3) +
          fSlow * wt * Math.exp(-bVal * trueD)
        );
      }
      if (reality === 'kurtosis') {
        const bd = bVal * trueD;
        const arg = Math.min(-0.18 * bd, -bd + (1.0 / 6.0) * bd * bd * 0.8);
        return trueF * wp * Math.exp(-bVal * trueDs) + (1.0 - trueF) * wt * Math.exp(arg);
      }
      return trueF * wp * Math.exp(-bVal * trueDs) + (1.0 - trueF) * wt * Math.exp(-bVal * trueD);
    }

    if (!activeSchedule.is2D) {
      // True curve (Gold)
      ctx.strokeStyle = P.gold;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let k = 0; k <= denseN; k++) {
        const x = xOfB(denseB[k]);
        const y = yOfS(evalRealityCurve(denseB[k], null));
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Fitted curve (Teal or Coral if railed)
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = fit.railed ? P.coral : P.teal;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let k = 0; k <= denseN; k++) {
        const b = denseB[k];
        const s = fit.f * Math.exp(-b * fit.Ds) + (1.0 - fit.f) * Math.exp(-b * fit.D);
        const x = xOfB(b);
        const y = yOfS(s);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // Sample points
      const bArr = activeSchedule.b;
      for (let i = 0; i < bArr.length; i++) {
        const x = xOfB(bArr[i]);
        const y = yOfS(pts[i]);
        ctx.fillStyle = P.navyAbyss;
        ctx.strokeStyle = hasHover ? P.teal : P.goldBright;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(x, y, hasHover ? 4.5 : 4.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      const teList = activeSchedule.uniqueTE || TE_MULTI_MS;
      const teColors = [P.gold, P.teal, P.sky, P.emerald];
      for (let tIdx = 0; tIdx < teList.length; tIdx++) {
        const te = teList[tIdx];
        const col = teColors[tIdx % teColors.length];
        const wp = Math.exp(-te / t2p);
        const wt = Math.exp(-te / t2t);

        ctx.strokeStyle = col;
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        for (let k = 0; k <= denseN; k++) {
          const x = xOfB(denseB[k]);
          const y = yOfS(evalRealityCurve(denseB[k], te));
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k <= denseN; k++) {
          const b = denseB[k];
          const s = fit.f * wp * Math.exp(-b * fit.Ds) + (1.0 - fit.f) * wt * Math.exp(-b * fit.D);
          const x = xOfB(b);
          const y = yOfS(s);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      const bArr = activeSchedule.b;
      const teArr = activeSchedule.te;
      for (let i = 0; i < bArr.length; i++) {
        const tIdx = teList.indexOf(teArr[i]);
        const col = teColors[Math.max(0, tIdx) % teColors.length];
        const x = xOfB(bArr[i]);
        const y = yOfS(pts[i]);
        ctx.fillStyle = P.navyAbyss;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(x, y, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Overlay uploaded user voxel if present
    if (userVoxel && userVoxel.ok) {
      const uf = userVoxel.fit;
      if (!userVoxel.schedule.is2D) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = P.coral;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (let k = 0; k <= denseN; k++) {
          const b = denseB[k];
          const s = uf.f * Math.exp(-b * uf.Ds) + (1.0 - uf.f) * Math.exp(-b * uf.D);
          const x = xOfB(b);
          const y = yOfS(s);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }
      for (let i = 0; i < userVoxel.b.length; i++) {
        const x = xOfB(userVoxel.b[i]);
        const y = yOfS(userVoxel.yNorm[i]);
        ctx.fillStyle = P.coral;
        ctx.strokeStyle = P.ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.rect(x - 3.3, y - 3.3, 6.6, 6.6);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  function renderHistogramPanel(canvas, exp, activeParam, hoveredTestIdx) {
    if (!canvas || !exp) return [];
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const meta = PARAM_META[activeParam] || PARAM_META.Ds;
    const summary = exp.paramSummaries[activeParam] || exp.paramSummaries.Ds;

    const pad = { top: 42, right: 20, bottom: 40, left: 44 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const minV = meta.plotMin;
    const maxV = meta.plotMax;
    const xOfV = (valScaled) => pad.left + ((valScaled - minV) / (maxV - minV)) * pw;

    // Highlight lower & upper boundary-railing walls
    const loWall = meta.min * meta.scale;
    const hiWall = meta.max * meta.scale;
    ctx.fillStyle = P.coralDim;
    ctx.fillRect(pad.left, pad.top, Math.max(xOfV(loWall) - pad.left + 5, 6), ph);
    ctx.fillRect(xOfV(hiWall) - 4, pad.top, pad.left + pw - xOfV(hiWall) + 4, ph);

    const fitsRaw =
      activeParam === 'f' ? exp.cohortFitsF : activeParam === 'D' ? exp.cohortFitsD : exp.cohortFitsDs;
    const railedArr =
      (exp.cohortRailedFlagsByParam && exp.cohortRailedFlagsByParam[activeParam]) || exp.cohortRailedFlags;
    const fitsScaled = fitsRaw.map((v) => v * meta.scale);

    const nBins = 30;
    const binWidth = (maxV - minV) / nBins;
    const countsInterior = new Array(nBins).fill(0);
    const countsRailed = new Array(nBins).fill(0);

    for (let i = 0; i < fitsScaled.length; i++) {
      const idx = clamp(Math.floor((fitsScaled[i] - minV) / binWidth), 0, nBins - 1);
      if (railedArr[i] !== 0) countsRailed[idx]++;
      else countsInterior[idx]++;
    }

    let maxBin = 8;
    for (let b = 0; b < nBins; b++) {
      maxBin = Math.max(maxBin, countsInterior[b] + countsRailed[b]);
    }

    const histH = ph * 0.70;
    const histBottom = pad.top + histH;
    const stripTop = histBottom + 7;
    const stripH = ph - histH - 9;

    // Gridlines
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10.5px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (let i = 0; i < meta.ticks.length; i++) {
      const t = meta.ticks[i];
      const x = xOfV(t);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(activeParam === 'Ds' ? String(t) : t.toFixed(activeParam === 'D' ? 1 : 2), x, pad.top + ph + 15);
    }

    // Stacked bars
    for (let b = 0; b < nBins; b++) {
      const cInt = countsInterior[b];
      const cRail = countsRailed[b];
      if (cInt + cRail === 0) continue;
      const x0 = xOfV(minV + b * binWidth) + 1;
      const bw = Math.max((binWidth / (maxV - minV)) * pw - 2, 2);
      const hInt = (cInt / maxBin) * (histH - 8);
      const hRail = (cRail / maxBin) * (histH - 8);

      if (hInt > 0) {
        ctx.fillStyle = P.goldBarFill;
        ctx.strokeStyle = P.gold;
        ctx.lineWidth = 1;
        ctx.fillRect(x0, histBottom - hInt, bw, hInt);
        ctx.strokeRect(x0, histBottom - hInt, bw, hInt);
      }
      if (hRail > 0) {
        ctx.fillStyle = P.coralBarFill;
        ctx.strokeStyle = P.coral;
        ctx.lineWidth = 1;
        ctx.fillRect(x0, histBottom - hInt - hRail, bw, hRail);
        ctx.strokeRect(x0, histBottom - hInt - hRail, bw, hRail);
      }
    }

    ctx.strokeStyle = P.axis;
    ctx.beginPath();
    ctx.moveTo(pad.left, histBottom);
    ctx.lineTo(pad.left + pw, histBottom);
    ctx.stroke();

    // Jittered dot strip + hit-test map for held-out test voxels (indices 60..119)
    const hitTargets = [];
    const nCal = exp.conformal.nCal;
    for (let i = 0; i < fitsScaled.length; i++) {
      const x = xOfV(fitsScaled[i]);
      const jitter = ((i * 37) % 19) / 18;
      const y = stripTop + 3 + jitter * Math.max(stripH - 6, 4);
      const isRailed = railedArr[i] !== 0;
      const testIdx = i >= nCal ? i - nCal : -1;
      const isHovered = testIdx >= 0 && testIdx === hoveredTestIdx;

      ctx.fillStyle = isHovered ? P.teal : isRailed ? P.coral : P.goldPale;
      ctx.globalAlpha = isHovered ? 1.0 : isRailed ? 0.92 : testIdx >= 0 ? 0.82 : 0.45;
      ctx.beginPath();
      ctx.arc(x, y, isHovered ? 4.6 : isRailed ? 2.8 : 2.3, 0, Math.PI * 2);
      ctx.fill();
      if (isHovered) {
        ctx.strokeStyle = P.ink;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (testIdx >= 0) {
        hitTargets.push({ x, y, testIndex: testIdx });
      }
    }
    ctx.globalAlpha = 1.0;

    // True value dashed line
    const trueRaw =
      activeParam === 'f' ? exp.params.trueF : activeParam === 'D' ? exp.params.trueD : exp.params.trueDs;
    const trueScaled = trueRaw * meta.scale;
    const xTrue = xOfV(trueScaled);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(xTrue, pad.top - 6);
    ctx.lineTo(xTrue, pad.top + ph);
    ctx.stroke();
    ctx.restore();

    // CRLB +/- 1 SD top bar
    const crlbRaw =
      activeParam === 'f' ? exp.trueCRLB.f : activeParam === 'D' ? exp.trueCRLB.D : exp.trueCRLB.Ds;
    const crlbScaled = crlbRaw * meta.scale;
    const barY = 26;
    const loCrlb = Number.isFinite(crlbScaled) ? Math.max(minV, trueScaled - crlbScaled) : minV;
    const hiCrlb = Number.isFinite(crlbScaled) ? Math.min(maxV, trueScaled + crlbScaled) : maxV;
    const xLoC = xOfV(loCrlb);
    const xHiC = xOfV(hiCrlb);
    const crlbBad = !Number.isFinite(crlbScaled) || (activeParam === 'Ds' && crlbScaled > 30);

    ctx.strokeStyle = crlbBad ? P.amber : P.teal;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(xLoC, barY);
    ctx.lineTo(xHiC, barY);
    ctx.moveTo(xLoC, barY - 5);
    ctx.lineTo(xLoC, barY + 5);
    ctx.moveTo(xHiC, barY - 5);
    ctx.lineTo(xHiC, barY + 5);
    ctx.stroke();

    ctx.fillStyle = P.goldBright;
    ctx.beginPath();
    ctx.arc(xTrue, barY, 3.6, 0, Math.PI * 2);
    ctx.fill();

    const compact = pw < 390;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = crlbBad ? P.amber : P.teal;
    ctx.textAlign = 'left';
    const crlbTxt = Number.isFinite(crlbScaled)
      ? `${meta.symbol} ± CRLB (±${crlbScaled.toFixed(meta.decimals)})`
      : 'CRLB: ∞';
    ctx.fillText(crlbTxt, pad.left, 14);

    ctx.fillStyle = P.coral;
    ctx.textAlign = 'right';
    ctx.fillText(
      compact
        ? `Lo ${summary.railingLoPct.toFixed(0)}% · Hi ${summary.railingHiPct.toFixed(0)}%`
        : `Rail Lo ${summary.railingLoPct.toFixed(0)}% · Hi ${summary.railingHiPct.toFixed(0)}%`,
      pad.left + pw,
      14
    );

    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, pad.top + ph);
    ctx.lineTo(pad.left + pw, pad.top + ph);
    ctx.stroke();

    ctx.fillStyle = P.ink3;
    ctx.font = `10.5px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      `Fitted ${meta.hatSymbol} (${meta.unit}, N = 120)`,
      pad.left + pw / 2,
      h - 6
    );

    return hitTargets;
  }

  function renderCaterpillarPanel(canvas, exp, activeParam, hoveredTestIdx) {
    if (!canvas || !exp) return [];
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const meta = PARAM_META[activeParam] || PARAM_META.Ds;
    const summary = exp.paramSummaries[activeParam] || exp.paramSummaries.Ds;
    const cmode = ['adaptive', 'iw'].includes(exp.params.conformalMode) ? exp.params.conformalMode : 'constant';
    const confSummary = cmode === 'iw' && summary.iw ? summary.iw : cmode === 'adaptive' ? summary.adaptive : summary.constant;
    const hasBayes = Boolean(exp.params.bayesOverlay && summary.bayes);

    const pad = { top: 18, right: 16, bottom: 28, left: 48 };
    const pw = w - pad.left - pad.right;
    const nTracks = hasBayes ? 3 : 2;
    const gap = hasBayes ? 16 : 22;
    const trackH = (h - pad.top - pad.bottom - gap * (nTracks - 1)) / nTracks;
    const compact = pw < 470;

    // Sort test voxels by fitted active parameter
    const sorted = exp.testResults
      .map((tr) => ({ tr, iv: tr.byParam[activeParam] }))
      .sort((a, b) => a.iv.hat - b.iv.hat);
    const n = sorted.length;

    const minY = meta.plotMin;
    const maxY = meta.plotMax;
    const calTrueScaled =
      (activeParam === 'f' ? exp.params.trueF : activeParam === 'D' ? exp.params.trueD : exp.params.trueDs) *
      meta.scale;
    const testTrueScaled = sorted.length ? sorted[0].iv.trueVal * meta.scale : calTrueScaled;
    const hasDriftedTruth = Math.abs(testTrueScaled - calTrueScaled) > 1e-6;

    const barHits = [];

    function drawTrack(topY, title, shortTitle, trackType) {
      const yOfVal = (vScaled) => topY + trackH * (1 - clamp((vScaled - minY) / (maxY - minY), 0, 1));
      const isConf = trackType === 'conformal';
      const isBayes = trackType === 'bayes';

      ctx.fillStyle = P.trackBg;
      ctx.fillRect(pad.left, topY, pw, trackH);

      ctx.strokeStyle = P.grid;
      ctx.lineWidth = 1;
      ctx.font = `10px ${P.mono}`;
      ctx.fillStyle = P.ink3;
      ctx.textAlign = 'right';
      for (let t = 0; t < meta.catTicks.length; t++) {
        if (hasBayes && t % 2 === 1 && meta.catTicks.length > 4) continue;
        const y = yOfVal(meta.catTicks[t]);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + pw, y);
        ctx.stroke();
        ctx.fillText(
          activeParam === 'Ds' ? String(meta.catTicks[t]) : meta.catTicks[t].toFixed(1),
          pad.left - 6,
          y + 3
        );
      }

      const covPct = isConf
        ? confSummary.coveragePct
        : isBayes
          ? summary.bayes.coveragePct
          : summary.naiveCoveragePct;
      const targetPct = exp.params.coverage * 100;
      const widthScaled = isConf
        ? confSummary.meanWidthScaled
        : isBayes
          ? summary.bayes.meanWidthScaled
          : summary.meanNaiveWidthScaled;
      const healthy = covPct >= targetPct - 5.5;

      ctx.textAlign = 'left';
      ctx.font = `600 ${compact ? '9.5px' : '10.5px'} ${P.mono}`;
      ctx.fillStyle = isConf ? P.teal : isBayes ? P.violet : P.goldPale;
      ctx.fillText(compact ? shortTitle : title, pad.left + 6, topY + 12);

      ctx.textAlign = 'right';
      ctx.fillStyle = healthy ? P.emerald : P.coral;
      ctx.fillText(
        compact
          ? `Cov ${covPct.toFixed(0)}% · W ${widthScaled.toFixed(meta.decimals)}`
          : `Cov ${covPct.toFixed(1)}% (target ${targetPct.toFixed(0)}%) · Mean W: ${widthScaled.toFixed(meta.decimals)}`,
        pad.left + pw - 6,
        topY + 12
      );

      for (let i = 0; i < n; i++) {
        const { tr, iv } = sorted[i];
        const testIdx = tr.testIndex - 1;
        const x = pad.left + ((i + 0.5) / n) * pw;
        const lo = (isConf ? iv.confLo : isBayes ? iv.bayesLo : iv.naiveLo) * meta.scale;
        const hi = (isConf ? iv.confHi : isBayes ? iv.bayesHi : iv.naiveHi) * meta.scale;
        const hit = isConf ? iv.confHit : isBayes ? iv.bayesHit : iv.naiveHit;
        const hat = (isBayes && Number.isFinite(iv.bayesHat) ? iv.bayesHat : iv.hat) * meta.scale;

        const yLo = yOfVal(lo);
        const yHi = yOfVal(hi);
        const yHat = yOfVal(hat);
        const isHovered = testIdx === hoveredTestIdx;

        if (isHovered) {
          ctx.fillStyle = P.goldDim;
          ctx.fillRect(x - 4, topY, 8, trackH);
        }

        const hitStroke = isConf ? P.tealLine : isBayes ? P.violet : P.goldLine;
        const hitDot = isConf ? P.teal : isBayes ? P.violet : P.goldPale;
        ctx.strokeStyle = isHovered ? P.ink : hit ? hitStroke : P.coral;
        ctx.lineWidth = isHovered ? 2.8 : hit ? 1.5 : 2.0;
        ctx.beginPath();
        ctx.moveTo(x, yHi);
        ctx.lineTo(x, yLo);
        ctx.stroke();

        ctx.fillStyle = isHovered ? P.goldBright : hit ? hitDot : P.coral;
        ctx.beginPath();
        ctx.arc(x, yHat, isHovered ? 3.8 : hit ? 1.9 : 2.4, 0, Math.PI * 2);
        ctx.fill();

        if (trackType === 'naive') {
          barHits.push({ x, testIndex: testIdx });
        }
      }

      // True reference line
      const yTrue = yOfVal(testTrueScaled);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(pad.left, yTrue);
      ctx.lineTo(pad.left + pw, yTrue);
      ctx.stroke();
      if (hasDriftedTruth) {
        const yCal = yOfVal(calTrueScaled);
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = P.ink3;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(pad.left, yCal);
        ctx.lineTo(pad.left + pw, yCal);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = P.axis;
      ctx.lineWidth = 1;
      ctx.strokeRect(pad.left, topY, pw, trackH);
    }

    drawTrack(
      pad.top,
      `A. Naive Asymptotic [${meta.hatSymbol} ± z·√CRLB_local]`,
      'A. Naive CRLB',
      'naive'
    );

    const confPrefix = hasBayes ? 'C.' : 'B.';
    const confTitle =
      cmode === 'iw'
        ? `${confPrefix} Importance-Weighted Conformal (q̂_w = ${confSummary.qHatScaled.toFixed(2)})`
        : cmode === 'adaptive'
          ? `${confPrefix} Adaptive CRLB Conformal (q̂_w = ${confSummary.qHatScaled.toFixed(2)})`
          : `${confPrefix} Constant Split-Conformal (q̂ = ±${confSummary.qHatScaled.toFixed(meta.decimals)})`;
    const confShort =
      cmode === 'iw'
        ? `${confPrefix} IW (q=${confSummary.qHatScaled.toFixed(2)})`
        : cmode === 'adaptive'
          ? `${confPrefix} Adaptive (q=${confSummary.qHatScaled.toFixed(2)})`
          : `${confPrefix} Split (q̂=${confSummary.qHatScaled.toFixed(meta.decimals)})`;

    if (hasBayes) {
      drawTrack(
        pad.top + trackH + gap,
        `B. Bayesian Credible (Laplace/MH Posterior)`,
        'B. Bayes CI',
        'bayes'
      );
      drawTrack(pad.top + 2 * (trackH + gap), confTitle, confShort, 'conformal');
    } else {
      drawTrack(pad.top + trackH + gap, confTitle, confShort, 'conformal');
    }

    ctx.fillStyle = P.ink3;
    ctx.font = `10.5px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      compact
        ? `60 Test Voxels (sorted by ${meta.hatSymbol}) — Hover/Tap for Voxel Link`
        : `60 Held-Out Test Voxels (sorted by ${meta.hatSymbol}) — Hover or tap any bar to highlight across Panels 01–03`,
      pad.left + pw / 2,
      h - 8
    );

    return { barHits, pad, pw, topY: pad.top, bottomY: pad.top + nTracks * trackH + (nTracks - 1) * gap };
  }

  function renderWallMapPanel(canvas, wallMap, state) {
    if (!canvas || !wallMap) return null;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);

    const pad = { top: 18, right: 48, bottom: 38, left: 48 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const { nCols, nRows, snrMin, snrMax, dsMin, dsMax, relCrlbGrid, contourSnr } = wallMap;
    const cellW = pw / nCols;
    const cellH = ph / nRows;

    const xOfSnr = (s) => pad.left + ((s - snrMin) / (snrMax - snrMin)) * pw;
    const yOfDs = (ds) => pad.top + ph * (1 - (ds - dsMin) / (dsMax - dsMin));

    // Draw smooth heatmap cells
    for (let r = 0; r < nRows; r++) {
      const y = pad.top + ph - (r + 1) * cellH;
      for (let c = 0; c < nCols; c++) {
        const val = relCrlbGrid[r * nCols + c];
        const rgb = wallMapRGB(val, P.isLight);
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fillRect(pad.left + c * cellW, y, cellW + 0.6, cellH + 0.6);
      }
    }

    // Dashed contour line where CRLB(D*)/D* = 0.50
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, pw, ph);
    ctx.clip();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = P.contour;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    let started = false;
    for (let r = 0; r < nRows; r++) {
      const s = contourSnr[r];
      if (!Number.isFinite(s) || s < snrMin - 5 || s > snrMax + 25) continue;
      const ds = dsMin + (r / (nRows - 1)) * (dsMax - dsMin);
      const x = xOfSnr(s);
      const y = yOfDs(ds);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Live metallic-gold crosshair at current (SNR, True D*)
    const cx = clamp(xOfSnr(state.snr), pad.left, pad.left + pw);
    const cy = clamp(yOfDs(state.Ds_e3), pad.top, pad.top + ph);
    ctx.save();
    ctx.strokeStyle = P.isLight ? '#121b2d' : '#f7f4ec';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, pad.top);
    ctx.lineTo(cx, pad.top + ph);
    ctx.moveTo(pad.left, cy);
    ctx.lineTo(pad.left + pw, cy);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = P.goldBright;
    ctx.strokeStyle = P.isLight ? '#121b2d' : '#090e18';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Axes ticks
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const sTick of [10, 30, 50, 75, 100]) {
      const x = xOfSnr(sTick);
      ctx.fillText(String(sTick), x, pad.top + ph + 14);
    }
    ctx.textAlign = 'right';
    for (const dTick of [10, 30, 50, 75, 100]) {
      const y = yOfDs(dTick);
      ctx.fillText(String(dTick), pad.left - 6, y + 3.5);
    }

    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, pw, ph);

    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    ctx.fillText('Baseline SNR (b = 0)', pad.left + pw / 2, h - 6);
    ctx.save();
    ctx.translate(13, pad.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('True D* (×10⁻³ mm²/s)', 0, 0);
    ctx.restore();

    // Colorbar on right
    const cbX = pad.left + pw + 10;
    const cbW = 11;
    for (let k = 0; k < 40; k++) {
      const t = 1 - k / 39;
      const val = 0.08 + t * 1.32;
      const rgb = wallMapRGB(val, P.isLight);
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.fillRect(cbX, pad.top + (k / 40) * ph, cbW, ph / 40 + 1);
    }
    ctx.strokeStyle = P.axis;
    ctx.strokeRect(cbX, pad.top, cbW, ph);
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'left';
    ctx.font = `9.5px ${P.mono}`;
    ctx.fillText('≥1.4', cbX + cbW + 3, pad.top + 8);
    ctx.fillText('0.50', cbX + cbW + 3, pad.top + ph * 0.65);
    ctx.fillText('0.1', cbX + cbW + 3, pad.top + ph);

    return { pad, pw, ph, snrMin, snrMax, dsMin, dsMax };
  }

  // --------------------------------------------------------------------------
  // 3. Canvas Renderers — Tab 2 (2D Synthetic Tissue Phantom) & Tab 1/4 v4 Views
  // --------------------------------------------------------------------------
  function renderSinglePhantomCanvas(
    canvas,
    phantom,
    mode,
    activeParam,
    selectedPixel,
    showRailOverlay,
    extraOpts = {}
  ) {
    if (!canvas || !phantom) return null;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const meta = PARAM_META[activeParam] || PARAM_META.Ds;
    const N = phantom.size;

    const pad = { top: 10, right: 12, bottom: 38, left: 12 };
    const size = Math.min(w - pad.left - pad.right, h - pad.top - pad.bottom);
    const x0 = pad.left + (w - pad.left - pad.right - size) / 2;
    const y0 = pad.top;
    const cell = size / N;

    let minVal = meta.min * meta.scale;
    let maxVal = activeParam === 'Ds' ? 125.0 : activeParam === 'f' ? 0.50 : 3.0;
    if (mode === 'width') {
      minVal = 0;
      maxVal = activeParam === 'Ds' ? 120.0 : activeParam === 'f' ? 0.35 : 1.2;
    }

    const trueArr = phantom.trueMaps[activeParam];
    const fitArr = phantom.fitMaps[activeParam];
    const widthArr = phantom.widthMaps[activeParam];
    const hitArr = phantom.hitMaps[activeParam];
    const railArr = phantom.railedMaps[activeParam];
    const tier1MaskOn = Boolean(extraOpts.tier1Mask);
    const tier3Suppressed =
      mode === 'fit' &&
      Boolean(extraOpts.tier3Enforce) &&
      phantom.summary &&
      phantom.summary.tier3Triggered &&
      activeParam === 'Ds';
    const abstOn = mode === 'hit' && Boolean(extraOpts.abstention) && extraOpts.abstMetrics;
    const clsMap = abstOn ? extraOpts.abstMetrics.clsMap : null;

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const idx = r * N + c;
        const reg = phantom.regionMask[idx];
        const px = x0 + c * cell;
        const py = y0 + r * cell;

        if (reg === 0) {
          ctx.fillStyle = P.airBg;
          ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
          continue;
        }

        if (mode === 'hit') {
          if (abstOn && clsMap) {
            const cls = clsMap[idx];
            ctx.fillStyle =
              cls === 3
                ? P.emerald
                : cls === 2
                ? P.amber
                : P.isLight
                ? '#475569'
                : '#334155';
          } else {
            ctx.fillStyle = hitArr[idx] ? P.teal : P.coral;
          }
          ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
          continue;
        }

        if (mode === 'fit' && tier1MaskOn && railArr[idx] !== 0) {
          // Tier 1 Excluded QC mask visual: dark slate + subtle diagonal hatch
          ctx.fillStyle = P.isLight ? '#cbd5e1' : '#1e293b';
          ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
          ctx.strokeStyle = P.isLight ? '#94a3b8' : '#475569';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(px + 1, py + cell - 1);
          ctx.lineTo(px + cell - 1, py + 1);
          ctx.stroke();
          continue;
        }

        const raw =
          mode === 'true'
            ? trueArr[idx] * meta.scale
            : mode === 'fit'
            ? fitArr[idx] * meta.scale
            : widthArr[idx];
        const t = (raw - minVal) / Math.max(maxVal - minVal, 1e-6);
        const rgb = viridisLuxuryRGB(t, P.isLight);
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fillRect(px, py, cell + 0.5, cell + 0.5);

        // Toggleable high-contrast coral speckle on bound-pinned voxels in Map 2
        if (mode === 'fit' && showRailOverlay && railArr[idx] !== 0) {
          ctx.strokeStyle = P.isLight ? '#9f1239' : '#fff1f2';
          ctx.fillStyle = P.coral;
          ctx.lineWidth = 1.0;
          ctx.fillRect(px + cell * 0.18, py + cell * 0.18, cell * 0.64, cell * 0.64);
          ctx.strokeRect(px + cell * 0.18, py + cell * 0.18, cell * 0.64, cell * 0.64);
        }
      }
    }

    if (tier3Suppressed) {
      ctx.fillStyle = P.isLight ? 'rgba(255, 241, 242, 0.84)' : 'rgba(9, 14, 24, 0.80)';
      ctx.fillRect(x0, y0, size, size);
      ctx.strokeStyle = P.coral;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(x0 + 6, y0 + size * 0.28, size - 12, size * 0.44);
      ctx.fillStyle = P.coral;
      ctx.textAlign = 'center';
      ctx.font = `700 11px ${P.mono}`;
      ctx.fillText('TIER 3 PROTOCOL GATE ACTIVE', x0 + size / 2, y0 + size * 0.43);
      ctx.fillStyle = P.ink;
      ctx.font = `10px ${P.mono}`;
      ctx.fillText('Voxel D* Suppressed (>50% Railing)', x0 + size / 2, y0 + size * 0.52);
      ctx.fillStyle = P.teal;
      ctx.fillText('Fallback: Report Segmented (D, f) / MAP', x0 + size / 2, y0 + size * 0.61);
    }

    // Frame border
    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, y0, size, size);

    // Synchronized crosshair
    if (selectedPixel) {
      const cx = x0 + (selectedPixel.col + 0.5) * cell;
      const cy = y0 + (selectedPixel.row + 0.5) * cell;
      ctx.save();
      ctx.strokeStyle = P.isLight ? '#121b2d' : '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx, y0);
      ctx.lineTo(cx, y0 + size);
      ctx.moveTo(x0, cy);
      ctx.lineTo(x0 + size, cy);
      ctx.stroke();
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 2.0;
      ctx.strokeRect(x0 + selectedPixel.col * cell - 1, y0 + selectedPixel.row * cell - 1, cell + 2, cell + 2);
      ctx.restore();
    }

    // Horizontal colorbar / legend at bottom
    const barY = y0 + size + 10;
    const barH = 9;
    ctx.font = `10px ${P.mono}`;
    if (mode === 'hit') {
      if (abstOn) {
        const sw = size / 3;
        ctx.fillStyle = P.emerald;
        ctx.fillRect(x0, barY, 10, barH);
        ctx.fillStyle = P.ink2;
        ctx.textAlign = 'left';
        ctx.fillText('Pos (>c)', x0 + 13, barY + 8);

        ctx.fillStyle = P.isLight ? '#475569' : '#334155';
        ctx.fillRect(x0 + sw, barY, 10, barH);
        ctx.fillStyle = P.ink2;
        ctx.fillText('Neg (<c)', x0 + sw + 13, barY + 8);

        ctx.fillStyle = P.amber;
        ctx.fillRect(x0 + sw * 2, barY, 10, barH);
        ctx.fillStyle = P.ink2;
        ctx.fillText('Abstain', x0 + sw * 2 + 13, barY + 8);
      } else {
        ctx.fillStyle = P.teal;
        ctx.fillRect(x0, barY, 12, barH);
        ctx.fillStyle = P.ink2;
        ctx.textAlign = 'left';
        ctx.fillText('Covered (Inside CI)', x0 + 16, barY + 8);
        ctx.fillStyle = P.coral;
        ctx.fillRect(x0 + size * 0.56, barY, 12, barH);
        ctx.fillStyle = P.ink2;
        ctx.fillText('Missed', x0 + size * 0.56 + 16, barY + 8);
      }
    } else {
      for (let k = 0; k < 48; k++) {
        const rgb = viridisLuxuryRGB(k / 47, P.isLight);
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fillRect(x0 + (k / 48) * size, barY, size / 48 + 1, barH);
      }
      ctx.strokeStyle = P.axis;
      ctx.strokeRect(x0, barY, size, barH);
      ctx.fillStyle = P.ink3;
      ctx.textAlign = 'left';
      ctx.fillText(minVal.toFixed(meta.decimals), x0, barY + 21);
      ctx.textAlign = 'center';
      ctx.fillText(`${mode === 'width' ? 'Width' : meta.symbol} (${meta.unit})`, x0 + size / 2, barY + 21);
      ctx.textAlign = 'right';
      ctx.fillText(maxVal.toFixed(meta.decimals), x0 + size, barY + 21);
    }

    return { x0, y0, size, N };
  }

  function renderPhantomVoxelPlot(canvas, phantom, row, col) {
    if (!canvas || !phantom) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const N = phantom.size;
    const idx = row * N + col;
    const fgIdx = phantom.fgIndexByPixel[idx];
    if (fgIdx < 0) return;

    const sched = phantom.testSchedule;
    const nMeas = phantom.nMeasTest;
    const yStart = fgIdx * nMeas;
    const yPts = phantom.noisySignals.subarray(yStart, yStart + nMeas);

    const trueD = phantom.trueMaps.D[idx];
    const trueDs = phantom.trueMaps.Ds[idx];
    const trueF = phantom.trueMaps.f[idx];
    const fitD = phantom.fitMaps.D[idx];
    const fitDs = phantom.fitMaps.Ds[idx];
    const fitF = phantom.fitMaps.f[idx];

    const pad = { top: 14, right: 14, bottom: 30, left: 42 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;
    const bMax = Math.max(800, ...sched.b);
    const xOfB = (b) => pad.left + (b / bMax) * pw;
    const yOfS = (s) => pad.top + ph * (1 - clamp(s / 1.12, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const bt of [0, 200, 400, 600, 800]) {
      const x = xOfB(bt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(bt), x, pad.top + ph + 13);
    }
    ctx.textAlign = 'right';
    for (const yt of [0, 0.5, 1.0]) {
      const y = yOfS(yt);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(yt.toFixed(1), pad.left - 5, y + 3);
    }

    const minTe = sched.is2D && sched.uniqueTE ? sched.uniqueTE[0] : null;
    const wp0 = minTe ? Math.exp(-minTe / (sched.t2p || T2_P_MS)) : 1.0;
    const wt0 = minTe ? Math.exp(-minTe / (sched.t2t || T2_T_MS)) : 1.0;

    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k <= 80; k++) {
      const b = (k / 80) * bMax;
      const s = trueF * wp0 * Math.exp(-b * trueDs) + (1 - trueF) * wt0 * Math.exp(-b * trueD);
      if (k === 0) ctx.moveTo(xOfB(b), yOfS(s));
      else ctx.lineTo(xOfB(b), yOfS(s));
    }
    ctx.stroke();

    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = phantom.railedMaps.Ds[idx] ? P.coral : P.teal;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    for (let k = 0; k <= 80; k++) {
      const b = (k / 80) * bMax;
      const s = fitF * wp0 * Math.exp(-b * fitDs) + (1 - fitF) * wt0 * Math.exp(-b * fitD);
      if (k === 0) ctx.moveTo(xOfB(b), yOfS(s));
      else ctx.lineTo(xOfB(b), yOfS(s));
    }
    ctx.stroke();
    ctx.restore();

    for (let m = 0; m < nMeas; m++) {
      if (sched.is2D && sched.te && Math.abs(sched.te[m] - minTe) > 1e-6) continue;
      ctx.fillStyle = P.navyAbyss;
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(xOfB(sched.b[m]), yOfS(yPts[m]), 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
  }

  function renderBlandAltmanPanel(canvas, rescanObj, activeParam) {
    if (!canvas || !rescanObj) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const meta = PARAM_META[activeParam] || PARAM_META.Ds;
    const pts = rescanObj.points || [];
    if (!pts.length) return;

    const pad = { top: 20, right: 20, bottom: 34, left: 54 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    let minX = Infinity;
    let maxX = -Infinity;
    let maxAbsY = Math.max(Math.abs(rescanObj.loaHi), Math.abs(rescanObj.loaLo), 1e-3);
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].mean < minX) minX = pts[i].mean;
      if (pts[i].mean > maxX) maxX = pts[i].mean;
      const ad = Math.abs(pts[i].diff);
      if (ad > maxAbsY) maxAbsY = ad;
    }
    const spanX = Math.max(maxX - minX, (meta.max - meta.min) * meta.scale * 0.15);
    const xLo = minX - spanX * 0.08;
    const xHi = maxX + spanX * 0.08;
    const yLim = maxAbsY * 1.18;

    const xOf = (v) => pad.left + ((v - xLo) / Math.max(xHi - xLo, 1e-9)) * pw;
    const yOf = (v) => pad.top + ph * (0.5 - v / (2 * yLim));

    // Shaded 95% LoA band
    const yLoaHi = yOf(rescanObj.loaHi);
    const yLoaLo = yOf(rescanObj.loaLo);
    ctx.fillStyle = P.goldDim;
    ctx.fillRect(pad.left, Math.min(yLoaHi, yLoaLo), pw, Math.abs(yLoaLo - yLoaHi));

    // Horizontal reference lines (0, meanDiff, LoA)
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, yOf(0));
    ctx.lineTo(pad.left + pw, yOf(0));
    ctx.stroke();

    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pad.left, yOf(rescanObj.meanDiff));
    ctx.lineTo(pad.left + pw, yOf(rescanObj.meanDiff));
    ctx.stroke();

    ctx.strokeStyle = P.coral;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(pad.left, yLoaHi);
    ctx.lineTo(pad.left + pw, yLoaHi);
    ctx.moveTo(pad.left, yLoaLo);
    ctx.lineTo(pad.left + pw, yLoaLo);
    ctx.stroke();
    ctx.restore();

    // Points
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      ctx.fillStyle = p.railedEither ? P.coral : P.teal;
      ctx.beginPath();
      ctx.arc(xOf(p.mean), yOf(p.diff), p.railedEither ? 4.2 : 3.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Labels & Axes
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'right';
    ctx.fillText(`+${yLim.toFixed(meta.decimals)}`, pad.left - 6, pad.top + 8);
    ctx.fillText('0', pad.left - 6, yOf(0) + 3);
    ctx.fillText(`−${yLim.toFixed(meta.decimals)}`, pad.left - 6, pad.top + ph);

    ctx.fillStyle = P.coral;
    ctx.textAlign = 'left';
    ctx.fillText(`+1.96 SD: ${rescanObj.loaHi.toFixed(meta.decimals)}`, pad.left + 6, Math.max(pad.top + 10, yLoaHi - 4));
    ctx.fillText(`−1.96 SD: ${rescanObj.loaLo.toFixed(meta.decimals)}`, pad.left + 6, Math.min(pad.top + ph - 4, yLoaLo + 12));

    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    ctx.fillText(`Mean of Scan 1 & Scan 2 (${meta.symbol} ${meta.unit})`, pad.left + pw / 2, h - 8);
    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
  }

  function renderClinicalPreviewCanvas(canvas, sliceInfo) {
    if (!canvas || !sliceInfo || !sliceInfo.sliceSignals) return null;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const { nx, ny, nb, sliceSignals, bIdx, roiBox, dragBox, fgMask } = sliceInfo;

    const pad = { top: 8, right: 8, bottom: 24, left: 8 };
    const size = Math.min(w - pad.left - pad.right, h - pad.top - pad.bottom);
    const x0 = pad.left + (w - pad.left - pad.right - size) / 2;
    const y0 = pad.top;
    const cw = size / Math.max(nx, 1);
    const ch = size / Math.max(ny, 1);

    const nPix = nx * ny;
    const vals = new Float32Array(nPix);
    let maxVal = 1e-6;
    for (let i = 0; i < nPix; i++) {
      const v = Math.max(0, sliceSignals[i * nb + bIdx] || 0);
      vals[i] = v;
      if (v > maxVal) maxVal = v;
    }

    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        const idx = r * nx + c;
        const g = Math.round(clamp(vals[idx] / maxVal, 0, 1) * 245);
        ctx.fillStyle = `rgb(${g},${g},${g})`;
        ctx.fillRect(x0 + c * cw, y0 + r * ch, cw + 0.5, ch + 0.5);
        if (fgMask && fgMask[idx] === 1) {
          ctx.fillStyle = 'rgba(45, 212, 191, 0.14)';
          ctx.fillRect(x0 + c * cw, y0 + r * ch, cw + 0.5, ch + 0.5);
        }
      }
    }

    const activeBox = dragBox || roiBox;
    if (activeBox) {
      ctx.save();
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(
        x0 + activeBox.x0 * cw,
        y0 + activeBox.y0 * ch,
        (activeBox.x1 - activeBox.x0 + 1) * cw,
        (activeBox.y1 - activeBox.y0 + 1) * ch
      );
      ctx.restore();
    }

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(x0, y0, size, size);
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    ctx.fillText(`Axial ${nx}×${ny} · Drag rectangle to restrict audit ROI`, x0 + size / 2, h - 6);

    return { x0, y0, size, nx, ny };
  }

  function renderClinicalParamCanvas(canvas, audit, mapKey, selectedPixel) {
    if (!canvas || !audit) return null;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const nx = audit.nx;
    const ny = audit.ny;
    const pad = { top: 8, right: 10, bottom: 36, left: 10 };
    const size = Math.min(w - pad.left - pad.right, h - pad.top - pad.bottom);
    const x0 = pad.left + (w - pad.left - pad.right - size) / 2;
    const y0 = pad.top;
    const cw = size / Math.max(nx, 1);
    const ch = size / Math.max(ny, 1);

    let minVal = 0;
    let maxVal = 100;
    let unit = '';
    let dec = 1;
    let scale = 1;
    let arr = audit.dsMap;

    if (mapKey === 's0') {
      arr = audit.s0Map;
      let mx = 1;
      for (let i = 0; i < arr.length; i++) if (arr[i] > mx) mx = arr[i];
      maxVal = mx;
      unit = 'a.u.';
      dec = 0;
    } else if (mapKey === 'd') {
      arr = audit.dMap;
      minVal = 0.1;
      maxVal = 3.2;
      scale = 1e3;
      unit = '×10⁻³';
      dec = 2;
    } else if (mapKey === 'f') {
      arr = audit.fMap;
      minVal = 0.0;
      maxVal = 0.5;
      scale = 1;
      unit = 'frac';
      dec = 2;
    } else {
      arr = audit.dsMap;
      minVal = 3.0;
      maxVal = 125.0;
      scale = 1e3;
      unit = '×10⁻³';
      dec = 1;
    }

    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        const idx = r * nx + c;
        const px = x0 + c * cw;
        const py = y0 + r * ch;
        if (!audit.auditedMask[idx]) {
          ctx.fillStyle = P.airBg;
          ctx.fillRect(px, py, cw + 0.5, ch + 0.5);
          continue;
        }
        const v = arr[idx] * scale;
        const t = (v - minVal) / Math.max(maxVal - minVal, 1e-6);
        const rgb = viridisLuxuryRGB(t, P.isLight);
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fillRect(px, py, cw + 0.5, ch + 0.5);

        if (mapKey === 'ds' && audit.railedMap[idx] !== 0) {
          ctx.fillStyle = P.coral;
          ctx.strokeStyle = P.isLight ? '#9f1239' : '#fff1f2';
          ctx.lineWidth = 0.8;
          ctx.fillRect(px + cw * 0.18, py + ch * 0.18, cw * 0.64, ch * 0.64);
          ctx.strokeRect(px + cw * 0.18, py + ch * 0.18, cw * 0.64, ch * 0.64);
        }
      }
    }

    if (selectedPixel) {
      ctx.save();
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 1.8;
      ctx.strokeRect(
        x0 + selectedPixel.col * cw - 1,
        y0 + selectedPixel.row * ch - 1,
        cw + 2,
        ch + 2
      );
      ctx.restore();
    }

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(x0, y0, size, size);

    const barY = y0 + size + 9;
    const barH = 9;
    for (let k = 0; k < 48; k++) {
      const rgb = viridisLuxuryRGB(k / 47, P.isLight);
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.fillRect(x0 + (k / 48) * size, barY, size / 48 + 1, barH);
    }
    ctx.strokeStyle = P.axis;
    ctx.strokeRect(x0, barY, size, barH);
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'left';
    ctx.fillText(minVal.toFixed(dec), x0, barY + 21);
    ctx.textAlign = 'center';
    ctx.fillText(`${mapKey.toUpperCase()} (${unit})`, x0 + size / 2, barY + 21);
    ctx.textAlign = 'right';
    ctx.fillText(maxVal.toFixed(dec), x0 + size, barY + 21);

    return { x0, y0, size, nx, ny };
  }

  function renderAuditorVoxelPlot(canvas, audit, row, col) {
    if (!canvas || !audit) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const idx = row * audit.nx + col;
    const normIdx = audit.normIndexByPixel ? audit.normIndexByPixel[idx] : -1;
    if (normIdx < 0) return;

    const bVals = audit.bValues;
    const nb = bVals.length;
    const yStart = normIdx * nb;
    const yPts = audit.normSignals.subarray(yStart, yStart + nb);

    const fitD = audit.dMap[idx];
    const fitDs = audit.dsMap[idx];
    const fitF = audit.fMap[idx];
    const railed = audit.railedMap[idx] !== 0;

    const pad = { top: 14, right: 14, bottom: 30, left: 42 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;
    const bMax = Math.max(800, ...bVals);
    const xOfB = (b) => pad.left + (b / bMax) * pw;
    const yOfS = (s) => pad.top + ph * (1 - clamp(s / 1.15, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const bt of [0, Math.round(bMax * 0.25), Math.round(bMax * 0.5), Math.round(bMax * 0.75), bMax]) {
      const x = xOfB(bt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(bt), x, pad.top + ph + 13);
    }
    ctx.textAlign = 'right';
    for (const yt of [0, 0.5, 1.0]) {
      const y = yOfS(yt);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(yt.toFixed(1), pad.left - 5, y + 3);
    }

    ctx.strokeStyle = railed ? P.coral : P.gold;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    for (let k = 0; k <= 80; k++) {
      const b = (k / 80) * bMax;
      const s = fitF * Math.exp(-b * fitDs) + (1 - fitF) * Math.exp(-b * fitD);
      if (k === 0) ctx.moveTo(xOfB(b), yOfS(s));
      else ctx.lineTo(xOfB(b), yOfS(s));
    }
    ctx.stroke();

    for (let m = 0; m < nb; m++) {
      ctx.fillStyle = P.navyAbyss;
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(xOfB(bVals[m]), yOfS(yPts[m]), 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
  }

  // --------------------------------------------------------------------------
  // 4. Canvas Renderers — Tab 3 (A/B Protocol Bars & Greedy D-Optimal b-Ruler)
  // --------------------------------------------------------------------------
  function renderABBarsPanel(canvas, ab) {
    if (!canvas || !ab) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 26, right: 20, bottom: 26, left: 130 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const meta = PARAM_META[ab.activeParam] || PARAM_META.Ds;
    const rows = [
      {
        label: 'D* Railing (%)',
        a: ab.a.railingDsPct,
        b: ab.b.railingDsPct,
        maxV: Math.max(25, ab.a.railingDsPct, ab.b.railingDsPct),
        fmt: (v) => `${v.toFixed(1)}%`,
      },
      {
        label: `CRLB(${meta.symbol})`,
        a: Number.isFinite(ab.a.crlbActive) ? ab.a.crlbActive : 120,
        b: Number.isFinite(ab.b.crlbActive) ? ab.b.crlbActive : 120,
        maxV: Math.max(1e-6, ab.a.crlbActive, ab.b.crlbActive, 30),
        fmt: (v) => (v >= 119 && !Number.isFinite(ab.a.crlbActive) ? '∞' : v.toFixed(meta.decimals)),
      },
      {
        label: 'Conformal Cov (%)',
        a: ab.a.conformalCoveragePct,
        b: ab.b.conformalCoveragePct,
        maxV: 100,
        fmt: (v) => `${v.toFixed(1)}%`,
      },
      {
        label: 'Mean Width',
        a: ab.a.meanWidthScaled,
        b: ab.b.meanWidthScaled,
        maxV: Math.max(1e-6, ab.a.meanWidthScaled, ab.b.meanWidthScaled),
        fmt: (v) => v.toFixed(meta.decimals),
      },
    ];

    // Legend at top
    ctx.font = `10.5px ${P.mono}`;
    ctx.fillStyle = P.gold;
    ctx.fillRect(pad.left, 8, 10, 10);
    ctx.fillStyle = P.ink2;
    ctx.textAlign = 'left';
    ctx.fillText(`A: ${ab.a.shortLabel}`, pad.left + 14, 17);

    const xB = pad.left + pw * 0.48;
    ctx.fillStyle = P.teal;
    ctx.fillRect(xB, 8, 10, 10);
    ctx.fillStyle = P.ink2;
    ctx.fillText(`B: ${ab.b.shortLabel}`, xB + 14, 17);

    const rowH = ph / rows.length;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const cy = pad.top + i * rowH;
      const barH = Math.min(12, rowH * 0.28);

      ctx.fillStyle = P.ink2;
      ctx.font = `10.5px ${P.mono}`;
      ctx.textAlign = 'right';
      ctx.fillText(r.label, pad.left - 10, cy + rowH * 0.54);

      const wa = clamp(r.a / Math.max(r.maxV, 1e-9), 0.02, 1) * (pw - 52);
      const wb = clamp(r.b / Math.max(r.maxV, 1e-9), 0.02, 1) * (pw - 52);

      ctx.fillStyle = P.goldBarFill;
      ctx.strokeStyle = P.gold;
      ctx.fillRect(pad.left, cy + rowH * 0.2, wa, barH);
      ctx.strokeRect(pad.left, cy + rowH * 0.2, wa, barH);

      ctx.fillStyle = P.tealLine;
      ctx.strokeStyle = P.teal;
      ctx.fillRect(pad.left, cy + rowH * 0.2 + barH + 4, wb, barH);
      ctx.strokeRect(pad.left, cy + rowH * 0.2 + barH + 4, wb, barH);

      ctx.fillStyle = P.ink2;
      ctx.textAlign = 'left';
      ctx.font = `10px ${P.mono}`;
      ctx.fillText(r.fmt(r.a), pad.left + wa + 6, cy + rowH * 0.2 + barH - 1);
      ctx.fillText(r.fmt(r.b), pad.left + wb + 6, cy + rowH * 0.2 + barH * 2 + 3);
    }
  }

  function renderBRulerPanel(canvas, opt) {
    if (!canvas || !opt) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 20, bottom: 32, left: 44 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    // Sqrt b-scale [0..1000] spreads low-b [0..100] visually cleanly!
    const xOfB = (b) => pad.left + (Math.sqrt(clamp(b, 0, 1000)) / Math.sqrt(1000)) * pw;

    const curveH = ph * 0.45;
    const rulerTop = pad.top + curveH + 14;
    const yOfS = (s) => pad.top + curveH * (1 - clamp(s / 1.05, 0, 1));

    // Shaded Rician noise floor (< 2/SNR)
    const yFloor = yOfS(opt.floorThresh);
    ctx.fillStyle = P.coralDim;
    ctx.fillRect(pad.left, yFloor, pw, pad.top + curveH - yFloor);

    // Signal curve across candidate grid
    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let i = 0; i < opt.candidates.length; i++) {
      const c = opt.candidates[i];
      const x = xOfB(c.b);
      const y = yOfS(c.sClean);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 2/SNR dashed line
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = P.coral;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pad.left, yFloor);
    ctx.lineTo(pad.left + pw, yFloor);
    ctx.stroke();
    ctx.restore();

    ctx.font = `9.5px ${P.mono}`;
    ctx.fillStyle = P.coral;
    ctx.textAlign = 'right';
    ctx.fillText(`Rician 2σ floor (${opt.floorThresh.toFixed(3)})`, pad.left + pw - 4, Math.max(pad.top + 11, yFloor - 4));

    // Axis ticks (sqrt b)
    ctx.strokeStyle = P.grid;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const bt of [0, 15, 50, 100, 200, 400, 600, 800, 1000]) {
      const x = xOfB(bt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(bt), x, pad.top + ph + 15);
    }

    // Track 1: Current Schedule b-values
    const yCurr = rulerTop + 16;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'left';
    ctx.fillText('Current:', pad.left + 2, yCurr - 10);
    ctx.strokeStyle = P.axis;
    ctx.beginPath();
    ctx.moveTo(pad.left, yCurr);
    ctx.lineTo(pad.left + pw, yCurr);
    ctx.stroke();

    const uniqueCurrent = Array.from(new Set(opt.currentB));
    for (let i = 0; i < uniqueCurrent.length; i++) {
      const x = xOfB(uniqueCurrent[i]);
      ctx.fillStyle = P.gold;
      ctx.beginPath();
      ctx.arc(x, yCurr, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Track 2: Suggested Optimal + Discarded Deep Noise Floor Points
    const yOpt = rulerTop + 56;
    ctx.fillStyle = P.teal;
    ctx.textAlign = 'left';
    ctx.fillText(`Optimal (N=${opt.budget}):`, pad.left + 2, yOpt - 11);
    ctx.strokeStyle = P.axis;
    ctx.beginPath();
    ctx.moveTo(pad.left, yOpt);
    ctx.lineTo(pad.left + pw, yOpt);
    ctx.stroke();

    for (let i = 0; i < opt.candidates.length; i++) {
      const c = opt.candidates[i];
      const x = xOfB(c.b);
      if (c.belowFloor) {
        ctx.strokeStyle = P.coral;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x - 4, yOpt - 4);
        ctx.lineTo(x + 4, yOpt + 4);
        ctx.moveTo(x + 4, yOpt - 4);
        ctx.lineTo(x - 4, yOpt + 4);
        ctx.stroke();
      }
      if (c.count > 0) {
        ctx.fillStyle = c.belowFloor ? P.amber : P.teal;
        ctx.strokeStyle = P.navyAbyss;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(x, yOpt, 4.8 + Math.min(c.count - 1, 3) * 1.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (c.count > 1) {
          ctx.fillStyle = P.ink;
          ctx.textAlign = 'center';
          ctx.font = `9px ${P.mono}`;
          ctx.fillText(`×${c.count}`, x, yOpt + 14);
        }
      }
    }

    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('b-value (s/mm², √b spacing) — Coral ✕ marks points below 2σ Rician floor', pad.left + pw / 2, h - 6);
  }

  function renderShiftPowerCanvas(canvas, shiftMon, activeNTest) {
    if (!canvas || !shiftMon || !shiftMon.powerCurve) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 14, right: 16, bottom: 24, left: 44 };
    const pw = Math.max(40, w - pad.left - pad.right);
    const ph = Math.max(40, h - pad.top - pad.bottom);

    const curve = shiftMon.powerCurve;
    const nPts = curve.length;
    const xOfIdx = (i) => pad.left + (nPts > 1 ? (i / (nPts - 1)) * pw : pw * 0.5);
    const yOfPct = (pct) => pad.top + ph * (1 - clamp(pct / 100.0, 0, 1));

    ctx.fillStyle = P.trackBg;
    ctx.fillRect(pad.left, pad.top, pw, ph);

    // Grid & 80% detection power line
    ctx.font = `9.5px ${P.mono}`;
    ctx.textAlign = 'right';
    [0, 50, 80, 100].forEach((tick) => {
      const y = yOfPct(tick);
      ctx.save();
      ctx.strokeStyle = tick === 80 ? P.goldLine : P.grid;
      if (tick === 80) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = P.ink3;
      ctx.fillText(`${tick}%`, pad.left - 6, y + 3);
    });

    function drawPowerLine(getter, color, widthPx) {
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.beginPath();
      for (let i = 0; i < nPts; i++) {
        const x = xOfIdx(i);
        const y = yOfPct(getter(curve[i]));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    drawPowerLine((pt) => pt.fam1PowerPct, P.teal, 1.8);
    drawPowerLine((pt) => pt.fam2PowerPct, P.coral, 1.8);
    drawPowerLine((pt) => pt.combinedPowerPct, P.goldBright, 2.4);

    for (let i = 0; i < nPts; i++) {
      const pt = curve[i];
      const x = xOfIdx(i);
      const y = yOfPct(pt.combinedPowerPct);
      const isActive = pt.nTest === activeNTest;

      ctx.fillStyle = isActive ? P.goldBright : P.gold;
      ctx.beginPath();
      ctx.arc(x, y, isActive ? 5.2 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (isActive) {
        ctx.strokeStyle = P.contour;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      ctx.fillStyle = isActive ? P.goldBright : P.ink3;
      ctx.font = `${isActive ? '600 ' : ''}9.5px ${P.mono}`;
      ctx.textAlign = 'center';
      ctx.fillText(`N=${pt.nTest}`, x, h - 6);
    }

    // Compact legend top-left
    ctx.textAlign = 'left';
    ctx.font = `9.5px ${P.mono}`;
    ctx.fillStyle = P.goldBright;
    ctx.fillText('Union Power', pad.left + 8, pad.top + 12);
    ctx.fillStyle = P.teal;
    ctx.fillText('Fam1 (T²)', pad.left + 88, pad.top + 12);
    ctx.fillStyle = P.coral;
    ctx.fillText('Fam2 (KS)', pad.left + 156, pad.top + 12);

    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
  }

  function renderDCAPanel(canvas, dca) {
    if (!canvas || !dca || !dca.points || !dca.points.length) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 18, bottom: 28, left: 48 };
    const pw = Math.max(60, w - pad.left - pad.right);
    const ph = Math.max(60, h - pad.top - pad.bottom);

    const pts = dca.points;
    let yMax = Math.max(0.18, dca.prevalence * 1.12);
    let yMin = -0.08;
    for (let i = 0; i < pts.length; i++) {
      yMax = Math.max(yMax, pts[i].naive + 0.02, pts[i].conformalAbstain + 0.02);
      yMin = Math.min(yMin, Math.max(-0.22, pts[i].naive - 0.02));
    }
    const spanY = Math.max(yMax - yMin, 0.1);
    const xOfPt = (ptVal) => pad.left + clamp((ptVal - 0.05) / 0.75, 0, 1) * pw;
    const yOfNb = (nb) => pad.top + ph * (1 - clamp((nb - yMin) / spanY, 0, 1));

    ctx.fillStyle = P.trackBg;
    ctx.fillRect(pad.left, pad.top, pw, ph);

    // Zero net benefit line (Treat None)
    const yZero = yOfNb(0);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.ink3;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(pad.left, yZero);
    ctx.lineTo(pad.left + pw, yZero);
    ctx.stroke();
    ctx.restore();

    ctx.font = `9.5px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'right';
    [yMin, 0, yMax * 0.5, yMax].forEach((val) => {
      const y = yOfNb(val);
      ctx.strokeStyle = P.grid;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(val.toFixed(2), pad.left - 6, y + 3);
    });

    function drawCurve(field, color, widthPx, dashed = false) {
      ctx.save();
      if (dashed) ctx.setLineDash([5, 4]);
      ctx.strokeStyle = color;
      ctx.lineWidth = widthPx;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = xOfPt(pts[i].pt);
        const y = yOfNb(pts[i][field]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    drawCurve('treatAll', P.tealLine, 1.6, true);
    drawCurve('naive', P.coral, 2.0, false);
    drawCurve('conformalAbstain', P.goldBright, 2.6, false);

    ctx.textAlign = 'center';
    ctx.fillStyle = P.ink3;
    [0.05, 0.20, 0.40, 0.60, 0.80].forEach((t) => {
      ctx.fillText(t.toFixed(2), xOfPt(t), pad.top + ph + 14);
    });
    ctx.fillText('Decision Risk Threshold p_t', pad.left + pw * 0.5, h - 3);

    ctx.textAlign = 'left';
    ctx.fillStyle = P.ink3;
    ctx.fillText('Treat None = 0.00', pad.left + 8, Math.max(pad.top + 12, yZero - 6));

    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
  }

  function renderActiveCurveAndGainPanel(canvas, sim, stepK) {
    if (!canvas || !sim || !sim.steps || !sim.steps.length) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const snap = sim.steps[clamp(stepK, 0, sim.steps.length - 1)];
    const gainSnap = stepK < sim.steps.length - 1 ? sim.steps[stepK + 1] : snap;
    const bars = gainSnap.candidateBars && gainSnap.candidateBars.length
      ? gainSnap.candidateBars
      : (sim.steps[1] ? sim.steps[1].candidateBars : []);

    const pad = { top: 18, right: 16, bottom: 26, left: 48 };
    const pw = Math.max(80, w - pad.left - pad.right);
    const topH = Math.round((h - pad.top - pad.bottom - 26) * 0.58);
    const barTop = pad.top + topH + 22;
    const barH = Math.max(48, h - barTop - pad.bottom);

    const bMax = 1000;
    const xOfB = (bVal) => pad.left + (Math.sqrt(clamp(bVal, 0, bMax)) / Math.sqrt(bMax)) * pw;
    const yOfS = (sVal) => pad.top + topH * (1 - clamp(sVal / 1.15, 0, 1));

    // Upper Plot: Signal Decay + Noise Floor 2σ Band + Acquired Samples
    ctx.fillStyle = P.trackBg;
    ctx.fillRect(pad.left, pad.top, pw, topH);

    // 2σ Rician floor zone
    const yFloor = yOfS(sim.floorThresh);
    const yZero = yOfS(0);
    ctx.fillStyle = P.coralDim;
    ctx.fillRect(pad.left, yFloor, pw, Math.max(1, yZero - yFloor));
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.coral;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(pad.left, yFloor);
    ctx.lineTo(pad.left + pw, yFloor);
    ctx.stroke();
    ctx.restore();

    ctx.font = `9.5px ${P.mono}`;
    ctx.fillStyle = P.coral;
    ctx.textAlign = 'right';
    ctx.fillText(`2σ Floor (${sim.floorThresh.toFixed(2)})`, pad.left + pw - 6, Math.max(pad.top + 11, yFloor - 4));

    // Y ticks (0.0, 0.5, 1.0)
    [0.0, 0.5, 1.0].forEach((yv) => {
      const y = yOfS(yv);
      ctx.strokeStyle = P.grid;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillStyle = P.ink3;
      ctx.fillText(yv.toFixed(1), pad.left - 6, y + 3);
    });

    // True curve (teal) & Current step fitted curve (gold)
    const trueD = sim.D_e3 * 1e-3;
    const trueDs = sim.Ds_e3 * 1e-3;
    const nDense = 70;
    ctx.strokeStyle = P.tealLine;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i <= nDense; i++) {
      const bv = Math.pow(i / nDense, 2) * bMax;
      const sv = signal1D(bv, trueD, trueDs, sim.f);
      const x = xOfB(bv);
      const y = yOfS(sv);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    if (snap.fit) {
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let i = 0; i <= nDense; i++) {
        const bv = Math.pow(i / nDense, 2) * bMax;
        const sv = signal1D(bv, snap.fit.D, snap.fit.Ds, snap.fit.f);
        const x = xOfB(bv);
        const y = yOfS(sv);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Acquired Rician samples
    for (let m = 0; m < snap.acquiredB.length; m++) {
      const x = xOfB(snap.acquiredB[m]);
      const y = yOfS(snap.acquiredY[m]);
      const isLatest = m === snap.acquiredB.length - 1 && m > 0;
      ctx.fillStyle = isLatest ? P.goldBright : P.teal;
      ctx.beginPath();
      ctx.arc(x, y, isLatest ? 4.8 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (isLatest) {
        ctx.strokeStyle = P.contour;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, pw, topH);

    // Lower Plot: Candidate Fisher Gain Bars
    ctx.fillStyle = P.trackBg;
    ctx.fillRect(pad.left, barTop, pw, barH);
    let maxGain = 0.2;
    for (let i = 0; i < bars.length; i++) {
      const g = sim.nfGuard ? Math.max(bars[i].effectiveGain, bars[i].naiveGain * 0.15) : bars[i].naiveGain;
      if (g > maxGain) maxGain = g;
    }

    const barW = Math.max(6, Math.floor(pw / Math.max(bars.length, 1)) - 4);
    ctx.textAlign = 'center';
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      const cx = pad.left + ((i + 0.5) / bars.length) * pw;
      const gShow = bar.blocked && sim.nfGuard ? bar.naiveGain * 0.45 : (sim.nfGuard ? bar.effectiveGain : bar.naiveGain);
      const bh = Math.max(2, clamp(gShow / maxGain, 0, 1) * (barH - 16));
      const by = barTop + barH - bh;

      if (bar.isNext && stepK < sim.steps.length - 1) {
        ctx.fillStyle = P.goldBright;
      } else if (bar.blocked && sim.nfGuard) {
        ctx.fillStyle = P.coralBarFill;
      } else {
        ctx.fillStyle = P.teal;
      }
      ctx.fillRect(cx - barW / 2, by, barW, bh);

      if (bar.selectedCount > 0) {
        ctx.fillStyle = P.ink;
        ctx.font = `8.5px ${P.mono}`;
        ctx.fillText(`×${bar.selectedCount}`, cx, Math.max(barTop + 9, by - 3));
      }

      ctx.fillStyle = bar.isNext && stepK < sim.steps.length - 1 ? P.goldBright : P.ink3;
      ctx.font = `8.5px ${P.mono}`;
      ctx.fillText(String(bar.b), cx, barTop + barH + 12);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = P.ink3;
    ctx.font = `9px ${P.mono}`;
    ctx.fillText('Candidate b Fisher Gain (Δ log det I)', pad.left + 6, barTop + 11);
    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, barTop, pw, barH);
  }

  function renderActiveParetoPanel(canvas, sim, stepK) {
    if (!canvas || !sim || !sim.pareto || !sim.pareto.length) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 20, right: 20, bottom: 30, left: 52 };
    const pw = Math.max(60, w - pad.left - pad.right);
    const ph = Math.max(60, h - pad.top - pad.bottom);

    const pts = sim.pareto;
    const osipiRmse = sim.osipiBenchmark ? sim.osipiBenchmark.rmseDs_e3 : 0;
    let yMax = Math.max(12, osipiRmse * 1.45);
    for (let i = 0; i < pts.length; i++) {
      yMax = Math.max(yMax, pts[i].activeRmseDs_e3, pts[i].uniformRmseDs_e3);
    }
    yMax *= 1.08;

    const xOfK = (kTot) => pad.left + clamp((kTot - 4) / 12, 0, 1) * pw;
    const yOfR = (val) => pad.top + ph * (1 - clamp(val / yMax, 0, 1));

    ctx.fillStyle = P.trackBg;
    ctx.fillRect(pad.left, pad.top, pw, ph);

    ctx.font = `9.5px ${P.mono}`;
    ctx.textAlign = 'right';
    for (let t = 0; t <= 4; t++) {
      const val = (yMax * t) / 4;
      const y = yOfR(val);
      ctx.strokeStyle = P.grid;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillStyle = P.ink3;
      ctx.fillText(val.toFixed(0), pad.left - 6, y + 3);
    }

    // OSIPI 10-b horizontal reference
    if (Number.isFinite(osipiRmse) && osipiRmse > 0) {
      const yOsipi = yOfR(osipiRmse);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(pad.left, yOsipi);
      ctx.lineTo(pad.left + pw, yOsipi);
      ctx.stroke();
      ctx.restore();
      ctx.textAlign = 'right';
      ctx.fillStyle = P.teal;
      ctx.fillText(`OSIPI 10-b RMSE: ${osipiRmse.toFixed(1)}`, pad.left + pw - 6, Math.max(pad.top + 11, yOsipi - 5));
    }

    function drawSeries(key, color, wPx) {
      ctx.strokeStyle = color;
      ctx.lineWidth = wPx;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = xOfK(pts[i].kTotal);
        const y = yOfR(pts[i][key]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      for (let i = 0; i < pts.length; i++) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(xOfK(pts[i].kTotal), yOfR(pts[i][key]), 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawSeries('uniformRmseDs_e3', P.coral, 2.0);
    drawSeries('activeRmseDs_e3', P.goldBright, 2.5);

    // Highlight current active budget cursor
    const activeK = clamp(stepK + 1, 4, 16);
    const xCur = xOfK(activeK);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = P.contour;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(xCur, pad.top);
    ctx.lineTo(xCur, pad.top + ph);
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.fillStyle = P.ink3;
    [4, 6, 8, 10, 12, 14, 16].forEach((kTick) => {
      ctx.fillText(String(kTick), xOfK(kTick), pad.top + ph + 14);
    });
    ctx.fillText('Total Measurements k (vs. 10-b OSIPI TF2.4)', pad.left + pw * 0.5, h - 3);

    ctx.save();
    ctx.translate(14, pad.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = P.ink3;
    ctx.fillText('D* RMSE (×10⁻³ mm²/s)', 0, 0);
    ctx.restore();

    ctx.strokeStyle = P.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
  }

  // --------------------------------------------------------------------------
  // 5. Formula Popovers, Slide PNG / CSV / JSON Exports, Python & OSIPI Methods
  // --------------------------------------------------------------------------
  const FORMULAS = Object.freeze({
    railing: {
      title: 'Boundary-Railing Diagnostic',
      eq: 'D̂* ≤ 3.05 or D̂* ≥ 149.5 (×10⁻³ mm²/s)',
      desc: 'When microvascular signal exp(−b·D*) vanishes before the first sampled b-value, bounded NLLS pins D̂* onto solver walls, empirically flagging non-identifiability.',
    },
    crlb: {
      title: 'Analytical Fisher–CRLB Lower Bound',
      eq: 'CRLB(θ_j) = √[ I(θ)⁻¹ ]_{jj} ,  I(θ) = ∑ η(ν_i)·g_i g_iᵀ / σ²',
      desc: 'Exact Cramér–Rao bound in 3×3 (D, D*, f) or 5×5 (+ T2,p, T2,t) parameter space, optionally applying Rician efficiency η(S/σ) ≤ 1.',
    },
    naive: {
      title: 'Naive Local-Linear Asymptotic Interval',
      eq: 'CI_naive = θ̂ ± z_{1−α/2} · √CRLB(θ̂)',
      desc: 'Assumes local Gaussianity and interior convergence; severely under-covers under bound-pinning, Rician floors, or misspecification.',
    },
    conformal: {
      title: 'Split-Conformal Finite-Sample Guarantee',
      eq: 'q̂ = Quantile_{⌈(n+1)(1−α)⌉/n}(s₁,…,sₙ)',
      desc: 'Calibrated on n = 60 exchangeable realizations, guaranteeing 1 − α ≤ P(θ ∈ [L, U]) ≤ 1 − α + 1/(n+1) for any base estimator.',
    },
    conformal_mode: {
      title: 'Constant, Adaptive CRLB & Importance-Weighted Conformal',
      eq: 's_i = |θ_i − θ̂_i| / √(CRLB_i + ε),  w(x) = p_test(x)/p_cal(x)',
      desc: 'Constant split uses uniform radius q̂; Adaptive scales locally by √CRLB; Importance-Weighted reweights calibration scores to restore coverage under test-time covariate shift.',
    },
    shift: {
      title: 'Two-Family Label-Free Deployment Shift Monitor',
      eq: 'Family 1: Hotelling T²(X_feat) · Family 2: Residual KS & GOF',
      desc: 'Combines observable feature-space Hotelling T² (detecting small single-voxel shifts reliably at batch size N_test) with residual KS / lack-of-fit tests.',
    },
  });

  function buildPythonSnippet(state, exp) {
    const sched = exp ? exp.schedule : resolveSchedule(state);
    const bStr = `[${Array.from(sched.uniqueB || sched.b).join(', ')}]`;
    const teStr = sched.is2D && sched.uniqueTE ? `[${Array.from(sched.uniqueTE).join(', ')}]` : 'None';
    const alpha = (1.0 - state.coverage).toFixed(2);
    const estName = state.estimator === 'segmented' ? 'segmented' : state.estimator === 'map' ? 'nlls_map' : 'nlls';
    const lines = [
      'import numpy as np',
      'from conformal_ivim import ConformalIVIM, DeploymentValidityMonitor, generate_cohort',
      'from ivimbench import optimize_b_schedule',
      '',
      `b_values = np.array(${bStr}, dtype=float)  # schedule="${sched.id}", crlb="${state.crlbMode}", t2="${state.t2Mode}"`,
      `te_values = ${teStr}  # T2_tissue=${state.t2t} ms, T2_blood=${state.t2p} ms`,
      `cohort = generate_cohort(n_cal=60, n_test=${state.nTestBatch}, b=b_values, snr=${state.snr},`,
      `    D=${state.D_e3.toFixed(2)}e-3, Dstar=${state.Ds_e3.toFixed(1)}e-3, f=${state.f.toFixed(2)},`,
      `    reality="${state.reality}", shift="${state.shift}", seed=${state.seed})`,
      '',
      `uq = ConformalIVIM(estimator="${estName}", conformal_mode="${state.conformalMode}", alpha=${alpha})`,
      'uq.calibrate(cohort.X_cal, cohort.Y_cal)',
      'lo, hi = uq.predict_interval(cohort.X_test)',
      `monitor = DeploymentValidityMonitor(n_test_batch=${state.nTestBatch}).fit(cohort.X_cal, b=b_values)`,
      'shift_report = monitor.evaluate(cohort.X_test)  # Two-Family (Feature T^2 + Residual KS)',
      `opt = optimize_b_schedule(n_b=10, organ="${state.tissuePreset}", snr=${state.snr}, noise_floor_guard=${state.nfGuard ? 'True' : 'False'})`,
    ];
    return lines.join('\n');
  }

  function buildOSIPIMethodsParagraph(state, exp, ph) {
    const sched = exp ? exp.schedule : resolveSchedule(state);
    const bList = Array.from(sched.uniqueB || sched.b).join(', ');
    const teClause =
      sched.is2D && sched.uniqueTE
        ? `paired multi-echo acquisitions at TE = [${Array.from(sched.uniqueTE).join(', ')}] ms (${sched.b.length} total measurements; T2_tissue = ${state.t2t} ms, T2_blood = ${state.t2p} ms)`
        : `single-echo acquisition (${sched.b.length} total measurements)`;
    const presetLabel = TISSUE_PRESETS[state.tissuePreset] ? TISSUE_PRESETS[state.tissuePreset].label : 'custom abdominal tissue';
    const estLabel =
      state.estimator === 'segmented'
        ? 'two-step segmented log-linear fit for (D, f) followed by 1D bounded refinement of D*'
        : state.estimator === 'map'
          ? 'prior-regularized MAP Levenberg–Marquardt optimization'
          : 'bounded Levenberg–Marquardt non-linear least squares (NLLS)';
    const crlbLabel =
      state.crlbMode === 'rician'
        ? 'exact Rician Fisher–Cramér–Rao lower bound integrating Rice PDF information attenuation'
        : 'Gaussian Fisher–Cramér–Rao lower bound';
    const t2Label =
      sched.is2D && state.t2Mode === 'joint5'
        ? 'joint 5-parameter (D, D*, f, T2_t, T2_b) Fisher matrix'
        : 'fixed-relaxation 3-parameter (D, D*, f) Fisher matrix';
    const confLabel =
      state.conformalMode === 'iw'
        ? 'importance-weighted conformal calibration (Tibshirani et al.) using an L2-regularized logistic covariate-shift classifier'
        : state.conformalMode === 'adaptive'
          ? 'CRLB-normalized adaptive split-conformal calibration'
          : 'constant-radius split-conformal calibration';
    const targetPct = Math.round(state.coverage * 100);
    const cohortRail = exp && exp.metrics ? `${exp.metrics.railingPct.toFixed(1)}%` : 'protocol-specific';
    const sigmaTxt = state.phantomSigma > 0 ? `${state.phantomSigma.toFixed(2)}-px 2D isotropic Gaussian kernel` : 'optional 2D spatial Gaussian smoothing';
    const floorThresh = (2.0 / state.snr).toFixed(3);

    return [
      `Diffusion MRI (IVIM) Data Acquisition & Model Fitting (OSIPI Lexicon Aligned):`,
      `Multi-b diffusion signals for ${presetLabel} (nominal D = ${state.D_e3.toFixed(2)} × 10^-3 mm^2/s, D* = ${state.Ds_e3.toFixed(0)} × 10^-3 mm^2/s, f = ${state.f.toFixed(2)}, baseline SNR(b=0) = ${state.snr}) were acquired across b = [${bList}] s/mm^2 using a ${teClause}, tracking the 2-sigma Rician noise floor at S/S0 = ${floorThresh}.`,
      `Normalized decay curves S(b)/S(0) were fitted voxel-wise with ${estLabel} under OSIPI-compatible physiological box constraints: D in [0.10, 5.00] × 10^-3 mm^2/s, D* in [3.50, 150.0] × 10^-3 mm^2/s, and f in [0.005, 0.70] (plus non-exponential forward reality stress check: ${state.reality}).`,
      ``,
      `Identifiability Auditing, Three-Tier Remediation & Finite-Sample UQ:`,
      `Parametric identifiability was quantified analytically via the ${crlbLabel} on the ${t2Label} and empirically via upper/lower boundary-railing rates (D* <= 3.05 or >= 149.5 × 10^-3 mm^2/s; active cohort railing ${cohortRail}).`,
      `Quality assurance followed a three-tier clinical remediation hierarchy: Tier 1 excludes bound-pinned voxels from parametric ROI summaries; Tier 2 triggers above 30% ROI railing with pre-fit denoising (${sigmaTxt}${state.wholeRoiAverage ? ' and whole-ROI signal averaging' : ''}); and Tier 3 suppresses voxel-wise D* maps above 50% railing in favor of calibrated segmented (D, f).`,
      `Finite-sample ${targetPct}% uncertainty intervals were constructed via ${confLabel} (1 - alpha = ${state.coverage.toFixed(2)}), while test-time exchangeability was monitored label-free at batch scale N_test = ${state.nTestBatch} using combined Feature-Space Hotelling T^2 and Residual Kolmogorov–Smirnov statistics.`,
    ].join('\n');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCanvasPNG(canvas, title, subtitle, filename) {
    if (!canvas) return;
    const P = getPalette();
    const scale = 2;
    const cw = Math.max(canvas.clientWidth || 640, 320);
    const ch = Math.max(canvas.clientHeight || 320, 220);
    const padX = 24;
    const headerH = 56;
    const footerH = 18;

    const out = document.createElement('canvas');
    out.width = (cw + padX * 2) * scale;
    out.height = (ch + headerH + footerH) * scale;
    const ctx = out.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    ctx.fillStyle = P.exportBg;
    ctx.fillRect(0, 0, cw + padX * 2, ch + headerH + footerH);

    ctx.fillStyle = P.gold;
    ctx.fillRect(padX, 14, 4, 30);

    ctx.fillStyle = P.ink;
    ctx.font = `600 18px ${P.serif}`;
    ctx.textAlign = 'left';
    ctx.fillText(title, padX + 12, 29);

    ctx.fillStyle = P.ink3;
    ctx.font = `10.5px ${P.mono}`;
    ctx.fillText(subtitle, padX + 12, 44);

    ctx.drawImage(canvas, padX, headerH, cw, ch);

    out.toBlob((blob) => {
      if (blob) triggerDownload(blob, filename);
    }, 'image/png');
  }

  function exportPhantomMontagePNG(canvases, subtitle, filename) {
    const P = getPalette();
    const scale = 2;
    const cellW = 360;
    const cellH = 270;
    const gap = 18;
    const padX = 24;
    const headerH = 62;
    const totalW = padX * 2 + cellW * 2 + gap;
    const totalH = headerH + cellH * 2 + gap + 24;

    const out = document.createElement('canvas');
    out.width = totalW * scale;
    out.height = totalH * scale;
    const ctx = out.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    ctx.fillStyle = P.exportBg;
    ctx.fillRect(0, 0, totalW, totalH);
    ctx.fillStyle = P.gold;
    ctx.fillRect(padX, 16, 4, 32);
    ctx.fillStyle = P.ink;
    ctx.font = `600 20px ${P.serif}`;
    ctx.fillText('IVIM UQ Explorer — 40×40 Synthetic Tissue Phantom', padX + 12, 31);
    ctx.fillStyle = P.ink3;
    ctx.font = `10.5px ${P.mono}`;
    ctx.fillText(subtitle, padX + 12, 47);

    const titles = ['1. Ground Truth', '2. Fitted + Railing Overlay', '3. Conformal Width', '4. Coverage Hit / Miss'];
    canvases.forEach((cvs, i) => {
      if (!cvs) return;
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = padX + col * (cellW + gap);
      const y = headerH + row * (cellH + gap);
      ctx.fillStyle = P.ink2;
      ctx.font = `600 11px ${P.mono}`;
      ctx.fillText(titles[i], x, y + 10);
      ctx.drawImage(cvs, x, y + 14, cellW, cellH - 18);
    });

    out.toBlob((blob) => {
      if (blob) triggerDownload(blob, filename);
    }, 'image/png');
  }

  function setStatusClass(el, level) {
    if (!el) return;
    el.classList.remove('status-good', 'status-warn', 'status-bad');
    el.classList.add(`status-${level}`);
  }

  // --------------------------------------------------------------------------
  // 5B. Conditional Coverage & Signed Bias / Miss Split Renderers (v8)
  // --------------------------------------------------------------------------
  function renderCondCoveragePanel(canvas, diag, routeMode) {
    if (!canvas || !diag || !Array.isArray(diag.bins) || !diag.bins.length) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 20, right: 18, bottom: 36, left: 46 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const bins = diag.bins;
    const minDs = bins[0].trueDs_e3;
    const maxDs = bins[bins.length - 1].trueDs_e3;
    let yMin = 40;
    for (let i = 0; i < bins.length; i++) {
      yMin = Math.min(
        yMin,
        bins[i].naiveCovPct,
        bins[i].splitCovPct,
        bins[i].adaptiveCovPct,
        bins[i].pluginRoutedCovPct,
        bins[i].observableRoutedCovPct
      );
    }
    yMin = Math.max(0, Math.floor(yMin / 10) * 10 - 5);
    const yMax = 103;
    const xOf = (ds) => pad.left + ((ds - minDs) / Math.max(maxDs - minDs, 1)) * pw;
    const yOf = (c) => pad.top + ph * (1 - clamp((c - yMin) / (yMax - yMin), 0, 1));

    // Subtle high-D* (> 50) shading
    const x50 = xOf(diag.thresholdDs_e3 || 50);
    ctx.fillStyle = P.coralDim;
    ctx.fillRect(x50, pad.top, pad.left + pw - x50, ph);

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'right';
    for (let v = Math.ceil(yMin / 20) * 20; v <= 100; v += 20) {
      const y = yOf(v);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(`${v}%`, pad.left - 5, y + 3);
    }
    ctx.textAlign = 'center';
    for (let i = 0; i < bins.length; i++) {
      const ds = bins[i].trueDs_e3;
      const x = xOf(ds);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(ds), x, pad.top + ph + 14);
    }

    // Nominal (1 - alpha) dashed horizontal target line
    const yNom = yOf(diag.targetCoveragePct || 90);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = P.ink2;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pad.left, yNom);
    ctx.lineTo(pad.left + pw, yNom);
    ctx.stroke();
    ctx.restore();

    function drawSeries(accessor, color, lineW, dashed) {
      ctx.save();
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      ctx.beginPath();
      for (let i = 0; i < bins.length; i++) {
        const x = xOf(bins[i].trueDs_e3);
        const y = yOf(accessor(bins[i]));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = color;
      for (let i = 0; i < bins.length; i++) {
        ctx.beginPath();
        ctx.arc(xOf(bins[i].trueDs_e3), yOf(accessor(bins[i])), lineW > 2.2 ? 3.4 : 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawSeries((b) => b.naiveCovPct, P.coral, 1.8, true);
    drawSeries((b) => b.splitCovPct, P.gold, 1.8, false);
    drawSeries((b) => b.adaptiveCovPct, P.violet, 1.7, false);
    drawSeries(
      (b) => (routeMode === 'observable' ? b.observableRoutedCovPct : b.pluginRoutedCovPct),
      P.teal,
      2.6,
      false
    );

    ctx.fillStyle = P.coral;
    ctx.textAlign = 'left';
    ctx.font = `9.5px ${P.mono}`;
    ctx.fillText('High-D* Wall (>=50)', x50 + 5, pad.top + 12);

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('True Pseudo-Diffusion D* (×10⁻³ mm²/s)', pad.left + pw / 2, h - 6);
  }

  function renderCondBiasPanel(canvas, diag, routeMode) {
    if (!canvas || !diag || !Array.isArray(diag.bins) || !diag.bins.length) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 16, bottom: 34, left: 48 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;
    const gap = 16;
    const biasH = ph * 0.58;
    const missTop = pad.top + biasH + gap;
    const missH = ph - biasH - gap;

    const bins = diag.bins;
    const minDs = bins[0].trueDs_e3;
    const maxDs = bins[bins.length - 1].trueDs_e3;
    const xOf = (ds) => pad.left + ((ds - minDs) / Math.max(maxDs - minDs, 1)) * pw;

    let biasMin = -25;
    let biasMax = 25;
    for (let i = 0; i < bins.length; i++) {
      biasMin = Math.min(biasMin, bins[i].p25Bias_e3, bins[i].meanBias_e3);
      biasMax = Math.max(biasMax, bins[i].p75Bias_e3, bins[i].meanBias_e3);
    }
    const yOfB = (v) => pad.top + biasH * (1 - clamp((v - biasMin) / Math.max(biasMax - biasMin, 1), 0, 1));

    // Top track: Bias + IQR ribbon
    ctx.fillStyle = P.trackBg;
    ctx.fillRect(pad.left, pad.top, pw, biasH);
    const yZero = yOfB(0);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.axis;
    ctx.beginPath();
    ctx.moveTo(pad.left, yZero);
    ctx.lineTo(pad.left + pw, yZero);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = P.goldDim;
    ctx.beginPath();
    for (let i = 0; i < bins.length; i++) {
      const x = xOf(bins[i].trueDs_e3);
      const y = yOfB(bins[i].p75Bias_e3);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = bins.length - 1; i >= 0; i--) {
      ctx.lineTo(xOf(bins[i].trueDs_e3), yOfB(bins[i].p25Bias_e3));
    }
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < bins.length; i++) {
      const x = xOf(bins[i].trueDs_e3);
      const y = yOfB(bins[i].meanBias_e3);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.font = `9.5px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'right';
    ctx.fillText(`+${Math.round(biasMax)}`, pad.left - 5, pad.top + 10);
    ctx.fillText('0', pad.left - 5, yZero + 3);
    ctx.fillText(`${Math.round(biasMin)}`, pad.left - 5, pad.top + biasH - 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = P.goldBright;
    ctx.fillText('E[D̂* − D*] ± IQR (×10⁻³)', pad.left + 6, pad.top + 11);

    // Bottom track: Directional miss split (% Below Lower Bound vs % Above Upper Bound)
    ctx.fillStyle = P.trackBg;
    ctx.fillRect(pad.left, missTop, pw, missH);
    const maxMiss = 35;
    const yOfM = (pct) => missTop + missH * (1 - clamp(pct / maxMiss, 0, 1));
    const slotW = pw / bins.length;
    const bw = Math.max(4, Math.min(13, slotW * 0.28));

    for (let i = 0; i < bins.length; i++) {
      const b = bins[i];
      const cx = xOf(b.trueDs_e3);
      const clampedCx = clamp(cx, pad.left + bw + 3, pad.left + pw - bw - 3);
      const loPct = routeMode === 'observable' ? b.belowLowerObsPct : b.belowLowerPlugPct;
      const hiPct = routeMode === 'observable' ? b.aboveUpperObsPct : b.aboveUpperPlugPct;
      const hLo = missTop + missH - yOfM(loPct);
      const hHi = missTop + missH - yOfM(hiPct);

      ctx.fillStyle = P.coral;
      ctx.fillRect(clampedCx - bw - 1, missTop + missH - hLo, bw, hLo);
      ctx.fillStyle = P.teal;
      ctx.fillRect(clampedCx + 1, missTop + missH - hHi, bw, hHi);

      ctx.fillStyle = P.ink3;
      ctx.textAlign = 'center';
      ctx.fillText(String(b.trueDs_e3), clampedCx, missTop + missH + 12);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = P.ink2;
    ctx.fillText('Miss % Split: Coral=<Lo · Teal=>Hi', pad.left + 6, missTop + 11);
    ctx.textAlign = 'right';
    ctx.fillStyle = P.ink3;
    ctx.fillText(`${maxMiss}%`, pad.left - 5, missTop + 10);
    ctx.fillText('0%', pad.left - 5, missTop + missH);

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, biasH);
    ctx.strokeRect(pad.left, missTop, pw, missH);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('True D* Bin (×10⁻³ mm²/s)', pad.left + pw / 2, h - 6);
  }

  // --------------------------------------------------------------------------
  // 6. Main Interactive Application Controller
  // --------------------------------------------------------------------------
  function initExplorerApp() {
    const rootEl = document.getElementById('ivim-explorer-app');
    if (!rootEl) return;

    if (typeof window !== 'undefined' && window.location) {
      const modParam = new URLSearchParams(window.location.search).get('mod');
      window.__QMRI_ACTIVE_MOD__ = ['ivim', 'dce', 'anomalous', 'cpmg', 'spectral_ct', 'rt_motion'].includes(modParam)
        ? modParam
        : 'ivim';
    }

    // Point back-link cleanly to parent domain when served on demo.<domain>
    if (typeof window !== 'undefined' && window.location && /^demo\./i.test(window.location.hostname)) {
      const parentHost = window.location.hostname.replace(/^demo\./i, '');
      const backLink = document.querySelector('.nav-pill-primary');
      if (backLink && parentHost) {
        backLink.setAttribute('href', `${window.location.protocol}//${parentHost}/#software`);
      }
    }

    function getCutoffConfig(paramKey) {
      if (paramKey === 'f') {
        return { min: 0.03, max: 0.45, step: 0.01, def: 0.18, decimals: 2, label: 'f Cutoff:', unit: '' };
      }
      if (paramKey === 'D') {
        return { min: 0.4, max: 2.5, step: 0.05, def: 1.25, decimals: 2, label: 'D Cutoff:', unit: '× 10⁻³' };
      }
      return { min: 5, max: 120, step: 1, def: 55, decimals: 0, label: 'D* Cutoff:', unit: '× 10⁻³' };
    }

    const NTEST_STOPS = [50, 120, 500, 2000];
    let activePlayTimer = 0;
    let methodsCopyTimer = 0;

    function stopActiveAutoPlay() {
      state.activePlaying = false;
      if (activePlayTimer) {
        clearInterval(activePlayTimer);
        activePlayTimer = 0;
      }
      if (typeof els !== 'undefined' && els.btnActivePlay) {
        els.btnActivePlay.textContent = 'Auto-Play';
        els.btnActivePlay.setAttribute('aria-pressed', 'false');
      }
    }

    const state = {
      activeTab: 'cohort',
      activeParam: 'Ds',
      tissuePreset: 'healthy_liver',
      scheduleId: 'osipi_10b',
      customBText: '0, 10, 20, 30, 50, 80, 100, 200, 400, 800',
      customTEText: '',
      snr: 30,
      D_e3: 1.10,
      Ds_e3: 45,
      f: 0.20,
      t2t: 45,
      t2p: 150,
      coverage: 0.90,
      estimator: 'nlls',
      crlbMode: 'gaussian',
      t2Mode: 'fixed3',
      reality: 'biexp',
      shift: 'none',
      nTestBatch: 120,
      conformalMode: 'constant',
      bayesOverlay: false,
      nfGuard: true,
      seed: 20260613,
      logScale: false,
      activeScenario: null,
      hoveredTestIndex: null,
      hoverPinned: false,
      userVoxel: null,
      lastResult: null,
      lastWallMap: null,
      rescan: false,
      revDiagOpen: false,
      routeMode: 'plugin',
      lastCondDiag: null,
      forceCpu: false,
      lastPhantom: null,
      phantomDirty: true,
      phantomShowRailOverlay: true,
      phantomRow: 18,
      phantomCol: 23,
      tier1Mask: false,
      phantomSigma: 0.0,
      wholeRoiAverage: false,
      tier3Enforce: false,
      abstentionOn: false,
      abstentionCutoff: 55,
      abstentionCutoffCustom: false,
      protocolAId: 'clinical_sparse_6b',
      protocolBId: 'multi_echo_2d',
      lastAB: null,
      optBudget: 10,
      lastOpt: null,
      theme: 'dark',
      // Tab 4 clinical auditor state
      auditorVolume: null,
      auditorSlice: null,
      auditorSliceMaps: {},
      auditorBValues: [0, 10, 20, 30, 50, 80, 100, 200, 400, 800],
      auditorFileName: '',
      auditorIsGzip: false,
      auditorZ: 0,
      auditorBIdx: 0,
      auditorAutoMask: true,
      auditorSigma: 0.0,
      auditorRoiBox: null,
      auditorCustomFgMask: null,
      lastAudit: null,
      auditorRow: 24,
      auditorCol: 24,
      // Tab 5 Active Acquisition simulator state
      lastActiveSim: null,
      activeSimDirty: true,
      activeStepK: 6,
      activePlaying: false,
    };

    // Hydrate from URL query parameters
    if (typeof window !== 'undefined' && window.location && window.location.search) {
      const q = new URLSearchParams(window.location.search);
      if (['cohort', 'phantom', 'abdiff', 'auditor', 'active', 'python'].includes(q.get('tab'))) {
        state.activeTab = q.get('tab');
      }
      if (['Ds', 'f', 'D'].includes(q.get('param'))) {
        state.activeParam = q.get('param');
        state.abstentionCutoff = getCutoffConfig(state.activeParam).def;
      }
      if (q.get('tissue') && (TISSUE_PRESETS[q.get('tissue')] || q.get('tissue') === 'custom')) {
        state.tissuePreset = q.get('tissue');
        if (TISSUE_PRESETS[state.tissuePreset]) {
          state.t2t = TISSUE_PRESETS[state.tissuePreset].t2t;
          state.t2p = TISSUE_PRESETS[state.tissuePreset].t2p;
        }
      }
      if (['osipi_10b', 'clinical_sparse_6b', 'multi_echo_2d', 'custom'].includes(q.get('sched'))) {
        state.scheduleId = q.get('sched');
      }
      if (q.get('cb')) state.customBText = q.get('cb');
      if (q.get('cte') !== null) state.customTEText = q.get('cte');
      if (q.get('snr')) state.snr = clamp(parseInt(q.get('snr'), 10) || 30, 10, 100);
      if (q.get('d')) state.D_e3 = clamp(parseFloat(q.get('d')) || 1.1, 0.4, 2.5);
      if (q.get('dstar')) state.Ds_e3 = clamp(parseFloat(q.get('dstar')) || 45, 5, 100);
      if (q.get('f')) state.f = clamp(parseFloat(q.get('f')) || 0.2, 0.03, 0.45);
      if (q.get('alpha')) {
        const cov = 1.0 - parseFloat(q.get('alpha'));
        if (Math.abs(cov - 0.80) < 0.02) state.coverage = 0.80;
        else if (Math.abs(cov - 0.95) < 0.02) state.coverage = 0.95;
        else state.coverage = 0.90;
      }
      if (['nlls', 'segmented', 'map'].includes(q.get('est'))) state.estimator = q.get('est');
      if (['gaussian', 'rician'].includes(q.get('crlbMode'))) state.crlbMode = q.get('crlbMode');
      if (['fixed3', 'joint5'].includes(q.get('t2Mode'))) state.t2Mode = q.get('t2Mode');
      if (['none', 'snr_drop', 'drop_low_b', 'perfusion_drift'].includes(q.get('shift'))) state.shift = q.get('shift');
      if (q.get('ntest')) {
        const rawN = parseInt(q.get('ntest'), 10);
        if (Number.isFinite(rawN)) {
          let bestN = 120;
          let bestDiff = Infinity;
          for (let i = 0; i < NTEST_STOPS.length; i++) {
            const d = Math.abs(NTEST_STOPS[i] - rawN);
            if (d < bestDiff) {
              bestDiff = d;
              bestN = NTEST_STOPS[i];
            }
          }
          state.nTestBatch = bestN;
        }
      }
      if (['constant', 'adaptive', 'iw'].includes(q.get('cmode'))) state.conformalMode = q.get('cmode');
      if (['biexp', 'triexp', 'kurtosis'].includes(q.get('reality'))) state.reality = q.get('reality');
      if (q.get('bayes') === '1') state.bayesOverlay = true;
      if (q.get('nfGuard') === '0') state.nfGuard = false;
      if (q.get('revDiag') === '1') state.revDiagOpen = true;
      if (['plugin', 'observable'].includes(q.get('routeMode'))) state.routeMode = q.get('routeMode');
      if (q.get('seed')) state.seed = (parseInt(q.get('seed'), 10) >>> 0) || 20260613;
      if (q.get('theme') === 'light') state.theme = 'light';
      if (q.get('rescan') === '1') state.rescan = true;
      if (q.get('tier1') === '1') state.tier1Mask = true;
      if (q.get('sigma') !== null) {
        const sig = parseFloat(q.get('sigma'));
        if (Number.isFinite(sig)) state.phantomSigma = clamp(Math.round(sig * 4) / 4, 0, 2);
      }
      if (q.get('roiavg') === '1') state.wholeRoiAverage = true;
      if (q.get('tier3') === '1') state.tier3Enforce = true;
      if (q.get('abstain') === '1') state.abstentionOn = true;
      if (q.get('cutoff') !== null) {
        const cfg = getCutoffConfig(state.activeParam);
        const cv = parseFloat(q.get('cutoff'));
        if (Number.isFinite(cv)) {
          state.abstentionCutoff = clamp(cv, cfg.min, cfg.max);
          state.abstentionCutoffCustom = true;
        }
      }
    }

    const els = {
      themeBtn: document.getElementById('btn-theme-toggle'),
      copyLinkBtn: document.getElementById('btn-copy-link'),
      qaReportBtn: document.getElementById('btn-qa-report'),
      btnMethodsText: document.getElementById('btn-methods-text'),
      btnFooterMethods: document.getElementById('btn-footer-methods'),
      pwaOfflineBadge: document.getElementById('pwa-offline-badge'),
      exportCsvBtn: document.getElementById('btn-export-csv'),
      exportJsonBtn: document.getElementById('btn-export-json'),

      tissueSelect: document.getElementById('ctrl-tissue-preset'),
      tissueT2Readout: document.getElementById('tissue-t2-readout'),
      scheduleBtns: Array.from(document.querySelectorAll('[data-schedule]')),
      t2ModeGroup: document.getElementById('t2-mode-group'),
      t2ModeBtns: Array.from(document.querySelectorAll('[data-t2mode]')),
      customBox: document.getElementById('custom-schedule-box'),
      customBInput: document.getElementById('custom-b-input'),
      customTEInput: document.getElementById('custom-te-input'),
      customMsg: document.getElementById('custom-schedule-msg'),
      applyCustomBtn: document.getElementById('btn-apply-custom'),
      jumpOptBtn: document.getElementById('btn-jump-optimize'),
      scheduleDesc: document.getElementById('schedule-desc'),

      snrInput: document.getElementById('ctrl-snr'),
      dInput: document.getElementById('ctrl-d'),
      dsInput: document.getElementById('ctrl-ds'),
      fInput: document.getElementById('ctrl-f'),
      snrVal: document.getElementById('val-snr'),
      dVal: document.getElementById('val-d'),
      dsVal: document.getElementById('val-ds'),
      fVal: document.getElementById('val-f'),

      estimatorSelect: document.getElementById('ctrl-estimator'),
      crlbBtns: Array.from(document.querySelectorAll('[data-crlb]')),
      realitySelect: document.getElementById('ctrl-reality'),
      shiftSelect: document.getElementById('ctrl-shift'),
      ntestInput: document.getElementById('ctrl-ntest-idx'),
      ntestVal: document.getElementById('val-ntest'),
      cmodeBtns: Array.from(document.querySelectorAll('[data-cmode]')),
      cmodeBadge: document.getElementById('cmode-efficiency-badge'),
      covBtns: Array.from(document.querySelectorAll('[data-coverage]')),
      resampleBtn: document.getElementById('btn-resample'),
      seedReadout: document.getElementById('seed-readout'),

      // Local voxel drawer
      voxelDropzone: document.getElementById('voxel-dropzone'),
      voxelFileInput: document.getElementById('voxel-file-input'),
      voxelPasteInput: document.getElementById('voxel-paste-input'),
      fitVoxelBtn: document.getElementById('btn-fit-voxel'),
      sampleVoxelBtn: document.getElementById('btn-load-example-voxel'),
      clearVoxelBtn: document.getElementById('btn-clear-voxel'),
      voxelError: document.getElementById('voxel-error'),
      voxelFitCard: document.getElementById('voxel-fit-card'),
      voxelFitStatus: document.getElementById('voxel-fit-status'),
      voxelFitMetrics: document.getElementById('voxel-fit-metrics'),
      p1UserLegend: document.getElementById('p1-user-legend'),

      // Tabs, param switcher, narrative steps
      wbTabs: Array.from(document.querySelectorAll('[data-tab]')),
      wbPanels: {
        cohort: document.getElementById('tabpanel-cohort'),
        phantom: document.getElementById('tabpanel-phantom'),
        abdiff: document.getElementById('tabpanel-abdiff'),
        auditor: document.getElementById('tabpanel-auditor'),
        active: document.getElementById('tabpanel-active'),
        python: document.getElementById('tabpanel-python'),
      },
      paramBtns: Array.from(document.querySelectorAll('[data-param]')),
      scenarioBtns: Array.from(document.querySelectorAll('[data-scenario]')),
      takeawayStrip: document.getElementById('narrative-takeaway'),

      // KPIs
      kpiRailCard: document.getElementById('kpi-card-rail'),
      kpiRailLabel: document.getElementById('kpi-rail-label'),
      kpiRailVal: document.getElementById('kpi-rail-val'),
      kpiRailSub: document.getElementById('kpi-rail-sub'),
      kpiCrlbCard: document.getElementById('kpi-card-crlb'),
      kpiCrlbLabel: document.getElementById('kpi-crlb-label'),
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
      kpiShiftCard: document.getElementById('kpi-card-shift'),
      kpiShiftVal: document.getElementById('kpi-shift-val'),
      kpiShiftSub: document.getElementById('kpi-shift-sub'),

      // Tab 1 canvases, Bayes, Two-Family Shift Power, Conditional Routing & Scan-Rescan
      logToggleBtn: document.getElementById('btn-toggle-log'),
      btnToggleBayes: document.getElementById('btn-toggle-bayes'),
      legendBayes: document.getElementById('legend-bayes'),
      sampleReadout: document.getElementById('panel1-fit-readout'),
      p2Title: document.getElementById('p2-title'),
      p2BoundsReadout: document.getElementById('panel2-bounds-readout'),
      p3Title: document.getElementById('p3-title'),
      p3CalReadout: document.getElementById('panel3-cal-readout'),
      p4WallReadout: document.getElementById('panel4-wall-readout'),
      canvasDecay: document.getElementById('canvas-decay'),
      canvasHist: document.getElementById('canvas-hist'),
      canvasCat: document.getElementById('canvas-caterpillar'),
      canvasWall: document.getElementById('canvas-wallmap'),
      shiftPowNHdr: document.getElementById('shift-pow-n-hdr'),
      shiftFam1Readout: document.getElementById('shift-fam1-readout'),
      shiftFam2Readout: document.getElementById('shift-fam2-readout'),
      shiftPowerReadout: document.getElementById('shift-power-readout'),
      canvasShiftPower: document.getElementById('canvas-shift-power'),
      toggleRevDiagBtn: document.getElementById('btn-toggle-rev-diag'),
      revDiagPanel: document.getElementById('rev-diag-panel'),
      routeModeBtns: Array.from(document.querySelectorAll('[data-route-mode]')),
      revDiagStatus: document.getElementById('rev-diag-status'),
      routeStatAcc: document.getElementById('route-stat-acc'),
      routeStatCov: document.getElementById('route-stat-cov'),
      routeStatMisroute: document.getElementById('route-stat-misroute'),
      condCovMeta: document.getElementById('cond-cov-meta'),
      canvasCondCov: document.getElementById('canvas-cond-cov'),
      canvasCondBias: document.getElementById('canvas-cond-bias'),
      toggleRescanBtn: document.getElementById('btn-toggle-rescan'),
      rescanPanel: document.getElementById('rescan-panel'),
      rescanWcvBadge: document.getElementById('rescan-wcv-badge'),
      rescanValRc: document.getElementById('rescan-val-rc'),
      rescanValWidth: document.getElementById('rescan-val-width'),
      rescanValRmse: document.getElementById('rescan-val-rmse'),
      rescanValBias: document.getElementById('rescan-val-bias'),
      canvasBlandAltman: document.getElementById('canvas-bland-altman'),

      // Tab 2 phantom + WebGPU + Tier 1–3 remediation + Abstention + DCA
      phantomRailBtn: document.getElementById('btn-phantom-rail-overlay'),
      recomputePhantomBtn: document.getElementById('btn-recompute-phantom'),
      exportPhantomGridBtn: document.getElementById('btn-export-phantom-grid'),
      phantomComputeBadge: document.getElementById('phantom-compute-badge'),
      ctrlForceCpuPhantom: document.getElementById('ctrl-force-cpu-phantom'),
      phantomComputeTelemetry: document.getElementById('phantom-compute-telemetry'),
      phantomProgressWrap: document.getElementById('phantom-progress-wrap'),
      phantomProgressLabel: document.getElementById('phantom-progress-label'),
      phantomProgress: document.getElementById('phantom-progress'),
      phantomRegionPills: document.getElementById('phantom-region-pills'),
      tier3GateBanner: document.getElementById('tier3-gate-banner'),
      btnTier3Enforce: document.getElementById('btn-tier3-enforce'),
      btnTier1Mask: document.getElementById('btn-tier1-mask'),
      tier2AdvisoryPill: document.getElementById('tier2-advisory-pill'),
      ctrlPhantomSigma: document.getElementById('ctrl-phantom-sigma'),
      valPhantomSigma: document.getElementById('val-phantom-sigma'),
      btnRoiAverage: document.getElementById('btn-roi-average'),
      btnAbstentionToggle: document.getElementById('btn-abstention-toggle'),
      abstentionCutoffLabel: document.getElementById('abstention-cutoff-label'),
      ctrlAbstentionCutoff: document.getElementById('ctrl-abstention-cutoff'),
      valAbstentionCutoff: document.getElementById('val-abstention-cutoff'),
      abstentionSummaryStrip: document.getElementById('abstention-summary-strip'),
      tier1TableBody: document.getElementById('tier1-table-body'),
      pm4Kicker: document.getElementById('pm4-kicker'),
      pm4Title: document.getElementById('pm4-title'),
      canvasPmTrue: document.getElementById('canvas-pm-true'),
      canvasPmFit: document.getElementById('canvas-pm-fit'),
      canvasPmWidth: document.getElementById('canvas-pm-width'),
      canvasPmHit: document.getElementById('canvas-pm-hit'),
      dcaPanel: document.getElementById('dca-panel'),
      dcaSummaryPill: document.getElementById('dca-summary-pill'),
      canvasDca: document.getElementById('canvas-dca'),
      canvasPmVoxel: document.getElementById('canvas-phantom-voxel'),
      piCoordsBadge: document.getElementById('pi-coords-badge'),
      piRegion: document.getElementById('pi-region'),
      piTruthFit: document.getElementById('pi-truth-fit'),
      piNaiveCi: document.getElementById('pi-naive-ci'),
      piConfCi: document.getElementById('pi-conf-ci'),
      piStatus: document.getElementById('pi-status'),

      // Tab 3 A/B & Optimizer
      protoASelect: document.getElementById('ctrl-proto-a'),
      protoBSelect: document.getElementById('ctrl-proto-b'),
      abTableBody: document.getElementById('ab-table-body'),
      canvasAbBars: document.getElementById('canvas-ab-bars'),
      optBudgetInput: document.getElementById('ctrl-opt-budget'),
      optBudgetVal: document.getElementById('val-opt-budget'),
      runOptBtn: document.getElementById('btn-run-optimizer'),
      optSummary: document.getElementById('opt-summary'),
      canvasBRuler: document.getElementById('canvas-b-ruler'),
      applyOptExplorerBtn: document.getElementById('btn-apply-opt-explorer'),
      applyOptProtoBBtn: document.getElementById('btn-apply-opt-protob'),

      // Tab 4 Client-Side NIfTI, DICOM & CSV Auditor + WebGPU 3D Volume + Round-Trip Export
      btnLoadSampleNifti: document.getElementById('btn-load-sample-nifti'),
      btnLoadSampleDicom: document.getElementById('btn-load-sample-dicom'),
      auditorComputeBadge: document.getElementById('auditor-compute-badge'),
      niftiDropzone: document.getElementById('nifti-dropzone'),
      niftiFileInput: document.getElementById('nifti-file-input'),
      auditorBvalFile: document.getElementById('auditor-bval-file'),
      auditorBvalInput: document.getElementById('auditor-bval-input'),
      auditorNbBadge: document.getElementById('auditor-nb-badge'),
      auditorBvalError: document.getElementById('auditor-bval-error'),
      auditorMetaStatus: document.getElementById('auditor-meta-status'),
      btnAuditorAutomask: document.getElementById('btn-auditor-automask'),
      btnAuditorResetRoi: document.getElementById('btn-auditor-reset-roi'),
      ctrlAuditorZ: document.getElementById('ctrl-auditor-z'),
      valAuditorZ: document.getElementById('val-auditor-z'),
      ctrlAuditorB: document.getElementById('ctrl-auditor-b'),
      valAuditorB: document.getElementById('val-auditor-b'),
      ctrlAuditorSigma: document.getElementById('ctrl-auditor-sigma'),
      valAuditorSigma: document.getElementById('val-auditor-sigma'),
      btnRunSliceAudit: document.getElementById('btn-run-slice-audit'),
      btnRunVolumeAudit: document.getElementById('btn-run-volume-audit'),
      ctrlForceCpuAuditor: document.getElementById('ctrl-force-cpu-auditor'),
      auditorTelemetryStrip: document.getElementById('auditor-telemetry-strip'),
      btnExportAuditCsv: document.getElementById('btn-export-audit-csv'),
      auditorRoiReadout: document.getElementById('auditor-roi-readout'),
      auditorNiftiExports: document.getElementById('auditor-nifti-exports'),
      btnExportNiiD: document.getElementById('btn-export-nii-d'),
      btnExportNiiDs: document.getElementById('btn-export-nii-dstar'),
      btnExportNiiF: document.getElementById('btn-export-nii-f'),
      btnExportNiiRail: document.getElementById('btn-export-nii-rail'),
      auditorProgressWrap: document.getElementById('auditor-progress-wrap'),
      auditorProgressLabel: document.getElementById('auditor-progress-label'),
      auditorProgress: document.getElementById('auditor-progress'),
      canvasNiftiPreview: document.getElementById('canvas-nifti-preview'),
      auditorTierBanner: document.getElementById('auditor-tier-banner'),
      canvasAudS0: document.getElementById('canvas-aud-s0'),
      canvasAudD: document.getElementById('canvas-aud-d'),
      canvasAudF: document.getElementById('canvas-aud-f'),
      canvasAudDs: document.getElementById('canvas-aud-ds'),
      canvasAuditorVoxel: document.getElementById('canvas-auditor-voxel'),
      audVoxelCoords: document.getElementById('aud-voxel-coords'),
      audVoxelParams: document.getElementById('aud-voxel-params'),
      audVoxelRail: document.getElementById('aud-voxel-rail'),

      // Tab 5 Active Acquisition Simulator
      btnActiveStep: document.getElementById('btn-active-step'),
      btnActivePlay: document.getElementById('btn-active-play'),
      btnActiveReset: document.getElementById('btn-active-reset'),
      ctrlNfGuard: document.getElementById('ctrl-nf-guard'),
      activeStepReadout: document.getElementById('active-step-readout'),
      activeHeadlinePill: document.getElementById('active-headline-pill'),
      activeCurveCaption: document.getElementById('active-curve-caption'),
      activeParetoCaption: document.getElementById('active-pareto-caption'),
      canvasActiveCurve: document.getElementById('canvas-active-curve'),
      canvasActivePareto: document.getElementById('canvas-active-pareto'),

      // Python drawer, tooltips, QA Report & OSIPI Methods Dialogs
      pythonSnippetCode: document.getElementById('python-snippet-code'),
      btnOpenPySandbox: document.getElementById('btn-open-py-sandbox'),
      copyPythonBtn: document.getElementById('btn-copy-python'),
      formulaPopover: document.getElementById('formula-popover'),
      formulaPopTitle: document.getElementById('formula-pop-title'),
      formulaPopEq: document.getElementById('formula-pop-eq'),
      formulaPopDesc: document.getElementById('formula-pop-desc'),
      hoverTooltip: document.getElementById('linked-hover-tooltip'),
      qaDialog: document.getElementById('qa-report-dialog'),
      qaDialogPreview: document.getElementById('qa-dialog-preview'),
      qaPrintSheet: document.getElementById('qa-print-sheet'),
      btnPrintQa: document.getElementById('btn-print-qa'),
      btnCloseQa: document.getElementById('btn-close-qa'),
      methodsDialog: document.getElementById('methods-dialog'),
      methodsParagraphText: document.getElementById('methods-paragraph-text'),
      btnCopyMethods: document.getElementById('btn-copy-methods'),
      methodsCopyTip: document.getElementById('methods-copy-tip'),
      btnCloseMethods: document.getElementById('btn-close-methods'),
    };

    // Hit-test geometries cached from last Canvas paints
    let histHitTargets = [];
    let catHitGeometry = null;
    let wallHitGeometry = null;
    const phantomGeometries = {};
    let auditorPreviewGeom = null;
    const auditorMapGeoms = {};

    // ------------------------------------------------------------------------
    // Web Worker Bridge with Request-ID Superseding & Main-Thread Fallback
    // ------------------------------------------------------------------------
    let worker = null;
    let workerActive = false;
    const reqSeq = { cohort: 0, condDiag: 0, phantom: 0, abdiff: 0, optimize: 0, auditSlice: 0, auditVolume: 0, activeSim: 0 };
    const inFlight = { cohort: false, condDiag: false, phantom: false, abdiff: false, optimize: false, auditSlice: false, auditVolume: false, activeSim: false };
    const pendingPayload = { cohort: null, condDiag: null, phantom: null, abdiff: null, optimize: null, auditSlice: null, auditVolume: null, activeSim: null };

    function serializeParams(extra = {}) {
      return {
        scheduleId: state.scheduleId,
        customBText: state.customBText,
        customTEText: state.customTEText,
        snr: state.snr,
        D_e3: state.D_e3,
        Ds_e3: state.Ds_e3,
        f: state.f,
        t2t: state.t2t,
        t2p: state.t2p,
        coverage: state.coverage,
        estimator: state.estimator,
        reality: state.reality,
        shift: state.shift,
        conformalMode: state.conformalMode,
        crlbMode: state.crlbMode,
        t2Mode: state.t2Mode,
        nTestBatch: state.nTestBatch,
        bayesOverlay: state.bayesOverlay,
        nfGuard: state.nfGuard,
        activeParam: state.activeParam,
        rescan: state.rescan,
        smoothSigmaPx: state.phantomSigma,
        wholeRoiAverage: state.wholeRoiAverage,
        seed: state.seed,
        protocolAId: state.protocolAId,
        protocolBId: state.protocolBId,
        budget: state.optBudget,
        ...extra,
      };
    }

    function dispatchCompute(type, payload, forceCpuDispatch = false) {
      if (type === 'phantom' && !forceCpuDispatch && WebGPU && typeof WebGPU.canUseWebGPU === 'function' && WebGPU.canUseWebGPU() && typeof preparePhantomBatch === 'function') {
        reqSeq.phantom += 1;
        const myReq = reqSeq.phantom;
        const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (els.phantomProgressWrap) {
          els.phantomProgressWrap.hidden = false;
          if (els.phantomProgress) els.phantomProgress.value = 35;
          if (els.phantomProgressLabel) els.phantomProgressLabel.textContent = 'Running WebGPU IVIM shader…';
        }
        try {
          const prep = preparePhantomBatch(payload);
          WebGPU.fitVoxelBatch(prep.testSchedule, prep.fgSignals, prep.nFg, prep.estimator)
            .then((gpuFits) => {
              if (myReq !== reqSeq.phantom) return;
              const ph = runPhantomExperiment({ ...payload, precomputedFits: gpuFits });
              ph._backend = 'WebGPU';
              ph._nVoxels = prep.nFg;
              ph._kernelMs = gpuFits.elapsedMs;
              ph._totalMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart;
              onPhantomComputed(ph);
            })
            .catch(() => {
              syncComputeBadges();
              dispatchCompute('phantom', payload, true);
            });
          return;
        } catch (_) {
          syncComputeBadges();
        }
      }

      reqSeq[type] += 1;
      const reqId = reqSeq[type];

      if (workerActive && worker) {
        if (inFlight[type]) {
          pendingPayload[type] = payload;
          return;
        }
        inFlight[type] = true;
        worker.postMessage({ type, reqId, payload });
        return;
      }

      // Synchronous main-thread fallback (e.g., file:// preview where Worker is blocked)
      if (type === 'cohort') {
        const result = runCohortExperiment(payload);
        const wallMap = computeIdentifiabilityWallMap(payload);
        onCohortComputed(result, wallMap, false);
      } else if (type === 'condDiag' && typeof runConditionalDiagnostics === 'function') {
        onCondDiagComputed(runConditionalDiagnostics(payload));
      } else if (type === 'phantom') {
        const result = runPhantomExperiment(payload);
        onPhantomComputed(result);
      } else if (type === 'abdiff') {
        const result = runABProtocolComparison(payload);
        onABComputed(result);
      } else if (type === 'optimize') {
        const result = optimizeBScheduleDOptimal(payload);
        onOptimizerComputed(result);
      } else if (type === 'auditSlice') {
        const result = auditClinicalSlice(payload);
        onAuditComputed(result);
      } else if (type === 'auditVolume' && typeof auditClinicalVolume === 'function') {
        onVolumeAuditComplete(auditClinicalVolume(payload));
      } else if (type === 'activeSim') {
        const result = runActiveAcquisitionSimulation(payload);
        onActiveSimComputed(result);
      }
    }

    function initWorker() {
      if (typeof Worker === 'undefined') return;
      if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') {
        return;
      }
      try {
        worker = new Worker('./ivim_worker.js');
        worker.onmessage = function (ev) {
          const msg = ev && ev.data ? ev.data : {};
          if (msg.type === 'phantomProgress') {
            if (msg.reqId === reqSeq.phantom && els.phantomProgress && els.phantomProgressWrap) {
              els.phantomProgressWrap.hidden = false;
              els.phantomProgress.value = msg.progress;
              if (els.phantomProgressLabel) {
                els.phantomProgressLabel.textContent = `Solving 40×40 slice (${msg.progress}%)…`;
              }
            }
            return;
          }
          if (msg.type === 'auditProgress' || msg.type === 'auditVolumeProgress') {
            const matchId = msg.type === 'auditVolumeProgress' ? reqSeq.auditVolume : reqSeq.auditSlice;
            if (msg.reqId === matchId && els.auditorProgress && els.auditorProgressWrap) {
              els.auditorProgressWrap.hidden = false;
              els.auditorProgress.value = msg.progress;
              if (els.auditorProgressLabel) {
                els.auditorProgressLabel.textContent =
                  msg.type === 'auditVolumeProgress'
                    ? `Auditing full 3D volume (${msg.progress}%)…`
                    : `Auditing clinical slice (${msg.progress}%)…`;
              }
            }
            return;
          }

          const channelMap = {
            cohortResult: 'cohort',
            condDiagResult: 'condDiag',
            phantomResult: 'phantom',
            abdiffResult: 'abdiff',
            optimizeResult: 'optimize',
            auditResult: 'auditSlice',
            auditVolumeResult: 'auditVolume',
            activeSimResult: 'activeSim',
          };
          const ch = channelMap[msg.type];
          if (ch) {
            inFlight[ch] = false;
            const queued = pendingPayload[ch];
            pendingPayload[ch] = null;
            if (queued) {
              dispatchCompute(ch, queued);
            }
            if (msg.reqId !== reqSeq[ch]) return;

            if (ch === 'cohort') onCohortComputed(msg.result, msg.wallMap, true);
            else if (ch === 'condDiag') onCondDiagComputed(msg.result);
            else if (ch === 'phantom') onPhantomComputed(msg.result);
            else if (ch === 'abdiff') onABComputed(msg.result);
            else if (ch === 'optimize') onOptimizerComputed(msg.result);
            else if (ch === 'auditSlice') onAuditComputed(msg.result);
            else if (ch === 'auditVolume') onVolumeAuditComplete(msg.result);
            else if (ch === 'activeSim') onActiveSimComputed(msg.result);
          }
        };
        worker.onerror = function () {
          workerActive = false;
          worker = null;
          Object.keys(inFlight).forEach((k) => { inFlight[k] = false; });
          dispatchCompute('cohort', serializeParams());
        };
        workerActive = true;
      } catch (_) {
        workerActive = false;
        worker = null;
      }
    }

    // ------------------------------------------------------------------------
    // URL Query Sync & Theme Application
    // ------------------------------------------------------------------------
    function buildSearchParams() {
      const p = new URLSearchParams();
      p.set('mod', 'ivim');
      p.set('tab', state.activeTab);
      p.set('sched', state.scheduleId);
      if (state.scheduleId === 'custom') {
        p.set('cb', state.customBText);
        if (state.customTEText.trim()) p.set('cte', state.customTEText.trim());
      }
      p.set('snr', String(state.snr));
      p.set('d', state.D_e3.toFixed(2));
      p.set('dstar', String(Math.round(state.Ds_e3)));
      p.set('f', state.f.toFixed(2));
      p.set('alpha', (1 - state.coverage).toFixed(2));
      p.set('param', state.activeParam);
      p.set('est', state.estimator);
      p.set('shift', state.shift);
      p.set('cmode', state.conformalMode);
      p.set('reality', state.reality);
      p.set('tissue', state.tissuePreset);
      if (state.nTestBatch !== 120) p.set('ntest', String(state.nTestBatch));
      if (state.crlbMode !== 'gaussian') p.set('crlbMode', state.crlbMode);
      if (state.t2Mode !== 'fixed3') p.set('t2Mode', state.t2Mode);
      if (state.bayesOverlay) p.set('bayes', '1');
      if (!state.nfGuard) p.set('nfGuard', '0');
      if (state.revDiagOpen) p.set('revDiag', '1');
      if (state.routeMode !== 'plugin') p.set('routeMode', state.routeMode);
      if (state.theme === 'light') p.set('theme', 'light');
      if (state.rescan) p.set('rescan', '1');
      if (state.tier1Mask) p.set('tier1', '1');
      if (state.phantomSigma > 0) p.set('sigma', state.phantomSigma.toFixed(2));
      if (state.wholeRoiAverage) p.set('roiavg', '1');
      if (state.tier3Enforce) p.set('tier3', '1');
      if (state.abstentionOn) p.set('abstain', '1');
      if (state.abstentionOn || state.abstentionCutoffCustom) {
        p.set('cutoff', String(state.abstentionCutoff));
      }
      if (typeof window !== 'undefined' && window.location && new URLSearchParams(window.location.search).get('tour') === '1') {
        p.set('tour', '1');
      }
      return p;
    }

    function syncUrlQuery() {
      if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;
      if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
      const nextUrl = `${window.location.pathname}?${buildSearchParams().toString()}`;
      window.history.replaceState(null, '', nextUrl);
    }

    function applyTheme(theme) {
      state.theme = theme === 'light' ? 'light' : 'dark';
      document.documentElement.dataset.theme = state.theme;
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute('content', state.theme === 'light' ? '#f8f7f3' : '#121b2d');
      if (els.themeBtn) {
        const isLight = state.theme === 'light';
        els.themeBtn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
        els.themeBtn.textContent = isLight ? '☾ Dark Luxury' : '☀ Slide Light';
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('qmri:themechange', { detail: { theme: state.theme } }));
      }
      renderActiveTabCanvases();
      syncUrlQuery();
    }

    // ------------------------------------------------------------------------
    // UI State Synchronization
    // ------------------------------------------------------------------------
    function syncControlsFromState() {
      if (els.tissueSelect) els.tissueSelect.value = state.tissuePreset;
      if (els.tissueT2Readout) {
        els.tissueT2Readout.textContent = `Multi-echo priors: T2,t = ${state.t2t} ms · T2,b = ${state.t2p} ms`;
      }
      if (els.snrInput) els.snrInput.value = String(state.snr);
      if (els.dInput) els.dInput.value = String(state.D_e3);
      if (els.dsInput) els.dsInput.value = String(state.Ds_e3);
      if (els.fInput) els.fInput.value = String(state.f);

      if (els.snrVal) els.snrVal.textContent = `${state.snr}`;
      if (els.dVal) els.dVal.textContent = `${Number(state.D_e3).toFixed(2)} × 10⁻³`;
      if (els.dsVal) els.dsVal.textContent = `${Number(state.Ds_e3).toFixed(0)} × 10⁻³`;
      if (els.fVal) els.fVal.textContent = `${Number(state.f).toFixed(2)}`;

      if (els.estimatorSelect) els.estimatorSelect.value = state.estimator;
      if (els.realitySelect) els.realitySelect.value = state.reality;
      if (els.shiftSelect) els.shiftSelect.value = state.shift;

      const is2DSched =
        state.scheduleId === 'multi_echo_2d' ||
        (state.scheduleId === 'custom' && resolveSchedule(state).is2D);
      if (els.t2ModeGroup) els.t2ModeGroup.hidden = !is2DSched;
      els.t2ModeBtns.forEach((btn) => {
        const active = btn.getAttribute('data-t2mode') === state.t2Mode;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.crlbBtns.forEach((btn) => {
        const active = btn.getAttribute('data-crlb') === state.crlbMode;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      const nIdx = NTEST_STOPS.indexOf(state.nTestBatch);
      if (els.ntestInput) els.ntestInput.value = String(nIdx >= 0 ? nIdx : 1);
      if (els.ntestVal) els.ntestVal.textContent = String(state.nTestBatch);

      if (els.btnToggleBayes) {
        els.btnToggleBayes.setAttribute('aria-pressed', state.bayesOverlay ? 'true' : 'false');
        els.btnToggleBayes.classList.toggle('is-active', state.bayesOverlay);
        els.btnToggleBayes.textContent = `Bayesian CI: ${state.bayesOverlay ? 'ON' : 'OFF'}`;
      }
      if (els.legendBayes) els.legendBayes.hidden = !state.bayesOverlay;
      if (els.ctrlNfGuard) els.ctrlNfGuard.checked = state.nfGuard;

      if (els.customBInput && document.activeElement !== els.customBInput) {
        els.customBInput.value = state.customBText;
      }
      if (els.customTEInput && document.activeElement !== els.customTEInput) {
        els.customTEInput.value = state.customTEText;
      }
      if (els.customBox) {
        els.customBox.hidden = state.scheduleId !== 'custom';
      }

      els.scheduleBtns.forEach((btn) => {
        const active = btn.getAttribute('data-schedule') === state.scheduleId;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.cmodeBtns.forEach((btn) => {
        const active = btn.getAttribute('data-cmode') === state.conformalMode;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.covBtns.forEach((btn) => {
        const active = Math.abs(Number(btn.getAttribute('data-coverage')) - state.coverage) < 1e-6;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.paramBtns.forEach((btn) => {
        const active = btn.getAttribute('data-param') === state.activeParam;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.scenarioBtns.forEach((btn) => {
        const active = btn.getAttribute('data-scenario') === state.activeScenario;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });

      els.wbTabs.forEach((tab) => {
        const key = tab.getAttribute('data-tab');
        const active = key === state.activeTab;
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        if (els.wbPanels[key]) els.wbPanels[key].hidden = !active;
      });

      document.querySelectorAll('.js-param-sym').forEach((el) => {
        el.textContent = PARAM_META[state.activeParam].symbol;
      });

      if (els.toggleRevDiagBtn) {
        els.toggleRevDiagBtn.setAttribute('aria-expanded', state.revDiagOpen ? 'true' : 'false');
        els.toggleRevDiagBtn.classList.toggle('is-active', state.revDiagOpen);
        els.toggleRevDiagBtn.textContent = `Continuous Coverage/Bias vs. True D* & Observable Routing: ${state.revDiagOpen ? 'ON' : 'OFF'}`;
      }
      if (els.revDiagPanel) els.revDiagPanel.hidden = !state.revDiagOpen;
      els.routeModeBtns.forEach((btn) => {
        const active = btn.getAttribute('data-route-mode') === state.routeMode;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-active', active);
      });
      syncComputeBadges();

      // Scan-Rescan & Tab 2 Remediation / Abstention sync
      if (els.toggleRescanBtn) {
        els.toggleRescanBtn.setAttribute('aria-expanded', state.rescan ? 'true' : 'false');
        els.toggleRescanBtn.classList.toggle('is-active', state.rescan);
        els.toggleRescanBtn.textContent = `Scan–Rescan Repeatability (Test–Retest): ${state.rescan ? 'ON' : 'OFF'}`;
      }
      if (els.rescanPanel) els.rescanPanel.hidden = !state.rescan;

      if (els.btnTier1Mask) {
        els.btnTier1Mask.setAttribute('aria-pressed', state.tier1Mask ? 'true' : 'false');
        els.btnTier1Mask.classList.toggle('is-active', state.tier1Mask);
        els.btnTier1Mask.textContent = `Apply Tier 1 Railing Mask (Exclude Bound-Pinned Voxels): ${state.tier1Mask ? 'ON' : 'OFF'}`;
      }
      if (els.ctrlPhantomSigma) els.ctrlPhantomSigma.value = state.phantomSigma.toFixed(2);
      if (els.valPhantomSigma) els.valPhantomSigma.textContent = `${state.phantomSigma.toFixed(2)} px`;
      if (els.btnRoiAverage) {
        els.btnRoiAverage.setAttribute('aria-pressed', state.wholeRoiAverage ? 'true' : 'false');
        els.btnRoiAverage.classList.toggle('is-active', state.wholeRoiAverage);
        els.btnRoiAverage.textContent = `Whole-ROI Signal Averaging: ${state.wholeRoiAverage ? 'ON' : 'OFF'}`;
      }
      if (els.btnTier3Enforce) {
        els.btnTier3Enforce.setAttribute('aria-pressed', state.tier3Enforce ? 'true' : 'false');
        els.btnTier3Enforce.classList.toggle('is-active', state.tier3Enforce);
        els.btnTier3Enforce.textContent = `Enforce Tier 3 Fallback: ${state.tier3Enforce ? 'ON' : 'OFF'}`;
      }

      const cutCfg = getCutoffConfig(state.activeParam);
      state.abstentionCutoff = clamp(state.abstentionCutoff, cutCfg.min, cutCfg.max);
      if (els.btnAbstentionToggle) {
        els.btnAbstentionToggle.setAttribute('aria-pressed', state.abstentionOn ? 'true' : 'false');
        els.btnAbstentionToggle.classList.toggle('is-active', state.abstentionOn);
        els.btnAbstentionToggle.textContent = `Clinical Abstention Gate: ${state.abstentionOn ? 'ON' : 'OFF'}`;
      }
      if (els.abstentionCutoffLabel) els.abstentionCutoffLabel.textContent = cutCfg.label;
      if (els.ctrlAbstentionCutoff) {
        els.ctrlAbstentionCutoff.min = String(cutCfg.min);
        els.ctrlAbstentionCutoff.max = String(cutCfg.max);
        els.ctrlAbstentionCutoff.step = String(cutCfg.step);
        els.ctrlAbstentionCutoff.value = String(state.abstentionCutoff);
      }
      if (els.valAbstentionCutoff) {
        els.valAbstentionCutoff.textContent = `${Number(state.abstentionCutoff).toFixed(cutCfg.decimals)}${cutCfg.unit ? ' ' + cutCfg.unit : ''}`;
      }
      if (els.pm4Kicker) {
        els.pm4Kicker.textContent = state.abstentionOn
          ? 'Spatial Map 04 · Clinical Decision Gate'
          : 'Spatial Map 04 · Empirical Validity';
      }
      if (els.pm4Title) {
        els.pm4Title.textContent = state.abstentionOn
          ? `Abstention Decision Map (c = ${Number(state.abstentionCutoff).toFixed(cutCfg.decimals)})`
          : 'Coverage Hit / Miss Map';
      }
      if (els.abstentionSummaryStrip) els.abstentionSummaryStrip.hidden = !state.abstentionOn;

      const sched = resolveSchedule(state);
      if (els.scheduleDesc) {
        els.scheduleDesc.textContent = `${sched.b.length} measurements · ${sched.description}`;
      }

      if (els.optBudgetInput) els.optBudgetInput.value = String(state.optBudget);
      if (els.optBudgetVal) els.optBudgetVal.textContent = String(state.optBudget);
      if (els.protoASelect) els.protoASelect.value = state.protocolAId;
      if (els.protoBSelect) els.protoBSelect.value = state.protocolBId;
    }

    // ------------------------------------------------------------------------
    // Compute Result Handlers & KPI Updates
    // ------------------------------------------------------------------------
    function updateKPIsAndText(exp, fromWorker) {
      const pKey = state.activeParam;
      const meta = PARAM_META[pKey];
      const sum = exp.paramSummaries[pKey] || exp.paramSummaries.Ds;
      const cmode = state.conformalMode;
      const confSum = cmode === 'iw' && sum.iw ? sum.iw : cmode === 'adaptive' ? sum.adaptive : sum.constant;
      const targetPct = state.coverage * 100;

      // 1. Boundary-Railing KPI
      if (els.kpiRailLabel) els.kpiRailLabel.textContent = `${meta.symbol} Boundary-Railing`;
      if (els.kpiRailVal) els.kpiRailVal.textContent = `${sum.railingPct.toFixed(1)}%`;
      if (els.kpiRailSub) {
        els.kpiRailSub.textContent = `${sum.railedCount}/120 pinned (Lo ${sum.railingLoPct.toFixed(0)}% · Hi ${sum.railingHiPct.toFixed(0)}%)`;
      }
      setStatusClass(els.kpiRailCard, sum.railingPct <= 5.0 ? 'good' : sum.railingPct <= 20.0 ? 'warn' : 'bad');

      // 2. Analytical Fisher-CRLB KPI (Gaussian vs Exact Rician, 3x3 vs Joint 5x5)
      const crlbRaw = pKey === 'f' ? exp.trueCRLB.f : pKey === 'D' ? exp.trueCRLB.D : exp.trueCRLB.Ds;
      const crlbScaled = crlbRaw * meta.scale;
      const likelihoodTag = exp.params.crlbMode === 'rician' ? 'Exact Rician' : 'Gaussian';
      const dimTag = exp.params.t2Mode === 'joint5' && exp.schedule.is2D ? '5×5 T₂' : '3×3';
      if (els.kpiCrlbLabel) {
        els.kpiCrlbLabel.textContent =
          exp.params.crlbMode === 'rician' ? `Rician CRLB(${meta.symbol})` : `Exact CRLB(${meta.symbol})`;
      }
      if (els.kpiCrlbVal) {
        els.kpiCrlbVal.textContent = Number.isFinite(crlbScaled) ? `±${crlbScaled.toFixed(meta.decimals)}` : '∞';
      }
      if (els.kpiCrlbSub) {
        if (pKey === 'Ds') {
          els.kpiCrlbSub.textContent = Number.isFinite(exp.metrics.crlbTercileRatio)
            ? `${meta.unit} (${exp.metrics.crlbTercileRatio.toFixed(2)}× tercile · ${likelihoodTag} ${dimTag})`
            : `Non-identifiable (${likelihoodTag})`;
        } else {
          els.kpiCrlbSub.textContent = `${meta.unit} (${dimTag} ${likelihoodTag})`;
        }
      }
      const crlbLevel =
        !Number.isFinite(crlbScaled)
          ? 'bad'
          : pKey === 'Ds'
          ? exp.metrics.crlbTercileRatio <= 0.65
            ? 'good'
            : exp.metrics.crlbTercileRatio <= 1.15
            ? 'warn'
            : 'bad'
          : 'good';
      setStatusClass(els.kpiCrlbCard, crlbLevel);

      // 3. Naive Coverage KPI
      if (els.kpiNaiveVal) els.kpiNaiveVal.textContent = `${sum.naiveCoveragePct.toFixed(1)}%`;
      if (els.kpiNaiveSub) {
        const delta = sum.naiveCoveragePct - targetPct;
        els.kpiNaiveSub.textContent = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}% vs ${targetPct.toFixed(0)}% target`;
      }
      const naiveGap = targetPct - sum.naiveCoveragePct;
      setStatusClass(els.kpiNaiveCard, naiveGap <= 5.0 ? 'good' : naiveGap <= 12.0 ? 'warn' : 'bad');

      // 4. Conformal Coverage KPI
      if (els.kpiConfVal) els.kpiConfVal.textContent = `${confSum.coveragePct.toFixed(1)}%`;
      if (els.kpiConfSub) {
        if (cmode === 'iw' && sum.iw) {
          els.kpiConfSub.textContent = `IW q̂_w=${confSum.qHatScaled.toFixed(2)} (ESS ${Math.round(sum.iw.ess)}/${sum.nCal})`;
        } else if (cmode === 'adaptive') {
          els.kpiConfSub.textContent = `Adaptive q̂_w=${confSum.qHatScaled.toFixed(2)} (${sum.rankOrderStatistic}/${sum.nCal})`;
        } else {
          els.kpiConfSub.textContent = `Split q̂=±${confSum.qHatScaled.toFixed(meta.decimals)} (${sum.rankOrderStatistic}/${sum.nCal})`;
        }
      }
      const confGap = targetPct - confSum.coveragePct;
      setStatusClass(els.kpiConfCard, confGap <= 6.0 ? 'good' : confGap <= 12.0 ? 'warn' : 'bad');

      // 5. Mean Width & Efficiency / ESS
      if (els.kpiWidthVal) els.kpiWidthVal.textContent = confSum.meanWidthScaled.toFixed(meta.decimals);
      if (els.kpiWidthSub) {
        els.kpiWidthSub.textContent = `Conf vs ${sum.meanNaiveWidthScaled.toFixed(meta.decimals)} Naive (${meta.unit})`;
      }
      setStatusClass(
        els.kpiWidthCard,
        confSum.meanWidthScaled <= meta.widthWarn ? 'good' : confSum.meanWidthScaled <= meta.widthBad ? 'warn' : 'bad'
      );

      if (els.cmodeBadge) {
        if (cmode === 'iw' && sum.iw) {
          els.cmodeBadge.textContent = `IW Covariate ESS: ${Math.round(sum.iw.ess)}/${sum.nCal} (${(sum.iw.essRatio * 100).toFixed(0)}%) · W=${sum.iw.meanWidthScaled.toFixed(meta.decimals)} vs ${sum.constant.meanWidthScaled.toFixed(meta.decimals)}`;
        } else {
          const eff = sum.efficiencyPct;
          const sign = eff >= 0 ? '+' : '';
          els.cmodeBadge.textContent = `Adaptive vs Constant width: ${sign}${eff.toFixed(1)}% (${sum.adaptive.meanWidthScaled.toFixed(meta.decimals)} vs ${sum.constant.meanWidthScaled.toFixed(meta.decimals)})`;
        }
      }

      // 6. Two-Family Shift Monitor KPI & Power Strip
      const sm = exp.shiftMonitor;
      if (els.kpiShiftVal) els.kpiShiftVal.textContent = sm.status;
      if (els.kpiShiftSub) {
        const cDrop = -sm.coverageDropPct;
        const pMin = Math.min(sm.family1 ? sm.family1.pValue : 1, sm.family2 ? sm.family2.pValue : 1);
        els.kpiShiftSub.textContent = `min p=${pMin.toFixed(3)} · Δrail ${sm.railDeltaPct.toFixed(0)}% · Δcov ${cDrop >= 0 ? '+' : ''}${cDrop.toFixed(0)}%`;
      }
      setStatusClass(els.kpiShiftCard, sm.level);

      if (els.shiftPowNHdr) els.shiftPowNHdr.textContent = String(state.nTestBatch);
      if (els.shiftFam1Readout && sm.family1) {
        els.shiftFam1Readout.textContent = `Fam 1 Hotelling T²=${sm.family1.t2StatBatch.toFixed(1)} (p=${sm.family1.pValue.toFixed(3)}, 1-vox AUC ${sm.family1.aucSingleVoxel.toFixed(2)})`;
      }
      if (els.shiftFam2Readout && sm.family2) {
        els.shiftFam2Readout.textContent = `Fam 2 Resid KS=${sm.family2.ksResidual.toFixed(2)} · GOF z=${sm.family2.zGofTest.toFixed(1)} (p=${sm.family2.pValue.toFixed(3)})`;
      }
      if (els.shiftPowerReadout && Number.isFinite(sm.powerAtActiveBatchPct)) {
        els.shiftPowerReadout.textContent = `Detection Power @ N=${state.nTestBatch}: ${sm.powerAtActiveBatchPct.toFixed(0)}%`;
      }

      // Panel headers & readouts
      if (els.p2Title) els.p2Title.textContent = `Cohort ${meta.hatSymbol} Distribution & Railing Walls`;
      if (els.p2BoundsReadout) {
        els.p2BoundsReadout.textContent = `Bounds: ${meta.symbol} ∈ [${(meta.min * meta.scale).toFixed(meta.decimals)}, ${(meta.max * meta.scale).toFixed(meta.decimals)}] ${meta.unit}`;
      }
      if (els.p3Title) {
        const confTag = cmode === 'iw' ? 'IW Shift' : cmode === 'adaptive' ? 'Adaptive CRLB' : 'Split';
        const bayTag = exp.params.bayesOverlay ? ' vs. Bayes' : '';
        els.p3Title.textContent = `Held-Out Test ${meta.symbol} Intervals: Naive CRLB${bayTag} vs. ${confTag}-Conformal`;
      }

      if (els.sampleReadout) {
        if (state.hoveredTestIndex !== null && exp.testResults[state.hoveredTestIndex]) {
          const tv = exp.testResults[state.hoveredTestIndex];
          els.sampleReadout.textContent = `Linked Test Voxel #${tv.testIndex}: D̂=${(tv.DHat * 1e3).toFixed(2)}, D̂*=${(tv.DsHat * 1e3).toFixed(1)}${tv.railed ? ' [RAILED]' : ''}, f̂=${tv.fHat.toFixed(2)}`;
        } else {
          const sf = exp.sample.fit;
          els.sampleReadout.textContent = `Cal Voxel #1 fit: D̂=${(sf.D * 1e3).toFixed(2)}, D̂*=${(sf.Ds * 1e3).toFixed(1)}${sf.railed ? ' [RAILED]' : ''}, f̂=${sf.f.toFixed(2)}`;
        }
      }

      if (els.seedReadout) {
        const engineLabel = fromWorker ? 'Web Worker' : 'Main Thread';
        els.seedReadout.textContent = `${engineLabel} · Mulberry32 #${state.seed} · N = 120 · solved in ${exp.elapsedMs.toFixed(1)} ms`;
      }

      // Takeaway strip
      if (els.takeawayStrip) {
        if (state.activeScenario && SCENARIOS[state.activeScenario]) {
          els.takeawayStrip.textContent = SCENARIOS[state.activeScenario].summary;
        } else if (sm.status !== 'NOMINAL') {
          const aucTxt = sm.family1 ? ` (1-vox AUC ${sm.family1.aucSingleVoxel.toFixed(2)} -> ${sm.powerAtActiveBatchPct.toFixed(0)}% cohort power @ N=${state.nTestBatch})` : '';
          els.takeawayStrip.textContent = `Deployment Monitor flagged ${sm.status} (KS=${sm.ksStat.toFixed(2)}, Δrail=${sm.railDeltaPct.toFixed(1)}%)${aucTxt}: test batch breaks calibration exchangeability.`;
        } else if (state.reality !== 'biexp') {
          els.takeawayStrip.textContent = `Structural misspecification (${state.reality}) biases the bi-exponential NLLS fit; naive asymptotic intervals hit ${sum.naiveCoveragePct.toFixed(1)}% vs ${confSum.coveragePct.toFixed(1)}% split-conformal coverage.`;
        } else {
          els.takeawayStrip.textContent = `${exp.schedule.label} at SNR ${state.snr} (${likelihoodTag} ${dimTag}): ${sum.railingPct.toFixed(1)}% ${meta.symbol} railing, ${sum.naiveCoveragePct.toFixed(1)}% naive vs ${confSum.coveragePct.toFixed(1)}% conformal coverage.`;
        }
      }

      if (els.pythonSnippetCode) {
        els.pythonSnippetCode.textContent = buildPythonSnippet(state, exp);
      }
    }

    function updateRescanPanel() {
      if (!state.rescan || !state.lastResult || !state.lastResult.scanRescan) return;
      const sr = state.lastResult.scanRescan[state.activeParam];
      if (!sr) return;
      const meta = PARAM_META[state.activeParam] || PARAM_META.Ds;
      const dec = meta.decimals;
      if (els.rescanWcvBadge) els.rescanWcvBadge.textContent = `wCV: ${sr.wCVPct.toFixed(1)}%`;
      if (els.rescanValRc) {
        els.rescanValRc.textContent = `±${sr.repeatabilityCoeff.toFixed(dec)} ${meta.unit}`.trim();
      }
      if (els.rescanValWidth) {
        els.rescanValWidth.textContent = `${sr.meanConformalWidth.toFixed(dec)} ${meta.unit}`.trim();
      }
      if (els.rescanValRmse) {
        els.rescanValRmse.textContent = `${sr.trueRMSE.toFixed(dec)} ${meta.unit}`.trim();
      }
      if (els.rescanValBias) {
        const sign = sr.commonModeBias >= 0 ? '+' : '';
        els.rescanValBias.textContent = `${sign}${sr.commonModeBias.toFixed(dec)} ${meta.unit}`.trim();
      }
      renderBlandAltmanPanel(els.canvasBlandAltman, sr, state.activeParam);
    }

    function onCohortComputed(exp, wallMap, fromWorker) {
      state.lastResult = exp;
      state.lastWallMap = wallMap;
      if (state.hoveredTestIndex !== null && state.hoveredTestIndex >= exp.testResults.length) {
        state.hoveredTestIndex = null;
      }
      updateKPIsAndText(exp, fromWorker);
      if (state.activeTab === 'cohort') {
        renderCohortCanvases();
      }
    }

    function renderCohortCanvases() {
      if (!state.lastResult) return;
      renderDecayPanel(els.canvasDecay, state.lastResult, {
        logScale: state.logScale,
        hoveredTestIndex: state.hoveredTestIndex,
        userVoxel: state.userVoxel,
      });
      histHitTargets = renderHistogramPanel(
        els.canvasHist,
        state.lastResult,
        state.activeParam,
        state.hoveredTestIndex
      );
      catHitGeometry = renderCaterpillarPanel(
        els.canvasCat,
        state.lastResult,
        state.activeParam,
        state.hoveredTestIndex
      );
      if (state.lastWallMap) {
        wallHitGeometry = renderWallMapPanel(els.canvasWall, state.lastWallMap, state);
      }
      if (state.lastResult.shiftMonitor) {
        renderShiftPowerCanvas(els.canvasShiftPower, state.lastResult.shiftMonitor, state.nTestBatch);
      }
      if (state.rescan) {
        updateRescanPanel();
      }
    }

    function syncComputeBadges() {
      const st =
        WebGPU && typeof WebGPU.getStatus === 'function'
          ? WebGPU.getStatus()
          : { activeBackend: 'cpu', badgeText: 'Compute: CPU Web Worker', forceCpu: false };
      const isGpu = st.activeBackend === 'webgpu';
      [els.phantomComputeBadge, els.auditorComputeBadge].forEach((b) => {
        if (!b) return;
        b.textContent = st.badgeText;
        b.classList.toggle('is-webgpu', isGpu);
        b.classList.toggle('is-cpu', !isGpu);
        if (st.adapterLabel) b.title = `${st.adapterLabel} · ${st.reason}`;
        else if (st.reason) b.title = st.reason;
      });
      if (els.ctrlForceCpuPhantom) els.ctrlForceCpuPhantom.checked = state.forceCpu;
      if (els.ctrlForceCpuAuditor) els.ctrlForceCpuAuditor.checked = state.forceCpu;
    }

    function onCondDiagComputed(diag) {
      if (!diag) return;
      state.lastCondDiag = diag;
      const mode = state.routeMode === 'observable' ? 'observable' : 'plugin';
      const r = diag.routing || {};
      if (els.revDiagStatus) {
        els.revDiagStatus.textContent = `420 test voxels across 7 D* bins (${diag.elapsedMs.toFixed(0)} ms)`;
      }
      if (els.routeStatAcc) {
        els.routeStatAcc.textContent =
          mode === 'observable'
            ? `Obs ${r.observableAccPct.toFixed(1)}% vs Plug-in ${r.pluginAccPct.toFixed(1)}%`
            : `Plug-in ${r.pluginAccPct.toFixed(1)}% (Obs ${r.observableAccPct.toFixed(1)}%)`;
      }
      if (els.routeStatCov) {
        const hiCov = mode === 'observable' ? r.highDsObservableCovPct : r.highDsPluginCovPct;
        els.routeStatCov.textContent = `${hiCov.toFixed(1)}% (Plug ${r.highDsPluginCovPct.toFixed(1)}% · Obs ${r.highDsObservableCovPct.toFixed(1)}% · Naive ${r.highDsNaiveCovPct.toFixed(1)}%)`;
      }
      if (els.routeStatMisroute) {
        els.routeStatMisroute.textContent =
          `Plug-in ${r.railingMisroutePluginPct.toFixed(1)}% vs Obs ${r.railingMisrouteObservablePct.toFixed(1)}% (${r.railedHighCount} railed)`;
      }
      if (els.condCovMeta) {
        els.condCovMeta.textContent = `Active routing: ${mode === 'observable' ? 'Observable-Signal Classifier' : 'Plug-in D̂*'}`;
      }
      if (state.revDiagOpen && state.activeTab === 'cohort') {
        renderCondCoveragePanel(els.canvasCondCov, diag, mode);
        renderCondBiasPanel(els.canvasCondBias, diag, mode);
      }
    }

    function onPhantomComputed(phantom) {
      state.lastPhantom = phantom;
      state.phantomDirty = false;
      if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = true;
      if (els.phantomComputeTelemetry) {
        const backend = phantom._backend || (workerActive ? 'CPU Web Worker' : 'Main Thread');
        const nVox = phantom._nVoxels || (phantom.summary && phantom.summary.regions ? phantom.summary.regions.parenchyma.count + phantom.summary.regions.rim.count + phantom.summary.regions.core.count : 0);
        const ms = phantom._kernelMs !== undefined ? phantom._kernelMs : phantom.elapsedMs;
        const vps = nVox > 0 && ms > 0 ? Math.round((nVox * 1000) / ms) : 0;
        els.phantomComputeTelemetry.textContent = `${backend} · ${nVox} vox · ${ms.toFixed(1)} ms${vps ? ` (${vps.toLocaleString()} vox/s)` : ''}`;
      }

      if (els.phantomRegionPills) {
        const reg = phantom.summary.regions;
        const cov = phantom.summary.coveragePct[state.activeParam].toFixed(1);
        els.phantomRegionPills.innerHTML = [
          `<span class="region-pill">Parenchyma rail: ${reg.parenchyma.railingDsPct.toFixed(1)}%</span>`,
          `<span class="region-pill">Tumor Rim rail: ${reg.rim.railingDsPct.toFixed(1)}%</span>`,
          `<span class="region-pill">Necrotic Core rail: ${reg.core.railingDsPct.toFixed(1)}%</span>`,
          `<span class="region-pill">Spatial Coverage (${PARAM_META[state.activeParam].symbol}): ${cov}%</span>`,
        ].join('');
      }

      // Ensure selected pixel lies on foreground
      const idx = state.phantomRow * phantom.size + state.phantomCol;
      if (phantom.regionMask[idx] === 0) {
        for (let r = 10; r < 30; r++) {
          for (let c = 10; c < 30; c++) {
            if (phantom.regionMask[r * phantom.size + c] > 0) {
              state.phantomRow = r;
              state.phantomCol = c;
              r = 99;
              break;
            }
          }
        }
      }

      if (state.activeTab === 'phantom') {
        renderPhantomTab();
      }
    }

    function updatePhantomRemediationUI(ph) {
      if (!ph || !ph.summary) return;
      const sum = ph.summary;
      if (els.tier2AdvisoryPill) {
        els.tier2AdvisoryPill.classList.toggle('is-warn', Boolean(sum.tier2Triggered));
        els.tier2AdvisoryPill.textContent = sum.tier2Triggered
          ? `Tier 2 Advisory: ${sum.maxRegionRailingPct.toFixed(1)}% Peak ROI Railing (>30%) — Denoise Recommended`
          : `Tier 2 Status: Nominal (${sum.maxRegionRailingPct.toFixed(1)}% Peak ≤30%)`;
      }
      if (els.tier3GateBanner) {
        els.tier3GateBanner.hidden = !sum.tier3Triggered;
      }
      if (els.tier1TableBody && Array.isArray(sum.tier1Table)) {
        els.tier1TableBody.innerHTML = sum.tier1Table
          .map((row) => {
            const unmBias = `${row.unmaskedBias_e3 >= 0 ? '+' : ''}${row.unmaskedBias_e3.toFixed(1)}`;
            const mTxt =
              row.tier1MedianDs_e3 !== null
                ? `${row.tier1MedianDs_e3.toFixed(1)} (${row.tier1Bias_e3 >= 0 ? '+' : ''}${row.tier1Bias_e3.toFixed(1)})`
                : `All Railed (Fallback D̂=${row.fallbackMedianD_e3.toFixed(2)}, f̂=${row.fallbackMedianF.toFixed(2)})`;
            return `<tr><td>${row.label}</td><td>${row.railingDsPct.toFixed(1)}%</td><td>${row.trueMedianDs_e3.toFixed(1)}</td><td>${row.unmaskedMedianDs_e3.toFixed(1)} (${unmBias})</td><td>${mTxt}</td></tr>`;
          })
          .join('');
      }
    }

    function renderPhantomTab() {
      const ph = state.lastPhantom;
      if (!ph) return;
      const sel = { row: state.phantomRow, col: state.phantomCol };
      const abstMetrics = state.abstentionOn
        ? computeAbstentionMetrics(ph, state.activeParam, state.abstentionCutoff)
        : null;

      phantomGeometries.pmTrue = renderSinglePhantomCanvas(
        els.canvasPmTrue, ph, 'true', state.activeParam, sel, false
      );
      phantomGeometries.pmFit = renderSinglePhantomCanvas(
        els.canvasPmFit,
        ph,
        'fit',
        state.activeParam,
        sel,
        state.phantomShowRailOverlay,
        { tier1Mask: state.tier1Mask, tier3Enforce: state.tier3Enforce }
      );
      phantomGeometries.pmWidth = renderSinglePhantomCanvas(
        els.canvasPmWidth, ph, 'width', state.activeParam, sel, false
      );
      phantomGeometries.pmHit = renderSinglePhantomCanvas(
        els.canvasPmHit,
        ph,
        'hit',
        state.activeParam,
        sel,
        false,
        { abstention: state.abstentionOn, abstMetrics }
      );

      // Update regional coverage pill for current activeParam
      if (els.phantomRegionPills) {
        const reg = ph.summary.regions;
        const cov = ph.summary.coveragePct[state.activeParam].toFixed(1);
        els.phantomRegionPills.innerHTML = [
          `<span class="region-pill">Parenchyma rail: ${reg.parenchyma.railingDsPct.toFixed(1)}%</span>`,
          `<span class="region-pill">Tumor Rim rail: ${reg.rim.railingDsPct.toFixed(1)}%</span>`,
          `<span class="region-pill">Necrotic Core rail: ${reg.core.railingDsPct.toFixed(1)}%</span>`,
          `<span class="region-pill">Spatial Coverage (${PARAM_META[state.activeParam].symbol}): ${cov}%</span>`,
        ].join('');
      }

      updatePhantomRemediationUI(ph);

      if (els.abstentionSummaryStrip) {
        if (state.abstentionOn && abstMetrics) {
          els.abstentionSummaryStrip.hidden = false;
          els.abstentionSummaryStrip.innerHTML = [
            `<span class="abstention-pill">Abstention Rate: <strong>${abstMetrics.abstentionRatePct.toFixed(1)}%</strong> (${abstMetrics.nAbstain}/${abstMetrics.nFg})</span>`,
            `<span class="abstention-pill">Naive Point-Est Error: <strong>${abstMetrics.naiveErrorRatePct.toFixed(1)}%</strong></span>`,
            `<span class="abstention-pill">Non-Abstained Selective Error: <strong>${abstMetrics.nonAbstainedErrorRatePct.toFixed(1)}%</strong></span>`,
          ].join('');
        } else {
          els.abstentionSummaryStrip.hidden = true;
        }
      }

      if (els.dcaPanel) {
        if (state.abstentionOn) {
          const dca = computeDecisionCurveAnalysis(ph, state.activeParam, state.abstentionCutoff);
          els.dcaPanel.hidden = false;
          if (dca && els.dcaSummaryPill) {
            const sign = dca.deltaNbPeak >= 0 ? '+' : '';
            els.dcaSummaryPill.textContent = `Peak ΔNB vs Naive: ${sign}${dca.deltaNbPeak.toFixed(3)} @ p_t=${dca.peakPt.toFixed(2)} · Avoided FPs: ${dca.avoidedFP}`;
          }
          if (dca) renderDCAPanel(els.canvasDca, dca);
        } else {
          els.dcaPanel.hidden = true;
        }
      }

      updatePhantomInspector();
    }

    function updatePhantomInspector() {
      const ph = state.lastPhantom;
      if (!ph) return;
      const N = ph.size;
      const idx = state.phantomRow * N + state.phantomCol;
      const meta = PARAM_META[state.activeParam] || PARAM_META.Ds;
      const reg = ph.regionMask[idx];

      if (els.piCoordsBadge) {
        els.piCoordsBadge.textContent = `Pixel (r=${state.phantomRow}, c=${state.phantomCol})`;
      }
      if (reg === 0) {
        if (els.piRegion) els.piRegion.textContent = 'Background Air (Excluded)';
        return;
      }

      const trueV = ph.trueMaps[state.activeParam][idx] * meta.scale;
      const fitV = ph.fitMaps[state.activeParam][idx] * meta.scale;
      const nLo = ph.naiveLoMaps[state.activeParam][idx] * meta.scale;
      const nHi = ph.naiveHiMaps[state.activeParam][idx] * meta.scale;
      const cLo = ph.confLoMaps[state.activeParam][idx] * meta.scale;
      const cHi = ph.confHiMaps[state.activeParam][idx] * meta.scale;
      const railFlag = ph.railedMaps[state.activeParam][idx];
      const hit = ph.hitMaps[state.activeParam][idx] === 1;

      if (els.piRegion) els.piRegion.textContent = PHANTOM_REGION_NAMES[reg] || 'Foreground';
      if (els.piTruthFit) {
        els.piTruthFit.textContent = `${meta.symbol} = ${trueV.toFixed(meta.decimals)} vs ${meta.hatSymbol} = ${fitV.toFixed(meta.decimals)} ${meta.unit}`;
      }
      if (els.piNaiveCi) els.piNaiveCi.textContent = `[${nLo.toFixed(meta.decimals)}, ${nHi.toFixed(meta.decimals)}]`;
      if (els.piConfCi) els.piConfCi.textContent = `[${cLo.toFixed(meta.decimals)}, ${cHi.toFixed(meta.decimals)}]`;
      if (els.piStatus) {
        const rTxt = railFlag < 0 ? 'LOWER RAILED' : railFlag > 0 ? 'UPPER RAILED' : 'Interior';
        els.piStatus.textContent = `${rTxt} · ${hit ? 'Conformal HIT' : 'Conformal MISS'}`;
      }

      renderPhantomVoxelPlot(els.canvasPmVoxel, ph, state.phantomRow, state.phantomCol);
    }

    function onABComputed(ab) {
      state.lastAB = ab;
      const meta = PARAM_META[ab.activeParam] || PARAM_META.Ds;
      const fmtVal = (v) => (Number.isFinite(v) ? v.toFixed(meta.decimals) : '∞');

      if (els.abTableBody) {
        function pill(delta, lowerIsBetter, unit = '', decimals = 1) {
          if (!Number.isFinite(delta)) return '<span class="delta-pill is-neutral">—</span>';
          const absOk = Math.abs(delta) < 0.05;
          const good = lowerIsBetter ? delta < 0 : delta > 0;
          const cls = absOk ? 'is-neutral' : good ? 'is-better' : 'is-worse';
          const sign = delta > 0 ? '+' : '';
          return `<span class="delta-pill ${cls}">${sign}${delta.toFixed(decimals)}${unit}</span>`;
        }

        const rows = [
          [
            'Measurements (Budget)',
            `${ab.a.measurements} pts`,
            `${ab.b.measurements} pts`,
            pill(ab.deltas.measurements, true, ' pts', 0),
          ],
          [
            'D* Boundary-Railing',
            `${ab.a.railingDsPct.toFixed(1)}%`,
            `${ab.b.railingDsPct.toFixed(1)}%`,
            pill(ab.deltas.railingDsPct, true, '%', 1),
          ],
          [
            `CRLB(${meta.symbol})`,
            fmtVal(ab.a.crlbActive),
            fmtVal(ab.b.crlbActive),
            pill(ab.deltas.crlbRelPct, true, '%', 1),
          ],
          [
            'Conformal Coverage',
            `${ab.a.conformalCoveragePct.toFixed(1)}%`,
            `${ab.b.conformalCoveragePct.toFixed(1)}%`,
            pill(ab.deltas.conformalCoveragePct, false, '%', 1),
          ],
          [
            `Mean Interval Width (${meta.symbol})`,
            ab.a.meanWidthScaled.toFixed(meta.decimals),
            ab.b.meanWidthScaled.toFixed(meta.decimals),
            pill(ab.deltas.meanWidthRelPct, true, '%', 1),
          ],
        ];
        els.abTableBody.innerHTML = rows
          .map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`)
          .join('');
      }

      if (state.activeTab === 'abdiff') {
        renderABBarsPanel(els.canvasAbBars, ab);
      }
    }

    function onOptimizerComputed(opt) {
      state.lastOpt = opt;
      if (els.optSummary) {
        const floorNote = opt.discardedNoiseFloorB.length
          ? `Penalized ${opt.discardedNoiseFloorB.length} noise-floor point(s) S<2σ: b=[${opt.discardedNoiseFloorB.join(', ')}].`
          : `All candidate b-values stay above the 2σ Rician floor (${opt.floorThresh.toFixed(3)}) at SNR ${opt.snr}.`;
        const crlbTxt = Number.isFinite(opt.crlbOptimalDs_e3)
          ? `CRLB(D*): ${opt.crlbOptimalDs_e3.toFixed(1)} vs ${Number.isFinite(opt.crlbCurrentDs_e3) ? opt.crlbCurrentDs_e3.toFixed(1) : '∞'} (${opt.crlbReductionPct >= 0 ? '−' : '+'}${Math.abs(opt.crlbReductionPct).toFixed(1)}%)`
          : '';
        els.optSummary.textContent = `Optimal N=${opt.budget}: [${opt.optimalB.join(', ')}] s/mm² · ${crlbTxt} · ${floorNote}`;
      }
      if (state.activeTab === 'abdiff') {
        renderBRulerPanel(els.canvasBRuler, opt);
      }
    }

    function escapeHtml(s) {
      return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function parseAndValidateAuditorBValues(explicitText = null) {
      const txt =
        explicitText !== null
          ? explicitText
          : els.auditorBvalInput
          ? els.auditorBvalInput.value
          : state.auditorBValues.join(', ');
      if (!NIfTI || !NIfTI.parseBValText) {
        return { ok: true, bValues: state.auditorBValues };
      }
      const res = NIfTI.parseBValText(txt);
      if (!res.ok) {
        if (els.auditorBvalError) {
          els.auditorBvalError.textContent = res.error;
          els.auditorBvalError.hidden = false;
        }
        return res;
      }
      state.auditorBValues = res.bValues;
      if (els.auditorNbBadge) els.auditorNbBadge.textContent = `${res.bValues.length} b-values`;

      if (state.auditorVolume && res.bValues.length !== state.auditorVolume.header.nb) {
        if (els.auditorBvalError) {
          els.auditorBvalError.textContent = `Volume expects ${state.auditorVolume.header.nb} b-values, but ${res.bValues.length} entered.`;
          els.auditorBvalError.hidden = false;
        }
        return { ok: false, error: 'b-value count mismatch with loaded volume.' };
      }
      if (els.auditorBvalError) els.auditorBvalError.hidden = true;
      return res;
    }

    function computeSliceAutoMask(sliceObj) {
      if (!sliceObj) return null;
      if (state.auditorCustomFgMask && state.auditorCustomFgMask.length === sliceObj.nx * sliceObj.ny) {
        return state.auditorCustomFgMask;
      }
      const nPix = sliceObj.nx * sliceObj.ny;
      const mask = new Uint8Array(nPix);
      const nb = sliceObj.nb;
      if (!state.auditorAutoMask) {
        mask.fill(1);
        return mask;
      }
      const minBIdx = state.auditorBValues.indexOf(Math.min(...state.auditorBValues));
      const b0Col = minBIdx >= 0 ? minBIdx : 0;
      const vals = new Float32Array(nPix);
      let sMax = 0;
      for (let i = 0; i < nPix; i++) {
        const v = Math.max(0, sliceObj.sliceSignals[i * nb + b0Col] || 0);
        vals[i] = v;
        if (v > sMax) sMax = v;
      }
      const sorted = Array.from(vals).sort((a, b) => a - b);
      const p15 = sorted[Math.floor(0.15 * (sorted.length - 1))] || 0;
      const thresh = Math.max(sMax * 0.1, p15 * 2.1, 1e-6);
      for (let i = 0; i < nPix; i++) {
        if (vals[i] >= thresh) mask[i] = 1;
      }
      return mask;
    }

    function renderAuditorPreview(dragBox = null) {
      if (!state.auditorSlice || !els.canvasNiftiPreview) return;
      const fgMask = computeSliceAutoMask(state.auditorSlice);
      auditorPreviewGeom = renderClinicalPreviewCanvas(els.canvasNiftiPreview, {
        nx: state.auditorSlice.nx,
        ny: state.auditorSlice.ny,
        nb: state.auditorSlice.nb,
        sliceSignals: state.auditorSlice.sliceSignals,
        bIdx: clamp(state.auditorBIdx, 0, Math.max(0, state.auditorSlice.nb - 1)),
        fgMask,
        autoMask: state.auditorAutoMask,
        roiBox: state.auditorRoiBox,
        dragBox,
      });
    }

    function updateAuditorControls() {
      const vol = state.auditorVolume;
      if (!vol) return;
      const nz = vol.header.nz || 1;
      const nb = vol.header.nb || 1;
      state.auditorZ = clamp(state.auditorZ, 0, nz - 1);
      state.auditorBIdx = clamp(state.auditorBIdx, 0, nb - 1);

      if (els.ctrlAuditorZ) {
        els.ctrlAuditorZ.min = '0';
        els.ctrlAuditorZ.max = String(Math.max(0, nz - 1));
        els.ctrlAuditorZ.value = String(state.auditorZ);
      }
      if (els.valAuditorZ) els.valAuditorZ.textContent = `${state.auditorZ + 1} / ${nz}`;
      if (els.ctrlAuditorB) {
        els.ctrlAuditorB.min = '0';
        els.ctrlAuditorB.max = String(Math.max(0, nb - 1));
        els.ctrlAuditorB.value = String(state.auditorBIdx);
      }
      if (els.valAuditorB) {
        const bv = state.auditorBValues[state.auditorBIdx];
        els.valAuditorB.textContent = Number.isFinite(bv) ? `b = ${bv}` : `idx ${state.auditorBIdx}`;
      }
      if (els.ctrlAuditorSigma) els.ctrlAuditorSigma.value = state.auditorSigma.toFixed(2);
      if (els.valAuditorSigma) els.valAuditorSigma.textContent = `${state.auditorSigma.toFixed(2)} px`;

      if (els.btnAuditorAutomask) {
        els.btnAuditorAutomask.setAttribute('aria-pressed', state.auditorAutoMask ? 'true' : 'false');
        els.btnAuditorAutomask.classList.toggle('is-active', state.auditorAutoMask);
        els.btnAuditorAutomask.textContent = `Auto-Mask Foreground: ${state.auditorAutoMask ? 'ON' : 'OFF'}`;
      }
      if (els.auditorRoiReadout) {
        const rb = state.auditorRoiBox;
        els.auditorRoiReadout.textContent = rb
          ? `ROI: x=[${rb.x0}..${rb.x1}], y=[${rb.y0}..${rb.y1}]`
          : 'ROI: Full slice foreground (drag rectangle on canvas to isolate lesion)';
      }
    }

    function loadClinicalVolume(vol, fileName, isGzip, customFgMask = null, overrideBValues = null) {
      if (!vol || !NIfTI) return;
      state.auditorVolume = vol;
      state.auditorFileName = fileName;
      state.auditorIsGzip = Boolean(isGzip);
      state.auditorCustomFgMask = customFgMask || null;
      state.auditorRoiBox = null;
      state.auditorSliceMaps = {};
      if (els.auditorNiftiExports) els.auditorNiftiExports.hidden = true;
      if (els.auditorTelemetryStrip) els.auditorTelemetryStrip.hidden = true;
      if (els.btnRunVolumeAudit) {
        els.btnRunVolumeAudit.disabled = false;
        els.btnRunVolumeAudit.textContent = `Fit Full 3D Volume (${vol.header.nz || 1} slices)`;
      }
      state.auditorZ = Math.floor((vol.header.nz || 1) / 2);
      state.auditorBIdx = 0;

      if (Array.isArray(overrideBValues) && overrideBValues.length === vol.header.nb) {
        state.auditorBValues = overrideBValues.slice();
        if (els.auditorBvalInput) {
          els.auditorBvalInput.value = overrideBValues.join(', ');
        }
      }

      const bRes = parseAndValidateAuditorBValues();
      state.auditorSlice = NIfTI.extractSliceSignals(vol, state.auditorZ);
      state.auditorRow = Math.floor(vol.header.ny / 2);
      state.auditorCol = Math.floor(vol.header.nx / 2);

      if (els.auditorMetaStatus) {
        const h = vol.header;
        els.auditorMetaStatus.textContent = `Loaded "${fileName}"${isGzip ? ' (gzip decompressed cleanly via native DecompressionStream)' : ''} · dims (${h.nx}×${h.ny}×${h.nz}×${h.nb}) · datatype ${h.datatype} · ${h.littleEndian ? 'LE' : 'BE'} · ${(h.descrip || '').trim()}`;
      }

      updateAuditorControls();
      renderAuditorPreview();
      if (bRes.ok) {
        runSliceAudit();
      }
    }

    function runSliceAudit() {
      if (!state.auditorVolume || !NIfTI) return;
      const bCheck = parseAndValidateAuditorBValues();
      if (!bCheck.ok) return;

      state.auditorSlice = NIfTI.extractSliceSignals(state.auditorVolume, state.auditorZ);
      const fgMask = state.auditorCustomFgMask || computeSliceAutoMask(state.auditorSlice);
      if (els.auditorProgressWrap) {
        els.auditorProgressWrap.hidden = false;
        if (els.auditorProgress) els.auditorProgress.value = 12;
        if (els.auditorProgressLabel) els.auditorProgressLabel.textContent = 'Auditing clinical slice ROI…';
      }

      const slicePayload = {
        nx: state.auditorSlice.nx,
        ny: state.auditorSlice.ny,
        bValues: bCheck.bValues,
        sliceSignals: state.auditorSlice.sliceSignals,
        fgMask,
        roiBox: state.auditorRoiBox,
        estimator: state.estimator,
        smoothSigmaPx: state.auditorSigma,
        autoMask: !state.auditorCustomFgMask && state.auditorAutoMask,
      };

      if (WebGPU && typeof WebGPU.canUseWebGPU === 'function' && WebGPU.canUseWebGPU() && typeof prepareClinicalSliceBatch === 'function') {
        reqSeq.auditSlice += 1;
        const myReq = reqSeq.auditSlice;
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (els.auditorProgressLabel) els.auditorProgressLabel.textContent = 'Running WebGPU IVIM slice audit…';
        const prep = prepareClinicalSliceBatch(slicePayload);
        WebGPU.fitVoxelBatch(prep.schedule, prep.normSignals, prep.nAudited, prep.estimator)
          .then((gpuFits) => {
            if (myReq !== reqSeq.auditSlice) return;
            const audit = auditClinicalSlice({ ...slicePayload, _prepared: prep, precomputedFits: gpuFits });
            const totalMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
            audit.elapsedMs = totalMs;
            audit._backend = 'WebGPU';
            audit._kernelMs = gpuFits.elapsedMs;
            onAuditComputed(audit);
          })
          .catch(() => {
            syncComputeBadges();
            dispatchCompute('auditSlice', slicePayload);
          });
        return;
      }

      dispatchCompute('auditSlice', slicePayload);
    }

    function onVolumeAuditComplete(volRes) {
      if (!volRes || !Array.isArray(volRes.sliceAudits)) return;
      for (let z = 0; z < volRes.sliceAudits.length; z++) {
        state.auditorSliceMaps[z] = volRes.sliceAudits[z];
      }
      const curAudit = state.auditorSliceMaps[state.auditorZ] || volRes.sliceAudits[0];
      if (curAudit) {
        curAudit._backend = volRes.backend;
        onAuditComputed(curAudit);
      }
      if (els.auditorTelemetryStrip) {
        els.auditorTelemetryStrip.hidden = false;
        const vps = Math.round(volRes.voxelsPerSec || ((volRes.totalVoxelsFitted * 1000) / Math.max(volRes.elapsedMs, 0.1)));
        els.auditorTelemetryStrip.textContent = `Full 3D Volume Complete · Backend: ${volRes.backend} · ${volRes.nz} slices · ${volRes.totalVoxelsFitted.toLocaleString()} voxels fitted · ${volRes.elapsedMs.toFixed(1)} ms (${vps.toLocaleString()} vox/s) — 3D .nii.gz maps ready`;
      }
    }

    async function runFullVolumeAudit() {
      if (!state.auditorVolume || !NIfTI) return;
      const bCheck = parseAndValidateAuditorBValues();
      if (!bCheck.ok) return;

      const vol = state.auditorVolume;
      const nz = Math.max(1, vol.header.nz | 0);
      const nb = bCheck.bValues.length;
      if (els.auditorProgressWrap) {
        els.auditorProgressWrap.hidden = false;
        if (els.auditorProgress) els.auditorProgress.value = 10;
        if (els.auditorProgressLabel) els.auditorProgressLabel.textContent = `Auditing full 3D volume (${nz} slices)…`;
      }

      const cpuPayload = {
        nx: vol.header.nx,
        ny: vol.header.ny,
        nz,
        nb,
        volumeData: vol.data,
        bValues: bCheck.bValues,
        estimator: state.estimator,
        smoothSigmaPx: state.auditorSigma,
        autoMask: !state.auditorCustomFgMask && state.auditorAutoMask,
        roiBox: state.auditorRoiBox,
        customFgMask: state.auditorCustomFgMask,
      };

      if (WebGPU && typeof WebGPU.canUseWebGPU === 'function' && WebGPU.canUseWebGPU() && typeof prepareClinicalSliceBatch === 'function') {
        try {
          const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const preps = new Array(nz);
          let totalVoxels = 0;
          for (let z = 0; z < nz; z++) {
            const sl = NIfTI.extractSliceSignals(vol, z);
            const fgMask = state.auditorCustomFgMask || computeSliceAutoMask(sl);
            preps[z] = prepareClinicalSliceBatch({
              nx: sl.nx,
              ny: sl.ny,
              bValues: bCheck.bValues,
              sliceSignals: sl.sliceSignals,
              fgMask,
              roiBox: state.auditorRoiBox,
              estimator: state.estimator,
              smoothSigmaPx: state.auditorSigma,
              autoMask: !state.auditorCustomFgMask && state.auditorAutoMask,
            });
            totalVoxels += preps[z].nAudited;
          }

          const allSignals = new Float32Array(totalVoxels * nb);
          let off = 0;
          for (let z = 0; z < nz; z++) {
            allSignals.set(preps[z].normSignals, off * nb);
            off += preps[z].nAudited;
          }

          const sched = preps[0].schedule;
          const gpuFits = await WebGPU.fitVoxelBatch(sched, allSignals, totalVoxels, state.estimator);
          const sliceAudits = new Array(nz);
          let curOff = 0;
          for (let z = 0; z < nz; z++) {
            const cnt = preps[z].nAudited;
            const end = curOff + cnt;
            sliceAudits[z] = auditClinicalSlice({
              _prepared: preps[z],
              precomputedFits: {
                D: gpuFits.D.subarray(curOff, end),
                Ds: gpuFits.Ds.subarray(curOff, end),
                f: gpuFits.f.subarray(curOff, end),
                sigmaHat: gpuFits.sigmaHat.subarray(curOff, end),
                railedLo: gpuFits.railedLo.subarray(curOff, end),
                railedHi: gpuFits.railedHi.subarray(curOff, end),
              },
            });
            curOff = end;
          }
          const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
          onVolumeAuditComplete({
            backend: `WebGPU (shader ${gpuFits.elapsedMs.toFixed(1)} ms)`,
            nz,
            totalVoxelsFitted: totalVoxels,
            elapsedMs,
            voxelsPerSec: elapsedMs > 0 ? (1000.0 * totalVoxels) / elapsedMs : 0,
            sliceAudits,
          });
          return;
        } catch (_) {
          syncComputeBadges();
        }
      }

      dispatchCompute('auditVolume', cpuPayload);
    }

    function updateAuditorInspector() {
      const aud = state.lastAudit;
      if (!aud) return;
      const idx = state.auditorRow * aud.nx + state.auditorCol;
      if (!aud.auditedMask[idx]) {
        if (els.audVoxelCoords) els.audVoxelCoords.textContent = `Pixel (r=${state.auditorRow}, c=${state.auditorCol}) — Masked out`;
        return;
      }
      const d_e3 = aud.dMap[idx] * 1e3;
      const ds_e3 = aud.dsMap[idx] * 1e3;
      const fVal = aud.fMap[idx];
      const s0Val = aud.s0Map[idx];
      const rail = aud.railedMap[idx];
      const railTxt = rail < 0 ? 'LOWER RAILED (D* ≈ 3)' : rail > 0 ? 'UPPER RAILED (D* ≈ 150)' : 'Interior Fit';

      if (els.audVoxelCoords) {
        els.audVoxelCoords.textContent = `Pixel (r=${state.auditorRow}, c=${state.auditorCol}) · S₀ = ${s0Val.toFixed(1)}`;
      }
      if (els.audVoxelParams) {
        els.audVoxelParams.textContent = `D̂ = ${d_e3.toFixed(2)} · D̂* = ${ds_e3.toFixed(1)} ×10⁻³ · f̂ = ${fVal.toFixed(2)}`;
      }
      if (els.audVoxelRail) {
        const unm = aud.summary.unmaskedMedians.Ds_e3;
        const t1 = aud.summary.tier1Medians.Ds_e3;
        const t1Txt = t1 !== null ? `${t1.toFixed(1)}` : 'N/A (All Railed)';
        els.audVoxelRail.textContent = `${railTxt} · Slice Medians: Unmasked=${unm.toFixed(1)} vs Tier1=${t1Txt}`;
      }
      renderAuditorVoxelPlot(els.canvasAuditorVoxel, aud, state.auditorRow, state.auditorCol);
    }

    function renderAuditorMaps() {
      const aud = state.lastAudit;
      if (!aud) return;
      const sel = { row: state.auditorRow, col: state.auditorCol };
      auditorMapGeoms.s0 = renderClinicalParamCanvas(els.canvasAudS0, aud, 's0', sel);
      auditorMapGeoms.d = renderClinicalParamCanvas(els.canvasAudD, aud, 'd', sel);
      auditorMapGeoms.f = renderClinicalParamCanvas(els.canvasAudF, aud, 'f', sel);
      auditorMapGeoms.ds = renderClinicalParamCanvas(els.canvasAudDs, aud, 'ds', sel);
      updateAuditorInspector();
    }

    function onAuditComputed(audit) {
      state.lastAudit = audit;
      state.auditorSliceMaps[state.auditorZ] = audit;
      if (els.auditorProgressWrap) els.auditorProgressWrap.hidden = true;
      if (els.btnExportAuditCsv) els.btnExportAuditCsv.disabled = false;
      if (els.auditorNiftiExports) els.auditorNiftiExports.hidden = false;

      const s = audit.summary;
      const backend = audit._backend || (workerActive ? 'CPU Web Worker' : 'Main Thread');
      if (els.auditorTelemetryStrip) {
        els.auditorTelemetryStrip.hidden = false;
        const vps = Math.round((s.nAudited * 1000) / Math.max(audit.elapsedMs || 1, 0.1));
        const shaderTag = audit._kernelMs !== undefined ? ` · GPU kernel ${audit._kernelMs.toFixed(1)} ms` : '';
        els.auditorTelemetryStrip.textContent = `Slice Z=${state.auditorZ + 1} · Backend: ${backend}${shaderTag} · ${s.nAudited.toLocaleString()} voxels · ${audit.elapsedMs.toFixed(1)} ms (${vps.toLocaleString()} vox/s)`;
      }

      if (els.auditorTierBanner) {
        els.auditorTierBanner.hidden = false;
        els.auditorTierBanner.className = `auditor-tier-banner tier-${s.tierLevel}`;
        const t1Str = s.tier1Medians.Ds_e3 !== null ? s.tier1Medians.Ds_e3.toFixed(1) : 'Suppressed';
        els.auditorTierBanner.innerHTML = [
          `<span><strong>${escapeHtml(s.tierLabel)}</strong> · ${s.nAudited} audited voxels · D* Railing: <strong>${s.railingPct.toFixed(1)}%</strong> (${s.railedCount}/${s.nAudited})</span>`,
          `<span>Medians: D̂=${s.unmaskedMedians.D_e3.toFixed(2)} · f̂=${s.unmaskedMedians.f.toFixed(2)} · Unmasked D̂*=${s.unmaskedMedians.Ds_e3.toFixed(1)} vs Tier-1=${t1Str} (${audit.elapsedMs.toFixed(0)} ms)</span>`,
        ].join('');
      }

      const curIdx = state.auditorRow * audit.nx + state.auditorCol;
      if (!audit.auditedMask[curIdx]) {
        for (let r = 0; r < audit.ny; r++) {
          for (let c = 0; c < audit.nx; c++) {
            if (audit.auditedMask[r * audit.nx + c]) {
              state.auditorRow = r;
              state.auditorCol = c;
              r = 9999;
              break;
            }
          }
        }
      }

      if (state.activeTab === 'auditor') {
        renderAuditorPreview();
        renderAuditorMaps();
      }
    }

    function renderActiveSimTab() {
      const sim = state.lastActiveSim;
      if (!sim || !sim.steps || !sim.steps.length) return;
      const k = clamp(state.activeStepK, 0, sim.steps.length - 1);
      const snap = sim.steps[k];
      const nextSnap = k < sim.steps.length - 1 ? sim.steps[k + 1] : snap;

      if (els.activeStepReadout) {
        if (k < sim.steps.length - 1) {
          els.activeStepReadout.textContent = `Step k = ${k} / 16 · Meas=${snap.totalMeas} · Next b = ${nextSnap.chosenB} · D̂*=${(snap.fit.Ds * 1e3).toFixed(1)}`;
        } else {
          els.activeStepReadout.textContent = `Step k = 16 / 16 (Complete) · D̂*=${(snap.fit.Ds * 1e3).toFixed(1)} (True ${sim.Ds_e3})`;
        }
      }
      if (els.activeHeadlinePill) {
        els.activeHeadlinePill.textContent = sim.headlineText;
      }
      if (els.activeCurveCaption) {
        const blk = k < sim.steps.length - 1 ? nextSnap.blockedCount : snap.blockedCount;
        els.activeCurveCaption.textContent = `Rician floor 2σ = ${sim.floorThresh.toFixed(3)} · ${blk} candidate(s) below floor (${sim.nfGuard ? 'Guard ON' : 'Guard OFF'})`;
      }
      if (els.activeParetoCaption && sim.osipiBenchmark) {
        const at10 = sim.pareto.find((p) => p.kTotal === 10) || sim.pareto[sim.pareto.length - 1];
        els.activeParetoCaption.textContent = `At k=10: Active RMSE ${at10.activeRmseDs_e3.toFixed(1)} (${at10.activeRailingPct.toFixed(0)}% rail) vs OSIPI ${sim.osipiBenchmark.rmseDs_e3.toFixed(1)} (${sim.osipiBenchmark.railingPct.toFixed(0)}% rail)`;
      }

      renderActiveCurveAndGainPanel(els.canvasActiveCurve, sim, k);
      renderActiveParetoPanel(els.canvasActivePareto, sim, k);
    }

    function onActiveSimComputed(sim) {
      state.lastActiveSim = sim;
      state.activeSimDirty = false;
      state.activeStepK = clamp(state.activeStepK, 0, 16);
      if (state.activeTab === 'active') {
        renderActiveSimTab();
      }
    }

    function captureQASnapshotDataURL() {
      try {
        if (state.lastPhantom && els.canvasPmFit && els.canvasPmFit.width > 0) {
          return {
            src: els.canvasPmFit.toDataURL('image/png'),
            caption: `2D Phantom Fitted ${PARAM_META[state.activeParam].symbol} Map + Bound-Railed Speckle (σ_px=${state.phantomSigma.toFixed(2)})`,
          };
        }
        const cw = els.canvasDecay && els.canvasDecay.width > 0 ? els.canvasDecay : null;
        const ww = els.canvasWall && els.canvasWall.width > 0 ? els.canvasWall : null;
        if (cw && ww) {
          const out = document.createElement('canvas');
          out.width = 960;
          out.height = 310;
          const ctx = out.getContext('2d');
          ctx.fillStyle = state.theme === 'light' ? '#ffffff' : '#121b2d';
          ctx.fillRect(0, 0, out.width, out.height);
          ctx.drawImage(cw, 8, 8, 468, 294);
          ctx.drawImage(ww, 484, 8, 468, 294);
          return {
            src: out.toDataURL('image/png'),
            caption: 'Signal Decay & 2D Identifiability Wall Map (CRLB(D*) / D* = 0.50 Contour)',
          };
        }
        if (cw) {
          return {
            src: cw.toDataURL('image/png'),
            caption: 'IVIM Bi-Exponential Signal Decay Snapshot',
          };
        }
      } catch (_) {
        // Canvas taint/read fallback ignored safely
      }
      return null;
    }

    function buildProtocolQASheetHTML() {
      const exp = state.lastResult;
      const sched = exp ? exp.schedule : resolveSchedule(state);
      const sRef = referenceSignal(sched, state.f);
      const sigmaTrue = sRef / state.snr;
      const noiseFloor = 2.0 * sigmaTrue;
      const cleanSig = forwardSignal(sched, state.D_e3 * 1e-3, state.Ds_e3 * 1e-3, state.f);
      const lowFloorBs = [];
      for (let i = 0; i < sched.b.length; i++) {
        if (cleanSig[i] < noiseFloor && !lowFloorBs.includes(sched.b[i])) {
          lowFloorBs.push(sched.b[i]);
        }
      }

      const bListStr = Array.from(sched.uniqueB || sched.b).join(', ');
      const teListStr = sched.is2D && sched.uniqueTE ? `${Array.from(sched.uniqueTE).join(', ')} ms` : 'Single-Echo';
      const nfBadge = lowFloorBs.length
        ? `<div class="qa-nf-badge is-warn"><strong>NOISE-FLOOR WARNING (S(b) &lt; 2/SNR):</strong> Measurements at b = [${escapeHtml(lowFloorBs.join(', '))}] s/mm² fall below the ${noiseFloor.toFixed(3)} Rician noise floor at SNR ${state.snr}. High-b points suffer rectified Rician floor bias.</div>`
        : `<div class="qa-nf-badge is-pass"><strong>NOISE-FLOOR AUDIT PASS:</strong> All ${sched.b.length} measurements satisfy S(b) &ge; 2/SNR (${noiseFloor.toFixed(3)}) at SNR ${state.snr}.</div>`;

      const dsSum = exp ? exp.paramSummaries.Ds : null;
      const actSum = exp ? exp.paramSummaries[state.activeParam] : null;
      const confSum = actSum ? (state.conformalMode === 'adaptive' ? actSum.adaptive : actSum.constant) : null;
      const crlbD = exp && Number.isFinite(exp.metrics.crlbD_e3) ? `±${exp.metrics.crlbD_e3.toFixed(3)} ×10⁻³` : '∞';
      const crlbDs = exp && Number.isFinite(exp.metrics.crlbDs_e3) ? `±${exp.metrics.crlbDs_e3.toFixed(1)} ×10⁻³` : '∞';
      const crlbF = exp && Number.isFinite(exp.metrics.crlbF) ? `±${exp.metrics.crlbF.toFixed(3)}` : '∞';
      const tercileTxt = exp && Number.isFinite(exp.metrics.crlbTercileRatio) ? `${exp.metrics.crlbTercileRatio.toFixed(2)}× tercile` : 'Non-identifiable';

      const railPct = dsSum ? dsSum.railingPct : 0;
      const peakRegRail = state.lastPhantom ? state.lastPhantom.summary.maxRegionRailingPct : railPct;
      const tierBadge =
        Math.max(railPct, peakRegRail) > 50
          ? 'TIER 3 GATE (>50% Railing — Suppress Voxel D*)'
          : Math.max(railPct, peakRegRail) > 30
          ? 'TIER 2 ADVISORY (>30% Railing — Pre-Fit Denoising Advised)'
          : 'TIER 1 NOMINAL (≤30% Railing — Masking Sufficient)';

      const sm = exp ? exp.shiftMonitor : null;
      const shiftTxt = sm ? `${sm.status} (KS=${sm.ksStat.toFixed(2)}, Δrail=${sm.railDeltaPct.toFixed(0)}%)` : '—';
      const naiveCov = actSum ? `${actSum.naiveCoveragePct.toFixed(1)}%` : '—';
      const confCov = confSum ? `${confSum.coveragePct.toFixed(1)}%` : '—';
      const widthTxt = confSum ? `${confSum.meanWidthScaled.toFixed(PARAM_META[state.activeParam].decimals)} ${PARAM_META[state.activeParam].unit}` : '—';

      const permalink = `https://demo.averynik.org/?${buildSearchParams().toString()}`;
      const qrSvg = QRGen && QRGen.toSVGString
        ? QRGen.toSVGString(permalink, { sizePx: 112, quietZone: 3, fg: '#121b2d', bg: '#ffffff' })
        : '';
      const snap = captureQASnapshotDataURL();
      const snapHtml = snap
        ? `<div class="qa-sheet-snapshot"><img src="${snap.src}" alt="Active quantitative MRI diagnostic snapshot" /><div class="qa-snapshot-cap">${escapeHtml(snap.caption)}</div></div>`
        : '';
      const presetLabel = TISSUE_PRESETS[state.tissuePreset] ? TISSUE_PRESETS[state.tissuePreset].label : 'Custom Tissue';
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

      return `
        <div class="qa-sheet-card">
          <div class="qa-sheet-head">
            <div>
              <div class="qa-sheet-kicker">IVIM UQ Explorer v5 · Quantitative MRI Protocol Sign-Off</div>
              <h2 class="qa-sheet-title">IVIM Protocol Quality-Assurance Summary</h2>
            </div>
            <div class="qa-sheet-meta">
              <div>Generated: ${escapeHtml(stamp)}</div>
              <div>Preset: ${escapeHtml(presetLabel)} · Est: ${escapeHtml(state.estimator)} · Conformal: ${escapeHtml(state.conformalMode)} · N<sub>test</sub>=${state.nTestBatch}</div>
              <div>Reality: ${escapeHtml(state.reality)} · CRLB: ${escapeHtml(state.crlbMode)} (${escapeHtml(state.t2Mode)}) · 1−α: ${(state.coverage * 100).toFixed(0)}%</div>
            </div>
          </div>

          ${nfBadge}

          <table class="qa-sheet-table">
            <thead>
              <tr>
                <th>Protocol / Audit Metric</th>
                <th>Observed Value</th>
                <th>Clinical Physics Assessment</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Acquisition Schedule (${sched.b.length} meas.)</td>
                <td>b = [${escapeHtml(bListStr)}] s/mm²</td>
                <td>Echo Time Regime: ${escapeHtml(teListStr)} · SNR = ${state.snr}</td>
              </tr>
              <tr>
                <td>Analytical Fisher–CRLB (D, D*, f)</td>
                <td>D: ${crlbD} · D*: ${crlbDs} · f: ${crlbF}</td>
                <td>CRLB(D*) / Tercile Width: ${escapeHtml(tercileTxt)} (${escapeHtml(state.crlbMode)})</td>
              </tr>
              <tr>
                <td>Cohort D* Boundary-Railing &amp; QC Gate</td>
                <td>${railPct.toFixed(1)}% Cohort (${peakRegRail.toFixed(1)}% Peak ROI)</td>
                <td><strong>${escapeHtml(tierBadge)}</strong></td>
              </tr>
              <tr>
                <td>Calibration &amp; Deployment Validity (${PARAM_META[state.activeParam].symbol})</td>
                <td>Naive ${naiveCov} vs Conformal ${confCov} (Width: ${escapeHtml(widthTxt)})</td>
                <td>Shift Monitor: ${escapeHtml(shiftTxt)}</td>
              </tr>
            </tbody>
          </table>

          ${snapHtml}

          <div class="qa-sheet-footer">
            <div class="qa-url-block">
              <div class="qa-url-label">Reproducible Protocol Permalink (Scan QR or Open URL to Hydrate Full State)</div>
              <div class="qa-url-text">${escapeHtml(permalink)}</div>
            </div>
            <div class="qa-qr-box" aria-label="Offline QR code for reproducible scenario permalink">${qrSvg}</div>
          </div>
        </div>
      `;
    }

    function populateQASheet() {
      const html = buildProtocolQASheetHTML();
      if (els.qaDialogPreview) els.qaDialogPreview.innerHTML = html;
      if (els.qaPrintSheet) els.qaPrintSheet.innerHTML = html;
    }

    function openQADialog() {
      populateQASheet();
      if (els.qaDialog && typeof els.qaDialog.showModal === 'function') {
        if (!els.qaDialog.open) els.qaDialog.showModal();
      } else {
        window.print();
      }
    }

    function renderActiveTabCanvases() {
      if (state.activeTab === 'cohort') {
        renderCohortCanvases();
        if (state.revDiagOpen && state.lastCondDiag) {
          onCondDiagComputed(state.lastCondDiag);
        }
      } else if (state.activeTab === 'phantom') {
        renderPhantomTab();
      } else if (state.activeTab === 'abdiff') {
        if (state.lastAB) renderABBarsPanel(els.canvasAbBars, state.lastAB);
        if (state.lastOpt) renderBRulerPanel(els.canvasBRuler, state.lastOpt);
      } else if (state.activeTab === 'auditor') {
        renderAuditorPreview();
        renderAuditorMaps();
      } else if (state.activeTab === 'active') {
        renderActiveSimTab();
      } else if (state.activeTab === 'python' && typeof window !== 'undefined' && typeof window.__PYODIDE_SANDBOX_RESIZE__ === 'function') {
        window.__PYODIDE_SANDBOX_RESIZE__();
      }
    }

    function refreshAll(options = {}) {
      syncControlsFromState();
      syncUrlQuery();
      dispatchCompute('cohort', serializeParams());
      if (state.revDiagOpen) {
        dispatchCompute('condDiag', serializeParams());
      }
      state.phantomDirty = true;
      state.activeSimDirty = true;
      if (state.activeTab === 'phantom' || options.forcePhantom) {
        if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = false;
        dispatchCompute('phantom', serializeParams());
      }
      if (state.activeTab === 'abdiff' || options.forceAB) {
        dispatchCompute('abdiff', serializeParams());
        dispatchCompute('optimize', serializeParams());
      }
      if (state.activeTab === 'active' || options.forceActive) {
        dispatchCompute('activeSim', serializeParams());
      }
    }

    // ------------------------------------------------------------------------
    // Event Listeners & Interactive Controls
    // ------------------------------------------------------------------------
    if (els.tissueSelect) {
      els.tissueSelect.addEventListener('change', () => {
        const key = els.tissueSelect.value;
        state.tissuePreset = key;
        state.activeScenario = null;
        if (TISSUE_PRESETS[key]) {
          const p = TISSUE_PRESETS[key];
          state.D_e3 = p.D_e3;
          state.Ds_e3 = p.Ds_e3;
          state.f = p.f;
          state.t2t = p.t2t;
          state.t2p = p.t2p;
        }
        refreshAll();
      });
    }

    els.scheduleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.scheduleId = btn.getAttribute('data-schedule');
        state.activeScenario = null;
        if (state.scheduleId === 'custom') {
          validateAndApplyCustomSchedule(false);
        }
        refreshAll();
      });
    });

    function validateAndApplyCustomSchedule(triggerRefresh = true, explicitB = null, explicitTE = null) {
      const bStr = explicitB !== null ? explicitB : (els.customBInput ? els.customBInput.value : state.customBText);
      const teStr = explicitTE !== null ? explicitTE : (els.customTEInput ? els.customTEInput.value : state.customTEText);
      const res = parseCustomSchedule(bStr, teStr, state.t2t, state.t2p);
      if (!res.ok) {
        if (els.customMsg) {
          els.customMsg.textContent = res.error;
          els.customMsg.classList.remove('is-ok');
        }
        return false;
      }
      state.customBText = bStr;
      state.customTEText = teStr;
      if (els.customBInput) els.customBInput.value = bStr;
      if (els.customTEInput) els.customTEInput.value = teStr;
      if (els.customMsg) {
        els.customMsg.textContent = `Valid: ${res.schedule.b.length} sorted measurements.`;
        els.customMsg.classList.add('is-ok');
      }
      if (triggerRefresh) {
        state.scheduleId = 'custom';
        state.activeScenario = null;
        refreshAll();
      }
      return true;
    }

    if (els.applyCustomBtn) {
      els.applyCustomBtn.addEventListener('click', () => validateAndApplyCustomSchedule(true));
    }
    if (els.jumpOptBtn) {
      els.jumpOptBtn.addEventListener('click', () => switchTab('abdiff'));
    }

    function bindSlider(inputEl, prop, parser) {
      if (!inputEl) return;
      inputEl.addEventListener('input', () => {
        state[prop] = parser(inputEl.value);
        state.activeScenario = null;
        if (['D_e3', 'Ds_e3', 'f'].includes(prop)) {
          state.tissuePreset = 'custom';
        }
        refreshAll();
      });
    }
    bindSlider(els.snrInput, 'snr', (v) => parseInt(v, 10));
    bindSlider(els.dInput, 'D_e3', (v) => parseFloat(v));
    bindSlider(els.dsInput, 'Ds_e3', (v) => parseFloat(v));
    bindSlider(els.fInput, 'f', (v) => parseFloat(v));

    if (els.estimatorSelect) {
      els.estimatorSelect.addEventListener('change', () => {
        state.estimator = els.estimatorSelect.value;
        state.activeScenario = null;
        refreshAll();
      });
    }
    if (els.realitySelect) {
      els.realitySelect.addEventListener('change', () => {
        state.reality = els.realitySelect.value;
        state.activeScenario = null;
        refreshAll();
      });
    }
    if (els.shiftSelect) {
      els.shiftSelect.addEventListener('change', () => {
        state.shift = els.shiftSelect.value;
        state.activeScenario = null;
        refreshAll();
      });
    }

    els.cmodeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.conformalMode = btn.getAttribute('data-cmode');
        state.activeScenario = null;
        refreshAll();
      });
    });

    els.covBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.coverage = Number(btn.getAttribute('data-coverage'));
        state.activeScenario = null;
        refreshAll();
      });
    });

    if (els.resampleBtn) {
      els.resampleBtn.addEventListener('click', () => {
        state.seed = ((state.seed + 104729) >>> 0) || 20260613;
        refreshAll();
      });
    }

    // Parameter Switcher (D* | f | D)
    els.paramBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextParam = btn.getAttribute('data-param');
        if (nextParam !== state.activeParam) {
          state.activeParam = nextParam;
          state.abstentionCutoff = getCutoffConfig(nextParam).def;
          state.abstentionCutoffCustom = false;
        }
        syncControlsFromState();
        syncUrlQuery();
        if (state.lastResult) updateKPIsAndText(state.lastResult, workerActive);
        renderActiveTabCanvases();
        if (state.activeTab === 'abdiff') dispatchCompute('abdiff', serializeParams());
      });
    });

    // Guided 4-Step Narrative Strip
    els.scenarioBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-scenario');
        const sc = SCENARIOS[key];
        if (!sc) return;
        state.scheduleId = sc.scheduleId;
        state.tissuePreset = sc.tissuePreset;
        state.snr = sc.snr;
        state.D_e3 = sc.D_e3;
        state.Ds_e3 = sc.Ds_e3;
        state.f = sc.f;
        state.t2t = sc.t2t;
        state.t2p = sc.t2p;
        state.coverage = sc.coverage;
        state.shift = sc.shift;
        state.reality = sc.reality;
        state.estimator = sc.estimator;
        state.conformalMode = sc.conformalMode;
        state.activeScenario = key;
        refreshAll();
      });
    });

    // Workbench Tabs
    function switchTab(nextTab) {
      if (!['cohort', 'phantom', 'abdiff', 'auditor', 'active', 'python'].includes(nextTab)) return;
      if (nextTab !== 'active') stopActiveAutoPlay();
      state.activeTab = nextTab;
      syncControlsFromState();
      syncUrlQuery();
      const activeBtn = els.wbTabs.find((t) => t.getAttribute('data-tab') === nextTab);
      if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
        activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      if (nextTab === 'phantom') {
        if (state.phantomDirty || !state.lastPhantom) {
          if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = false;
          dispatchCompute('phantom', serializeParams());
        } else {
          requestAnimationFrame(renderPhantomTab);
        }
      } else if (nextTab === 'abdiff') {
        dispatchCompute('abdiff', serializeParams());
        dispatchCompute('optimize', serializeParams());
      } else if (nextTab === 'auditor') {
        requestAnimationFrame(() => {
          renderAuditorPreview();
          renderAuditorMaps();
        });
      } else if (nextTab === 'active') {
        if (state.activeSimDirty || !state.lastActiveSim) {
          dispatchCompute('activeSim', serializeParams());
        } else {
          requestAnimationFrame(renderActiveSimTab);
        }
      } else if (nextTab === 'python') {
        if (typeof window !== 'undefined' && typeof window.__PYODIDE_SANDBOX_ON_TAB__ === 'function') {
          window.__PYODIDE_SANDBOX_ON_TAB__();
        }
      } else {
        requestAnimationFrame(renderCohortCanvases);
      }
    }

    els.wbTabs.forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.getAttribute('data-tab')));
      tab.addEventListener('keydown', (e) => {
        const idx = els.wbTabs.indexOf(tab);
        if (e.key === 'ArrowRight') {
          const next = els.wbTabs[(idx + 1) % els.wbTabs.length];
          next.focus();
          switchTab(next.getAttribute('data-tab'));
        } else if (e.key === 'ArrowLeft') {
          const prev = els.wbTabs[(idx - 1 + els.wbTabs.length) % els.wbTabs.length];
          prev.focus();
          switchTab(prev.getAttribute('data-tab'));
        }
      });
    });

    // Log scale toggle
    if (els.logToggleBtn) {
      els.logToggleBtn.addEventListener('click', () => {
        state.logScale = !state.logScale;
        els.logToggleBtn.setAttribute('aria-pressed', state.logScale ? 'true' : 'false');
        els.logToggleBtn.textContent = state.logScale ? 'Scale: Log ln S' : 'Scale: Linear S';
        renderCohortCanvases();
      });
    }

    // ------------------------------------------------------------------------
    // Linked Voxel Hovering (Panels 01–03) & Panel 04 Click-to-Probe
    // ------------------------------------------------------------------------
    function showLinkedTooltip(clientX, clientY, testIdx) {
      if (!els.hoverTooltip || !state.lastResult || testIdx === null) return;
      const tr = state.lastResult.testResults[testIdx];
      if (!tr) return;
      const meta = PARAM_META[state.activeParam];
      const iv = tr.byParam[state.activeParam];
      const dec = meta.decimals;
      const status = tr.railed ? 'RAILED' : iv.confHit ? 'Conformal HIT' : 'Conformal MISS';
      const lines = [
        `<strong>Test Voxel #${tr.testIndex}</strong> (${status})`,
        `True ${meta.symbol}: ${(iv.trueVal * meta.scale).toFixed(dec)} · Fit ${meta.hatSymbol}: ${(iv.hat * meta.scale).toFixed(dec)}`,
        `Naive CI: [${(iv.naiveLo * meta.scale).toFixed(dec)}, ${(iv.naiveHi * meta.scale).toFixed(dec)}] (${iv.naiveHit ? 'Hit' : 'Miss'})`,
      ];
      if (state.lastResult.params.bayesOverlay && iv.bayesLo !== null && iv.bayesHi !== null) {
        lines.push(
          `Bayes CI: [${(iv.bayesLo * meta.scale).toFixed(dec)}, ${(iv.bayesHi * meta.scale).toFixed(dec)}] (${iv.bayesHit ? 'Hit' : 'Miss'})`
        );
      }
      lines.push(
        `Conf CI:  [${(iv.confLo * meta.scale).toFixed(dec)}, ${(iv.confHi * meta.scale).toFixed(dec)}] (${iv.confHit ? 'Hit' : 'Miss'})`
      );
      els.hoverTooltip.innerHTML = lines.join('<br>');
      els.hoverTooltip.hidden = false;

      const x = Math.min(clientX + 14, window.innerWidth - 310);
      const y = Math.min(clientY + 14, window.innerHeight - 120);
      els.hoverTooltip.style.left = `${Math.max(8, x)}px`;
      els.hoverTooltip.style.top = `${Math.max(8, y)}px`;
    }

    function hideLinkedTooltip() {
      if (els.hoverTooltip) els.hoverTooltip.hidden = true;
    }

    function setHoveredVoxel(testIdx, clientX, clientY) {
      if (state.hoveredTestIndex !== testIdx) {
        state.hoveredTestIndex = testIdx;
        if (state.lastResult) {
          updateKPIsAndText(state.lastResult, workerActive);
          renderDecayPanel(els.canvasDecay, state.lastResult, {
            logScale: state.logScale,
            hoveredTestIndex: state.hoveredTestIndex,
            userVoxel: state.userVoxel,
          });
          histHitTargets = renderHistogramPanel(
            els.canvasHist,
            state.lastResult,
            state.activeParam,
            state.hoveredTestIndex
          );
          catHitGeometry = renderCaterpillarPanel(
            els.canvasCat,
            state.lastResult,
            state.activeParam,
            state.hoveredTestIndex
          );
        }
      }
      if (testIdx !== null && clientX !== undefined) {
        showLinkedTooltip(clientX, clientY, testIdx);
      } else if (testIdx === null) {
        hideLinkedTooltip();
      }
    }

    if (els.canvasCat) {
      const pickCatBar = (ev) => {
        if (!catHitGeometry || !catHitGeometry.barHits.length) return null;
        const rect = els.canvasCat.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        if (x < catHitGeometry.pad.left || x > catHitGeometry.pad.left + catHitGeometry.pw) return null;
        if (y < catHitGeometry.topY || y > catHitGeometry.bottomY) return null;
        let best = null;
        let bestDist = Infinity;
        for (let i = 0; i < catHitGeometry.barHits.length; i++) {
          const d = Math.abs(catHitGeometry.barHits[i].x - x);
          if (d < bestDist) {
            bestDist = d;
            best = catHitGeometry.barHits[i].testIndex;
          }
        }
        return bestDist <= 14 ? best : null;
      };

      els.canvasCat.addEventListener('mousemove', (ev) => {
        if (state.hoverPinned) return;
        setHoveredVoxel(pickCatBar(ev), ev.clientX, ev.clientY);
      });
      els.canvasCat.addEventListener('click', (ev) => {
        const picked = pickCatBar(ev);
        if (picked !== null && state.hoveredTestIndex === picked && state.hoverPinned) {
          state.hoverPinned = false;
          setHoveredVoxel(null);
        } else if (picked !== null) {
          state.hoverPinned = true;
          setHoveredVoxel(picked, ev.clientX, ev.clientY);
        } else {
          state.hoverPinned = false;
          setHoveredVoxel(null);
        }
      });
      els.canvasCat.addEventListener('mouseleave', () => {
        if (!state.hoverPinned) setHoveredVoxel(null);
      });
    }

    if (els.canvasHist) {
      const pickHistDot = (ev) => {
        if (!histHitTargets.length) return null;
        const rect = els.canvasHist.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        let best = null;
        let bestDist = Infinity;
        for (let i = 0; i < histHitTargets.length; i++) {
          const d = Math.hypot(histHitTargets[i].x - x, histHitTargets[i].y - y);
          if (d < bestDist) {
            bestDist = d;
            best = histHitTargets[i].testIndex;
          }
        }
        return bestDist <= 12 ? best : null;
      };
      els.canvasHist.addEventListener('mousemove', (ev) => {
        if (state.hoverPinned) return;
        setHoveredVoxel(pickHistDot(ev), ev.clientX, ev.clientY);
      });
      els.canvasHist.addEventListener('click', (ev) => {
        const picked = pickHistDot(ev);
        if (picked !== null) {
          state.hoverPinned = true;
          setHoveredVoxel(picked, ev.clientX, ev.clientY);
        } else {
          state.hoverPinned = false;
          setHoveredVoxel(null);
        }
      });
      els.canvasHist.addEventListener('mouseleave', () => {
        if (!state.hoverPinned) setHoveredVoxel(null);
      });
    }

    if (els.canvasWall) {
      els.canvasWall.addEventListener('click', (ev) => {
        if (!wallHitGeometry) return;
        const rect = els.canvasWall.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        const { pad, pw, ph, snrMin, snrMax, dsMin, dsMax } = wallHitGeometry;
        if (x < pad.left || x > pad.left + pw || y < pad.top || y > pad.top + ph) return;
        const snrVal = Math.round(snrMin + ((x - pad.left) / pw) * (snrMax - snrMin));
        const dsVal = Math.round(dsMin + (1 - (y - pad.top) / ph) * (dsMax - dsMin));
        state.snr = clamp(snrVal, 10, 100);
        state.Ds_e3 = clamp(dsVal, 5, 100);
        state.tissuePreset = 'custom';
        state.activeScenario = null;
        refreshAll();
      });
    }

    // Tab 1: Scan-Rescan Repeatability Toggle
    if (els.toggleRescanBtn) {
      els.toggleRescanBtn.addEventListener('click', () => {
        state.rescan = !state.rescan;
        syncControlsFromState();
        syncUrlQuery();
        if (state.rescan && (!state.lastResult || !state.lastResult.scanRescan)) {
          dispatchCompute('cohort', serializeParams());
        } else {
          renderCohortCanvases();
        }
      });
    }

    // ------------------------------------------------------------------------
    // Tab 2: Phantom Controls, Tier 1–3 Remediation, Abstention & Click-to-Inspect
    // ------------------------------------------------------------------------
    if (els.phantomRailBtn) {
      els.phantomRailBtn.addEventListener('click', () => {
        state.phantomShowRailOverlay = !state.phantomShowRailOverlay;
        els.phantomRailBtn.setAttribute('aria-pressed', state.phantomShowRailOverlay ? 'true' : 'false');
        els.phantomRailBtn.classList.toggle('is-active', state.phantomShowRailOverlay);
        els.phantomRailBtn.textContent = `Bound-Railed Pixels Overlay: ${state.phantomShowRailOverlay ? 'ON' : 'OFF'}`;
        renderPhantomTab();
      });
    }

    if (els.recomputePhantomBtn) {
      els.recomputePhantomBtn.addEventListener('click', () => {
        if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = false;
        dispatchCompute('phantom', serializeParams());
      });
    }

    if (els.btnTier1Mask) {
      els.btnTier1Mask.addEventListener('click', () => {
        state.tier1Mask = !state.tier1Mask;
        syncControlsFromState();
        syncUrlQuery();
        renderPhantomTab();
      });
    }

    if (els.btnTier3Enforce) {
      els.btnTier3Enforce.addEventListener('click', () => {
        state.tier3Enforce = !state.tier3Enforce;
        syncControlsFromState();
        syncUrlQuery();
        renderPhantomTab();
      });
    }

    if (els.ctrlPhantomSigma) {
      els.ctrlPhantomSigma.addEventListener('input', () => {
        state.phantomSigma = clamp(parseFloat(els.ctrlPhantomSigma.value) || 0, 0, 2);
        syncControlsFromState();
        syncUrlQuery();
        if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = false;
        dispatchCompute('phantom', serializeParams());
      });
    }

    if (els.btnRoiAverage) {
      els.btnRoiAverage.addEventListener('click', () => {
        state.wholeRoiAverage = !state.wholeRoiAverage;
        syncControlsFromState();
        syncUrlQuery();
        if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = false;
        dispatchCompute('phantom', serializeParams());
      });
    }

    if (els.btnAbstentionToggle) {
      els.btnAbstentionToggle.addEventListener('click', () => {
        state.abstentionOn = !state.abstentionOn;
        syncControlsFromState();
        syncUrlQuery();
        renderPhantomTab();
      });
    }

    if (els.ctrlAbstentionCutoff) {
      els.ctrlAbstentionCutoff.addEventListener('input', () => {
        const cfg = getCutoffConfig(state.activeParam);
        const val = parseFloat(els.ctrlAbstentionCutoff.value);
        if (Number.isFinite(val)) {
          state.abstentionCutoff = clamp(val, cfg.min, cfg.max);
          state.abstentionCutoffCustom = true;
          syncControlsFromState();
          syncUrlQuery();
          renderPhantomTab();
        }
      });
    }

    function bindPhantomCanvasClick(cvs, geomKey) {
      if (!cvs) return;
      cvs.addEventListener('click', (ev) => {
        const g = phantomGeometries[geomKey];
        const ph = state.lastPhantom;
        if (!g || !ph) return;
        const rect = cvs.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        if (x < g.x0 || x > g.x0 + g.size || y < g.y0 || y > g.y0 + g.size) return;
        const col = clamp(Math.floor(((x - g.x0) / g.size) * g.N), 0, g.N - 1);
        const row = clamp(Math.floor(((y - g.y0) / g.size) * g.N), 0, g.N - 1);
        if (ph.regionMask[row * g.N + col] === 0) return;
        state.phantomRow = row;
        state.phantomCol = col;
        renderPhantomTab();
      });
    }
    bindPhantomCanvasClick(els.canvasPmTrue, 'pmTrue');
    bindPhantomCanvasClick(els.canvasPmFit, 'pmFit');
    bindPhantomCanvasClick(els.canvasPmWidth, 'pmWidth');
    bindPhantomCanvasClick(els.canvasPmHit, 'pmHit');

    // ------------------------------------------------------------------------
    // Tab 3: A/B Protocol Comparator & D-Optimal Search
    // ------------------------------------------------------------------------
    if (els.protoASelect) {
      els.protoASelect.addEventListener('change', () => {
        state.protocolAId = els.protoASelect.value;
        dispatchCompute('abdiff', serializeParams());
      });
    }
    if (els.protoBSelect) {
      els.protoBSelect.addEventListener('change', () => {
        state.protocolBId = els.protoBSelect.value;
        dispatchCompute('abdiff', serializeParams());
      });
    }
    if (els.optBudgetInput) {
      els.optBudgetInput.addEventListener('input', () => {
        state.optBudget = parseInt(els.optBudgetInput.value, 10) || 10;
        syncControlsFromState();
      });
    }
    if (els.runOptBtn) {
      els.runOptBtn.addEventListener('click', () => {
        dispatchCompute('optimize', serializeParams());
      });
    }
    if (els.applyOptExplorerBtn) {
      els.applyOptExplorerBtn.addEventListener('click', () => {
        if (!state.lastOpt) return;
        const optText = state.lastOpt.optimalB.join(', ');
        state.customBText = optText;
        state.customTEText = '';
        state.scheduleId = 'custom';
        state.activeScenario = null;
        validateAndApplyCustomSchedule(false, optText, '');
        refreshAll({ forceAB: true });
        flashCopyButton(els.applyOptExplorerBtn, 'Applied to Explorer ✓');
      });
    }
    if (els.applyOptProtoBBtn) {
      els.applyOptProtoBBtn.addEventListener('click', () => {
        if (!state.lastOpt) return;
        const optText = state.lastOpt.optimalB.join(', ');
        state.customBText = optText;
        state.customTEText = '';
        state.protocolBId = 'custom';
        if (els.customBInput) els.customBInput.value = optText;
        if (els.customTEInput) els.customTEInput.value = '';
        syncControlsFromState();
        syncUrlQuery();
        dispatchCompute('abdiff', serializeParams());
        flashCopyButton(els.applyOptProtoBBtn, 'Applied to B ✓');
      });
    }

    // ------------------------------------------------------------------------
    // Client-Side Voxel Paste & CSV Drop
    // ------------------------------------------------------------------------
    function runUserVoxelFit(rawText) {
      const res = parseAndFitUserVoxel(rawText, {
        estimator: state.estimator,
        t2t: state.t2t,
        t2p: state.t2p,
      });
      if (!res.ok) {
        if (els.voxelError) {
          els.voxelError.textContent = res.error;
          els.voxelError.classList.remove('is-ok');
        }
        return;
      }
      state.userVoxel = res;
      if (els.voxelError) {
        els.voxelError.textContent = `Normalized by S(0) = ${res.s0NormalizedBy.toFixed(1)} (${res.b.length} pts).`;
        els.voxelError.classList.add('is-ok');
      }
      if (els.voxelFitCard && els.voxelFitStatus && els.voxelFitMetrics) {
        els.voxelFitCard.hidden = false;
        els.voxelFitStatus.classList.toggle('is-railed', res.fit.railed);
        els.voxelFitStatus.textContent = res.fit.railed
          ? `STATUS: BOUND-RAILED (${res.fit.railedLo ? 'Lower Wall' : 'Upper Wall'})`
          : 'STATUS: INTERIOR CONVERGED';
        const cD = Number.isFinite(res.crlb.D) ? `±${(res.crlb.D * 1e3).toFixed(2)}` : '±∞';
        const cDs = Number.isFinite(res.crlb.Ds) ? `±${(res.crlb.Ds * 1e3).toFixed(1)}` : '±∞';
        const cF = Number.isFinite(res.crlb.f) ? `±${res.crlb.f.toFixed(3)}` : '±∞';
        els.voxelFitMetrics.innerHTML = [
          `D̂ = ${(res.fit.D * 1e3).toFixed(2)} ${cD} ×10⁻³ mm²/s`,
          `D̂* = ${(res.fit.Ds * 1e3).toFixed(1)} ${cDs} ×10⁻³ mm²/s`,
          `f̂ = ${res.fit.f.toFixed(3)} ${cF}`,
        ].join('<br>');
      }
      if (els.p1UserLegend) els.p1UserLegend.hidden = false;
      renderCohortCanvases();
    }

    if (els.fitVoxelBtn && els.voxelPasteInput) {
      els.fitVoxelBtn.addEventListener('click', () => runUserVoxelFit(els.voxelPasteInput.value));
    }
    if (els.sampleVoxelBtn && els.voxelPasteInput) {
      els.sampleVoxelBtn.addEventListener('click', () => {
        const sampleText = [
          'b, S',
          '0, 1000',
          '10, 916',
          '20, 868',
          '30, 839',
          '50, 792',
          '80, 745',
          '100, 718',
          '200, 635',
          '400, 502',
          '800, 326',
        ].join('\n');
        els.voxelPasteInput.value = sampleText;
        runUserVoxelFit(sampleText);
      });
    }
    if (els.clearVoxelBtn) {
      els.clearVoxelBtn.addEventListener('click', () => {
        state.userVoxel = null;
        if (els.voxelPasteInput) els.voxelPasteInput.value = '';
        if (els.voxelError) els.voxelError.textContent = '';
        if (els.voxelFitCard) els.voxelFitCard.hidden = true;
        if (els.p1UserLegend) els.p1UserLegend.hidden = true;
        renderCohortCanvases();
      });
    }
    if (els.voxelFileInput) {
      els.voxelFileInput.addEventListener('change', (ev) => {
        const file = ev.target.files && ev.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const text = String(reader.result || '');
          if (els.voxelPasteInput) els.voxelPasteInput.value = text;
          runUserVoxelFit(text);
        };
        reader.readAsText(file);
      });
    }
    if (els.voxelDropzone) {
      els.voxelDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        els.voxelDropzone.classList.add('is-dragover');
      });
      els.voxelDropzone.addEventListener('dragleave', () => {
        els.voxelDropzone.classList.remove('is-dragover');
      });
      els.voxelDropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        els.voxelDropzone.classList.remove('is-dragover');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const text = String(reader.result || '');
          if (els.voxelPasteInput) els.voxelPasteInput.value = text;
          runUserVoxelFit(text);
        };
        reader.readAsText(file);
      });
    }

    // ------------------------------------------------------------------------
    // Interactive '?' Formula Popovers (Hover / Focus / Click + WCAG Escape)
    // ------------------------------------------------------------------------
    let activePopTrigger = null;
    let popHideTimer = 0;

    function openFormulaPopover(trigger) {
      const key = trigger.getAttribute('data-formula');
      const info = FORMULAS[key];
      if (!info || !els.formulaPopover) return;
      clearTimeout(popHideTimer);
      activePopTrigger = trigger;

      els.formulaPopTitle.textContent = info.title;
      els.formulaPopEq.textContent = info.eq;
      els.formulaPopDesc.textContent = info.desc;
      els.formulaPopover.hidden = false;

      const tr = trigger.getBoundingClientRect();
      const pr = els.formulaPopover.getBoundingClientRect();
      const left = clamp(tr.left - pr.width / 2 + tr.width / 2, 10, window.innerWidth - pr.width - 10);
      const top =
        tr.bottom + pr.height + 12 < window.innerHeight
          ? tr.bottom + 8
          : Math.max(10, tr.top - pr.height - 8);
      els.formulaPopover.style.left = `${left}px`;
      els.formulaPopover.style.top = `${top}px`;
    }

    function closeFormulaPopover() {
      if (els.formulaPopover) els.formulaPopover.hidden = true;
      activePopTrigger = null;
    }

    document.querySelectorAll('[data-formula]').forEach((btn) => {
      btn.addEventListener('mouseenter', () => openFormulaPopover(btn));
      btn.addEventListener('focus', () => openFormulaPopover(btn));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (activePopTrigger === btn && !els.formulaPopover.hidden) closeFormulaPopover();
        else openFormulaPopover(btn);
      });
      btn.addEventListener('mouseleave', () => {
        popHideTimer = setTimeout(() => closeFormulaPopover(), 180);
      });
      btn.addEventListener('blur', () => {
        popHideTimer = setTimeout(() => closeFormulaPopover(), 150);
      });
    });

    if (els.formulaPopover) {
      els.formulaPopover.addEventListener('mouseenter', () => clearTimeout(popHideTimer));
      els.formulaPopover.addEventListener('mouseleave', () => {
        popHideTimer = setTimeout(() => closeFormulaPopover(), 160);
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeFormulaPopover();
        state.hoverPinned = false;
        setHoveredVoxel(null);
      }
    });
    document.addEventListener('click', (e) => {
      if (activePopTrigger && !els.formulaPopover.contains(e.target) && e.target !== activePopTrigger) {
        closeFormulaPopover();
      }
    });

    // ------------------------------------------------------------------------
    // Topbar Actions: Theme, Copy Scenario Link, PNG/CSV/JSON Exports, Python
    // ------------------------------------------------------------------------
    if (els.themeBtn) {
      els.themeBtn.addEventListener('click', () => {
        applyTheme(state.theme === 'light' ? 'dark' : 'light');
      });
    }

    function flashCopyButton(btn, labelText) {
      const prev = btn.textContent;
      btn.textContent = labelText || 'Copied ✓';
      btn.classList.add('is-copied');
      setTimeout(() => {
        btn.textContent = prev;
        btn.classList.remove('is-copied');
      }, 1500);
    }

    if (els.copyLinkBtn) {
      els.copyLinkBtn.addEventListener('click', () => {
        if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
        syncUrlQuery();
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(window.location.href).catch(() => {});
        }
        flashCopyButton(els.copyLinkBtn, 'Copied ✓');
      });
    }

    if (els.copyPythonBtn) {
      els.copyPythonBtn.addEventListener('click', () => {
        const code = els.pythonSnippetCode ? els.pythonSnippetCode.textContent : '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).catch(() => {});
        }
        flashCopyButton(els.copyPythonBtn, 'Copied ✓');
      });
    }

    if (els.exportCsvBtn) {
      els.exportCsvBtn.addEventListener('click', () => {
        if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
        if (!state.lastResult) return;
        const exp = state.lastResult;
        const meta = PARAM_META[state.activeParam];
        const header = [
          `# IVIM UQ Explorer v3 Cohort Export`,
          `# schedule=${exp.schedule.id},snr=${state.snr},estimator=${state.estimator},reality=${state.reality},shift=${state.shift},conformal=${state.conformalMode},param=${state.activeParam}`,
          `test_voxel,true_D_e3,fit_D_e3,true_Ds_e3,fit_Ds_e3,true_f,fit_f,railed_Ds,active_naive_lo,active_naive_hi,active_naive_hit,active_conf_lo,active_conf_hi,active_conf_hit`,
        ];
        const lines = exp.testResults.map((tr) => {
          const iv = tr.byParam[state.activeParam];
          return [
            tr.testIndex,
            (tr.byParam.D.trueVal * 1e3).toFixed(4),
            (tr.DHat * 1e3).toFixed(4),
            (tr.byParam.Ds.trueVal * 1e3).toFixed(3),
            (tr.DsHat * 1e3).toFixed(3),
            tr.byParam.f.trueVal.toFixed(4),
            tr.fHat.toFixed(4),
            tr.railed ? 1 : 0,
            (iv.naiveLo * meta.scale).toFixed(4),
            (iv.naiveHi * meta.scale).toFixed(4),
            iv.naiveHit ? 1 : 0,
            (iv.confLo * meta.scale).toFixed(4),
            (iv.confHi * meta.scale).toFixed(4),
            iv.confHit ? 1 : 0,
          ].join(',');
        });
        triggerDownload(
          new Blob([header.concat(lines).join('\n')], { type: 'text/csv;charset=utf-8' }),
          `ivim_uq_${exp.schedule.id}_${state.activeParam}.csv`
        );
      });
    }

    if (els.exportJsonBtn) {
      els.exportJsonBtn.addEventListener('click', () => {
        if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
        if (!state.lastResult) return;
        const exp = state.lastResult;
        const payload = {
          exportedAt: new Date().toISOString(),
          config: exp.params,
          schedule: { id: exp.schedule.id, label: exp.schedule.label, b: exp.schedule.b, te: exp.schedule.te },
          metrics: exp.metrics,
          shiftMonitor: exp.shiftMonitor,
          testResults: exp.testResults.map((t) => ({
            testIndex: t.testIndex,
            DHat_e3: t.DHat * 1e3,
            DsHat_e3: t.DsHat * 1e3,
            fHat: t.fHat,
            railed: t.railed,
            naiveLo_Ds_e3: t.naiveLo * 1e3,
            naiveHi_Ds_e3: t.naiveHi * 1e3,
            naiveHit_Ds: t.naiveHit,
            confLo_Ds_e3: t.confLo * 1e3,
            confHi_Ds_e3: t.confHi * 1e3,
            confHit_Ds: t.confHit,
          })),
        };
        triggerDownload(
          new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
          `ivim_uq_${exp.schedule.id}_cohort.json`
        );
      });
    }

    // ------------------------------------------------------------------------
    // Tab 4: Zero-Upload Client-Side NIfTI & Batch CSV Auditor Listeners
    // ------------------------------------------------------------------------
    async function handleAuditorFiles(files) {
      if (!files || !files.length || !NIfTI) return;
      const arr = Array.from(files);
      const bvalFile = arr.find((f) => /\.bvals?$/i.test(f.name));
      const csvFile = arr.find((f) => /\.csv$/i.test(f.name));
      const niiFile = arr.find((f) => /\.nii(\.gz)?$/i.test(f.name) || /\.gz$/i.test(f.name));
      const candidateDcmFiles = arr.filter(
        (f) => /\.(dcm|dicom)$/i.test(f.name) || (!/\.nii(\.gz)?$/i.test(f.name) && !/\.gz$/i.test(f.name) && !/\.bvals?$/i.test(f.name) && !/\.csv$/i.test(f.name) && !/\.txt$/i.test(f.name))
      );
      let bValsFromFile = null;

      try {
        if (bvalFile) {
          const bTxt = await bvalFile.text();
          if (els.auditorBvalInput) els.auditorBvalInput.value = bTxt.trim();
          const p = parseAndValidateAuditorBValues(bTxt.trim());
          if (p.ok) bValsFromFile = p.bValues;
        }

        if (niiFile) {
          const buf = await niiFile.arrayBuffer();
          const isGz = NIfTI.isGzipBuffer(buf);
          const vol = await NIfTI.parseNIfTIFile(buf);
          if (!bValsFromFile && vol.header.nb !== state.auditorBValues.length) {
            if (els.auditorBvalError) {
              els.auditorBvalError.textContent = `Volume has ${vol.header.nb} b-volumes; update b-values box or load a matching .bval file, then click Run Local IVIM + Railing Audit.`;
              els.auditorBvalError.hidden = false;
            }
          }
          loadClinicalVolume(vol, niiFile.name, isGz, null, bValsFromFile);
        } else if (candidateDcmFiles.length && NIfTI.parseDICOMPart10 && NIfTI.assembleDICOMSeriesTo4DVolume) {
          const parsedSlices = [];
          for (let i = 0; i < candidateDcmFiles.length; i++) {
            const buf = await candidateDcmFiles[i].arrayBuffer();
            if (NIfTI.isDICOMBuffer(buf) || /\.(dcm|dicom)$/i.test(candidateDcmFiles[i].name)) {
              parsedSlices.push(NIfTI.parseDICOMPart10(buf));
            }
          }
          if (!parsedSlices.length) {
            throw new Error('Selected files were neither NIfTI (.nii/.nii.gz), DICOM Part 10 (.dcm), nor CSV.');
          }
          const assembled = NIfTI.assembleDICOMSeriesTo4DVolume(parsedSlices);
          const ovB = bValsFromFile || (assembled.hasExtractedBValues ? assembled.bValues : null);
          if (!ovB && assembled.volume.header.nb !== state.auditorBValues.length && els.auditorBvalError) {
            els.auditorBvalError.textContent = `Assembled DICOM series has ${assembled.volume.header.nb} b-values; enter comma-separated b-values or load a .bval file.`;
            els.auditorBvalError.hidden = false;
          }
          loadClinicalVolume(
            assembled.volume,
            `${parsedSlices.length} DICOM slices (${assembled.seriesDescription || 'MR'})`,
            false,
            null,
            ovB
          );
        } else if (csvFile) {
          const bCheck = parseAndValidateAuditorBValues();
          if (!bCheck.ok) return;
          const csvTxt = await csvFile.text();
          const csvParsed = NIfTI.parseBatchVoxelCSV(csvTxt, bCheck.bValues.length);
          loadClinicalVolume(csvParsed.volume, csvFile.name, false, csvParsed.fgMask, bCheck.bValues);
        }
      } catch (err) {
        if (els.auditorMetaStatus) {
          els.auditorMetaStatus.textContent = `Error reading local file: ${err && err.message ? err.message : String(err)}`;
        }
      }
    }

    if (els.btnLoadSampleNifti) {
      els.btnLoadSampleNifti.addEventListener('click', async () => {
        if (!NIfTI) return;
        try {
          const sample = NIfTI.buildSyntheticSample4DNIfTI(20260616);
          const vol = await NIfTI.parseNIfTIFile(sample.buffer);
          loadClinicalVolume(vol, 'synthetic_abdominal_4d.nii', false, null, sample.bValues);
        } catch (err) {
          if (els.auditorMetaStatus) {
            els.auditorMetaStatus.textContent = `Sample build error: ${err && err.message ? err.message : String(err)}`;
          }
        }
      });
    }

    if (els.btnLoadSampleDicom) {
      els.btnLoadSampleDicom.addEventListener('click', () => {
        if (!NIfTI || !NIfTI.buildSyntheticSampleDICOMSeries) return;
        try {
          const dcm = NIfTI.buildSyntheticSampleDICOMSeries(20260618);
          const parsed = dcm.buffers.map((b) => NIfTI.parseDICOMPart10(b));
          const assembled = NIfTI.assembleDICOMSeriesTo4DVolume(parsed);
          loadClinicalVolume(
            assembled.volume,
            `synthetic_abdominal_3d_${dcm.buffers.length}slices.dcm`,
            false,
            null,
            assembled.hasExtractedBValues ? assembled.bValues : dcm.bValues
          );
        } catch (err) {
          if (els.auditorMetaStatus) {
            els.auditorMetaStatus.textContent = `Sample DICOM error: ${err && err.message ? err.message : String(err)}`;
          }
        }
      });
    }

    if (els.niftiFileInput) {
      els.niftiFileInput.addEventListener('change', (ev) => {
        if (ev.target && ev.target.files) handleAuditorFiles(ev.target.files);
      });
    }
    if (els.auditorBvalFile) {
      els.auditorBvalFile.addEventListener('change', (ev) => {
        if (ev.target && ev.target.files) handleAuditorFiles(ev.target.files);
      });
    }
    if (els.niftiDropzone) {
      ['dragenter', 'dragover'].forEach((t) => {
        els.niftiDropzone.addEventListener(t, (ev) => {
          ev.preventDefault();
          els.niftiDropzone.classList.add('is-dragover');
        });
      });
      ['dragleave', 'drop'].forEach((t) => {
        els.niftiDropzone.addEventListener(t, (ev) => {
          ev.preventDefault();
          els.niftiDropzone.classList.remove('is-dragover');
        });
      });
      els.niftiDropzone.addEventListener('drop', (ev) => {
        if (ev.dataTransfer && ev.dataTransfer.files) handleAuditorFiles(ev.dataTransfer.files);
      });
    }

    if (els.auditorBvalInput) {
      els.auditorBvalInput.addEventListener('change', () => parseAndValidateAuditorBValues());
    }
    if (els.ctrlAuditorZ) {
      els.ctrlAuditorZ.addEventListener('input', () => {
        state.auditorZ = parseInt(els.ctrlAuditorZ.value, 10) || 0;
        if (state.auditorVolume && NIfTI) {
          state.auditorSlice = NIfTI.extractSliceSignals(state.auditorVolume, state.auditorZ);
        }
        updateAuditorControls();
        renderAuditorPreview();
      });
    }
    if (els.ctrlAuditorB) {
      els.ctrlAuditorB.addEventListener('input', () => {
        state.auditorBIdx = parseInt(els.ctrlAuditorB.value, 10) || 0;
        updateAuditorControls();
        renderAuditorPreview();
      });
    }
    if (els.ctrlAuditorSigma) {
      els.ctrlAuditorSigma.addEventListener('input', () => {
        state.auditorSigma = clamp(parseFloat(els.ctrlAuditorSigma.value) || 0, 0, 2);
        updateAuditorControls();
      });
    }
    if (els.btnAuditorAutomask) {
      els.btnAuditorAutomask.addEventListener('click', () => {
        state.auditorAutoMask = !state.auditorAutoMask;
        updateAuditorControls();
        renderAuditorPreview();
      });
    }
    if (els.btnAuditorResetRoi) {
      els.btnAuditorResetRoi.addEventListener('click', () => {
        state.auditorRoiBox = null;
        updateAuditorControls();
        renderAuditorPreview();
      });
    }
    if (els.btnRunSliceAudit) {
      els.btnRunSliceAudit.addEventListener('click', runSliceAudit);
    }
    if (els.btnRunVolumeAudit) {
      els.btnRunVolumeAudit.addEventListener('click', () => {
        if (typeof runFullVolumeAudit === 'function') runFullVolumeAudit();
      });
    }
    if (els.btnExportAuditCsv) {
      els.btnExportAuditCsv.addEventListener('click', () => {
        const aud = state.lastAudit;
        if (!aud) return;
        const lines = [
          `# IVIM UQ Explorer v4 Clinical Slice Audit (${state.auditorFileName || 'clinical'})`,
          `# z=${state.auditorZ},estimator=${aud.estimator},smoothSigmaPx=${aud.smoothSigmaPx},railingPct=${aud.summary.railingPct.toFixed(2)}`,
          'row,col,s0,D_e3,Ds_e3,f,railed_Ds',
        ];
        for (let r = 0; r < aud.ny; r++) {
          for (let c = 0; c < aud.nx; c++) {
            const idx = r * aud.nx + c;
            if (!aud.auditedMask[idx]) continue;
            lines.push(
              [
                r,
                c,
                aud.s0Map[idx].toFixed(2),
                (aud.dMap[idx] * 1e3).toFixed(4),
                (aud.dsMap[idx] * 1e3).toFixed(3),
                aud.fMap[idx].toFixed(4),
                aud.railedMap[idx],
              ].join(',')
            );
          }
        }
        triggerDownload(
          new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }),
          'ivim_clinical_slice_audit.csv'
        );
      });
    }

    // Rectangular ROI Drag Selector on #canvas-nifti-preview
    if (els.canvasNiftiPreview) {
      let dragStartPt = null;
      const canvasPtToVoxel = (ev) => {
        if (!auditorPreviewGeom) return null;
        const rect = els.canvasNiftiPreview.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        const { x0, y0, size, nx, ny } = auditorPreviewGeom;
        const col = clamp(Math.floor(((x - x0) / size) * nx), 0, nx - 1);
        const row = clamp(Math.floor(((y - y0) / size) * ny), 0, ny - 1);
        return { col, row };
      };
      els.canvasNiftiPreview.addEventListener('pointerdown', (ev) => {
        const pt = canvasPtToVoxel(ev);
        if (!pt) return;
        dragStartPt = pt;
        if (els.canvasNiftiPreview.setPointerCapture) {
          try { els.canvasNiftiPreview.setPointerCapture(ev.pointerId); } catch (_) {}
        }
      });
      els.canvasNiftiPreview.addEventListener('pointermove', (ev) => {
        if (!dragStartPt) return;
        const pt = canvasPtToVoxel(ev);
        if (!pt) return;
        renderAuditorPreview({
          x0: Math.min(dragStartPt.col, pt.col),
          y0: Math.min(dragStartPt.row, pt.row),
          x1: Math.max(dragStartPt.col, pt.col),
          y1: Math.max(dragStartPt.row, pt.row),
        });
      });
      const finishRoiDrag = (ev) => {
        if (!dragStartPt) return;
        const pt = canvasPtToVoxel(ev) || dragStartPt;
        const x0 = Math.min(dragStartPt.col, pt.col);
        const y0 = Math.min(dragStartPt.row, pt.row);
        const x1 = Math.max(dragStartPt.col, pt.col);
        const y1 = Math.max(dragStartPt.row, pt.row);
        dragStartPt = null;
        if (x1 - x0 >= 1 && y1 - y0 >= 1) {
          state.auditorRoiBox = { x0, y0, x1, y1 };
        }
        updateAuditorControls();
        renderAuditorPreview();
      };
      els.canvasNiftiPreview.addEventListener('pointerup', finishRoiDrag);
      els.canvasNiftiPreview.addEventListener('pointercancel', finishRoiDrag);
    }

    function bindAuditorMapClick(cvs, mapKey) {
      if (!cvs) return;
      cvs.addEventListener('click', (ev) => {
        const g = auditorMapGeoms[mapKey];
        const aud = state.lastAudit;
        if (!g || !aud) return;
        const rect = cvs.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        if (x < g.x0 || x > g.x0 + g.size || y < g.y0 || y > g.y0 + g.size) return;
        const col = clamp(Math.floor(((x - g.x0) / g.size) * g.nx), 0, g.nx - 1);
        const row = clamp(Math.floor(((y - g.y0) / g.size) * g.ny), 0, g.ny - 1);
        if (!aud.auditedMask[row * g.nx + col]) return;
        state.auditorRow = row;
        state.auditorCol = col;
        renderAuditorMaps();
      });
    }
    bindAuditorMapClick(els.canvasAudS0, 's0');
    bindAuditorMapClick(els.canvasAudD, 'd');
    bindAuditorMapClick(els.canvasAudF, 'f');
    bindAuditorMapClick(els.canvasAudDs, 'ds');

    // Printable Protocol QA Report Dialog & BeforePrint Hook
    if (els.qaReportBtn) {
      els.qaReportBtn.addEventListener('click', () => {
        if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
        openQADialog();
      });
    }
    if (els.btnCloseQa && els.qaDialog) {
      els.btnCloseQa.addEventListener('click', () => els.qaDialog.close());
    }
    if (els.btnPrintQa) {
      els.btnPrintQa.addEventListener('click', () => {
        if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
        populateQASheet();
        window.print();
      });
    }
    if (els.qaDialog) {
      els.qaDialog.addEventListener('click', (ev) => {
        if (ev.target === els.qaDialog && !('closedBy' in HTMLDialogElement.prototype)) {
          els.qaDialog.close();
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeprint', () => {
        if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
        populateQASheet();
      });
    }

    // Per-panel 2x DPR PNG buttons
    const pngMap = {
      decay: () => [els.canvasDecay, 'Bi-Exponential Signal Decay S(b)', 'ivim_decay.png'],
      hist: () => [els.canvasHist, `Cohort ${PARAM_META[state.activeParam].hatSymbol} & Railing Walls`, 'ivim_distribution.png'],
      caterpillar: () => [els.canvasCat, `Naive vs. Conformal Intervals (${PARAM_META[state.activeParam].symbol})`, 'ivim_caterpillar.png'],
      wallmap: () => [els.canvasWall, '2D Identifiability Wall Map CRLB(D*) / D*', 'ivim_wall_map.png'],
      blandAltman: () => [els.canvasBlandAltman, `Scan–Rescan Bland–Altman Repeatability (${PARAM_META[state.activeParam].symbol})`, 'ivim_bland_altman.png'],
      condCov: () => [els.canvasCondCov, `Conditional Coverage Curve vs. True D* (${state.routeMode} routing)`, 'ivim_conditional_coverage.png'],
      condBias: () => [els.canvasCondBias, 'Signed Bias E[D̂* − D*] & Directional Miss Split', 'ivim_conditional_bias.png'],
      pmTrue: () => [els.canvasPmTrue, `Phantom Ground Truth (${PARAM_META[state.activeParam].symbol})`, 'phantom_truth.png'],
      pmFit: () => [els.canvasPmFit, `Phantom Fitted Estimate (${PARAM_META[state.activeParam].symbol})`, 'phantom_fit.png'],
      pmWidth: () => [els.canvasPmWidth, `Phantom Conformal Width (${PARAM_META[state.activeParam].symbol})`, 'phantom_width.png'],
      pmHit: () => [els.canvasPmHit, state.abstentionOn ? `Clinical Abstention Gate (${PARAM_META[state.activeParam].symbol})` : `Phantom Coverage Hit/Miss (${PARAM_META[state.activeParam].symbol})`, 'phantom_coverage.png'],
      dca: () => [els.canvasDca, `Clinical Decision Curve Analysis (${PARAM_META[state.activeParam].symbol})`, 'ivim_dca_net_benefit.png'],
      abBars: () => [els.canvasAbBars, 'A/B Protocol Diagnostic Comparison', 'ivim_ab_diff.png'],
      bRuler: () => [els.canvasBRuler, 'Noise-Floor Greedy D-Optimal b-Value Ruler', 'ivim_d_optimal_ruler.png'],
      audS0: () => [els.canvasAudS0, 'Clinical Slice Baseline Signal S0', 'clinical_audit_s0.png'],
      audD: () => [els.canvasAudD, 'Clinical Slice Diffusivity D', 'clinical_audit_d.png'],
      audF: () => [els.canvasAudF, 'Clinical Slice Perfusion Fraction f', 'clinical_audit_f.png'],
      audDs: () => [els.canvasAudDs, 'Clinical Slice Pseudo-Diffusion D* + Railing', 'clinical_audit_dstar.png'],
      active_curve: () => [els.canvasActiveCurve, `Sequential Active Acquisition (k = ${state.activeStepK}/16)`, 'ivim_active_acquisition.png'],
      active_pareto: () => [els.canvasActivePareto, 'Scan-Budget Pareto Trajectory (Active vs Uniform vs OSIPI)', 'ivim_active_pareto.png'],
    };

    document.querySelectorAll('[data-export-png]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-export-png');
        const specFn = pngMap[key];
        if (!specFn) return;
        const [cvs, title, fname] = specFn();
        const sched = state.lastResult ? state.lastResult.schedule.label : state.scheduleId;
        const sub = `${sched} · SNR ${state.snr} · D*=${state.Ds_e3} · ${state.conformalMode} conformal · ${state.crlbMode} CRLB`;
        exportCanvasPNG(cvs, title, sub, fname);
      });
    });

    if (els.exportPhantomGridBtn) {
      els.exportPhantomGridBtn.addEventListener('click', () => {
        const sched = state.lastPhantom ? state.lastPhantom.schedule.label : state.scheduleId;
        const sub = `${sched} · SNR ${state.snr} · Param ${PARAM_META[state.activeParam].symbol} · ${state.conformalMode} conformal`;
        exportPhantomMontagePNG(
          [els.canvasPmTrue, els.canvasPmFit, els.canvasPmWidth, els.canvasPmHit],
          sub,
          `ivim_phantom_2x2_${state.activeParam}.png`
        );
      });
    }

    // ── v8 Conditional Diagnostics, Observable Routing, Force CPU & Python Sandbox ──
    if (els.toggleRevDiagBtn) {
      els.toggleRevDiagBtn.addEventListener('click', () => {
        state.revDiagOpen = !state.revDiagOpen;
        syncControlsFromState();
        syncUrlQuery();
        if (state.revDiagOpen) {
          dispatchCompute('condDiag', serializeParams());
        }
      });
    }

    els.routeModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-route-mode') === 'observable' ? 'observable' : 'plugin';
        state.routeMode = nextMode;
        syncControlsFromState();
        syncUrlQuery();
        if (state.lastCondDiag) {
          onCondDiagComputed(state.lastCondDiag);
        } else if (state.revDiagOpen) {
          dispatchCompute('condDiag', serializeParams());
        }
      });
    });

    const onForceCpuToggle = (checked) => {
      state.forceCpu = Boolean(checked);
      if (WebGPU && typeof WebGPU.setForceCpu === 'function') WebGPU.setForceCpu(state.forceCpu);
      syncComputeBadges();
    };
    if (els.ctrlForceCpuPhantom) {
      els.ctrlForceCpuPhantom.addEventListener('change', () => onForceCpuToggle(els.ctrlForceCpuPhantom.checked));
    }
    if (els.ctrlForceCpuAuditor) {
      els.ctrlForceCpuAuditor.addEventListener('change', () => onForceCpuToggle(els.ctrlForceCpuAuditor.checked));
    }

    if (els.btnOpenPySandbox) {
      els.btnOpenPySandbox.addEventListener('click', () => switchTab('python'));
    }

    // ── v5 Left Controls: Multi-Echo T2 Mode, CRLB Noise Model, Batch Size N_test, Bayes CI ──
    els.t2ModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.t2Mode = btn.getAttribute('data-t2mode') === 'joint5' ? 'joint5' : 'fixed3';
        state.activeScenario = null;
        refreshAll();
      });
    });

    els.crlbBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.crlbMode = btn.getAttribute('data-crlb') === 'rician' ? 'rician' : 'gaussian';
        state.activeScenario = null;
        refreshAll();
      });
    });

    if (els.ntestInput) {
      els.ntestInput.addEventListener('input', () => {
        const idx = clamp(parseInt(els.ntestInput.value, 10) || 1, 0, NTEST_STOPS.length - 1);
        state.nTestBatch = NTEST_STOPS[idx];
        refreshAll();
      });
    }

    if (els.btnToggleBayes) {
      els.btnToggleBayes.addEventListener('click', () => {
        state.bayesOverlay = !state.bayesOverlay;
        refreshAll();
      });
    }

    // ── v5/v8 Tab 4 Round-Trip NIfTI-1 (.nii.gz) Exports ───────────────────
    async function exportAuditedNiftiMap(mapKind) {
      if (!state.auditorVolume || !state.lastAudit || !NIfTI || !NIfTI.encodeNifti1Float32Gzip) return;
      const hdr = state.auditorVolume.header;
      const nx = Math.max(1, hdr.nx | 0);
      const ny = Math.max(1, hdr.ny | 0);
      const nz = Math.max(1, hdr.nz | 0);
      const slicePix = nx * ny;
      const outVol = new Float32Array(slicePix * nz);

      const metaMap = {
        d: { file: 'D_map', desc: 'Medical Physics UQ v8 D map (mm2/s)' },
        ds: { file: 'Dstar_map', desc: 'Medical Physics UQ v8 Dstar map (mm2/s)' },
        f: { file: 'f_map', desc: 'Medical Physics UQ v8 Perfusion fraction f' },
        rail: { file: 'railing_mask', desc: 'Medical Physics UQ v8 Bound-railing mask (1=railed, 0=interior)' },
      }[mapKind];
      if (!metaMap) return;

      for (let z = 0; z < nz; z++) {
        const sliceAudit = state.auditorSliceMaps[z] || (z === state.auditorZ ? state.lastAudit : null);
        if (!sliceAudit || sliceAudit.nx !== nx || sliceAudit.ny !== ny) continue;
        const zOff = z * slicePix;
        if (mapKind === 'd') {
          for (let i = 0; i < slicePix; i++) outVol[zOff + i] = sliceAudit.auditedMask[i] ? sliceAudit.dMap[i] : 0;
        } else if (mapKind === 'ds') {
          for (let i = 0; i < slicePix; i++) outVol[zOff + i] = sliceAudit.auditedMask[i] ? sliceAudit.dsMap[i] : 0;
        } else if (mapKind === 'f') {
          for (let i = 0; i < slicePix; i++) outVol[zOff + i] = sliceAudit.auditedMask[i] ? sliceAudit.fMap[i] : 0;
        } else {
          for (let i = 0; i < slicePix; i++) outVol[zOff + i] = sliceAudit.auditedMask[i] && sliceAudit.railedMap[i] !== 0 ? 1.0 : 0.0;
        }
      }

      const encoded = await NIfTI.encodeNifti1Float32Gzip(outVol, hdr, metaMap.desc);
      triggerDownload(new Blob([encoded.buffer], { type: encoded.mime }), `${metaMap.file}${encoded.ext}`);
    }

    if (els.btnExportNiiD) els.btnExportNiiD.addEventListener('click', () => exportAuditedNiftiMap('d'));
    if (els.btnExportNiiDs) els.btnExportNiiDs.addEventListener('click', () => exportAuditedNiftiMap('ds'));
    if (els.btnExportNiiF) els.btnExportNiiF.addEventListener('click', () => exportAuditedNiftiMap('f'));
    if (els.btnExportNiiRail) els.btnExportNiiRail.addEventListener('click', () => exportAuditedNiftiMap('rail'));

    // ── v5 Tab 5 Active Acquisition Step, Auto-Play, Reset & Floor Guard ──
    if (els.btnActiveStep) {
      els.btnActiveStep.addEventListener('click', () => {
        stopActiveAutoPlay();
        state.activeStepK = Math.min(16, state.activeStepK + 1);
        renderActiveSimTab();
      });
    }

    if (els.btnActiveReset) {
      els.btnActiveReset.addEventListener('click', () => {
        stopActiveAutoPlay();
        state.activeStepK = 0;
        renderActiveSimTab();
      });
    }

    if (els.btnActivePlay) {
      els.btnActivePlay.addEventListener('click', () => {
        if (state.activePlaying) {
          stopActiveAutoPlay();
          return;
        }
        if (state.activeStepK >= 16) state.activeStepK = 0;
        state.activePlaying = true;
        els.btnActivePlay.textContent = 'Pause';
        els.btnActivePlay.setAttribute('aria-pressed', 'true');
        renderActiveSimTab();
        activePlayTimer = setInterval(() => {
          if (!state.activePlaying) return;
          if (state.activeStepK >= 16) {
            stopActiveAutoPlay();
            return;
          }
          state.activeStepK += 1;
          renderActiveSimTab();
        }, 620);
      });
    }

    if (els.ctrlNfGuard) {
      els.ctrlNfGuard.addEventListener('change', () => {
        stopActiveAutoPlay();
        state.nfGuard = Boolean(els.ctrlNfGuard.checked);
        syncUrlQuery();
        state.activeSimDirty = true;
        dispatchCompute('activeSim', serializeParams());
      });
    }

    // ── Manuscript Methods Modal & Accessible Copy Live Region ──────
    function openMethodsModal() {
      if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
      if (els.methodsParagraphText) {
        els.methodsParagraphText.textContent = buildOSIPIMethodsParagraph(
          state,
          state.lastResult,
          state.lastPhantom
        );
      }
      if (els.methodsCopyTip) els.methodsCopyTip.textContent = '';
      if (els.methodsDialog && typeof els.methodsDialog.showModal === 'function') {
        if (!els.methodsDialog.open) els.methodsDialog.showModal();
      }
    }

    if (els.btnMethodsText) els.btnMethodsText.addEventListener('click', openMethodsModal);
    if (els.btnFooterMethods) els.btnFooterMethods.addEventListener('click', openMethodsModal);
    if (els.btnCloseMethods && els.methodsDialog) {
      els.btnCloseMethods.addEventListener('click', () => els.methodsDialog.close());
    }
    if (els.methodsDialog) {
      els.methodsDialog.addEventListener('click', (ev) => {
        if (ev.target === els.methodsDialog && !('closedBy' in HTMLDialogElement.prototype)) {
          els.methodsDialog.close();
        }
      });
    }
    if (els.btnCopyMethods) {
      els.btnCopyMethods.addEventListener('click', () => {
        const txt = els.methodsParagraphText ? els.methodsParagraphText.textContent : '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).catch(() => {});
        }
        if (els.methodsCopyTip) {
          els.methodsCopyTip.textContent = 'Copied to clipboard';
          clearTimeout(methodsCopyTimer);
          methodsCopyTimer = setTimeout(() => {
            if (els.methodsCopyTip) els.methodsCopyTip.textContent = '';
          }, 1800);
        }
      });
    }

    let resizeRaf = 0;
    window.addEventListener('resize', () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        if (window.__QMRI_ACTIVE_MOD__ && window.__QMRI_ACTIVE_MOD__ !== 'ivim') return;
        renderActiveTabCanvases();
      });
    });

    if (typeof window !== 'undefined') {
      window.__IVIM_ACTIVATE__ = function () {
        syncUrlQuery();
        applyTheme(state.theme);
      };
      window.__IVIM_DEMO_API__ = {
        getStateSnapshot: () => ({
          activeTab: state.activeTab,
          activeParam: state.activeParam,
          tissuePreset: state.tissuePreset,
          scheduleId: state.scheduleId,
          customBText: state.customBText,
          customTEText: state.customTEText,
          snr: state.snr,
          D_e3: state.D_e3,
          Ds_e3: state.Ds_e3,
          f: state.f,
          t2t: state.t2t,
          t2p: state.t2p,
          coverage: state.coverage,
          estimator: state.estimator,
          crlbMode: state.crlbMode,
          t2Mode: state.t2Mode,
          reality: state.reality,
          shift: state.shift,
          nTestBatch: state.nTestBatch,
          conformalMode: state.conformalMode,
          bayesOverlay: state.bayesOverlay,
          nfGuard: state.nfGuard,
          activeScenario: state.activeScenario,
          revDiagOpen: state.revDiagOpen,
          routeMode: state.routeMode,
          abstentionOn: state.abstentionOn,
          abstentionCutoff: state.abstentionCutoff,
          tier1Mask: state.tier1Mask,
          phantomSigma: state.phantomSigma,
        }),
        restoreStateSnapshot: (snap) => {
          if (!snap) return;
          Object.assign(state, snap);
          refreshAll({ forcePhantom: state.activeTab === 'phantom' });
          switchTab(state.activeTab || 'cohort');
        },
        applyTourPatch: (patch = {}) => {
          const nextTab = patch.activeTab;
          const rest = { ...patch };
          delete rest.activeTab;
          Object.assign(state, rest);
          if (state.scheduleId === 'custom') validateAndApplyCustomSchedule(false, state.customBText, state.customTEText);
          refreshAll({
            forcePhantom: nextTab === 'phantom' || state.activeTab === 'phantom',
            forceAB: nextTab === 'abdiff' || state.activeTab === 'abdiff',
            forceActive: nextTab === 'active' || state.activeTab === 'active',
          });
          if (nextTab && nextTab !== state.activeTab) {
            switchTab(nextTab);
          }
        },
        switchTab,
        getPythonBridgeState: () => {
          const sched = resolveSchedule(serializeParams());
          const res = state.lastResult;
          return {
            scheduleId: sched.id,
            scheduleLabel: sched.label,
            b_values: Array.from(sched.b || []),
            te_values: sched.te ? Array.from(sched.te) : null,
            is_2d: Boolean(sched.is2D),
            snr: state.snr,
            coverage: state.coverage,
            alpha: Number((1.0 - state.coverage).toFixed(4)),
            estimator: state.estimator,
            reality: state.reality,
            shift: state.shift,
            route_mode: state.routeMode,
            true_params: {
              D_e3: state.D_e3,
              Dstar_e3: state.Ds_e3,
              f: state.f,
            },
            cohort: res && Array.isArray(res.testResults)
              ? {
                  D_hat_e3: res.testResults.map((t) => t.DHat * 1e3),
                  Dstar_hat_e3: res.testResults.map((t) => t.DsHat * 1e3),
                  f_hat: res.testResults.map((t) => t.fHat),
                  railed: res.testResults.map((t) => Boolean(t.railed)),
                  naive_cov_pct: res.paramSummaries.Ds.naiveCoveragePct,
                  conformal_cov_pct: res.paramSummaries.Ds.constant.coveragePct,
                }
              : null,
          };
        },
      };
    }

    // Boot Web Worker, WebGPU Probe, PWA Service Worker & initial state
    initWorker();
    if (WebGPU && typeof WebGPU.probe === 'function') {
      WebGPU.probe().then(() => {
        if (typeof syncComputeBadges === 'function') syncComputeBadges();
      }).catch(() => {});
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
      navigator.serviceWorker
        .register('./sw.js')
        .then(() => navigator.serviceWorker.ready)
        .then(() => {
          if (els.pwaOfflineBadge) els.pwaOfflineBadge.hidden = false;
        })
        .catch(() => {});
    }
    applyTheme(state.theme);
    if (state.scheduleId === 'custom') validateAndApplyCustomSchedule(false, state.customBText, state.customTEText);
    refreshAll();
    if (state.activeTab === 'python' && typeof window !== 'undefined' && typeof window.__PYODIDE_SANDBOX_ON_TAB__ === 'function') {
      setTimeout(() => window.__PYODIDE_SANDBOX_ON_TAB__(), 0);
    }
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
    PARAM_META,
    TISSUE_PRESETS,
    SCHEDULES,
    SCENARIOS,
    CANDIDATE_OPTIM_B,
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
    initExplorerApp,
  };
});
