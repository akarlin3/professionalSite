/* ============================================================================
 * IVIM UQ Explorer v3 — Interactive Controller, Web Worker Bridge & Canvas Renderer
 * Pure vanilla ES6 JavaScript · Zero external dependencies · Zero API calls
 * Companion interactive sandbox for sextantIVIM, conformalIVIM & IVIMBench
 * ============================================================================ */
(function (root, factory) {
  let Engine = root.IVIMEngine;
  if (!Engine && typeof module === 'object' && module.exports) {
    Engine = require('./ivim_worker.js');
  }
  const api = factory(Engine);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.IVIMExplorer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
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
    parseCustomSchedule,
    resolveSchedule,
    runCohortExperiment,
    computeIdentifiabilityWallMap,
    PHANTOM_SIZE,
    PHANTOM_REGION_NAMES,
    runPhantomExperiment,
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
    const cmode = exp.params.conformalMode === 'adaptive' ? 'adaptive' : 'constant';
    const confSummary = cmode === 'adaptive' ? summary.adaptive : summary.constant;

    const pad = { top: 20, right: 16, bottom: 32, left: 48 };
    const pw = w - pad.left - pad.right;
    const gap = 22;
    const trackH = (h - pad.top - pad.bottom - gap) / 2;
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

    function drawTrack(topY, title, shortTitle, isConformal) {
      const yOfVal = (vScaled) => topY + trackH * (1 - clamp((vScaled - minY) / (maxY - minY), 0, 1));

      ctx.fillStyle = P.trackBg;
      ctx.fillRect(pad.left, topY, pw, trackH);

      ctx.strokeStyle = P.grid;
      ctx.lineWidth = 1;
      ctx.font = `10px ${P.mono}`;
      ctx.fillStyle = P.ink3;
      ctx.textAlign = 'right';
      for (let t = 0; t < meta.catTicks.length; t++) {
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

      const covPct = isConformal ? confSummary.coveragePct : summary.naiveCoveragePct;
      const targetPct = exp.params.coverage * 100;
      const widthScaled = isConformal ? confSummary.meanWidthScaled : summary.meanNaiveWidthScaled;
      const healthy = covPct >= targetPct - 5.5;

      ctx.textAlign = 'left';
      ctx.font = `600 ${compact ? '10px' : '10.5px'} ${P.mono}`;
      ctx.fillStyle = isConformal ? P.teal : P.goldPale;
      ctx.fillText(compact ? shortTitle : title, pad.left + 6, topY + 13);

      ctx.textAlign = 'right';
      ctx.fillStyle = healthy ? P.emerald : P.coral;
      ctx.fillText(
        compact
          ? `Cov ${covPct.toFixed(0)}% · W ${widthScaled.toFixed(meta.decimals)}`
          : `Cov ${covPct.toFixed(1)}% (target ${targetPct.toFixed(0)}%) · Mean W: ${widthScaled.toFixed(meta.decimals)}`,
        pad.left + pw - 6,
        topY + 13
      );

      for (let i = 0; i < n; i++) {
        const { tr, iv } = sorted[i];
        const testIdx = tr.testIndex - 1;
        const x = pad.left + ((i + 0.5) / n) * pw;
        const lo = (isConformal ? iv.confLo : iv.naiveLo) * meta.scale;
        const hi = (isConformal ? iv.confHi : iv.naiveHi) * meta.scale;
        const hit = isConformal ? iv.confHit : iv.naiveHit;
        const hat = iv.hat * meta.scale;

        const yLo = yOfVal(lo);
        const yHi = yOfVal(hi);
        const yHat = yOfVal(hat);
        const isHovered = testIdx === hoveredTestIdx;

        if (isHovered) {
          ctx.fillStyle = P.goldDim;
          ctx.fillRect(x - 4, topY, 8, trackH);
        }

        ctx.strokeStyle = isHovered ? P.ink : hit ? (isConformal ? P.tealLine : P.goldLine) : P.coral;
        ctx.lineWidth = isHovered ? 2.8 : hit ? 1.5 : 2.0;
        ctx.beginPath();
        ctx.moveTo(x, yHi);
        ctx.lineTo(x, yLo);
        ctx.stroke();

        ctx.fillStyle = isHovered ? P.goldBright : hit ? (isConformal ? P.teal : P.goldPale) : P.coral;
        ctx.beginPath();
        ctx.arc(x, yHat, isHovered ? 3.8 : hit ? 2.0 : 2.5, 0, Math.PI * 2);
        ctx.fill();

        if (!isConformal) {
          barHits.push({ x, testIndex: testIdx });
        }
      }

      // True reference line
      const yTrue = yOfVal(testTrueScaled);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 1.8;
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
      false
    );
    drawTrack(
      pad.top + trackH + gap,
      cmode === 'adaptive'
        ? `B. Adaptive CRLB Conformal (q̂_w = ${confSummary.qHatScaled.toFixed(2)})`
        : `B. Constant Split-Conformal (q̂ = ±${confSummary.qHatScaled.toFixed(meta.decimals)})`,
      cmode === 'adaptive' ? `B. Adaptive (q=${confSummary.qHatScaled.toFixed(2)})` : `B. Split (q̂=${confSummary.qHatScaled.toFixed(meta.decimals)})`,
      true
    );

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

    return { barHits, pad, pw, topY: pad.top, bottomY: pad.top + 2 * trackH + gap };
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
  // 3. Canvas Renderers — Tab 2 (2D Synthetic Tissue Phantom)
  // --------------------------------------------------------------------------
  function renderSinglePhantomCanvas(canvas, phantom, mode, activeParam, selectedPixel, showRailOverlay) {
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
          ctx.fillStyle = hitArr[idx] ? P.teal : P.coral;
          ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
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
      ctx.fillStyle = P.teal;
      ctx.fillRect(x0, barY, 12, barH);
      ctx.fillStyle = P.ink2;
      ctx.textAlign = 'left';
      ctx.fillText('Covered (Inside CI)', x0 + 16, barY + 8);
      ctx.fillStyle = P.coral;
      ctx.fillRect(x0 + size * 0.56, barY, 12, barH);
      ctx.fillStyle = P.ink2;
      ctx.fillText('Missed', x0 + size * 0.56 + 16, barY + 8);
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

  // --------------------------------------------------------------------------
  // 5. Formula Popovers, Slide PNG / CSV / JSON Exports & Python Code Generator
  // --------------------------------------------------------------------------
  const FORMULAS = Object.freeze({
    railing: {
      title: 'Boundary-Railing Diagnostic (Sextant)',
      eq: 'D̂* ≤ 3.05 or D̂* ≥ 149.5 (×10⁻³ mm²/s)',
      desc: 'When microvascular signal exp(−b·D*) vanishes before the first sampled b-value, bounded NLLS pins D̂* onto solver walls, empirically flagging non-identifiability.',
    },
    crlb: {
      title: 'Analytical Fisher–CRLB Lower Bound',
      eq: 'CRLB(θ_j) = √[ I(θ)⁻¹ ]_{jj} ,  I(θ) = JᵀJ / σ²',
      desc: 'Asymptotic standard error lower bound inverted from the exact 3×3 bi-exponential Jacobian across (D, D*, f).',
    },
    naive: {
      title: 'Naive Local-Linear Asymptotic Interval',
      eq: 'CI_naive = θ̂ ± z_{1−α/2} · √CRLB(θ̂)',
      desc: 'Assumes local Gaussianity and interior convergence; severely under-covers under bound-pinning, Rician floors, or misspecification.',
    },
    conformal: {
      title: 'Split-Conformal Finite-Sample Guarantee (Gauge)',
      eq: 'q̂ = Quantile_{⌈(n+1)(1−α)⌉/n}(s₁,…,sₙ)',
      desc: 'Calibrated on n = 60 exchangeable realizations, guaranteeing 1 − α ≤ P(θ ∈ [L, U]) ≤ 1 − α + 1/(n+1) for any base estimator.',
    },
    conformal_mode: {
      title: 'Constant vs. Adaptive (CRLB-Weighted) Conformal',
      eq: 's_i = |θ_i − θ̂_i| / √(CRLB_local(θ̂_i) + ε)',
      desc: 'Constant split assigns a uniform radius q̂, whereas Adaptive conformal scales interval widths locally by √(CRLB_local + ε) for sharper efficiency.',
    },
    shift: {
      title: 'Label-Free Deployment Shift Monitor',
      eq: 'S_shift = max(KS_res/0.25, Δrail/0.17, T_gof/2.80)',
      desc: 'Detects SNR drops, omitted low-b acquisitions, perfusion drift, and non-biexponential lack-of-fit purely from unlabeled test signals.',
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
      `b_values = np.array(${bStr}, dtype=float)  # schedule="${sched.id}"`,
      `te_values = ${teStr}  # T2_tissue=${state.t2t} ms, T2_blood=${state.t2p} ms`,
      `cohort = generate_cohort(n_cal=60, n_test=60, b=b_values, snr=${state.snr},`,
      `    D=${state.D_e3.toFixed(2)}e-3, Dstar=${state.Ds_e3.toFixed(1)}e-3, f=${state.f.toFixed(2)},`,
      `    reality="${state.reality}", shift="${state.shift}", seed=${state.seed})`,
      '',
      `uq = ConformalIVIM(estimator="${estName}", conformal_mode="${state.conformalMode}", alpha=${alpha})`,
      'uq.calibrate(cohort.X_cal, cohort.Y_cal)',
      'lo, hi = uq.predict_interval(cohort.X_test)',
      'monitor = DeploymentValidityMonitor().fit(cohort.X_cal, b=b_values)',
      'shift_report = monitor.evaluate(cohort.X_test)',
      `opt = optimize_b_schedule(n_b=10, organ="${state.tissuePreset}", snr=${state.snr})`,
    ];
    return lines.join('\n');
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
  // 6. Main Interactive Application Controller
  // --------------------------------------------------------------------------
  function initExplorerApp() {
    const rootEl = document.getElementById('ivim-explorer-app');
    if (!rootEl) return;

    // Point back-link cleanly to parent domain when served on demo.<domain>
    if (typeof window !== 'undefined' && window.location && /^demo\./i.test(window.location.hostname)) {
      const parentHost = window.location.hostname.replace(/^demo\./i, '');
      const backLink = document.querySelector('.nav-pill-primary');
      if (backLink && parentHost) {
        backLink.setAttribute('href', `${window.location.protocol}//${parentHost}/#software`);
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
      reality: 'biexp',
      shift: 'none',
      conformalMode: 'constant',
      seed: 20260613,
      logScale: false,
      activeScenario: null,
      hoveredTestIndex: null,
      hoverPinned: false,
      userVoxel: null,
      lastResult: null,
      lastWallMap: null,
      lastPhantom: null,
      phantomDirty: true,
      phantomShowRailOverlay: true,
      phantomRow: 18,
      phantomCol: 23,
      protocolAId: 'clinical_sparse_6b',
      protocolBId: 'multi_echo_2d',
      lastAB: null,
      optBudget: 10,
      lastOpt: null,
      theme: 'dark',
    };

    // Hydrate from URL query parameters
    if (typeof window !== 'undefined' && window.location && window.location.search) {
      const q = new URLSearchParams(window.location.search);
      if (['cohort', 'phantom', 'abdiff'].includes(q.get('tab'))) state.activeTab = q.get('tab');
      if (['Ds', 'f', 'D'].includes(q.get('param'))) state.activeParam = q.get('param');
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
      if (['none', 'snr_drop', 'drop_low_b', 'perfusion_drift'].includes(q.get('shift'))) state.shift = q.get('shift');
      if (['constant', 'adaptive'].includes(q.get('cmode'))) state.conformalMode = q.get('cmode');
      if (['biexp', 'triexp', 'kurtosis'].includes(q.get('reality'))) state.reality = q.get('reality');
      if (q.get('seed')) state.seed = (parseInt(q.get('seed'), 10) >>> 0) || 20260613;
      if (q.get('theme') === 'light') state.theme = 'light';
    }

    const els = {
      themeBtn: document.getElementById('btn-theme-toggle'),
      copyLinkBtn: document.getElementById('btn-copy-link'),
      exportCsvBtn: document.getElementById('btn-export-csv'),
      exportJsonBtn: document.getElementById('btn-export-json'),

      tissueSelect: document.getElementById('ctrl-tissue-preset'),
      tissueT2Readout: document.getElementById('tissue-t2-readout'),
      scheduleBtns: Array.from(document.querySelectorAll('[data-schedule]')),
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
      realitySelect: document.getElementById('ctrl-reality'),
      shiftSelect: document.getElementById('ctrl-shift'),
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

      // Tab 1 canvases & meta
      logToggleBtn: document.getElementById('btn-toggle-log'),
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

      // Tab 2 phantom
      phantomRailBtn: document.getElementById('btn-phantom-rail-overlay'),
      recomputePhantomBtn: document.getElementById('btn-recompute-phantom'),
      exportPhantomGridBtn: document.getElementById('btn-export-phantom-grid'),
      phantomProgressWrap: document.getElementById('phantom-progress-wrap'),
      phantomProgressLabel: document.getElementById('phantom-progress-label'),
      phantomProgress: document.getElementById('phantom-progress'),
      phantomRegionPills: document.getElementById('phantom-region-pills'),
      canvasPmTrue: document.getElementById('canvas-pm-true'),
      canvasPmFit: document.getElementById('canvas-pm-fit'),
      canvasPmWidth: document.getElementById('canvas-pm-width'),
      canvasPmHit: document.getElementById('canvas-pm-hit'),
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

      // Python drawer & overlays
      pythonSnippetCode: document.getElementById('python-snippet-code'),
      copyPythonBtn: document.getElementById('btn-copy-python'),
      formulaPopover: document.getElementById('formula-popover'),
      formulaPopTitle: document.getElementById('formula-pop-title'),
      formulaPopEq: document.getElementById('formula-pop-eq'),
      formulaPopDesc: document.getElementById('formula-pop-desc'),
      hoverTooltip: document.getElementById('linked-hover-tooltip'),
    };

    // Hit-test geometries cached from last Canvas paints
    let histHitTargets = [];
    let catHitGeometry = null;
    let wallHitGeometry = null;
    const phantomGeometries = {};

    // ------------------------------------------------------------------------
    // Web Worker Bridge with Request-ID Superseding & Main-Thread Fallback
    // ------------------------------------------------------------------------
    let worker = null;
    let workerActive = false;
    const reqSeq = { cohort: 0, phantom: 0, abdiff: 0, optimize: 0 };
    const inFlight = { cohort: false, phantom: false, abdiff: false, optimize: false };
    const pendingPayload = { cohort: null, phantom: null, abdiff: null, optimize: null };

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
        activeParam: state.activeParam,
        seed: state.seed,
        protocolAId: state.protocolAId,
        protocolBId: state.protocolBId,
        budget: state.optBudget,
        ...extra,
      };
    }

    function dispatchCompute(type, payload) {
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
      } else if (type === 'phantom') {
        const result = runPhantomExperiment(payload);
        onPhantomComputed(result);
      } else if (type === 'abdiff') {
        const result = runABProtocolComparison(payload);
        onABComputed(result);
      } else if (type === 'optimize') {
        const result = optimizeBScheduleDOptimal(payload);
        onOptimizerComputed(result);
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

          const channelMap = {
            cohortResult: 'cohort',
            phantomResult: 'phantom',
            abdiffResult: 'abdiff',
            optimizeResult: 'optimize',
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
            else if (ch === 'phantom') onPhantomComputed(msg.result);
            else if (ch === 'abdiff') onABComputed(msg.result);
            else if (ch === 'optimize') onOptimizerComputed(msg.result);
          }
        };
        worker.onerror = function () {
          workerActive = false;
          worker = null;
          inFlight.cohort = false;
          inFlight.phantom = false;
          inFlight.abdiff = false;
          inFlight.optimize = false;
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
    function syncUrlQuery() {
      if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;
      const p = new URLSearchParams();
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
      if (state.theme === 'light') p.set('theme', 'light');
      const nextUrl = `${window.location.pathname}?${p.toString()}`;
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
      const confSum = cmode === 'adaptive' ? sum.adaptive : sum.constant;
      const targetPct = state.coverage * 100;

      // 1. Boundary-Railing KPI
      if (els.kpiRailLabel) els.kpiRailLabel.textContent = `${meta.symbol} Boundary-Railing`;
      if (els.kpiRailVal) els.kpiRailVal.textContent = `${sum.railingPct.toFixed(1)}%`;
      if (els.kpiRailSub) {
        els.kpiRailSub.textContent = `${sum.railedCount}/120 pinned (Lo ${sum.railingLoPct.toFixed(0)}% · Hi ${sum.railingHiPct.toFixed(0)}%)`;
      }
      setStatusClass(els.kpiRailCard, sum.railingPct <= 5.0 ? 'good' : sum.railingPct <= 20.0 ? 'warn' : 'bad');

      // 2. Exact CRLB KPI
      const crlbRaw = pKey === 'f' ? exp.trueCRLB.f : pKey === 'D' ? exp.trueCRLB.D : exp.trueCRLB.Ds;
      const crlbScaled = crlbRaw * meta.scale;
      if (els.kpiCrlbLabel) els.kpiCrlbLabel.textContent = `Exact CRLB(${meta.symbol})`;
      if (els.kpiCrlbVal) {
        els.kpiCrlbVal.textContent = Number.isFinite(crlbScaled) ? `±${crlbScaled.toFixed(meta.decimals)}` : '∞';
      }
      if (els.kpiCrlbSub) {
        if (pKey === 'Ds') {
          els.kpiCrlbSub.textContent = Number.isFinite(exp.metrics.crlbTercileRatio)
            ? `${meta.unit} (${exp.metrics.crlbTercileRatio.toFixed(2)}× tercile)`
            : 'Non-identifiable';
        } else {
          els.kpiCrlbSub.textContent = `${meta.unit} (3×3 Fisher)`;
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
        els.kpiConfSub.textContent =
          cmode === 'adaptive'
            ? `Adaptive q̂_w=${confSum.qHatScaled.toFixed(2)} (${sum.rankOrderStatistic}/${sum.nCal})`
            : `Split q̂=±${confSum.qHatScaled.toFixed(meta.decimals)} (${sum.rankOrderStatistic}/${sum.nCal})`;
      }
      const confGap = targetPct - confSum.coveragePct;
      setStatusClass(els.kpiConfCard, confGap <= 6.0 ? 'good' : confGap <= 12.0 ? 'warn' : 'bad');

      // 5. Mean Width & Adaptive Efficiency
      if (els.kpiWidthVal) els.kpiWidthVal.textContent = confSum.meanWidthScaled.toFixed(meta.decimals);
      if (els.kpiWidthSub) {
        els.kpiWidthSub.textContent = `Conf vs ${sum.meanNaiveWidthScaled.toFixed(meta.decimals)} Naive (${meta.unit})`;
      }
      setStatusClass(
        els.kpiWidthCard,
        confSum.meanWidthScaled <= meta.widthWarn ? 'good' : confSum.meanWidthScaled <= meta.widthBad ? 'warn' : 'bad'
      );

      if (els.cmodeBadge) {
        const eff = sum.efficiencyPct;
        const sign = eff >= 0 ? '+' : '';
        els.cmodeBadge.textContent = `Adaptive vs Constant width: ${sign}${eff.toFixed(1)}% (${sum.adaptive.meanWidthScaled.toFixed(meta.decimals)} vs ${sum.constant.meanWidthScaled.toFixed(meta.decimals)})`;
      }

      // 6. Shift Monitor KPI
      const sm = exp.shiftMonitor;
      if (els.kpiShiftVal) els.kpiShiftVal.textContent = sm.status;
      if (els.kpiShiftSub) {
        const cDrop = -sm.coverageDropPct;
        els.kpiShiftSub.textContent = `KS ${sm.ksStat.toFixed(2)} · Δrail ${sm.railDeltaPct.toFixed(0)}% · Δcov ${cDrop >= 0 ? '+' : ''}${cDrop.toFixed(0)}%`;
      }
      setStatusClass(els.kpiShiftCard, sm.level);

      // Panel headers & readouts
      if (els.p2Title) els.p2Title.textContent = `Cohort ${meta.hatSymbol} Distribution & Railing Walls`;
      if (els.p2BoundsReadout) {
        els.p2BoundsReadout.textContent = `Bounds: ${meta.symbol} ∈ [${(meta.min * meta.scale).toFixed(meta.decimals)}, ${(meta.max * meta.scale).toFixed(meta.decimals)}] ${meta.unit}`;
      }
      if (els.p3Title) {
        els.p3Title.textContent = `Held-Out Test ${meta.symbol} Intervals: Naive Local-Linear vs. ${cmode === 'adaptive' ? 'Adaptive CRLB' : 'Split'}-Conformal`;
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
          els.takeawayStrip.textContent = `Deployment Monitor flagged ${sm.status} (KS=${sm.ksStat.toFixed(2)}, Δrail=${sm.railDeltaPct.toFixed(1)}%, GOF t=${sm.zGofTest.toFixed(1)}): test batch breaks calibration exchangeability.`;
        } else if (state.reality !== 'biexp') {
          els.takeawayStrip.textContent = `Structural misspecification (${state.reality}) biases the bi-exponential NLLS fit; naive asymptotic intervals hit ${sum.naiveCoveragePct.toFixed(1)}% vs ${confSum.coveragePct.toFixed(1)}% split-conformal coverage.`;
        } else {
          els.takeawayStrip.textContent = `${exp.schedule.label} at SNR ${state.snr}: ${sum.railingPct.toFixed(1)}% ${meta.symbol} boundary-railing, ${sum.naiveCoveragePct.toFixed(1)}% naive vs ${confSum.coveragePct.toFixed(1)}% conformal coverage.`;
        }
      }

      if (els.pythonSnippetCode) {
        els.pythonSnippetCode.textContent = buildPythonSnippet(state, exp);
      }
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
    }

    function onPhantomComputed(phantom) {
      state.lastPhantom = phantom;
      state.phantomDirty = false;
      if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = true;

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

    function renderPhantomTab() {
      const ph = state.lastPhantom;
      if (!ph) return;
      const sel = { row: state.phantomRow, col: state.phantomCol };
      phantomGeometries.pmTrue = renderSinglePhantomCanvas(
        els.canvasPmTrue, ph, 'true', state.activeParam, sel, false
      );
      phantomGeometries.pmFit = renderSinglePhantomCanvas(
        els.canvasPmFit, ph, 'fit', state.activeParam, sel, state.phantomShowRailOverlay
      );
      phantomGeometries.pmWidth = renderSinglePhantomCanvas(
        els.canvasPmWidth, ph, 'width', state.activeParam, sel, false
      );
      phantomGeometries.pmHit = renderSinglePhantomCanvas(
        els.canvasPmHit, ph, 'hit', state.activeParam, sel, false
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

    function renderActiveTabCanvases() {
      if (state.activeTab === 'cohort') {
        renderCohortCanvases();
      } else if (state.activeTab === 'phantom') {
        renderPhantomTab();
      } else if (state.activeTab === 'abdiff') {
        if (state.lastAB) renderABBarsPanel(els.canvasAbBars, state.lastAB);
        if (state.lastOpt) renderBRulerPanel(els.canvasBRuler, state.lastOpt);
      }
    }

    function refreshAll(options = {}) {
      syncControlsFromState();
      syncUrlQuery();
      dispatchCompute('cohort', serializeParams());
      state.phantomDirty = true;
      if (state.activeTab === 'phantom' || options.forcePhantom) {
        if (els.phantomProgressWrap) els.phantomProgressWrap.hidden = false;
        dispatchCompute('phantom', serializeParams());
      }
      if (state.activeTab === 'abdiff' || options.forceAB) {
        dispatchCompute('abdiff', serializeParams());
        dispatchCompute('optimize', serializeParams());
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
        state.activeParam = btn.getAttribute('data-param');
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
      if (!['cohort', 'phantom', 'abdiff'].includes(nextTab)) return;
      state.activeTab = nextTab;
      syncControlsFromState();
      syncUrlQuery();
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
      els.hoverTooltip.innerHTML = [
        `<strong>Test Voxel #${tr.testIndex}</strong> (${status})`,
        `True ${meta.symbol}: ${(iv.trueVal * meta.scale).toFixed(dec)} · Fit ${meta.hatSymbol}: ${(iv.hat * meta.scale).toFixed(dec)}`,
        `Naive CI: [${(iv.naiveLo * meta.scale).toFixed(dec)}, ${(iv.naiveHi * meta.scale).toFixed(dec)}] (${iv.naiveHit ? 'Hit' : 'Miss'})`,
        `Conf CI:  [${(iv.confLo * meta.scale).toFixed(dec)}, ${(iv.confHi * meta.scale).toFixed(dec)}] (${iv.confHit ? 'Hit' : 'Miss'})`,
      ].join('<br>');
      els.hoverTooltip.hidden = false;

      const x = Math.min(clientX + 14, window.innerWidth - 310);
      const y = Math.min(clientY + 14, window.innerHeight - 105);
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

    // ------------------------------------------------------------------------
    // Tab 2: Phantom Controls & Synchronized Click-to-Inspect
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

    // Per-panel 2x DPR PNG buttons
    const pngMap = {
      decay: () => [els.canvasDecay, 'Bi-Exponential Signal Decay S(b)', 'ivim_decay.png'],
      hist: () => [els.canvasHist, `Cohort ${PARAM_META[state.activeParam].hatSymbol} & Railing Walls`, 'ivim_distribution.png'],
      caterpillar: () => [els.canvasCat, `Naive vs. Conformal Intervals (${PARAM_META[state.activeParam].symbol})`, 'ivim_caterpillar.png'],
      wallmap: () => [els.canvasWall, '2D Identifiability Wall Map CRLB(D*) / D*', 'ivim_wall_map.png'],
      pmTrue: () => [els.canvasPmTrue, `Phantom Ground Truth (${PARAM_META[state.activeParam].symbol})`, 'phantom_truth.png'],
      pmFit: () => [els.canvasPmFit, `Phantom Fitted Estimate (${PARAM_META[state.activeParam].symbol})`, 'phantom_fit.png'],
      pmWidth: () => [els.canvasPmWidth, `Phantom Conformal Width (${PARAM_META[state.activeParam].symbol})`, 'phantom_width.png'],
      pmHit: () => [els.canvasPmHit, `Phantom Coverage Hit/Miss (${PARAM_META[state.activeParam].symbol})`, 'phantom_coverage.png'],
      abBars: () => [els.canvasAbBars, 'A/B Protocol Diagnostic Comparison', 'ivim_ab_diff.png'],
      bRuler: () => [els.canvasBRuler, 'Noise-Floor Greedy D-Optimal b-Value Ruler', 'ivim_d_optimal_ruler.png'],
    };

    document.querySelectorAll('[data-export-png]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-export-png');
        const specFn = pngMap[key];
        if (!specFn) return;
        const [cvs, title, fname] = specFn();
        const sched = state.lastResult ? state.lastResult.schedule.label : state.scheduleId;
        const sub = `${sched} · SNR ${state.snr} · D*=${state.Ds_e3} · ${state.conformalMode} conformal · ${state.shift}`;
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

    let resizeRaf = 0;
    window.addEventListener('resize', () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(renderActiveTabCanvases);
    });

    // Boot Web Worker & initial state
    initWorker();
    applyTheme(state.theme);
    if (state.scheduleId === 'custom') validateAndApplyCustomSchedule(false, state.customBText, state.customTEText);
    refreshAll();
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
    parseCustomSchedule,
    resolveSchedule,
    runCohortExperiment,
    computeIdentifiabilityWallMap,
    PHANTOM_SIZE,
    PHANTOM_REGION_NAMES,
    runPhantomExperiment,
    runABProtocolComparison,
    optimizeBScheduleDOptimal,
    parseAndFitUserVoxel,
    initExplorerApp,
  };
});
