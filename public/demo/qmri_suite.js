/* ============================================================================
 * Medical Physics UQ Explorer — Multi-Modality Workbench Controller (v8)
 * Coordinates IVIM, DCE-MRI, Anomalous dMRI, CPMG T2, Spectral CT & RT Motion
 * Pure vanilla ES6 JavaScript · Zero external dependencies · Zero API calls
 * ============================================================================ */
(function (root, factory) {
  let QEngine = root.QMRIEngine;
  let QRGen = root.QRCodeSVG;
  if (typeof module === 'object' && module.exports) {
    if (!QEngine) QEngine = require('./qmri_worker.js');
    if (!QRGen) QRGen = require('./qr_svg.js');
  }
  const api = factory(QEngine, QRGen);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.QMRISuite = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (QEngine, QRGen) {
  'use strict';

  const DCE_DT_STOPS = [0.5, 2.0, 5.0, 10.0, 15.0, 20.0];

  const MOD_META = Object.freeze({
    ivim: {
      label: 'IVIM Diffusion',
      subtitle: 'Active Acquisition, Boundary-Railing, Exact Rician CRLB, Continuous Diagnostics, WebGPU Volume Audit & Python Sandbox',
    },
    dce: {
      label: 'DCE-MRI Perfusion',
      subtitle: 'Parker AIF Kinetics, Temporal Resolution Ceilings, Extended vs. Standard Tofts & Split-Conformal Coverage',
    },
    anomalous: {
      label: 'Anomalous Diffusion',
      subtitle: 'Stretched-Exponential (KWW) & Fractional CTRW, b_max Phase Transition, α Railing & Conformal Intervals',
    },
    cpmg: {
      label: 'CPMG T2 / EPG',
      subtitle: '56-Echo Extended Phase Graph (EPG), Stimulated-Echo Rebound, Tikhonov Myelin Leakage & Conformal UQ',
    },
    spectral_ct: {
      label: 'Spectral CT',
      subtitle: 'Polychromatic Dual-kVp Material Decomposition, Iodine K-Edge, Photon-Starvation Railing & Conformal UQ',
    },
    rt_motion: {
      label: 'RT Motion',
      subtitle: 'Non-Stationary Respiratory Drift, Dynamic MLC Interplay, Causal Tracking/Gating & Conformal D95 Intervals',
    },
  });

  const CITATION_HTML = Object.freeze({
    dce: [
      `<li><strong>Population Parker AIF &amp; Extended-Tofts Identifiability:</strong> Discrete coarse temporal sampling (<code>dt &gt; 5 s</code>) aliases the ~8 s first-pass arterial bolus peak, collapsing plasma volume (<code>v<sub>p</sub> → 0</code>) and breaking asymptotic Fisher–CRLB intervals (<a href="https://doi.org/10.1002/mrm.21066" target="_blank" rel="noopener">Parker et al., <em>MRM</em> 2006</a>; <a href="https://doi.org/10.1002/(SICI)1522-2586(199909)10:3<223::AID-JMRI2>3.0.CO;2-S" target="_blank" rel="noopener">Tofts et al., <em>JMRI</em> 1999</a>).</li>`,
      `<li><strong>AIF Delay &amp; Dispersion Mismatch:</strong> Assuming a fixed unshifted population AIF when patient arrival lags or disperses biases vascular parameters and drives naive asymptotic intervals toward 0% coverage, whereas finite-sample split-conformal calibration restores target <code>(1 − α)</code> coverage.</li>`,
      `<li><strong>QIBA / OSIPI DCE Best Practice:</strong> Combining fast bolus sampling (<code>dt ≤ 2 s</code>) with empirical calibration diagnostics detects kinetic model collapse before clinical perfusion thresholding.</li>`,
    ].join(''),
    anomalous: [
      `<li><strong>Anomalous Stretch &amp; CTRW Non-Gaussian Tails:</strong> Stretched-exponential (<code>S(b) = exp(−(b·DDC)<sup>α</sup>)</code>) and fractional Mittag-Leffler CTRW models capture sub-diffusive tissue complexity (<a href="https://doi.org/10.1002/mrm.10547" target="_blank" rel="noopener">Bennett et al., <em>MRM</em> 2003</a>; <a href="https://doi.org/10.1016/j.mri.2008.05.004" target="_blank" rel="noopener">Magin et al., <em>JMR</em> 2008</a>).</li>`,
      `<li><strong>The <code>b<sub>max</sub> = 1000 s/mm²</code> Clinical Ceiling:</strong> Below <code>b·DDC ≈ 1</code>, anomalous curvature is nearly collinear with mono-exponential decay, pinning stretching exponent <code>α̂ → 1.0</code>; extending shells to <code>b<sub>max</sub> ≥ 3000 s/mm²</code> slashes bound-railing and shrinks conformal widths.</li>`,
      `<li><strong>Finite-Sample Conformal UQ:</strong> Split-conformal calibration on exchangeable Rician Monte Carlo realizations maintains nominal <code>(1 − α)</code> interval validity across high-b noise floors.</li>`,
    ].join(''),
    cpmg: [
      `<li><strong>Extended Phase Graph (EPG) Stimulated-Echo Physics:</strong> Imperfect B<sub>1</sub> refocusing pulses (<code>β &lt; 180°</code>) create stimulated-echo pathways that create second-echo overshoot (<code>S₂ / S₁ &gt; 1</code>) and corrupt naive exponential T<sub>2</sub> fits (<a href="https://doi.org/10.1002/mrm.24222" target="_blank" rel="noopener">Prasloski et al., <em>MRM</em> 2012</a>).</li>`,
      `<li><strong>Drop-1st-Echo Fallacy vs. EPG Inversion:</strong> Dropping the first echo fails to remove stimulated-echo rebounds on even echoes, hallucinating false-positive myelin water fraction (<code>MWF</code>) in pure CSF; inverting the exact slice-profile EPG dictionary eliminates rebound artifacts.</li>`,
      `<li><strong>Tikhonov Regularization &amp; Myelin Leakage:</strong> Excess curvature smoothing (<code>μ ≥ 0.25</code>) smears the 75 ms intra/extracellular water peak leftward into the <code>T₂ ≤ 40 ms</code> myelin window, biasing MWF upward while split-conformal intervals absorb finite-sample error.</li>`,
    ].join(''),
    spectral_ct: [
      `<li><strong>Polychromatic Dual-Energy CT &amp; Iodine K-Edge:</strong> Dual-kVp spectra with tin filtration (<code>0.4–0.6 mm Sn</code>) decouple photoelectric absorption near the <code>33.2 keV</code> iodine K-edge from Compton scatter (<a href="https://doi.org/10.1109/TMI.2013.2290198" target="_blank" rel="noopener">Bornefalk, <em>IEEE TMI</em> 2014</a>; <a href="https://doi.org/10.1088/1361-6560/aa4e5c" target="_blank" rel="noopener">Ehn et al., <em>PMB</em> 2017</a>).</li>`,
      `<li><strong>Photon Starvation &amp; Zero-Boundary Railing:</strong> At low incident flux or thick water paths, constrained WNLS pins low iodine concentrations at <code>â<sub>I</sub> → 0</code> while unconstrained WNLS produces unphysical negative estimates; unmodeled calcium/bone introduces systematic beam-hardening bias.</li>`,
      `<li><strong>Finite-Sample Conformal Material Bounds:</strong> Split-conformal prediction intervals absorb both constrained zero-railing skewness and beam-hardening misspecification bias to preserve target <code>(1 − α)</code> validity.</li>`,
    ].join(''),
    rt_motion: [
      `<li><strong>Stationary Margin Breakdown Under Drift:</strong> Classical van Herk margin recipes (<code>M = 2.5Σ + 0.7σ</code>) assume stationary periodic breathing and suffer severe CTV <code>D<sub>95</sub></code> underdose under directional baseline drift or cough transients (<a href="https://doi.org/10.1016/S0360-3016(00)00448-X" target="_blank" rel="noopener">van Herk et al., <em>IJROBP</em> 2000</a>).</li>`,
      `<li><strong>Strictly Causal Zero-Lookahead Tracking &amp; Gating:</strong> An online EWMA baseline tracker (<code>μ̂(t)</code> using only causal observations <code>[0..t]</code>) combined with excursion beam-hold gating and asymmetric OAR protection reduces asymmetric regret without uniform margin blowup.</li>`,
      `<li><strong>Conformal D<sub>95</sub> Calibration:</strong> Distribution-free split-conformal prediction intervals calibrated on held-out delivered fractions maintain nominal <code>(1 − α)</code> coverage even when stationary Gaussian intervals collapse.</li>`,
    ].join(''),
  });

  const DCE_PRESET_LIST = [
    { key: 'fast_matched', label: 'Native Fast Sampling (dt = 2 s, Matched AIF)' },
    { key: 'temporal_ceiling', label: 'Temporal Ceiling Collapse (dt = 15 s)' },
    { key: 'parker_shift', label: 'Population Parker AIF Shift (Lag = 4 s, Disp = 4 s)' },
  ];

  const ANOM_PRESET_LIST = [
    { key: 'clinical_ceiling', label: 'Clinical Ceiling (b_max = 1000)' },
    { key: 'multishell_rescue', label: 'Full Multi-Shell Rescue (b_max = 3000)' },
    { key: 'strong_tail', label: 'Strong Anomalous Tail (alpha = 0.55)' },
  ];

  const CPMG_PRESET_LIST = [
    { key: 'pure_csf', label: 'Pure CSF Phantom (MWF = 0, Flip = 160°)' },
    { key: 'wm_dropout', label: 'WM Transmit Drop-Out (MWF = 0.12, 165°)' },
    { key: 'tikhonov_leakage', label: 'Tikhonov Leakage Trap (mu = 0.35)' },
  ];

  const SPECTRAL_PRESET_LIST = [
    { key: 'clinical_tin', label: 'Tin-Filtered Clinical (80/140+0.4Sn)' },
    { key: 'photon_starved', label: 'Photon-Starvation Wall (80/120, N0=5e4)' },
    { key: 'calcium_hardening', label: 'Unmodeled Bone/Ca Hardening (+0.45 g/cm²)' },
  ];

  const RT_PRESET_LIST = [
    { key: 'stationary_nominal', label: 'Stationary Periodic (van Herk)' },
    { key: 'drift_breakdown', label: 'Baseline Drift Breakdown (+8.5 mm)' },
    { key: 'causal_gate_rescue', label: 'Cough + Drift: Causal Tracker & Gate' },
  ];

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function getPalette() {
    const isLight = typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light';
    if (isLight) {
      return {
        isLight: true,
        canvasBg: '#ffffff',
        trackBg: 'rgba(243, 240, 232, 0.72)',
        exportBg: '#ffffff',
        navyAbyss: '#f8f7f3',
        gold: '#9a7414',
        goldBright: '#b3891b',
        goldPale: '#725408',
        teal: '#0f766e',
        emerald: '#047857',
        amber: '#b45309',
        coral: '#be123c',
        coralDim: 'rgba(190, 18, 60, 0.12)',
        goldDim: 'rgba(154, 116, 20, 0.14)',
        goldBarFill: 'rgba(154, 116, 20, 0.45)',
        coralBarFill: 'rgba(190, 18, 60, 0.68)',
        tealLine: 'rgba(15, 118, 110, 0.85)',
        goldLine: 'rgba(154, 116, 20, 0.80)',
        ink: '#121b2d',
        ink2: '#2c384e',
        ink3: '#526079',
        grid: 'rgba(18, 27, 45, 0.10)',
        axis: 'rgba(18, 27, 45, 0.35)',
        mono: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
        serif: '"Cormorant Garamond", Georgia, serif',
      };
    }
    return {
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
      amber: '#f59e0b',
      coral: '#fb7185',
      coralDim: 'rgba(251, 113, 133, 0.16)',
      goldDim: 'rgba(212, 175, 55, 0.14)',
      goldBarFill: 'rgba(212, 175, 55, 0.56)',
      coralBarFill: 'rgba(251, 113, 133, 0.78)',
      tealLine: 'rgba(45, 212, 191, 0.82)',
      goldLine: 'rgba(212, 175, 55, 0.80)',
      ink: '#f7f4ec',
      ink2: '#d7d1c4',
      ink3: '#97a2b8',
      grid: 'rgba(148, 163, 184, 0.13)',
      axis: 'rgba(212, 175, 55, 0.30)',
      mono: '"JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace',
      serif: '"Cormorant Garamond", Georgia, serif',
    };
  }

  function setupHiDPICanvas(canvas) {
    const P = getPalette();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const wrap = canvas.parentElement;
    const w = Math.max(wrap ? wrap.clientWidth : canvas.clientWidth || 420, 260);
    const h = Math.max(wrap ? wrap.clientHeight : canvas.clientHeight || 245, 190);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = P.canvasBg;
    ctx.fillRect(0, 0, w, h);
    return { ctx, w, h, P };
  }

  function setStatusClass(el, level) {
    if (!el) return;
    el.classList.remove('status-good', 'status-warn', 'status-bad');
    el.classList.add(`status-${level}`);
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

  // --------------------------------------------------------------------------
  // Shared Caterpillar Plot (Used across DCE, Anomalous, CPMG Panel 03)
  // --------------------------------------------------------------------------
  function renderSuiteCaterpillar(canvas, res, cfg, hoveredTestIdx) {
    if (!canvas || !res || !res.testResults) return null;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const compact = w < 480;
    const pad = { top: 20, right: compact ? 12 : 20, bottom: 32, left: compact ? 42 : 54 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;
    const gap = 18;
    const trackH = (ph - gap) / 2;

    const sorted = res.testResults.slice().sort((a, b) => a.hat - b.hat);
    const n = sorted.length;
    const minY = cfg.yMin;
    const maxY = cfg.yMax;
    const trueScaled = cfg.scale * (sorted[0] ? sorted[0].trueVal : cfg.trueVal);
    const barHits = [];

    function drawTrack(topY, title, shortTitle, isConf) {
      const yOf = (v) => topY + trackH * (1 - clamp((v - minY) / (maxY - minY), 0, 1));
      ctx.fillStyle = P.trackBg;
      ctx.fillRect(pad.left, topY, pw, trackH);

      ctx.strokeStyle = P.grid;
      ctx.lineWidth = 1;
      ctx.font = `10px ${P.mono}`;
      ctx.fillStyle = P.ink3;
      ctx.textAlign = 'right';
      for (let t = 0; t < cfg.ticks.length; t++) {
        const y = yOf(cfg.ticks[t]);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + pw, y);
        ctx.stroke();
        ctx.fillText(cfg.fmtTick(cfg.ticks[t]), pad.left - 6, y + 3);
      }

      const covPct = isConf ? res.metrics.conformalCoveragePct : res.metrics.naiveCoveragePct;
      const targetPct = res.params.coverage * 100;
      const healthy = covPct >= targetPct - 6.0;
      ctx.textAlign = 'left';
      ctx.font = `600 ${compact ? '9.5px' : '10.5px'} ${P.mono}`;
      ctx.fillStyle = isConf ? P.teal : P.goldPale;
      ctx.fillText(compact ? shortTitle : title, pad.left + 6, topY + 12);

      ctx.textAlign = 'right';
      ctx.fillStyle = healthy ? P.emerald : P.coral;
      ctx.fillText(
        compact
          ? `Cov ${covPct.toFixed(0)}%`
          : `Cov ${covPct.toFixed(1)}% (target ${targetPct.toFixed(0)}%)`,
        pad.left + pw - 6,
        topY + 12
      );

      for (let i = 0; i < n; i++) {
        const tr = sorted[i];
        const testIdx = tr.testIndex - 1;
        const x = pad.left + ((i + 0.5) / n) * pw;
        const lo = (isConf ? tr.confLo : tr.naiveLo) * cfg.scale;
        const hi = (isConf ? tr.confHi : tr.naiveHi) * cfg.scale;
        const hat = tr.hat * cfg.scale;
        const hit = isConf ? tr.confHit : tr.naiveHit;
        const isHov = testIdx === hoveredTestIdx;

        if (isHov) {
          ctx.fillStyle = P.goldDim;
          ctx.fillRect(x - 4, topY, 8, trackH);
        }
        ctx.strokeStyle = isHov ? P.ink : hit ? (isConf ? P.tealLine : P.goldLine) : P.coral;
        ctx.lineWidth = isHov ? 2.8 : hit ? 1.5 : 2.0;
        ctx.beginPath();
        ctx.moveTo(x, yOf(hi));
        ctx.lineTo(x, yOf(lo));
        ctx.stroke();

        ctx.fillStyle = isHov ? P.goldBright : hit ? (isConf ? P.teal : P.goldPale) : P.coral;
        ctx.beginPath();
        ctx.arc(x, yOf(hat), isHov ? 3.8 : hit ? 1.9 : 2.4, 0, Math.PI * 2);
        ctx.fill();

        if (!isConf) barHits.push({ x, testIndex: testIdx });
      }

      const yTrue = yOf(trueScaled);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(pad.left, yTrue);
      ctx.lineTo(pad.left + pw, yTrue);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = P.axis;
      ctx.lineWidth = 1;
      ctx.strokeRect(pad.left, topY, pw, trackH);
    }

    drawTrack(pad.top, `A. Naive Asymptotic [${cfg.hatSym} ± z·√CRLB]`, 'A. Naive CRLB', false);
    drawTrack(
      pad.top + trackH + gap,
      `B. Split-Conformal Calibration (q̂ = ±${(res.metrics.qHat * cfg.scale).toFixed(cfg.decimals)})`,
      `B. Conformal (q̂=${(res.metrics.qHat * cfg.scale).toFixed(cfg.decimals)})`,
      true
    );

    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      `60 Held-Out Test Realizations (sorted by ${cfg.hatSym}) — Hover or tap any interval bar`,
      pad.left + pw / 2,
      h - 8
    );

    return { barHits, pad, pw, topY: pad.top, bottomY: pad.top + ph };
  }

  // --------------------------------------------------------------------------
  // DCE-MRI Panel 01 & Panel 02 Canvas Renderers
  // --------------------------------------------------------------------------
  function renderDceP1(canvas, res, hoveredIdx) {
    if (!canvas || !res) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 16, right: 16, bottom: 34, left: 46 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const { plotT, plotCtTrue, plotCpTrue, plotCpAssumed, tSampled } = res.curves;
    const vIdx = hoveredIdx !== null && res.testResults[hoveredIdx] ? hoveredIdx : 0;
    const voxel = res.testResults[vIdx];

    let maxY = 0.2;
    for (let i = 0; i < plotCtTrue.length; i++) if (plotCtTrue[i] > maxY) maxY = plotCtTrue[i];
    if (voxel) {
      for (let i = 0; i < voxel.yNoisy.length; i++) if (voxel.yNoisy[i] > maxY) maxY = voxel.yNoisy[i];
    }
    maxY *= 1.18;

    const xOfT = (t) => pad.left + (t / 300.0) * pw;
    const yOfC = (c) => pad.top + ph * (1 - clamp(c / maxY, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const tt of [0, 60, 120, 180, 240, 300]) {
      const x = xOfT(tt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(`${tt}s`, x, pad.top + ph + 14);
    }
    ctx.textAlign = 'right';
    for (let k = 0; k <= 3; k++) {
      const val = (maxY * k) / 3;
      const y = yOfC(val);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(val.toFixed(2), pad.left - 5, y + 3);
    }

    // True Ct(t) continuous curve
    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < plotT.length; i++) {
      const x = xOfT(plotT[i]);
      const y = yOfC(plotCtTrue[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Fitted polyline at dt samples
    if (voxel) {
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let i = 0; i < tSampled.length; i++) {
        const x = xOfT(tSampled[i]);
        const y = yOfC(voxel.yPred[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      const stride = tSampled.length > 90 ? 2 : 1;
      for (let i = 0; i < tSampled.length; i += stride) {
        ctx.fillStyle = P.navyAbyss;
        ctx.strokeStyle = hoveredIdx !== null ? P.coral : P.ink2;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(xOfT(tSampled[i]), yOfC(voxel.yNoisy[i]), tSampled.length > 50 ? 2.4 : 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Top-right AIF Zoom Inset (0..80 s)
    const inW = Math.min(138, pw * 0.40);
    const inH = Math.min(72, ph * 0.42);
    const inX = pad.left + pw - inW - 8;
    const inY = pad.top + 8;
    ctx.fillStyle = P.trackBg;
    ctx.fillRect(inX, inY, inW, inH);
    ctx.strokeStyle = P.axis;
    ctx.strokeRect(inX, inY, inW, inH);

    let maxAif = 1.0;
    for (let i = 0; i < plotT.length && plotT[i] <= 80; i++) {
      if (plotCpTrue[i] > maxAif) maxAif = plotCpTrue[i];
      if (plotCpAssumed[i] > maxAif) maxAif = plotCpAssumed[i];
    }
    maxAif *= 1.15;
    const xIn = (t) => inX + 6 + ((t / 80) * (inW - 12));
    const yIn = (c) => inY + inH - 6 - clamp(c / maxAif, 0, 1) * (inH - 20);

    // Assumed AIF (dashed coral if mismatched)
    ctx.save();
    ctx.setLineDash([3, 2]);
    ctx.strokeStyle = res.params.aifMode === 'parker' ? P.coral : P.teal;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < plotT.length && plotT[i] <= 80; i++) {
      const x = xIn(plotT[i]);
      const y = yIn(plotCpAssumed[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // True AIF (solid gold)
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < plotT.length && plotT[i] <= 80; i++) {
      const x = xIn(plotT[i]);
      const y = yIn(plotCpTrue[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = P.ink3;
    ctx.font = `9px ${P.mono}`;
    ctx.textAlign = 'left';
    ctx.fillText('AIF Cp(t) 0–80s', inX + 5, inY + 11);

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('Acquisition Time t (s)', pad.left + pw / 2, h - 6);
  }

  function renderDceP2(canvas, res) {
    if (!canvas || !res) return null;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 20, right: 16, bottom: 38, left: 42 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const vals = res.testResults.map((t) => t.hat);
    const trueK = res.params.ktrans;
    let maxK = Math.max(0.65, trueK * 1.85);
    for (let i = 0; i < vals.length; i++) if (vals[i] > maxK && vals[i] < 1.5) maxK = vals[i] * 1.1;
    maxK = Math.min(1.5, Math.ceil(maxK * 10) / 10);

    const nBins = 16;
    const bins = new Int32Array(nBins);
    const railedBins = new Int32Array(nBins);
    for (let i = 0; i < res.testResults.length; i++) {
      const tr = res.testResults[i];
      const b = clamp(Math.floor((tr.hat / maxK) * nBins), 0, nBins - 1);
      bins[b] += 1;
      if (tr.vpZeroRailed || tr.ktransRailed) railedBins[b] += 1;
    }
    let maxCnt = 1;
    for (let b = 0; b < nBins; b++) if (bins[b] > maxCnt) maxCnt = bins[b];

    const barW = pw / nBins;
    for (let b = 0; b < nBins; b++) {
      const totH = (bins[b] / maxCnt) * (ph * 0.72);
      const railH = (railedBins[b] / maxCnt) * (ph * 0.72);
      const x = pad.left + b * barW + 1;
      const bw = Math.max(2, barW - 2);
      ctx.fillStyle = P.goldBarFill;
      ctx.fillRect(x, pad.top + ph - totH, bw, totH);
      if (railH > 0) {
        ctx.fillStyle = P.coralBarFill;
        ctx.fillRect(x, pad.top + ph - railH, bw, railH);
      }
    }

    // True Ktrans reference dashed line
    const xTrue = pad.left + clamp(trueK / maxK, 0, 1) * pw;
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(xTrue, pad.top);
    ctx.lineTo(xTrue, pad.top + ph);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = P.goldBright;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = xTrue > pad.left + pw * 0.72 ? 'right' : 'left';
    ctx.fillText(`True ${trueK.toFixed(2)}`, xTrue + (xTrue > pad.left + pw * 0.72 ? -4 : 4), pad.top + 12);

    // Top-right badge summarizing vp zero-railing
    ctx.textAlign = 'right';
    ctx.fillStyle = res.metrics.vpZeroRailPct > 15 ? P.coral : P.teal;
    ctx.fillText(`vp = 0 Zero-Rail: ${res.metrics.vpZeroRailPct.toFixed(1)}%`, pad.left + pw - 4, pad.top + 12);

    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (let k = 0; k <= 4; k++) {
      const kv = (maxK * k) / 4;
      ctx.fillText(kv.toFixed(2), pad.left + (k / 4) * pw, pad.top + ph + 14);
    }
    ctx.fillText(
      w < 440 ? 'K^trans (min⁻¹) · Coral = vp Zero-Rail' : 'Estimated K^trans (min⁻¹) · Coral = vp Zero-Railed',
      pad.left + pw / 2,
      h - 6
    );

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
  }

  // --------------------------------------------------------------------------
  // Anomalous dMRI Panel 01 & Panel 02 Canvas Renderers
  // --------------------------------------------------------------------------
  function renderAnomP1(canvas, res, hoveredIdx) {
    if (!canvas || !res) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 16, right: 16, bottom: 34, left: 48 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const bMax = res.params.bMax;
    const { fineB, fineTrue, fineMono } = res.curves;
    const vIdx = hoveredIdx !== null && res.testResults[hoveredIdx] ? hoveredIdx : 0;
    const voxel = res.testResults[vIdx];

    const yMin = -4.2; // ln(S/S0) down to exp(-4.2) = 0.015
    const yMax = 0.25;
    const xOfB = (b) => pad.left + (b / bMax) * pw;
    const yOfLn = (s) => pad.top + ph * (1 - clamp((Math.log(Math.max(1e-3, s)) - yMin) / (yMax - yMin), 0, 1));

    // Rician noise floor band 2/SNR
    const nf = 2.0 / res.params.snr;
    const yNf = yOfLn(nf);
    ctx.fillStyle = P.coralDim;
    ctx.fillRect(pad.left, yNf, pw, pad.top + ph - yNf);

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (let k = 0; k <= 4; k++) {
      const bt = Math.round((bMax * k) / 4);
      const x = xOfB(bt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(bt), x, pad.top + ph + 14);
    }
    ctx.textAlign = 'right';
    for (const lv of [0, -1, -2, -3, -4]) {
      const y = yOfLn(Math.exp(lv));
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(lv.toFixed(0), pad.left - 5, y + 3);
    }

    // Gaussian Mono-exponential tangent (alpha = 1)
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = P.ink3;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < fineB.length; i++) {
      const x = xOfB(fineB[i]);
      const y = yOfLn(fineMono[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // True anomalous curve
    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    for (let i = 0; i < fineB.length; i++) {
      const x = xOfB(fineB[i]);
      const y = yOfLn(fineTrue[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Voxel fit + noisy Rician points
    if (voxel) {
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let i = 0; i < res.bValues.length; i++) {
        const x = xOfB(res.bValues[i]);
        const y = yOfLn(voxel.yPred[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      for (let i = 0; i < res.bValues.length; i++) {
        ctx.fillStyle = P.navyAbyss;
        ctx.strokeStyle = hoveredIdx !== null ? P.coral : P.ink2;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(xOfB(res.bValues[i]), yOfLn(voxel.yNoisy[i]), 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.fillStyle = P.coral;
    ctx.font = `9.5px ${P.mono}`;
    ctx.textAlign = 'left';
    ctx.fillText(`Rician Floor 2σ (${nf.toFixed(3)})`, pad.left + 6, Math.max(pad.top + 12, yNf - 4));

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('Gradient Factor b (s/mm²) · y-axis: ln(S/S₀)', pad.left + pw / 2, h - 6);
  }

  function renderAnomP2(canvas, res) {
    if (!canvas || !res || !res.phaseTransition) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 44, bottom: 34, left: 46 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const pt = res.phaseTransition;
    const xOfBmax = (bm) => pad.left + ((bm - 800) / (5000 - 800)) * pw;
    let maxCrlb = 0.16;
    for (let i = 0; i < pt.length; i++) if (pt[i].crlbAlpha > maxCrlb) maxCrlb = pt[i].crlbAlpha;
    maxCrlb = Math.min(0.6, Math.ceil(maxCrlb * 10) / 10);
    const yOfC = (c) => pad.top + ph * (1 - clamp(c / maxCrlb, 0, 1));
    const yOfR = (r) => pad.top + ph * (1 - clamp(r / 100.0, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const bt of [800, 1500, 2500, 3500, 5000]) {
      const x = xOfBmax(bt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(bt), x, pad.top + ph + 14);
    }

    ctx.textAlign = 'right';
    for (let k = 0; k <= 3; k++) {
      const cVal = (maxCrlb * k) / 3;
      const y = yOfC(cVal);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillStyle = P.gold;
      ctx.fillText(cVal.toFixed(2), pad.left - 5, y + 3);
    }

    ctx.textAlign = 'left';
    for (const rTick of [0, 25, 50, 100]) {
      ctx.fillStyle = P.coral;
      ctx.fillText(`${rTick}%`, pad.left + pw + 5, yOfR(rTick) + 3);
    }

    // Railing % curve (coral)
    ctx.strokeStyle = P.coral;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let i = 0; i < pt.length; i++) {
      const x = xOfBmax(pt[i].bMax);
      const y = yOfR(pt[i].railingPct);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // CRLB(alpha) curve (gold)
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    for (let i = 0; i < pt.length; i++) {
      const x = xOfBmax(pt[i].bMax);
      const y = yOfC(pt[i].crlbAlpha);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Active b_max crosshair
    const xCur = xOfBmax(res.params.bMax);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(xCur, pad.top);
    ctx.lineTo(xCur, pad.top + ph);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = P.goldBright;
    ctx.strokeStyle = P.navyAbyss;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(xCur, yOfC(Math.min(maxCrlb, res.metrics.crlbAlpha)), 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    ctx.fillText(
      w < 440 ? 'b_max (s/mm²) · Ceiling vs. Multi-Shell' : 'Max Acquisition b_max (s/mm²) · Clinical Ceiling vs. Multi-Shell',
      pad.left + pw / 2,
      h - 6
    );
  }

  // --------------------------------------------------------------------------
  // CPMG T2 Relaxometry Panel 01 & Panel 02 Canvas Renderers
  // --------------------------------------------------------------------------
  function renderCpmgP1(canvas, res, hoveredIdx) {
    if (!canvas || !res) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 16, right: 16, bottom: 34, left: 46 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const { teMs, cleanSig } = res;
    const vIdx = hoveredIdx !== null && res.testResults[hoveredIdx] ? hoveredIdx : 0;
    const voxel = res.testResults[vIdx];

    const maxTE = teMs[teMs.length - 1];
    const xOfTE = (te) => pad.left + ((te - teMs[0]) / (maxTE - teMs[0])) * pw;
    const yOfS = (s) => pad.top + ph * (1 - clamp(s / 1.12, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const te of [10, 140, 280, 420, 560]) {
      const x = xOfTE(te);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(`${te}ms`, x, pad.top + ph + 14);
    }
    ctx.textAlign = 'right';
    for (const sy of [0.0, 0.5, 1.0]) {
      const y = yOfS(sy);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(sy.toFixed(1), pad.left - 5, y + 3);
    }

    // True EPG decay curve
    ctx.strokeStyle = P.gold;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    for (let i = 0; i < teMs.length; i++) {
      const x = xOfTE(teMs[i]);
      const y = yOfS(cleanSig[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Fitted curve + noisy dots
    if (voxel) {
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      for (let i = 0; i < teMs.length; i++) {
        const x = xOfTE(teMs[i]);
        const y = yOfS(voxel.yPred[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      for (let i = 0; i < teMs.length; i += 2) {
        ctx.fillStyle = P.navyAbyss;
        ctx.strokeStyle = hoveredIdx !== null ? P.coral : P.ink2;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(xOfTE(teMs[i]), yOfS(voxel.yNoisy[i]), 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Top-right Zoom Inset for Echo 1..6 (Stimulated-Echo Rebound)
    const inW = Math.min(144, pw * 0.43);
    const inH = Math.min(78, ph * 0.45);
    const inX = pad.left + pw - inW - 8;
    const inY = pad.top + 8;
    ctx.fillStyle = P.trackBg;
    ctx.fillRect(inX, inY, inW, inH);
    ctx.strokeStyle = P.axis;
    ctx.strokeRect(inX, inY, inW, inH);

    let yLo = Infinity;
    let yHi = -Infinity;
    for (let e = 0; e < 6; e++) {
      if (cleanSig[e] < yLo) yLo = cleanSig[e];
      if (cleanSig[e] > yHi) yHi = cleanSig[e];
    }
    yLo = Math.max(0.4, yLo - 0.04);
    yHi = Math.min(1.06, Math.max(yLo + 0.08, yHi + 0.04));

    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let e = 0; e < 6; e++) {
      const x = inX + 12 + (e / 5) * (inW - 24);
      const y = inY + inH - 10 - clamp((cleanSig[e] - yLo) / (yHi - yLo), 0, 1) * (inH - 26);
      if (e === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    for (let e = 0; e < 6; e++) {
      const x = inX + 12 + (e / 5) * (inW - 24);
      const y = inY + inH - 10 - clamp((cleanSig[e] - yLo) / (yHi - yLo), 0, 1) * (inH - 26);
      ctx.fillStyle = e === 1 && res.metrics.s2s1Ratio > 1.0 ? P.coral : P.goldBright;
      ctx.beginPath();
      ctx.arc(x, y, 2.7, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = res.metrics.s2s1Ratio > 1.0 ? P.coral : P.ink2;
    ctx.font = `9px ${P.mono}`;
    ctx.textAlign = 'left';
    ctx.fillText(`Echo 1–6 · S2/S1=${res.metrics.s2s1Ratio.toFixed(3)}`, inX + 5, inY + 11);

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('Echo Time TE (ms, 56 echoes @ ΔTE = 10 ms)', pad.left + pw / 2, h - 6);
  }

  function renderCpmgP2(canvas, res, hoveredIdx) {
    if (!canvas || !res || !res.t2Grid) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 20, right: 16, bottom: 36, left: 44 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const grid = res.t2Grid;
    const logMin = Math.log10(10);
    const logMax = Math.log10(2000);
    const xOfT2 = (t2) => pad.left + ((Math.log10(Math.max(10, t2)) - logMin) / (logMax - logMin)) * pw;

    // Shade Myelin Water Window T2 <= 40 ms
    const xCut = xOfT2(40);
    ctx.fillStyle = P.goldDim;
    ctx.fillRect(pad.left, pad.top, xCut - pad.left, ph);

    const naiveSpec = res.params.method === 'drop1_nnls' ? res.spectra.drop1 : res.spectra.naive;
    const epgSpec = res.spectra.epg;
    const activeSpec =
      hoveredIdx !== null && res.testResults[hoveredIdx] ? res.testResults[hoveredIdx].spectrum : res.spectra.active;

    let maxW = 0.15;
    for (let i = 0; i < grid.length; i++) {
      if (naiveSpec[i] > maxW) maxW = naiveSpec[i];
      if (epgSpec[i] > maxW) maxW = epgSpec[i];
      if (activeSpec[i] > maxW) maxW = activeSpec[i];
    }
    maxW *= 1.15;
    const yOfW = (wt) => pad.top + ph * (1 - clamp(wt / maxW, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const tTick of [10, 20, 40, 75, 200, 500, 1500]) {
      const x = xOfT2(tTick);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(String(tTick), x, pad.top + ph + 14);
    }

    // Naive / Drop-1st-Echo spectrum bars (coral outline / fill)
    for (let i = 0; i < grid.length; i++) {
      if (naiveSpec[i] < 0.002) continue;
      const x = xOfT2(grid[i]);
      const y = yOfW(naiveSpec[i]);
      ctx.fillStyle = P.coralBarFill;
      ctx.fillRect(x - 3, y, 6, pad.top + ph - y);
    }

    // EPG-corrected spectrum polyline (teal)
    ctx.strokeStyle = P.teal;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < grid.length; i++) {
      const x = xOfT2(grid[i]);
      const y = yOfW(epgSpec[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Active / Hovered spectrum curve in bright gold
    if (hoveredIdx !== null) {
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      for (let i = 0; i < grid.length; i++) {
        const x = xOfT2(grid[i]);
        const y = yOfW(activeSpec[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Cutoff line at T2 = 40 ms
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(xCut, pad.top);
    ctx.lineTo(xCut, pad.top + ph);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = P.goldBright;
    ctx.font = `9.5px ${P.mono}`;
    ctx.textAlign = 'left';
    ctx.fillText('Myelin ≤40ms', pad.left + 4, pad.top + 12);

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      w < 440 ? 'T₂ (ms, log) · Bars=Naive · Curve=EPG' : 'T₂ Relaxation Time (ms, log scale) · Bars=Naive · Curve=EPG',
      pad.left + pw / 2,
      h - 6
    );
  }

  // --------------------------------------------------------------------------
  // Spectral CT Panel 01 & Panel 02 Canvas Renderers
  // --------------------------------------------------------------------------
  function renderSpectralP1(canvas, res, hoveredIdx) {
    if (!canvas || !res || !res.energiesKev) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 16, bottom: 34, left: 48 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const eArr = res.energiesKev;
    const tL = res.spectra.transLow;
    const tH = res.spectra.transHigh;
    let maxS = 1e-3;
    for (let i = 0; i < eArr.length; i++) {
      if (tL[i] > maxS) maxS = tL[i];
      if (tH[i] > maxS) maxS = tH[i];
    }
    maxS *= 1.15;
    const xOfE = (e) => pad.left + ((e - 20.0) / 130.0) * pw;
    const yOfS = (v) => pad.top + ph * (1 - clamp(v / maxS, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const et of [20, 40, 60, 80, 100, 120, 140]) {
      const x = xOfE(et);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(`${et}`, x, pad.top + ph + 14);
    }

    // Iodine K-edge marker at 33.2 keV
    const xK = xOfE(33.2);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.coral;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(xK, pad.top);
    ctx.lineTo(xK, pad.top + ph);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = P.coral;
    ctx.textAlign = 'left';
    ctx.fillText('I K-edge (33.2 keV)', xK + 4, pad.top + 12);

    // Transmitted Low-kVp spectrum
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let i = 0; i < eArr.length; i++) {
      const x = xOfE(eArr[i]);
      const y = yOfS(tL[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Transmitted High-kVp (+Sn) spectrum
    ctx.strokeStyle = P.teal;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let i = 0; i < eArr.length; i++) {
      const x = xOfE(eArr[i]);
      const y = yOfS(tH[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Inset showing hovered ray observed vs fitted counts
    const vIdx = hoveredIdx !== null && res.testResults[hoveredIdx] ? hoveredIdx : 0;
    const vox = res.testResults[vIdx];
    if (vox) {
      const inW = Math.min(165, pw * 0.44);
      const inH = 54;
      const inX = pad.left + pw - inW - 8;
      const inY = pad.top + 8;
      ctx.fillStyle = P.trackBg;
      ctx.fillRect(inX, inY, inW, inH);
      ctx.strokeStyle = P.axis;
      ctx.strokeRect(inX, inY, inW, inH);
      ctx.fillStyle = P.ink;
      ctx.font = `9.5px ${P.mono}`;
      ctx.textAlign = 'left';
      ctx.fillText(`Ray #${vox.testIndex} (a_I=${(vox.hat * 1000).toFixed(1)} mg/cm²)`, inX + 6, inY + 14);
      ctx.fillStyle = P.goldBright;
      ctx.fillText(`Low y=${vox.yL.toFixed(0)} (fit ${vox.muLHat.toFixed(0)})`, inX + 6, inY + 30);
      ctx.fillStyle = P.teal;
      ctx.fillText(`High y=${vox.yH.toFixed(0)} (fit ${vox.muHHat.toFixed(0)})`, inX + 6, inY + 44);
    }

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('Photon Energy E (keV) · Transmitted Polychromatic Spectra', pad.left + pw / 2, h - 6);
  }

  function renderSpectralP2(canvas, res) {
    if (!canvas || !res || !res.fluxSweep) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 44, bottom: 34, left: 48 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const sw = res.fluxSweep;
    const xOfF = (lf) => pad.left + ((lf - 4.7) / 2.0) * pw;
    let maxCrlb = 20.0;
    for (let i = 0; i < sw.length; i++) if (sw[i].crlbMg > maxCrlb) maxCrlb = sw[i].crlbMg;
    maxCrlb = Math.min(260, Math.ceil(maxCrlb / 10) * 10);
    const yOfC = (c) => pad.top + ph * (1 - clamp(c / maxCrlb, 0, 1));
    const yOfR = (r) => pad.top + ph * (1 - clamp(r / 100.0, 0, 1));

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const lf of [4.7, 5.2, 5.7, 6.2, 6.7]) {
      const x = xOfF(lf);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(`10^${lf.toFixed(1)}`, x, pad.top + ph + 14);
    }

    ctx.textAlign = 'right';
    for (let k = 0; k <= 3; k++) {
      const val = (maxCrlb * k) / 3;
      const y = yOfC(val);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillStyle = P.gold;
      ctx.fillText(val.toFixed(0), pad.left - 5, y + 3);
    }

    ctx.textAlign = 'left';
    for (const rTick of [0, 50, 100]) {
      ctx.fillStyle = P.coral;
      ctx.fillText(`${rTick}%`, pad.left + pw + 5, yOfR(rTick) + 3);
    }

    // Zero-Railing % curve
    ctx.strokeStyle = P.coral;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let i = 0; i < sw.length; i++) {
      const x = xOfF(sw[i].log10Flux);
      const y = yOfR(sw[i].railingPct);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // CRLB(a_I) curve
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    for (let i = 0; i < sw.length; i++) {
      const x = xOfF(sw[i].log10Flux);
      const y = yOfC(sw[i].crlbMg);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    const xCur = xOfF(res.params.log10Flux);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(xCur, pad.top);
    ctx.lineTo(xCur, pad.top + ph);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = P.goldBright;
    ctx.strokeStyle = P.navyAbyss;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(xCur, yOfC(Math.min(maxCrlb, res.metrics.crlbIodineMg)), 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    ctx.fillText('Incident Flux N₀ (photons/ray) · Gold=CRLB(mg/cm²) · Coral=Zero-Rail%', pad.left + pw / 2, h - 6);
  }

  // --------------------------------------------------------------------------
  // RT Motion Panel 01 & Panel 02 Canvas Renderers
  // --------------------------------------------------------------------------
  function renderRtMotionP1(canvas, res, hoveredIdx) {
    if (!canvas || !res || !res.tGrid) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 16, bottom: 34, left: 46 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const vIdx = hoveredIdx !== null && res.testResults[hoveredIdx] ? hoveredIdx : 0;
    const vox = res.testResults[vIdx];
    if (!vox) return;

    const tArr = res.tGrid;
    const xArr = vox.xTrace;
    const muHat = vox.muHat;
    const beamOn = vox.beamOn;
    const yMin = -12.0;
    const yMax = 22.0;
    const xOfT = (t) => pad.left + (t / 60.0) * pw;
    const yOfX = (x) => pad.top + ph * (1 - clamp((x - yMin) / (yMax - yMin), 0, 1));

    // Shade gated-off beam holds
    for (let k = 0; k < tArr.length; k++) {
      if (!beamOn[k]) {
        const x0 = xOfT(tArr[k]);
        const bw = pw / Math.max(tArr.length - 1, 1);
        ctx.fillStyle = P.coralDim;
        ctx.fillRect(x0 - bw * 0.5, pad.top, bw + 1, ph);
      }
    }

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const tt of [0, 15, 30, 45, 60]) {
      const x = xOfT(tt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(`${tt}s`, x, pad.top + ph + 14);
    }
    ctx.textAlign = 'right';
    for (const xv of [-10, 0, 10, 20]) {
      const y = yOfX(xv);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(`${xv}`, pad.left - 5, y + 3);
    }

    // van Herk margin band [-M, +M]
    const yMTop = yOfX(res.params.vanHerkM);
    const yMBot = yOfX(-res.params.vanHerkM);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.ink3;
    ctx.beginPath();
    ctx.moveTo(pad.left, yMTop);
    ctx.lineTo(pad.left + pw, yMTop);
    ctx.moveTo(pad.left, yMBot);
    ctx.lineTo(pad.left + pw, yMBot);
    ctx.stroke();
    ctx.restore();

    // Respiratory trajectory x(t)
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    for (let k = 0; k < tArr.length; k++) {
      const x = xOfT(tArr[k]);
      const y = yOfX(xArr[k]);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Causal baseline tracker muHat(t) when active
    if (res.params.policy === 'causal_drift') {
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      for (let k = 0; k < tArr.length; k++) {
        const x = xOfT(tArr[k]);
        const y = yOfX(muHat[k]);
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    ctx.fillStyle = P.ink2;
    ctx.textAlign = 'left';
    ctx.font = `9.5px ${P.mono}`;
    ctx.fillText(`Fraction #${vox.testIndex} · Duty ${vox.dutyCyclePct.toFixed(0)}% · D95=${vox.trueVal.toFixed(1)}%`, pad.left + 6, pad.top + 12);

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText('Delivery Time t (s) · SI Excursion (mm) · Coral=Beam Hold', pad.left + pw / 2, h - 6);
  }

  function renderRtMotionP2(canvas, res, hoveredIdx) {
    if (!canvas || !res || !res.zGrid) return;
    const { ctx, w, h, P } = setupHiDPICanvas(canvas);
    const pad = { top: 18, right: 16, bottom: 34, left: 46 };
    const pw = w - pad.left - pad.right;
    const ph = h - pad.top - pad.bottom;

    const zArr = res.zGrid;
    const xOfZ = (z) => pad.left + ((z + 45.0) / 90.0) * pw;
    const yOfD = (d) => pad.top + ph * (1 - clamp(d / 110.0, 0, 1));

    // CTV [-15, +15] and OAR [+21, +36] shading
    ctx.fillStyle = P.goldDim;
    ctx.fillRect(xOfZ(-15), pad.top, xOfZ(15) - xOfZ(-15), ph);
    ctx.fillStyle = P.coralDim;
    ctx.fillRect(xOfZ(21), pad.top, xOfZ(36) - xOfZ(21), ph);

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.font = `10px ${P.mono}`;
    ctx.fillStyle = P.ink3;
    ctx.textAlign = 'center';
    for (const zt of [-40, -15, 0, 15, 30, 45]) {
      const x = xOfZ(zt);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + ph);
      ctx.stroke();
      ctx.fillText(`${zt}`, x, pad.top + ph + 14);
    }
    ctx.textAlign = 'right';
    for (const dt of [0, 50, 95, 100]) {
      const y = yOfD(dt);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + pw, y);
      ctx.stroke();
      ctx.fillText(`${dt}%`, pad.left - 5, y + 3);
    }

    // 95% Rx horizontal target
    const y95 = yOfD(95.0);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = P.goldBright;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y95);
    ctx.lineTo(pad.left + pw, y95);
    ctx.stroke();
    ctx.restore();

    // Companion comparison curves: van Herk (coral) vs Causal (teal)
    const comp = res.comparison;
    if (comp && comp.vanHerkDose) {
      ctx.strokeStyle = P.coral;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      for (let i = 0; i < zArr.length; i++) {
        const x = xOfZ(zArr[i]);
        const y = yOfD(comp.vanHerkDose[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    if (comp && comp.causalDose) {
      ctx.strokeStyle = P.teal;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let i = 0; i < zArr.length; i++) {
        const x = xOfZ(zArr[i]);
        const y = yOfD(comp.causalDose[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Active hovered patient dose profile (bright gold)
    const vIdx = hoveredIdx !== null && res.testResults[hoveredIdx] ? hoveredIdx : 0;
    const vox = res.testResults[vIdx];
    if (vox && vox.doseProfile) {
      ctx.strokeStyle = P.goldBright;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let i = 0; i < zArr.length; i++) {
        const x = xOfZ(zArr[i]);
        const y = yOfD(vox.doseProfile[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    ctx.font = `9.5px ${P.mono}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = P.goldBright;
    ctx.fillText('CTV', xOfZ(0), pad.top + 12);
    ctx.fillStyle = P.coral;
    ctx.fillText('OAR', xOfZ(28.5), pad.top + 12);

    ctx.strokeStyle = P.axis;
    ctx.strokeRect(pad.left, pad.top, pw, ph);
    ctx.fillStyle = P.ink3;
    ctx.font = `10px ${P.mono}`;
    ctx.fillText('SI Coordinate z (mm) · Coral=van Herk · Teal=Causal Tracker', pad.left + pw / 2, h - 6);
  }

  // --------------------------------------------------------------------------
  // Python Snippet, Methods Paragraph & Printable QA Sheet Builders
  // --------------------------------------------------------------------------
  function buildSuitePythonSnippet(mod, s) {
    if (mod === 'dce') {
      return [
        'import numpy as np',
        'from scipy.optimize import least_squares',
        '# DCE-MRI Perfusion · Parker AIF + Extended/Standard Tofts + Split-Conformal UQ',
        `dt, t_lag, tau_disp, snr = ${s.dce.dt}, ${s.dce.tLag.toFixed(1)}, ${s.dce.tauDisp.toFixed(1)}, ${s.dce.snr}`,
        `true_ktrans, true_ve, true_vp = ${s.dce.ktrans.toFixed(2)}, ${s.dce.ve.toFixed(2)}, ${s.dce.vp.toFixed(2)}`,
        `fit_model, aif_mode, alpha = "${s.dce.fitModel}", "${s.dce.aifMode}", ${(1 - s.coverage).toFixed(2)}`,
        't_grid = np.arange(0.0, 300.0 + 1e-9, dt)',
        '# Generate Extended-Tofts C_t(t), fit bounded NLLS over 60 cal / 60 test voxels,',
        '# and take empirical Quantile(ceil((n+1)*(1-alpha))/n) of |Ktrans - Ktrans_hat|.',
      ].join('\n');
    }
    if (mod === 'anomalous') {
      return [
        'import numpy as np',
        'from scipy.optimize import curve_fit',
        '# Anomalous Diffusion MRI · Stretched-Exponential (KWW) / Fractional CTRW',
        `model, schedule_id, b_max = "${s.anomalous.model}", "${s.anomalous.scheduleId}", ${s.anomalous.bMax}`,
        `true_alpha, true_ddc, snr = ${s.anomalous.alpha.toFixed(2)}, ${s.anomalous.ddc_e3.toFixed(2)}e-3, ${s.anomalous.snr}`,
        `alpha_conf = ${(1 - s.coverage).toFixed(2)}`,
        'b_shells = np.linspace(0.0, b_max, 16)  # Rician noise sigma = 1.0 / snr',
        '# Fit S(b) = exp(-(b*DDC)**alpha) with bounds alpha in [0.20, 1.00]; calibrate q_hat on 60 cal voxels.',
      ].join('\n');
    }
    if (mod === 'spectral_ct') {
      return [
        'import numpy as np',
        '# Polychromatic Dual-Energy Spectral CT · WNLS Decomposition + Split-Conformal UQ',
        `pair_id, constraint_mode = "${s.spectral_ct.pairId}", "${s.spectral_ct.constraintMode}"`,
        `n0_flux, a_water, a_iodine_mg, a_ca = 10**${s.spectral_ct.log10Flux.toFixed(2)}, ${s.spectral_ct.aWater.toFixed(1)}, ${s.spectral_ct.aIodineMg.toFixed(1)}, ${s.spectral_ct.aCalcium.toFixed(2)}`,
        `alpha_conf = ${(1 - s.coverage).toFixed(2)}`,
        'energies = np.arange(20.0, 151.0, 1.0)  # Kramers spectrum + 33.2 keV Iodine K-edge',
        '# Simulate Poisson + readout counts, solve WNLS for (a_W, a_I), and calibrate split-conformal intervals.',
      ].join('\n');
    }
    if (mod === 'rt_motion') {
      return [
        'import numpy as np',
        '# Radiotherapy Motion & Causal Drift-Aware Control · Dynamic MLC Interplay UQ',
        `regime, policy = "${s.rt_motion.regime}", "${s.rt_motion.policy}"`,
        `drift_mm, amp_mm, gate_mm, mlc_width_mm = ${s.rt_motion.driftMm.toFixed(1)}, ${s.rt_motion.ampMm.toFixed(1)}, ${s.rt_motion.gateMm.toFixed(1)}, ${s.rt_motion.mlcWidthMm.toFixed(1)}`,
        `alpha_conf = ${(1 - s.coverage).toFixed(2)}`,
        't_grid = np.arange(0.0, 60.0, 0.5)  # 2 Hz dynamic delivery across CTV [-15, 15] & OAR [21, 36] mm',
        '# Compare stationary van Herk margins vs strictly causal EWMA tracker + beam-hold gating.',
      ].join('\n');
    }
    return [
      'import numpy as np',
      'from scipy.optimize import nnls',
      '# Multi-Echo CPMG T2 Relaxometry · 56-Echo EPG Dictionary + Tikhonov NNLS',
      `method, tissue, flip_deg = "${s.cpmg.method}", "${s.cpmg.tissueMode}", ${s.cpmg.flipDeg}`,
      `true_mwf, tik_mu, snr = ${s.cpmg.trueMwf.toFixed(2)}, ${s.cpmg.mu.toFixed(3)}, ${s.cpmg.snr}`,
      `alpha_conf = ${(1 - s.coverage).toFixed(2)}`,
      'te_ms = np.arange(10.0, 560.1, 10.0)  # 56 echoes, log-spaced T2 in [10, 2000] ms',
      '# Build slice-profile EPG matrix A (or exponential for naive/drop-1), solve min ||Aw-y||^2 + lam||D2 w||^2.',
    ].join('\n');
  }

  function buildSuiteMethodsText(mod, s, res) {
    const covPct = Math.round(s.coverage * 100);
    if (mod === 'dce') {
      const m = res ? res.metrics : {};
      return [
        'DCE-MRI Perfusion Pharmacokinetic Fitting & Finite-Sample UQ:',
        `Tissue concentration curves C_t(t) were simulated over 0–300 s using a population Parker arterial input function (Hct = 0.42; arterial arrival lag ${s.dce.tLag.toFixed(1)} s, vascular dispersion ${s.dce.tauDisp.toFixed(1)} s) with true kinetics K^trans = ${s.dce.ktrans.toFixed(2)} min^-1, v_e = ${s.dce.ve.toFixed(2)}, v_p = ${s.dce.vp.toFixed(2)} and peak SNR = ${s.dce.snr}, subsampled at temporal resolution dt = ${s.dce.dt} s (${m.nMeas || '—'} frames).`,
        `Bounded ${s.dce.fitModel === 'extended' ? 'Extended-Tofts (K^trans, v_e, v_p)' : 'Standard-Tofts (K^trans, v_e)'} non-linear least squares was solved under ${s.dce.aifMode === 'parker' ? 'a fixed unshifted population Parker AIF' : 'matched patient AIF'} bounds.`,
        `Asymptotic coverage evaluated via Fisher–CRLB (${m.naiveCoveragePct ? m.naiveCoveragePct.toFixed(1) : '—'}%) was benchmarked against held-out ${covPct}% split-conformal calibration (n_cal = 60, n_test = 60; observed conformal coverage ${m.conformalCoveragePct ? m.conformalCoveragePct.toFixed(1) : '—'}%, v_p zero-railing ${m.vpZeroRailPct ? m.vpZeroRailPct.toFixed(1) : '—'}%).`,
      ].join('\n');
    }
    if (mod === 'anomalous') {
      const m = res ? res.metrics : {};
      return [
        'Anomalous Diffusion MRI Fitting & Multi-Shell Identifiability:',
        `Multi-shell diffusion decay signals (alpha = ${s.anomalous.alpha.toFixed(2)}, DDC = ${s.anomalous.ddc_e3.toFixed(2)} x 10^-3 mm^2/s, SNR = ${s.anomalous.snr}) were acquired across ${m.nMeas || '—'} shells up to b_max = ${s.anomalous.bMax} s/mm^2 (${s.anomalous.scheduleId}) under Rician magnitude noise.`,
        `Bounded Levenberg–Marquardt optimization (${s.anomalous.model === 'ctrw' ? '3-parameter fractional CTRW Mittag-Leffler model' : 'stretched-exponential KWW model'}) constrained stretching exponent alpha in [0.20, 1.00].`,
        `Upper-wall alpha boundary-railing (${m.railingPct ? m.railingPct.toFixed(1) : '—'}%) and Fisher–CRLB(alpha) (${m.crlbAlpha ? m.crlbAlpha.toFixed(3) : '—'}) were compared against ${covPct}% split-conformal intervals (${m.conformalCoveragePct ? m.conformalCoveragePct.toFixed(1) : '—'}% test coverage; naive asymptotic ${m.naiveCoveragePct ? m.naiveCoveragePct.toFixed(1) : '—'}%).`,
      ].join('\n');
    }
    if (mod === 'spectral_ct') {
      const m = res ? res.metrics : {};
      return [
        'Polychromatic Dual-Energy Spectral CT Material Decomposition & Conformal UQ:',
        `Dual-kVp polychromatic transmission measurements (${s.spectral_ct.pairId}, 3.5 mm Al filtration, incident flux N0 = 10^${s.spectral_ct.log10Flux.toFixed(2)} photons/ray, sigma_elec = 12.0 counts) were simulated across 20–150 keV (33.2 keV iodine K-edge) for water = ${s.spectral_ct.aWater.toFixed(1)} g/cm^2, iodine = ${s.spectral_ct.aIodineMg.toFixed(1)} mg/cm^2, and unmodeled calcium = ${s.spectral_ct.aCalcium.toFixed(2)} g/cm^2.`,
        `Weighted nonlinear least squares (WNLS, ${s.spectral_ct.constraintMode} mode) was evaluated for zero-boundary railing (${m.zeroRailingPct ? m.zeroRailingPct.toFixed(1) : '—'}%) and Fisher–CRLB(a_I) (${m.crlbIodineMg ? m.crlbIodineMg.toFixed(2) : '—'} mg/cm^2).`,
        `Split-conformal calibration over n = 60 held-out rays achieved ${m.conformalCoveragePct ? m.conformalCoveragePct.toFixed(1) : '—'}% ${covPct}%-target coverage vs. ${m.naiveCoveragePct ? m.naiveCoveragePct.toFixed(1) : '—'}% naive Wald intervals.`,
      ].join('\n');
    }
    if (mod === 'rt_motion') {
      const m = res ? res.metrics : {};
      return [
        'Dynamic MLC Radiotherapy Motion Interplay & Causal Drift-Aware Control:',
        `Respiratory target trajectories over 60 s (${s.rt_motion.regime}, peak-to-peak amp = ${s.rt_motion.ampMm.toFixed(1)} mm, baseline drift = ${s.rt_motion.driftMm.toFixed(1)} mm) were convolved with a sliding-window MLC aperture (width = ${s.rt_motion.mlcWidthMm.toFixed(1)} mm, Gaussian beam-edge blur sigma_p = 3.2 mm) across CTV [-15, +15] mm and OAR [+21, +36] mm.`,
        `Under ${s.rt_motion.policy} margin/control (van Herk baseline M = ${m.vanHerkM ? m.vanHerkM.toFixed(2) : '5.50'} mm, gate = ${s.rt_motion.gateMm.toFixed(1)} mm), mean delivered CTV D95 was ${m.meanD95Pct ? m.meanD95Pct.toFixed(1) : '—'}% (OAR mean ${m.meanOarPct ? m.meanOarPct.toFixed(1) : '—'}%, duty cycle ${m.meanDutyPct ? m.meanDutyPct.toFixed(1) : '—'}%).`,
        `Distribution-free ${covPct}% split-conformal intervals calibrated on n = 60 held-out fractions achieved ${m.conformalCoveragePct ? m.conformalCoveragePct.toFixed(1) : '—'}% D95 coverage vs. ${m.naiveCoveragePct ? m.naiveCoveragePct.toFixed(1) : '—'}% under stationary assumptions.`,
      ].join('\n');
    }
    const m = res ? res.metrics : {};
    return [
      'Multi-Echo CPMG T2 Relaxometry, EPG Dictionary Inversion & Conformal UQ:',
      `56-echo CPMG spin-echo decay curves (TE_1 = 10 ms, dTE = 10 ms, flip angle beta = ${s.cpmg.flipDeg} deg, first-echo SNR = ${s.cpmg.snr}) were simulated via slice-profile Extended Phase Graph (EPG) recurrence for ${s.cpmg.tissueMode === 'csf' ? 'a pure CSF phantom (MWF = 0.00)' : `three-pool white matter (MWF = ${s.cpmg.trueMwf.toFixed(2)}, T2_myelin = 20 ms, T2_IE = 75 ms, T2_CSF = 1500 ms)`} (S2/S1 = ${m.s2s1Ratio ? m.s2s1Ratio.toFixed(3) : '—'}).`,
      `T2 distributions over 36 log-spaced bins (10–2000 ms; myelin window T2 <= 40 ms) were reconstructed via active-set NNLS with second-difference Tikhonov regularization (mu = ${s.cpmg.mu.toFixed(3)}) using ${s.cpmg.method}.`,
      `Split-conformal calibration over n = 60 held-out calibration curves restored ${covPct}% finite-sample coverage (${m.conformalCoveragePct ? m.conformalCoveragePct.toFixed(1) : '—'}% vs naive CRLB ${m.naiveCoveragePct ? m.naiveCoveragePct.toFixed(1) : '—'}%; diagnostic status: ${m.leakageFlag || '—'}).`,
    ].join('\n');
  }

  // --------------------------------------------------------------------------
  // Main Controller
  // --------------------------------------------------------------------------
  function initQMRISuite() {
    const suiteEl = document.getElementById('qmri-suite-app');
    const ivimEl = document.getElementById('ivim-explorer-app');
    if (!suiteEl || !ivimEl) return;

    const methodListEl = document.getElementById('method-lines-list');
    const originalIvimMethodsHTML = methodListEl ? methodListEl.innerHTML : '';

    const state = {
      activeMod: 'ivim',
      coverage: 0.9,
      seed: 20260616,
      hoveredIdx: null,
      activeStep: null,
      lastResult: null,
      dce: { ...QEngine.DCE_PRESETS.fast_matched },
      anomalous: { ...QEngine.ANOMALOUS_PRESETS.clinical_ceiling },
      cpmg: { ...QEngine.CPMG_PRESETS.wm_dropout },
      spectral_ct: { ...QEngine.SPECTRAL_PRESETS.clinical_tin },
      rt_motion: { ...QEngine.RT_PRESETS.drift_breakdown },
    };

    // Hydrate ?mod=... and modality query params on boot
    if (typeof window !== 'undefined' && window.location && window.location.search) {
      const q = new URLSearchParams(window.location.search);
      const m = q.get('mod');
      if (['ivim', 'dce', 'anomalous', 'cpmg', 'spectral_ct', 'rt_motion'].includes(m)) {
        state.activeMod = m;
      }
      if (typeof window !== 'undefined') window.__QMRI_ACTIVE_MOD__ = state.activeMod;
      if (q.get('alpha')) {
        const cov = 1.0 - parseFloat(q.get('alpha'));
        if (Math.abs(cov - 0.8) < 0.02) state.coverage = 0.8;
        else if (Math.abs(cov - 0.95) < 0.02) state.coverage = 0.95;
        else state.coverage = 0.9;
      }
      if (state.activeMod === 'dce') {
        if (['extended', 'standard'].includes(q.get('fit'))) state.dce.fitModel = q.get('fit');
        if (['true', 'parker'].includes(q.get('aif'))) state.dce.aifMode = q.get('aif');
        if (q.get('dt')) state.dce.dt = clamp(parseFloat(q.get('dt')) || 2, 0.5, 20);
        if (q.get('lag') !== null) state.dce.tLag = clamp(parseFloat(q.get('lag')) || 0, 0, 10);
        if (q.get('disp') !== null) state.dce.tauDisp = clamp(parseFloat(q.get('disp')) || 0, 0, 10);
        if (q.get('ktrans')) state.dce.ktrans = clamp(parseFloat(q.get('ktrans')) || 0.25, 0.05, 0.8);
        if (q.get('ve')) state.dce.ve = clamp(parseFloat(q.get('ve')) || 0.35, 0.1, 0.7);
        if (q.get('vp') !== null) state.dce.vp = clamp(parseFloat(q.get('vp')) || 0.05, 0, 0.2);
        if (q.get('snr')) state.dce.snr = clamp(parseInt(q.get('snr'), 10) || 35, 10, 80);
      } else if (state.activeMod === 'anomalous') {
        if (['kww', 'ctrw'].includes(q.get('model'))) state.anomalous.model = q.get('model');
        if (QEngine.ANOMALOUS_SCHEDULES[q.get('sched')]) state.anomalous.scheduleId = q.get('sched');
        if (q.get('bmax')) state.anomalous.bMax = clamp(parseInt(q.get('bmax'), 10) || 1000, 800, 5000);
        if (q.get('a')) state.anomalous.alpha = clamp(parseFloat(q.get('a')) || 0.88, 0.4, 0.95);
        if (q.get('ddc')) state.anomalous.ddc_e3 = clamp(parseFloat(q.get('ddc')) || 0.85, 0.5, 2.0);
        if (q.get('snr')) state.anomalous.snr = clamp(parseInt(q.get('snr'), 10) || 20, 15, 80);
      } else if (state.activeMod === 'cpmg') {
        if (['naive_nnls', 'drop1_nnls', 'epg_nnls'].includes(q.get('method'))) state.cpmg.method = q.get('method');
        if (['wm', 'csf'].includes(q.get('tissue'))) state.cpmg.tissueMode = q.get('tissue');
        if (q.get('flip')) state.cpmg.flipDeg = clamp(parseInt(q.get('flip'), 10) || 165, 120, 180);
        if (q.get('mwf') !== null) state.cpmg.trueMwf = clamp(parseFloat(q.get('mwf')) || 0, 0, 0.25);
        if (q.get('mu') !== null) state.cpmg.mu = clamp(parseFloat(q.get('mu')) || 0.015, 0, 0.4);
        if (q.get('snr')) state.cpmg.snr = clamp(parseInt(q.get('snr'), 10) || 100, 30, 200);
        if (state.cpmg.tissueMode === 'csf') state.cpmg.trueMwf = 0;
      } else if (state.activeMod === 'spectral_ct') {
        if (QEngine.SPECTRAL_CONFIGS[q.get('pair')]) state.spectral_ct.pairId = q.get('pair');
        if (['constrained', 'unconstrained'].includes(q.get('cmode_ct'))) state.spectral_ct.constraintMode = q.get('cmode_ct');
        if (q.get('flux')) state.spectral_ct.log10Flux = clamp(parseFloat(q.get('flux')) || 6.18, 4.7, 6.7);
        if (q.get('aw')) state.spectral_ct.aWater = clamp(parseFloat(q.get('aw')) || 24, 10, 40);
        if (q.get('ai') !== null) state.spectral_ct.aIodineMg = clamp(parseFloat(q.get('ai')) || 25, 0, 80);
        if (q.get('aca') !== null) state.spectral_ct.aCalcium = clamp(parseFloat(q.get('aca')) || 0, 0, 1.0);
      } else if (state.activeMod === 'rt_motion') {
        if (['stationary', 'baseline_drift', 'amplitude_fatigue', 'cough_transient'].includes(q.get('regime'))) state.rt_motion.regime = q.get('regime');
        if (['van_herk', 'static_1p5x', 'causal_drift'].includes(q.get('policy'))) state.rt_motion.policy = q.get('policy');
        if (q.get('drift') !== null) state.rt_motion.driftMm = clamp(parseFloat(q.get('drift')) || 7.5, 0, 12);
        if (q.get('amp') !== null) state.rt_motion.ampMm = clamp(parseFloat(q.get('amp')) || 6.0, 2, 12);
        if (q.get('gate') !== null) state.rt_motion.gateMm = clamp(parseFloat(q.get('gate')) || 7.5, 3, 12);
        if (q.get('mlcw') !== null) state.rt_motion.mlcWidthMm = clamp(parseFloat(q.get('mlcw')) || 12.0, 8, 24);
      }
    }

    const els = {
      skipLink: document.getElementById('skip-link-main'),
      brandSubtitle: document.getElementById('brand-subtitle'),
      modPills: Array.from(document.querySelectorAll('[data-mod]')),
      panes: {
        dce: document.getElementById('suite-ctrl-dce'),
        anomalous: document.getElementById('suite-ctrl-anomalous'),
        cpmg: document.getElementById('suite-ctrl-cpmg'),
        spectral_ct: document.getElementById('suite-ctrl-spectral'),
        rt_motion: document.getElementById('suite-ctrl-rt'),
      },
      statusReadout: document.getElementById('suite-mode-readout'),
      warnBadge: document.getElementById('suite-warning-badge'),
      stepBtns: Array.from(document.querySelectorAll('[data-suite-step]')),
      stepTxts: [
        document.getElementById('suite-step-txt-0'),
        document.getElementById('suite-step-txt-1'),
        document.getElementById('suite-step-txt-2'),
      ],
      takeaway: document.getElementById('suite-takeaway'),
      seedReadout: document.getElementById('suite-seed-readout'),
      covBtns: Array.from(document.querySelectorAll('[data-suite-cov]')),
      resampleBtn: document.getElementById('btn-suite-resample'),

      kpis: [1, 2, 3, 4, 5].map((n) => ({
        card: document.getElementById(`suite-kpi-card-${n}`),
        label: document.getElementById(`suite-kpi-label-${n}`),
        val: document.getElementById(`suite-kpi-val-${n}`),
        sub: document.getElementById(`suite-kpi-sub-${n}`),
      })),

      p1Kicker: document.getElementById('suite-p1-kicker'),
      p1Title: document.getElementById('suite-p1-title'),
      p1Meta: document.getElementById('suite-p1-meta'),
      p1Legend: document.getElementById('suite-p1-legend'),
      p2Kicker: document.getElementById('suite-p2-kicker'),
      p2Title: document.getElementById('suite-p2-title'),
      p2Meta: document.getElementById('suite-p2-meta'),
      p2Legend: document.getElementById('suite-p2-legend'),
      p3Kicker: document.getElementById('suite-p3-kicker'),
      p3Title: document.getElementById('suite-p3-title'),
      p3Meta: document.getElementById('suite-p3-meta'),
      cP1: document.getElementById('canvas-suite-p1'),
      cP2: document.getElementById('canvas-suite-p2'),
      cP3: document.getElementById('canvas-suite-p3'),
      btnPng1: document.getElementById('btn-suite-export-p1'),
      btnPng2: document.getElementById('btn-suite-export-p2'),
      btnPng3: document.getElementById('btn-suite-export-p3'),
      pyCode: document.getElementById('suite-python-code'),
      btnCopyPy: document.getElementById('btn-copy-suite-python'),
      tooltip: document.getElementById('linked-hover-tooltip'),

      // DCE inputs
      dceFitModel: document.getElementById('dce-ctrl-fitmodel'),
      dceAifBtns: Array.from(document.querySelectorAll('[data-dce-aif]')),
      dceAifDesc: document.getElementById('dce-aif-desc'),
      dceDtIdx: document.getElementById('dce-ctrl-dt-idx'),
      dceDtVal: document.getElementById('dce-val-dt'),
      dceLag: document.getElementById('dce-ctrl-lag'),
      dceLagVal: document.getElementById('dce-val-lag'),
      dceDisp: document.getElementById('dce-ctrl-disp'),
      dceDispVal: document.getElementById('dce-val-disp'),
      dceKtrans: document.getElementById('dce-ctrl-ktrans'),
      dceKtransVal: document.getElementById('dce-val-ktrans'),
      dceVe: document.getElementById('dce-ctrl-ve'),
      dceVeVal: document.getElementById('dce-val-ve'),
      dceVp: document.getElementById('dce-ctrl-vp'),
      dceVpVal: document.getElementById('dce-val-vp'),
      dceSnr: document.getElementById('dce-ctrl-snr'),
      dceSnrVal: document.getElementById('dce-val-snr'),

      // Anomalous inputs
      anomModel: document.getElementById('anom-ctrl-model'),
      anomSchedBtns: Array.from(document.querySelectorAll('[data-anom-sched]')),
      anomSchedDesc: document.getElementById('anom-sched-desc'),
      anomBmax: document.getElementById('anom-ctrl-bmax'),
      anomBmaxVal: document.getElementById('anom-val-bmax'),
      anomAlpha: document.getElementById('anom-ctrl-alpha'),
      anomAlphaVal: document.getElementById('anom-val-alpha'),
      anomDdc: document.getElementById('anom-ctrl-ddc'),
      anomDdcVal: document.getElementById('anom-val-ddc'),
      anomSnr: document.getElementById('anom-ctrl-snr'),
      anomSnrVal: document.getElementById('anom-val-snr'),

      // CPMG inputs
      cpmgMethod: document.getElementById('cpmg-ctrl-method'),
      cpmgTissueBtns: Array.from(document.querySelectorAll('[data-cpmg-tissue]')),
      cpmgTissueDesc: document.getElementById('cpmg-tissue-desc'),
      cpmgFlip: document.getElementById('cpmg-ctrl-flip'),
      cpmgFlipVal: document.getElementById('cpmg-val-flip'),
      cpmgMwf: document.getElementById('cpmg-ctrl-mwf'),
      cpmgMwfVal: document.getElementById('cpmg-val-mwf'),
      cpmgMu: document.getElementById('cpmg-ctrl-mu'),
      cpmgMuVal: document.getElementById('cpmg-val-mu'),
      cpmgSnr: document.getElementById('cpmg-ctrl-snr'),
      cpmgSnrVal: document.getElementById('cpmg-val-snr'),

      // Spectral CT inputs
      spectralPair: document.getElementById('spectral-ctrl-pair'),
      spectralCmodeBtns: Array.from(document.querySelectorAll('[data-spectral-cmode]')),
      spectralFlux: document.getElementById('spectral-ctrl-flux'),
      spectralFluxVal: document.getElementById('spectral-val-flux'),
      spectralAw: document.getElementById('spectral-ctrl-aw'),
      spectralAwVal: document.getElementById('spectral-val-aw'),
      spectralAi: document.getElementById('spectral-ctrl-ai'),
      spectralAiVal: document.getElementById('spectral-val-ai'),
      spectralAca: document.getElementById('spectral-ctrl-aca'),
      spectralAcaVal: document.getElementById('spectral-val-aca'),
      spectralDesc: document.getElementById('spectral-desc'),

      // RT Motion inputs
      rtRegime: document.getElementById('rt-ctrl-regime'),
      rtPolicyBtns: Array.from(document.querySelectorAll('[data-rt-policy]')),
      rtDrift: document.getElementById('rt-ctrl-drift'),
      rtDriftVal: document.getElementById('rt-val-drift'),
      rtAmp: document.getElementById('rt-ctrl-amp'),
      rtAmpVal: document.getElementById('rt-val-amp'),
      rtGate: document.getElementById('rt-ctrl-gate'),
      rtGateVal: document.getElementById('rt-val-gate'),
      rtMlcw: document.getElementById('rt-ctrl-mlcw'),
      rtMlcwVal: document.getElementById('rt-val-mlcw'),
      rtDesc: document.getElementById('rt-desc'),

      // Shared dialogs & topbar
      btnCopyLink: document.getElementById('btn-copy-link'),
      btnExportCsv: document.getElementById('btn-export-csv'),
      btnExportJson: document.getElementById('btn-export-json'),
      btnQaReport: document.getElementById('btn-qa-report'),
      btnPrintQa: document.getElementById('btn-print-qa'),
      qaDialog: document.getElementById('qa-report-dialog'),
      qaDialogTitle: document.getElementById('qa-dialog-title'),
      qaDialogPreview: document.getElementById('qa-dialog-preview'),
      qaPrintSheet: document.getElementById('qa-print-sheet'),
      btnMethodsText: document.getElementById('btn-methods-text'),
      btnFooterMethods: document.getElementById('btn-footer-methods'),
      methodsDialog: document.getElementById('methods-dialog'),
      methodsText: document.getElementById('methods-paragraph-text'),
      methodsCopyTip: document.getElementById('methods-copy-tip'),
    };

    if (els.spectralPair && QEngine.SPECTRAL_CONFIGS && els.spectralPair.options.length === 0) {
      Object.entries(QEngine.SPECTRAL_CONFIGS).forEach(([k, v]) => {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = v.label || k;
        els.spectralPair.appendChild(opt);
      });
    }

    // Web Worker with request-ID cancellation
    let worker = null;
    let workerActive = false;
    const reqSeq = { dce: 0, anomalous: 0, cpmg: 0, spectral_ct: 0, rt_motion: 0 };
    const inFlight = { dce: false, anomalous: false, cpmg: false, spectral_ct: false, rt_motion: false };
    const pendingPayload = { dce: null, anomalous: null, cpmg: null, spectral_ct: null, rt_motion: null };
    let p3HitGeometry = null;

    function initWorker() {
      if (typeof Worker === 'undefined') return;
      if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') return;
      try {
        worker = new Worker('./qmri_worker.js');
        worker.onmessage = function (ev) {
          const msg = ev && ev.data ? ev.data : {};
          const map = {
            dceResult: 'dce',
            anomalousResult: 'anomalous',
            cpmgResult: 'cpmg',
            spectralCtResult: 'spectral_ct',
            rtMotionResult: 'rt_motion',
          };
          const ch = map[msg.type];
          if (!ch) return;
          inFlight[ch] = false;
          const next = pendingPayload[ch];
          pendingPayload[ch] = null;
          if (next) dispatch(ch, next);
          if (msg.reqId !== reqSeq[ch] || ch !== state.activeMod) return;
          onComputed(msg.result, true);
        };
        worker.onerror = function () {
          workerActive = false;
          worker = null;
          Object.keys(inFlight).forEach((k) => { inFlight[k] = false; });
          if (state.activeMod !== 'ivim') dispatch(state.activeMod, buildPayload());
        };
        workerActive = true;
      } catch (_) {
        workerActive = false;
        worker = null;
      }
    }

    function buildPayload() {
      const m = state.activeMod;
      if (m === 'ivim') return null;
      return { ...state[m], coverage: state.coverage, seed: state.seed };
    }

    function dispatch(mod, payload) {
      if (mod === 'ivim' || !payload) return;
      reqSeq[mod] += 1;
      const reqId = reqSeq[mod];
      if (workerActive && worker) {
        if (inFlight[mod]) {
          pendingPayload[mod] = payload;
          return;
        }
        inFlight[mod] = true;
        worker.postMessage({ type: mod, reqId, payload });
        return;
      }
      if (mod === 'dce') onComputed(QEngine.runDCEExperiment(payload), false);
      else if (mod === 'anomalous') onComputed(QEngine.runAnomalousExperiment(payload), false);
      else if (mod === 'cpmg') onComputed(QEngine.runCPMGExperiment(payload), false);
      else if (mod === 'spectral_ct') onComputed(QEngine.runSpectralCTExperiment(payload), false);
      else if (mod === 'rt_motion') onComputed(QEngine.runRTMotionExperiment(payload), false);
    }

    function buildSearchParams() {
      const p = new URLSearchParams();
      const mod = state.activeMod;
      p.set('mod', mod);
      p.set('alpha', (1 - state.coverage).toFixed(2));
      if (mod === 'dce') {
        const d = state.dce;
        p.set('fit', d.fitModel);
        p.set('aif', d.aifMode);
        p.set('dt', String(d.dt));
        p.set('lag', d.tLag.toFixed(1));
        p.set('disp', d.tauDisp.toFixed(1));
        p.set('ktrans', d.ktrans.toFixed(2));
        p.set('ve', d.ve.toFixed(2));
        p.set('vp', d.vp.toFixed(2));
        p.set('snr', String(d.snr));
      } else if (mod === 'anomalous') {
        const a = state.anomalous;
        p.set('model', a.model);
        p.set('sched', a.scheduleId);
        p.set('bmax', String(a.bMax));
        p.set('a', a.alpha.toFixed(2));
        p.set('ddc', a.ddc_e3.toFixed(2));
        p.set('snr', String(a.snr));
      } else if (mod === 'cpmg') {
        const c = state.cpmg;
        p.set('method', c.method);
        p.set('tissue', c.tissueMode);
        p.set('flip', String(c.flipDeg));
        p.set('mwf', c.trueMwf.toFixed(2));
        p.set('mu', c.mu.toFixed(3));
        p.set('snr', String(c.snr));
      } else if (mod === 'spectral_ct') {
        const s = state.spectral_ct;
        p.set('pair', s.pairId);
        p.set('cmode_ct', s.constraintMode);
        p.set('flux', s.log10Flux.toFixed(2));
        p.set('aw', s.aWater.toFixed(1));
        p.set('ai', s.aIodineMg.toFixed(1));
        p.set('aca', s.aCalcium.toFixed(2));
      } else if (mod === 'rt_motion') {
        const r = state.rt_motion;
        p.set('regime', r.regime);
        p.set('policy', r.policy);
        p.set('drift', r.driftMm.toFixed(1));
        p.set('amp', r.ampMm.toFixed(1));
        p.set('gate', r.gateMm.toFixed(1));
        p.set('mlcw', r.mlcWidthMm.toFixed(1));
      }
      if (document.documentElement.dataset.theme === 'light') p.set('theme', 'light');
      if (typeof window !== 'undefined' && window.location && new URLSearchParams(window.location.search).get('tour') === '1') {
        p.set('tour', '1');
      }
      return p;
    }

    function syncUrlQuery() {
      if (state.activeMod === 'ivim') return;
      if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;
      window.history.replaceState(null, '', `${window.location.pathname}?${buildSearchParams().toString()}`);
    }

    function syncControls() {
      const mod = state.activeMod;
      els.modPills.forEach((btn) => {
        const active = btn.getAttribute('data-mod') === mod;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      if (els.brandSubtitle) {
        els.brandSubtitle.textContent = MOD_META[mod] ? MOD_META[mod].subtitle : MOD_META.ivim.subtitle;
      }

      if (mod === 'ivim') {
        ivimEl.hidden = false;
        suiteEl.hidden = true;
        if (els.skipLink) els.skipLink.setAttribute('href', '#ivim-explorer-app');
        if (methodListEl && originalIvimMethodsHTML) methodListEl.innerHTML = originalIvimMethodsHTML;
        return;
      }

      ivimEl.hidden = true;
      suiteEl.hidden = false;
      if (els.skipLink) els.skipLink.setAttribute('href', '#qmri-suite-app');
      if (methodListEl && CITATION_HTML[mod]) methodListEl.innerHTML = CITATION_HTML[mod];

      Object.keys(els.panes).forEach((k) => {
        if (els.panes[k]) els.panes[k].hidden = k !== mod;
      });

      els.covBtns.forEach((btn) => {
        const active = Math.abs(parseFloat(btn.getAttribute('data-suite-cov')) - state.coverage) < 0.02;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      // Sync modality-specific controls & preset strip labels
      if (mod === 'dce') {
        const d = state.dce;
        if (els.dceFitModel) els.dceFitModel.value = d.fitModel;
        els.dceAifBtns.forEach((b) => {
          const active = b.getAttribute('data-dce-aif') === d.aifMode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        const dtIdx = DCE_DT_STOPS.reduce((best, val, idx) => (Math.abs(val - d.dt) < Math.abs(DCE_DT_STOPS[best] - d.dt) ? idx : best), 1);
        if (els.dceDtIdx) els.dceDtIdx.value = String(dtIdx);
        if (els.dceDtVal) els.dceDtVal.textContent = `${d.dt.toFixed(1)} s`;
        if (els.dceLag) els.dceLag.value = String(d.tLag);
        if (els.dceLagVal) els.dceLagVal.textContent = `${d.tLag.toFixed(1)} s`;
        if (els.dceDisp) els.dceDisp.value = String(d.tauDisp);
        if (els.dceDispVal) els.dceDispVal.textContent = `${d.tauDisp.toFixed(1)} s`;
        if (els.dceKtrans) els.dceKtrans.value = String(d.ktrans);
        if (els.dceKtransVal) els.dceKtransVal.textContent = d.ktrans.toFixed(2);
        if (els.dceVe) els.dceVe.value = String(d.ve);
        if (els.dceVeVal) els.dceVeVal.textContent = d.ve.toFixed(2);
        if (els.dceVp) els.dceVp.value = String(d.vp);
        if (els.dceVpVal) els.dceVpVal.textContent = d.vp.toFixed(2);
        if (els.dceSnr) els.dceSnr.value = String(d.snr);
        if (els.dceSnrVal) els.dceSnrVal.textContent = String(d.snr);
        if (els.dceAifDesc) {
          els.dceAifDesc.textContent =
            d.aifMode === 'parker'
              ? `Fixed Pop. Parker (8s/8s) vs True (lag ${d.tLag.toFixed(1)}s, disp ${d.tauDisp.toFixed(1)}s)`
              : `Matched Patient Parker AIF · lag ${d.tLag.toFixed(1)}s, disp ${d.tauDisp.toFixed(1)}s`;
        }
        DCE_PRESET_LIST.forEach((p, idx) => {
          if (els.stepTxts[idx]) els.stepTxts[idx].textContent = p.label;
        });
      } else if (mod === 'anomalous') {
        const a = state.anomalous;
        if (els.anomModel) els.anomModel.value = a.model;
        els.anomSchedBtns.forEach((b) => {
          const active = b.getAttribute('data-anom-sched') === a.scheduleId;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        if (els.anomBmax) els.anomBmax.value = String(a.bMax);
        if (els.anomBmaxVal) els.anomBmaxVal.textContent = String(a.bMax);
        if (els.anomAlpha) els.anomAlpha.value = String(a.alpha);
        if (els.anomAlphaVal) els.anomAlphaVal.textContent = a.alpha.toFixed(2);
        if (els.anomDdc) els.anomDdc.value = String(a.ddc_e3);
        if (els.anomDdcVal) els.anomDdcVal.textContent = a.ddc_e3.toFixed(2);
        if (els.anomSnr) els.anomSnr.value = String(a.snr);
        if (els.anomSnrVal) els.anomSnrVal.textContent = String(a.snr);
        const schedMeta = QEngine.ANOMALOUS_SCHEDULES[a.scheduleId];
        if (els.anomSchedDesc && schedMeta) {
          els.anomSchedDesc.textContent = `${schedMeta.ratios.length} shells · scaled to b_max = ${a.bMax} s/mm²`;
        }
        ANOM_PRESET_LIST.forEach((p, idx) => {
          if (els.stepTxts[idx]) els.stepTxts[idx].textContent = p.label;
        });
      } else if (mod === 'cpmg') {
        const c = state.cpmg;
        if (els.cpmgMethod) els.cpmgMethod.value = c.method;
        els.cpmgTissueBtns.forEach((b) => {
          const active = b.getAttribute('data-cpmg-tissue') === c.tissueMode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        if (els.cpmgFlip) els.cpmgFlip.value = String(c.flipDeg);
        if (els.cpmgFlipVal) els.cpmgFlipVal.textContent = `${c.flipDeg}°`;
        if (els.cpmgMwf) els.cpmgMwf.value = String(c.trueMwf);
        if (els.cpmgMwfVal) els.cpmgMwfVal.textContent = c.trueMwf.toFixed(2);
        if (els.cpmgMu) els.cpmgMu.value = String(c.mu);
        if (els.cpmgMuVal) els.cpmgMuVal.textContent = c.mu.toFixed(3);
        if (els.cpmgSnr) els.cpmgSnr.value = String(c.snr);
        if (els.cpmgSnrVal) els.cpmgSnrVal.textContent = String(c.snr);
        if (els.cpmgTissueDesc) {
          els.cpmgTissueDesc.textContent =
            c.tissueMode === 'csf'
              ? 'Pure CSF Phantom (100% T₂ = 1500 ms · True MWF = 0.00)'
              : `White Matter (MWF = ${c.trueMwf.toFixed(2)} · IE = ${(0.95 - c.trueMwf).toFixed(2)} · CSF = 0.05)`;
        }
        CPMG_PRESET_LIST.forEach((p, idx) => {
          if (els.stepTxts[idx]) els.stepTxts[idx].textContent = p.label;
        });
      } else if (mod === 'spectral_ct') {
        const s = state.spectral_ct;
        if (els.spectralPair) els.spectralPair.value = s.pairId;
        els.spectralCmodeBtns.forEach((b) => {
          const active = b.getAttribute('data-spectral-cmode') === s.constraintMode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        if (els.spectralFlux) els.spectralFlux.value = String(s.log10Flux);
        if (els.spectralFluxVal) els.spectralFluxVal.textContent = `10^${s.log10Flux.toFixed(2)}`;
        if (els.spectralAw) els.spectralAw.value = String(s.aWater);
        if (els.spectralAwVal) els.spectralAwVal.textContent = `${s.aWater.toFixed(1)} g/cm²`;
        if (els.spectralAi) els.spectralAi.value = String(s.aIodineMg);
        if (els.spectralAiVal) els.spectralAiVal.textContent = `${s.aIodineMg.toFixed(1)} mg/cm²`;
        if (els.spectralAca) els.spectralAca.value = String(s.aCalcium);
        if (els.spectralAcaVal) els.spectralAcaVal.textContent = `${s.aCalcium.toFixed(2)} g/cm²`;
        if (els.spectralDesc) {
          const cfgMeta = QEngine.SPECTRAL_CONFIGS[s.pairId];
          els.spectralDesc.textContent = cfgMeta
            ? `${cfgMeta.label} · N₀ = 10^${s.log10Flux.toFixed(2)} photons/ray`
            : `N₀ = 10^${s.log10Flux.toFixed(2)} photons/ray`;
        }
        SPECTRAL_PRESET_LIST.forEach((p, idx) => {
          if (els.stepTxts[idx]) els.stepTxts[idx].textContent = p.label;
        });
      } else if (mod === 'rt_motion') {
        const r = state.rt_motion;
        if (els.rtRegime) els.rtRegime.value = r.regime;
        els.rtPolicyBtns.forEach((b) => {
          const active = b.getAttribute('data-rt-policy') === r.policy;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        if (els.rtDrift) els.rtDrift.value = String(r.driftMm);
        if (els.rtDriftVal) els.rtDriftVal.textContent = `${r.driftMm.toFixed(1)} mm`;
        if (els.rtAmp) els.rtAmp.value = String(r.ampMm);
        if (els.rtAmpVal) els.rtAmpVal.textContent = `${r.ampMm.toFixed(1)} mm`;
        if (els.rtGate) els.rtGate.value = String(r.gateMm);
        if (els.rtGateVal) els.rtGateVal.textContent = `${r.gateMm.toFixed(1)} mm`;
        if (els.rtMlcw) els.rtMlcw.value = String(r.mlcWidthMm);
        if (els.rtMlcwVal) els.rtMlcwVal.textContent = `${r.mlcWidthMm.toFixed(1)} mm`;
        if (els.rtDesc) {
          els.rtDesc.textContent = `${r.regime.replace('_', ' ')} · Policy: ${r.policy} · Gate ±${r.gateMm.toFixed(1)} mm`;
        }
        RT_PRESET_LIST.forEach((p, idx) => {
          if (els.stepTxts[idx]) els.stepTxts[idx].textContent = p.label;
        });
      }

      els.stepBtns.forEach((btn, idx) => {
        const active = state.activeStep === idx;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      if (els.pyCode) els.pyCode.textContent = buildSuitePythonSnippet(mod, state);
    }

    function updateDashboardText(res, usedWorker) {
      if (!res) return;
      const mod = res.modality;
      const m = res.metrics;
      const targetPct = res.params.coverage * 100;

      if (els.seedReadout) {
        els.seedReadout.textContent = `${usedWorker ? 'Web Worker' : 'Main Thread'} · Mulberry32 #${state.seed} · 60 cal / 60 test (${res.elapsedMs.toFixed(0)} ms)`;
      }

      if (mod === 'dce') {
        const isExt = res.params.fitModel === 'extended';
        if (els.statusReadout) {
          els.statusReadout.textContent = `DCE-MRI Perfusion · ${isExt ? 'Extended-Tofts' : 'Standard-Tofts'} · dt = ${res.params.dt} s (${m.nMeas} frames)`;
        }
        if (els.warnBadge) {
          if (m.temporalCeilingWarning) {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = `Temporal Ceiling Warning: dt = ${res.params.dt} s (> 5 s)`;
            els.warnBadge.classList.remove('is-warn');
          } else if (res.params.aifMode === 'parker' && (res.params.tLag > 0 || res.params.tauDisp > 0)) {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = 'Parker AIF Shift Detected: Naive CRLB Understates Error';
            els.warnBadge.classList.add('is-warn');
          } else {
            els.warnBadge.hidden = true;
          }
        }

        els.kpis[0].label.textContent = 'K^trans Bias %';
        els.kpis[0].val.textContent = `${m.ktransBiasPct >= 0 ? '+' : ''}${m.ktransBiasPct.toFixed(1)}%`;
        els.kpis[0].sub.textContent = `${m.companionModel} bias: ${m.companionBiasPct >= 0 ? '+' : ''}${m.companionBiasPct.toFixed(1)}%`;
        setStatusClass(els.kpis[0].card, Math.abs(m.ktransBiasPct) > 15 ? 'bad' : Math.abs(m.ktransBiasPct) > 6 ? 'warn' : 'good');

        els.kpis[1].label.textContent = 'vp Zero-Railing %';
        els.kpis[1].val.textContent = isExt ? `${m.vpZeroRailPct.toFixed(1)}%` : 'N/A (vp≡0)';
        els.kpis[1].sub.textContent = isExt ? 'Fitted v̂p ≤ 0.0005 bound' : 'Standard-Tofts 2-param fit';
        setStatusClass(els.kpis[1].card, !isExt ? 'good' : m.vpZeroRailPct > 20 ? 'bad' : m.vpZeroRailPct > 5 ? 'warn' : 'good');

        els.kpis[2].label.textContent = 'RMSE / CRLB(K^trans)';
        els.kpis[2].val.textContent = Number.isFinite(m.rmseVsCrlb) ? `${m.rmseVsCrlb.toFixed(2)}×` : '∞';
        els.kpis[2].sub.textContent = `CRLB ±${m.crlbKtrans.toFixed(3)} vs RMSE ${m.rmseKtrans.toFixed(3)}`;
        setStatusClass(els.kpis[2].card, !Number.isFinite(m.rmseVsCrlb) || m.rmseVsCrlb > 1.8 ? 'bad' : m.rmseVsCrlb > 1.25 ? 'warn' : 'good');

        els.kpis[3].val.textContent = `${m.naiveCoveragePct.toFixed(1)}%`;
        els.kpis[3].sub.textContent = `Mean W = ${m.meanNaiveWidth.toFixed(3)} min⁻¹`;
        setStatusClass(els.kpis[3].card, m.naiveCoveragePct >= targetPct - 5.5 ? 'good' : m.naiveCoveragePct >= targetPct - 15 ? 'warn' : 'bad');

        els.kpis[4].val.textContent = `${m.conformalCoveragePct.toFixed(1)}%`;
        els.kpis[4].sub.textContent = `q̂ = ±${m.qHat.toFixed(3)} (W ${m.meanConfWidth.toFixed(3)})`;
        setStatusClass(els.kpis[4].card, m.conformalCoveragePct >= targetPct - 7.0 ? 'good' : 'warn');

        if (els.takeaway) {
          if (m.temporalCeilingWarning) {
            els.takeaway.textContent = `Coarse dt = ${res.params.dt} s samples away the ~8 s first-pass AIF peak, inflating RMSE to ${m.rmseVsCrlb.toFixed(1)}× CRLB, dropping naive coverage to ${m.naiveCoveragePct.toFixed(1)}%, and holding conformal coverage at ${m.conformalCoveragePct.toFixed(1)}%.`;
          } else if (res.params.aifMode === 'parker' && (res.params.tLag > 0 || res.params.tauDisp > 0)) {
            els.takeaway.textContent = `Unmodeled AIF lag (${res.params.tLag}s) and dispersion (${res.params.tauDisp}s) pin vp → 0 (${m.vpZeroRailPct.toFixed(0)}%), collapse naive coverage to ${m.naiveCoveragePct.toFixed(1)}%, and bias K^trans by ${m.ktransBiasPct >= 0 ? '+' : ''}${m.ktransBiasPct.toFixed(1)}% vs ${m.companionModel} (${m.companionBiasPct >= 0 ? '+' : ''}${m.companionBiasPct.toFixed(1)}%).`;
          } else {
            els.takeaway.textContent = `At dt = ${res.params.dt} s with matched patient AIF, Extended-Tofts RMSE tracks the Fisher–CRLB closely (${m.rmseVsCrlb.toFixed(2)}×) with unbiased K^trans and nominal conformal coverage.`;
          }
        }

        if (els.p1Kicker) els.p1Kicker.textContent = 'Panel 01 · Arterial Input & Tissue Uptake';
        if (els.p1Title) els.p1Title.textContent = 'AIF Inset & Concentration C_t(t) Fit';
        if (els.p1Legend) els.p1Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>True</span><span><i class="swatch swatch-teal"></i>Fit</span><span><i class="swatch swatch-coral"></i>AIF Shift</span>';
        if (els.p2Kicker) els.p2Kicker.textContent = 'Panel 02 · Cohort Estimate & Plasma Railing';
        if (els.p2Title) els.p2Title.textContent = 'Cohort K^trans Distribution & vp = 0 Railing';
        if (els.p2Meta) els.p2Meta.textContent = `60 held-out test fits · True K^trans = ${res.params.ktrans.toFixed(2)} min⁻¹`;
        if (els.p2Legend) els.p2Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>Interior</span><span><i class="swatch swatch-coral"></i>vp Zero-Railed</span>';
        if (els.p3Title) els.p3Title.textContent = 'Held-Out K^trans Intervals: Naive CRLB vs. Split-Conformal';
      } else if (mod === 'anomalous') {
        if (els.statusReadout) {
          els.statusReadout.textContent = `Anomalous dMRI · ${res.params.model === 'ctrw' ? 'Fractional CTRW' : 'Stretched-Exp KWW'} · ${m.nMeas} shells to b_max = ${res.params.bMax}`;
        }
        if (els.warnBadge) {
          if (res.params.bMax <= 1200) {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = 'Low b_max Ceiling: α̂ Boundary-Railing Risk';
            els.warnBadge.classList.remove('is-warn');
          } else {
            els.warnBadge.hidden = true;
          }
        }

        els.kpis[0].label.textContent = 'α Boundary-Railing %';
        els.kpis[0].val.textContent = `${m.railingPct.toFixed(1)}%`;
        els.kpis[0].sub.textContent = 'Pinned α̂ ≤ 0.205 or ≥ 0.995';
        setStatusClass(els.kpis[0].card, m.railingPct > 10 ? 'bad' : m.railingPct > 4 ? 'warn' : 'good');

        els.kpis[1].label.textContent = 'CRLB(α)';
        els.kpis[1].val.textContent = Number.isFinite(m.crlbAlpha) ? `±${m.crlbAlpha.toFixed(3)}` : '∞';
        els.kpis[1].sub.textContent = `CRLB(DDC) ±${m.crlbDdc_e3.toFixed(2)}×10⁻³`;
        setStatusClass(els.kpis[1].card, m.crlbAlpha > 0.1 ? 'bad' : m.crlbAlpha > 0.065 ? 'warn' : 'good');

        els.kpis[2].label.textContent = 'Conformal Width';
        els.kpis[2].val.textContent = `${m.meanConfWidth.toFixed(3)}`;
        els.kpis[2].sub.textContent = `Split quantile q̂ = ±${m.qHat.toFixed(3)}`;
        setStatusClass(els.kpis[2].card, m.meanConfWidth > 0.22 ? 'warn' : 'good');

        els.kpis[3].val.textContent = `${m.naiveCoveragePct.toFixed(1)}%`;
        els.kpis[3].sub.textContent = `CRLB asymptotic CI`;
        setStatusClass(els.kpis[3].card, m.naiveCoveragePct >= targetPct - 5.5 ? 'good' : 'bad');

        els.kpis[4].val.textContent = `${m.conformalCoveragePct.toFixed(1)}%`;
        els.kpis[4].sub.textContent = `Target ${(targetPct).toFixed(0)}% (n = 60 cal)`;
        setStatusClass(els.kpis[4].card, m.conformalCoveragePct >= targetPct - 7.0 ? 'good' : 'warn');

        if (els.takeaway) {
          els.takeaway.textContent =
            res.params.bMax <= 1200
              ? `At b_max = ${res.params.bMax} s/mm², weak non-Gaussian curvature yields wide CRLB(α) = ±${m.crlbAlpha.toFixed(3)} and ${m.railingPct.toFixed(1)}% α → 1.0 boundary-railing; raise b_max ≥ 3000 to stabilize α.`
              : `Multi-shell b_max = ${res.params.bMax} s/mm² resolves the non-Gaussian tail cleanly (α railing ${m.railingPct.toFixed(1)}%, CRLB ±${m.crlbAlpha.toFixed(3)}, conformal coverage ${m.conformalCoveragePct.toFixed(1)}%).`;
        }

        if (els.p1Kicker) els.p1Kicker.textContent = 'Panel 01 · Semilog Decay vs. Gaussian Tangent';
        if (els.p1Title) els.p1Title.textContent = 'Log-Signal ln(S/S₀) & Anomalous Tail';
        if (els.p1Legend) els.p1Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>True</span><span><i class="swatch swatch-teal"></i>Fit</span><span><i class="swatch swatch-coral"></i>2σ Floor</span>';
        if (els.p2Kicker) els.p2Kicker.textContent = 'Panel 02 · b_max Phase Transition';
        if (els.p2Title) els.p2Title.textContent = 'CRLB(α) & Boundary-Railing vs. b_max (800–5000)';
        if (els.p2Meta) els.p2Meta.textContent = `Crosshair at active b_max = ${res.params.bMax} s/mm²`;
        if (els.p2Legend) els.p2Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>CRLB(α)</span><span><i class="swatch swatch-coral"></i>Railing %</span>';
        if (els.p3Title) els.p3Title.textContent = 'Held-Out α Intervals: Naive CRLB vs. Split-Conformal';
      } else if (mod === 'cpmg') {
        if (els.statusReadout) {
          els.statusReadout.textContent = `CPMG T₂ Relaxometry · ${res.params.method.toUpperCase()} · β = ${res.params.flipDeg}° · μ = ${res.params.mu.toFixed(3)}`;
        }
        if (els.warnBadge) {
          if (m.leakageSeverity !== 'good') {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = m.leakageFlag;
            els.warnBadge.classList.toggle('is-warn', m.leakageSeverity === 'warn');
          } else {
            els.warnBadge.hidden = true;
          }
        }

        els.kpis[0].label.textContent = 'S₂ / S₁ Rebound Ratio';
        els.kpis[0].val.textContent = m.s2s1Ratio.toFixed(4);
        els.kpis[0].sub.textContent = m.s2s1Ratio > 1.0 ? 'Stimulated-echo overshoot (>1)' : 'Monotonic early decay';
        setStatusClass(els.kpis[0].card, m.s2s1Ratio > 1.0 ? 'warn' : 'good');

        els.kpis[1].label.textContent = 'Fitted MWF (Bias)';
        els.kpis[1].val.textContent = m.meanFitMwf.toFixed(3);
        els.kpis[1].sub.textContent = `True ${m.trueMwf.toFixed(3)} (Δ ${m.mwfBias >= 0 ? '+' : ''}${m.mwfBias.toFixed(3)})`;
        setStatusClass(els.kpis[1].card, Math.abs(m.mwfBias) > 0.03 ? 'bad' : Math.abs(m.mwfBias) > 0.015 ? 'warn' : 'good');

        els.kpis[2].label.textContent = 'Artifact Diagnostic';
        els.kpis[2].val.textContent = m.leakageFlag;
        els.kpis[2].sub.textContent = `CRLB(MWF) ±${m.crlbMwf.toFixed(3)}`;
        setStatusClass(els.kpis[2].card, m.leakageSeverity);

        els.kpis[3].val.textContent = `${m.naiveCoveragePct.toFixed(1)}%`;
        els.kpis[3].sub.textContent = `Linearized 3-pool CRLB`;
        setStatusClass(els.kpis[3].card, m.naiveCoveragePct >= targetPct - 6.0 ? 'good' : 'bad');

        els.kpis[4].val.textContent = `${m.conformalCoveragePct.toFixed(1)}%`;
        els.kpis[4].sub.textContent = `Split q̂ = ±${m.qHat.toFixed(3)}`;
        setStatusClass(els.kpis[4].card, m.conformalCoveragePct >= targetPct - 7.0 ? 'good' : 'warn');

        if (els.takeaway) {
          if (m.leakageFlag === 'FALSE-POSITIVE MWF') {
            els.takeaway.textContent = `Stimulated echoes boost Echo 2 above Echo 1 (S₂/S₁ = ${m.s2s1Ratio.toFixed(3)}); dropping Echo 1 starts on the rebound peak and hallucinates MWF = ${m.meanFitMwf.toFixed(3)} in pure CSF (switch to EPG-Corrected NNLS to zero out artifacts).`;
          } else if (m.leakageFlag === 'TIKHONOV LEAKAGE') {
            els.takeaway.textContent = `Over-regularization (μ = ${res.params.mu.toFixed(2)}) smears the 75 ms intra/extracellular peak past T₂ = 40 ms, inflating MWF by +${m.mwfBias.toFixed(3)} while naive intervals fail at ${m.naiveCoveragePct.toFixed(1)}%.`;
          } else {
            els.takeaway.textContent = `Exact slice-profile EPG inversion tracks imperfect B₁ refocusing (β = ${res.params.flipDeg}°), isolating true MWF = ${m.trueMwf.toFixed(2)} with conformal coverage ${m.conformalCoveragePct.toFixed(1)}%.`;
          }
        }

        if (els.p1Kicker) els.p1Kicker.textContent = 'Panel 01 · 56-Echo CPMG + Early Rebound Inset';
        if (els.p1Title) els.p1Title.textContent = 'CPMG Echo Train Decay & Stimulated-Echo Inset';
        if (els.p1Legend) els.p1Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>True EPG</span><span><i class="swatch swatch-teal"></i>Fit</span><span><i class="swatch swatch-coral"></i>S2 > S1</span>';
        if (els.p2Kicker) els.p2Kicker.textContent = 'Panel 02 · T₂ Distribution (10–2000 ms)';
        if (els.p2Title) els.p2Title.textContent = 'T₂ Spectrum: Naive Bars vs. EPG Curve';
        if (els.p2Meta) els.p2Meta.textContent = `Myelin bin shaded (T₂ ≤ 40 ms) · EPG MWF = ${res.spectra.epgMwf.toFixed(3)} vs Naive = ${res.spectra.naiveMwf.toFixed(3)}`;
        if (els.p2Legend) els.p2Legend.innerHTML = '<span><i class="swatch swatch-coral"></i>Naive</span><span><i class="swatch swatch-teal"></i>EPG NNLS</span>';
        if (els.p3Title) els.p3Title.textContent = 'Held-Out MWF Intervals: Naive CRLB vs. Split-Conformal';
      } else if (mod === 'spectral_ct') {
        if (els.statusReadout) {
          els.statusReadout.textContent = `Spectral CT · ${res.params.pairLabel} · ${res.params.constraintMode === 'constrained' ? 'Non-negative a_I ≥ 0' : 'Unconstrained'} · N₀ = 10^${res.params.log10Flux.toFixed(2)}`;
        }
        if (els.warnBadge) {
          if (m.photonStarved) {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = `Photon-Starvation Wall (N₀ = 10^${res.params.log10Flux.toFixed(2)}): ${m.zeroRailingPct.toFixed(0)}% Railing`;
            els.warnBadge.classList.remove('is-warn');
          } else if (res.params.aCalcium > 0.1) {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = `Unmodeled Ca/Bone Hardening (+${res.params.aCalcium.toFixed(2)} g/cm²)`;
            els.warnBadge.classList.add('is-warn');
          } else {
            els.warnBadge.hidden = true;
          }
        }

        els.kpis[0].label.textContent = 'Iodine Bias (RMSE)';
        els.kpis[0].val.textContent = `${m.meanBiasMg >= 0 ? '+' : ''}${m.meanBiasMg.toFixed(1)} mg/cm²`;
        els.kpis[0].sub.textContent = `RMSE ${m.rmseMg.toFixed(1)} mg/cm² (true ${res.params.aIodineMg.toFixed(1)})`;
        setStatusClass(els.kpis[0].card, Math.abs(m.meanBiasMg) > 6.0 ? 'bad' : Math.abs(m.meanBiasMg) > 2.5 ? 'warn' : 'good');

        els.kpis[1].label.textContent = res.params.constraintMode === 'constrained' ? 'Zero-Railing %' : 'Negative Iodine %';
        const railVal = res.params.constraintMode === 'constrained' ? m.zeroRailingPct : m.negativePct;
        els.kpis[1].val.textContent = `${railVal.toFixed(1)}%`;
        els.kpis[1].sub.textContent = res.params.constraintMode === 'constrained' ? 'Clamped â_I ≤ 0.05 mg/cm²' : 'Unphysical â_I < 0 estimates';
        setStatusClass(els.kpis[1].card, railVal > 12 ? 'bad' : railVal > 3 ? 'warn' : 'good');

        els.kpis[2].label.textContent = 'CRLB(a_I)';
        els.kpis[2].val.textContent = Number.isFinite(m.crlbIodineMg) ? `±${m.crlbIodineMg.toFixed(2)} mg/cm²` : '∞';
        els.kpis[2].sub.textContent = `Conformal q̂ = ±${m.qHatMg.toFixed(1)} mg/cm²`;
        setStatusClass(els.kpis[2].card, m.crlbIodineMg > 12 ? 'bad' : m.crlbIodineMg > 6 ? 'warn' : 'good');

        els.kpis[3].val.textContent = `${m.naiveCoveragePct.toFixed(1)}%`;
        els.kpis[3].sub.textContent = 'Polychromatic Wald CI';
        setStatusClass(els.kpis[3].card, m.naiveCoveragePct >= targetPct - 6.0 ? 'good' : m.naiveCoveragePct >= targetPct - 15.0 ? 'warn' : 'bad');

        els.kpis[4].val.textContent = `${m.conformalCoveragePct.toFixed(1)}%`;
        els.kpis[4].sub.textContent = `Mean W = ${m.meanConfWidthMg.toFixed(1)} mg/cm²`;
        setStatusClass(els.kpis[4].card, m.conformalCoveragePct >= targetPct - 7.0 ? 'good' : 'warn');

        if (els.takeaway) {
          if (m.photonStarved) {
            els.takeaway.textContent = `Under photon starvation (N₀ = 10^${res.params.log10Flux.toFixed(2)}), Poisson+readout variance pins ${m.zeroRailingPct.toFixed(0)}% of constrained iodine estimates to zero and breaks Wald coverage (${m.naiveCoveragePct.toFixed(1)}%), whereas split-conformal achieves ${m.conformalCoveragePct.toFixed(1)}%.`;
          } else if (res.params.aCalcium > 0.1) {
            els.takeaway.textContent = `Unmodeled cortical calcium (+${res.params.aCalcium.toFixed(2)} g/cm²) induces ${m.meanBiasMg >= 0 ? '+' : ''}${m.meanBiasMg.toFixed(1)} mg/cm² beam-hardening bias that collapses naive CRLB intervals to ${m.naiveCoveragePct.toFixed(1)}%, while conformal calibration preserves ${m.conformalCoveragePct.toFixed(1)}%.`;
          } else {
            els.takeaway.textContent = `${res.params.pairLabel} cleanly straddles the 33.2 keV iodine K-edge at N₀ = 10^${res.params.log10Flux.toFixed(2)} photons/ray with CRLB ±${m.crlbIodineMg.toFixed(2)} mg/cm² and nominal conformal coverage (${m.conformalCoveragePct.toFixed(1)}%).`;
          }
        }

        if (els.p1Kicker) els.p1Kicker.textContent = 'Panel 01 · Dual-kVp Polychromatic Transmission';
        if (els.p1Title) els.p1Title.textContent = 'Attenuated Photon Spectra & 33.2 keV Iodine K-Edge';
        if (els.p1Legend) els.p1Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>Low-kVp</span><span><i class="swatch swatch-teal"></i>High-kVp</span><span><i class="swatch swatch-coral"></i>33.2 keV K-Edge</span>';
        if (els.p2Kicker) els.p2Kicker.textContent = 'Panel 02 · Photon-Starvation Phase Curve';
        if (els.p2Title) els.p2Title.textContent = 'CRLB(a_I) & Zero-Railing vs. Flux N₀';
        if (els.p2Meta) els.p2Meta.textContent = `Active N₀ = 10^${res.params.log10Flux.toFixed(2)} · True a_I = ${res.params.aIodineMg.toFixed(1)} mg/cm²`;
        if (els.p2Legend) els.p2Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>CRLB(a_I)</span><span><i class="swatch swatch-coral"></i>Zero-Rail %</span>';
        if (els.p3Title) els.p3Title.textContent = 'Held-Out Iodine Intervals (mg/cm²): Naive vs. Split-Conformal';
      } else if (mod === 'rt_motion') {
        if (els.statusReadout) {
          els.statusReadout.textContent = `RT Motion · ${res.params.regime.replace('_', ' ')} · Policy: ${res.params.policy} · van Herk M = ${m.vanHerkM.toFixed(2)} mm`;
        }
        if (els.warnBadge) {
          if (m.meanD95Pct < 94.0) {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = `CTV Underdose Risk: Mean D₉₅ = ${m.meanD95Pct.toFixed(1)}% (< 95% Rx)`;
            els.warnBadge.classList.remove('is-warn');
          } else if (m.naiveCoveragePct < targetPct - 10.0) {
            els.warnBadge.hidden = false;
            els.warnBadge.textContent = `Stationary Margin CI Collapse (${m.naiveCoveragePct.toFixed(1)}%)`;
            els.warnBadge.classList.add('is-warn');
          } else {
            els.warnBadge.hidden = true;
          }
        }

        els.kpis[0].label.textContent = 'Delivered CTV D₉₅';
        els.kpis[0].val.textContent = `${m.meanD95Pct.toFixed(1)}%`;
        els.kpis[0].sub.textContent = `Mean deficit: ${m.meanDeficitPct.toFixed(1)}% below 95% Rx`;
        setStatusClass(els.kpis[0].card, m.meanD95Pct < 92.0 ? 'bad' : m.meanD95Pct < 95.0 ? 'warn' : 'good');

        els.kpis[1].label.textContent = 'OAR Mean Dose';
        els.kpis[1].val.textContent = `${m.meanOarPct.toFixed(1)}%`;
        els.kpis[1].sub.textContent = `MLC width ${res.params.mlcWidthMm.toFixed(1)} mm · M = ${m.vanHerkM.toFixed(2)} mm`;
        setStatusClass(els.kpis[1].card, m.meanOarPct > 38.0 ? 'bad' : m.meanOarPct > 28.0 ? 'warn' : 'good');

        els.kpis[2].label.textContent = 'Beam Duty / Regret';
        els.kpis[2].val.textContent = `${m.meanDutyPct.toFixed(1)}%`;
        els.kpis[2].sub.textContent = `Asymmetric regret L = ${m.meanRegret.toFixed(2)}`;
        setStatusClass(els.kpis[2].card, m.meanRegret > 15.0 ? 'bad' : m.meanRegret > 6.0 ? 'warn' : 'good');

        els.kpis[3].val.textContent = `${m.naiveCoveragePct.toFixed(1)}%`;
        els.kpis[3].sub.textContent = 'Stationary periodic CI';
        setStatusClass(els.kpis[3].card, m.naiveCoveragePct >= targetPct - 6.0 ? 'good' : m.naiveCoveragePct >= targetPct - 18.0 ? 'warn' : 'bad');

        els.kpis[4].val.textContent = `${m.conformalCoveragePct.toFixed(1)}%`;
        els.kpis[4].sub.textContent = `Split q̂ = ±${m.qHat.toFixed(1)}% (W ${m.meanConfWidth.toFixed(1)}%)`;
        setStatusClass(els.kpis[4].card, m.conformalCoveragePct >= targetPct - 7.0 ? 'good' : 'warn');

        if (els.takeaway) {
          if (res.params.policy === 'van_herk' && res.params.regime !== 'stationary') {
            els.takeaway.textContent = `Under ${res.params.regime.replace('_', ' ')} (drift ${res.params.driftMm.toFixed(1)} mm), fixed van Herk margins degrade CTV D₉₅ to ${m.meanD95Pct.toFixed(1)}% and collapse stationary uncertainty intervals to ${m.naiveCoveragePct.toFixed(1)}%. Switch to Causal Drift Tracker to restore coverage.`;
          } else if (res.params.policy === 'causal_drift') {
            els.takeaway.textContent = `Causal zero-lookahead EWMA baseline tracking + excursion beam-hold gating (${m.meanDutyPct.toFixed(0)}% duty cycle) lifts delivered CTV D₉₅ to ${m.meanD95Pct.toFixed(1)}% while limiting OAR dose to ${m.meanOarPct.toFixed(1)}%, with ${m.conformalCoveragePct.toFixed(1)}% conformal validity.`;
          } else {
            els.takeaway.textContent = `${res.params.policy === 'static_1p5x' ? 'Expanded static 1.5× margins protect CTV at the cost of elevated OAR spill (' + m.meanOarPct.toFixed(1) + '%)' : 'Under stationary breathing, van Herk margins keep CTV D₉₅ = ' + m.meanD95Pct.toFixed(1) + '%'} with split-conformal coverage ${m.conformalCoveragePct.toFixed(1)}%.`;
          }
        }

        if (els.p1Kicker) els.p1Kicker.textContent = 'Panel 01 · 60 s Trajectory & Beam-Hold Gating';
        if (els.p1Title) els.p1Title.textContent = 'Respiratory Excursion x(t) & Causal Tracker μ̂(t)';
        if (els.p1Legend) els.p1Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>Motion x(t)</span><span><i class="swatch swatch-teal"></i>Causal μ̂(t)</span><span><i class="swatch swatch-coral"></i>Beam Hold</span>';
        if (els.p2Kicker) els.p2Kicker.textContent = 'Panel 02 · Delivered 1D Dose Profile';
        if (els.p2Title) els.p2Title.textContent = 'CTV / OAR Dose Distribution: van Herk vs. Causal';
        if (els.p2Meta) els.p2Meta.textContent = `van Herk D₉₅=${res.comparison.vanHerkD95.toFixed(1)}% vs Causal D₉₅=${res.comparison.causalD95.toFixed(1)}%`;
        if (els.p2Legend) els.p2Legend.innerHTML = '<span><i class="swatch swatch-gold"></i>Active Fraction</span><span><i class="swatch swatch-teal"></i>Causal</span><span><i class="swatch swatch-coral"></i>van Herk</span>';
        if (els.p3Title) els.p3Title.textContent = 'Held-Out Delivered D₉₅ (%): Stationary CI vs. Split-Conformal';
      }
    }

    function getCatConfig(res) {
      if (res.modality === 'dce') {
        let hiVal = Math.max(0.65, res.params.ktrans * 2.2);
        for (let i = 0; i < res.testResults.length; i++) {
          const t = res.testResults[i];
          if (t.hat > hiVal && t.hat <= 1.5) hiVal = t.hat * 1.15;
        }
        const yMax = Math.min(1.5, Math.ceil(hiVal * 5) / 5);
        return {
          scale: 1.0,
          decimals: 3,
          hatSym: 'K̂^trans',
          trueVal: res.params.ktrans,
          yMin: 0.0,
          yMax,
          ticks: [0.0, yMax / 3, (2 * yMax) / 3, yMax],
          fmtTick: (v) => v.toFixed(2),
          unit: 'min⁻¹',
        };
      }
      if (res.modality === 'anomalous') {
        return {
          scale: 1.0,
          decimals: 3,
          hatSym: 'α̂',
          trueVal: res.params.alpha,
          yMin: 0.15,
          yMax: 1.05,
          ticks: [0.2, 0.4, 0.6, 0.8, 1.0],
          fmtTick: (v) => v.toFixed(1),
          unit: '',
        };
      }
      if (res.modality === 'spectral_ct') {
        let hiMg = Math.max(55.0, res.params.aIodineMg * 2.2);
        for (let i = 0; i < res.testResults.length; i++) {
          const v = res.testResults[i].hat * 1000.0;
          if (v > hiMg && v <= 200.0) hiMg = v * 1.15;
        }
        const yMax = Math.min(200.0, Math.ceil(hiMg / 10) * 10);
        return {
          scale: 1000.0,
          decimals: 1,
          hatSym: 'â_I',
          trueVal: res.params.aIodineMg / 1000.0,
          yMin: 0.0,
          yMax,
          ticks: [0.0, yMax / 3, (2 * yMax) / 3, yMax],
          fmtTick: (v) => v.toFixed(0),
          unit: 'mg/cm²',
        };
      }
      if (res.modality === 'rt_motion') {
        return {
          scale: 1.0,
          decimals: 1,
          hatSym: 'D₉₅',
          trueVal: res.metrics.meanD95Pct,
          yMin: 45.0,
          yMax: 105.0,
          ticks: [50, 70, 85, 95, 100],
          fmtTick: (v) => `${v.toFixed(0)}%`,
          unit: '%',
        };
      }
      return {
        scale: 1.0,
        decimals: 3,
        hatSym: 'MWF̂',
        trueVal: res.params.trueMwf,
        yMin: 0.0,
        yMax: 0.38,
        ticks: [0.0, 0.1, 0.2, 0.3],
        fmtTick: (v) => v.toFixed(2),
        unit: '',
      };
    }

    function renderCanvases() {
      const res = state.lastResult;
      if (!res || state.activeMod === 'ivim') return;
      const vIdx = state.hoveredIdx;
      const cfg = getCatConfig(res);

      if (res.modality === 'dce') {
        renderDceP1(els.cP1, res, vIdx);
        renderDceP2(els.cP2, res);
      } else if (res.modality === 'anomalous') {
        renderAnomP1(els.cP1, res, vIdx);
        renderAnomP2(els.cP2, res);
      } else if (res.modality === 'cpmg') {
        renderCpmgP1(els.cP1, res, vIdx);
        renderCpmgP2(els.cP2, res, vIdx);
      } else if (res.modality === 'spectral_ct') {
        renderSpectralP1(els.cP1, res, vIdx);
        renderSpectralP2(els.cP2, res);
      } else if (res.modality === 'rt_motion') {
        renderRtMotionP1(els.cP1, res, vIdx);
        renderRtMotionP2(els.cP2, res, vIdx);
      }
      p3HitGeometry = renderSuiteCaterpillar(els.cP3, res, cfg, vIdx);
    }

    function onComputed(res, usedWorker) {
      state.lastResult = res;
      state.hoveredIdx = null;
      updateDashboardText(res, usedWorker);
      renderCanvases();
    }

    function refreshSuite() {
      syncControls();
      syncUrlQuery();
      if (state.activeMod !== 'ivim') dispatch(state.activeMod, buildPayload());
    }

    function switchModality(nextMod) {
      if (!['ivim', 'dce', 'anomalous', 'cpmg', 'spectral_ct', 'rt_motion'].includes(nextMod)) return;
      state.activeMod = nextMod;
      state.activeStep = null;
      state.hoveredIdx = null;
      if (typeof window !== 'undefined') window.__QMRI_ACTIVE_MOD__ = nextMod;
      if (els.tooltip) els.tooltip.hidden = true;

      if (nextMod === 'ivim') {
        syncControls();
        if (typeof window.__IVIM_ACTIVATE__ === 'function') window.__IVIM_ACTIVATE__();
        return;
      }
      refreshSuite();
    }

    // Bind Modality Switcher Pills
    els.modPills.forEach((btn) => {
      btn.addEventListener('click', () => switchModality(btn.getAttribute('data-mod')));
    });

    // Bind 3-Step Story Presets
    els.stepBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        const mod = state.activeMod;
        if (mod === 'dce' && DCE_PRESET_LIST[idx]) {
          state.dce = { ...QEngine.DCE_PRESETS[DCE_PRESET_LIST[idx].key] };
        } else if (mod === 'anomalous' && ANOM_PRESET_LIST[idx]) {
          state.anomalous = { ...QEngine.ANOMALOUS_PRESETS[ANOM_PRESET_LIST[idx].key] };
        } else if (mod === 'cpmg' && CPMG_PRESET_LIST[idx]) {
          state.cpmg = { ...QEngine.CPMG_PRESETS[CPMG_PRESET_LIST[idx].key] };
        } else if (mod === 'spectral_ct' && SPECTRAL_PRESET_LIST[idx]) {
          state.spectral_ct = { ...QEngine.SPECTRAL_PRESETS[SPECTRAL_PRESET_LIST[idx].key] };
        } else if (mod === 'rt_motion' && RT_PRESET_LIST[idx]) {
          state.rt_motion = { ...QEngine.RT_PRESETS[RT_PRESET_LIST[idx].key] };
        } else {
          return;
        }
        state.activeStep = idx;
        refreshSuite();
      });
    });

    // DCE Control Listeners
    if (els.dceFitModel) els.dceFitModel.addEventListener('change', () => { state.dce.fitModel = els.dceFitModel.value; state.activeStep = null; refreshSuite(); });
    els.dceAifBtns.forEach((b) => b.addEventListener('click', () => { state.dce.aifMode = b.getAttribute('data-dce-aif'); state.activeStep = null; refreshSuite(); }));
    if (els.dceDtIdx) els.dceDtIdx.addEventListener('input', () => { state.dce.dt = DCE_DT_STOPS[clamp(parseInt(els.dceDtIdx.value, 10) || 1, 0, DCE_DT_STOPS.length - 1)]; state.activeStep = null; refreshSuite(); });
    if (els.dceLag) els.dceLag.addEventListener('input', () => { state.dce.tLag = parseFloat(els.dceLag.value); state.activeStep = null; refreshSuite(); });
    if (els.dceDisp) els.dceDisp.addEventListener('input', () => { state.dce.tauDisp = parseFloat(els.dceDisp.value); state.activeStep = null; refreshSuite(); });
    if (els.dceKtrans) els.dceKtrans.addEventListener('input', () => { state.dce.ktrans = parseFloat(els.dceKtrans.value); state.activeStep = null; refreshSuite(); });
    if (els.dceVe) els.dceVe.addEventListener('input', () => { state.dce.ve = parseFloat(els.dceVe.value); state.activeStep = null; refreshSuite(); });
    if (els.dceVp) els.dceVp.addEventListener('input', () => { state.dce.vp = parseFloat(els.dceVp.value); state.activeStep = null; refreshSuite(); });
    if (els.dceSnr) els.dceSnr.addEventListener('input', () => { state.dce.snr = parseInt(els.dceSnr.value, 10); state.activeStep = null; refreshSuite(); });

    // Anomalous Control Listeners
    if (els.anomModel) els.anomModel.addEventListener('change', () => { state.anomalous.model = els.anomModel.value; state.activeStep = null; refreshSuite(); });
    els.anomSchedBtns.forEach((b) => b.addEventListener('click', () => {
      const sid = b.getAttribute('data-anom-sched');
      state.anomalous.scheduleId = sid;
      if (sid === 'clinical_10b') state.anomalous.bMax = 1000;
      else if (sid === 'extended_16b') state.anomalous.bMax = 3000;
      else if (sid === 'ultrahigh_18b') state.anomalous.bMax = 5000;
      state.activeStep = null;
      refreshSuite();
    }));
    if (els.anomBmax) els.anomBmax.addEventListener('input', () => { state.anomalous.bMax = parseInt(els.anomBmax.value, 10); state.activeStep = null; refreshSuite(); });
    if (els.anomAlpha) els.anomAlpha.addEventListener('input', () => { state.anomalous.alpha = parseFloat(els.anomAlpha.value); state.activeStep = null; refreshSuite(); });
    if (els.anomDdc) els.anomDdc.addEventListener('input', () => { state.anomalous.ddc_e3 = parseFloat(els.anomDdc.value); state.activeStep = null; refreshSuite(); });
    if (els.anomSnr) els.anomSnr.addEventListener('input', () => { state.anomalous.snr = parseInt(els.anomSnr.value, 10); state.activeStep = null; refreshSuite(); });

    // CPMG Control Listeners
    if (els.cpmgMethod) els.cpmgMethod.addEventListener('change', () => { state.cpmg.method = els.cpmgMethod.value; state.activeStep = null; refreshSuite(); });
    els.cpmgTissueBtns.forEach((b) => b.addEventListener('click', () => {
      state.cpmg.tissueMode = b.getAttribute('data-cpmg-tissue');
      if (state.cpmg.tissueMode === 'csf') state.cpmg.trueMwf = 0.0;
      else if (state.cpmg.trueMwf < 0.01) state.cpmg.trueMwf = 0.12;
      state.activeStep = null;
      refreshSuite();
    }));
    if (els.cpmgFlip) els.cpmgFlip.addEventListener('input', () => { state.cpmg.flipDeg = parseInt(els.cpmgFlip.value, 10); state.activeStep = null; refreshSuite(); });
    if (els.cpmgMwf) els.cpmgMwf.addEventListener('input', () => {
      state.cpmg.trueMwf = parseFloat(els.cpmgMwf.value);
      if (state.cpmg.trueMwf > 0) state.cpmg.tissueMode = 'wm';
      state.activeStep = null;
      refreshSuite();
    });
    if (els.cpmgMu) els.cpmgMu.addEventListener('input', () => { state.cpmg.mu = parseFloat(els.cpmgMu.value); state.activeStep = null; refreshSuite(); });
    if (els.cpmgSnr) els.cpmgSnr.addEventListener('input', () => { state.cpmg.snr = parseInt(els.cpmgSnr.value, 10); state.activeStep = null; refreshSuite(); });

    // Spectral CT Control Listeners
    if (els.spectralPair) els.spectralPair.addEventListener('change', () => { state.spectral_ct.pairId = els.spectralPair.value; state.activeStep = null; refreshSuite(); });
    els.spectralCmodeBtns.forEach((b) => b.addEventListener('click', () => { state.spectral_ct.constraintMode = b.getAttribute('data-spectral-cmode'); state.activeStep = null; refreshSuite(); }));
    if (els.spectralFlux) els.spectralFlux.addEventListener('input', () => { state.spectral_ct.log10Flux = parseFloat(els.spectralFlux.value); state.activeStep = null; refreshSuite(); });
    if (els.spectralAw) els.spectralAw.addEventListener('input', () => { state.spectral_ct.aWater = parseFloat(els.spectralAw.value); state.activeStep = null; refreshSuite(); });
    if (els.spectralAi) els.spectralAi.addEventListener('input', () => { state.spectral_ct.aIodineMg = parseFloat(els.spectralAi.value); state.activeStep = null; refreshSuite(); });
    if (els.spectralAca) els.spectralAca.addEventListener('input', () => { state.spectral_ct.aCalcium = parseFloat(els.spectralAca.value); state.activeStep = null; refreshSuite(); });

    // RT Motion Control Listeners
    if (els.rtRegime) els.rtRegime.addEventListener('change', () => { state.rt_motion.regime = els.rtRegime.value; state.activeStep = null; refreshSuite(); });
    els.rtPolicyBtns.forEach((b) => b.addEventListener('click', () => { state.rt_motion.policy = b.getAttribute('data-rt-policy'); state.activeStep = null; refreshSuite(); }));
    if (els.rtDrift) els.rtDrift.addEventListener('input', () => { state.rt_motion.driftMm = parseFloat(els.rtDrift.value); state.activeStep = null; refreshSuite(); });
    if (els.rtAmp) els.rtAmp.addEventListener('input', () => { state.rt_motion.ampMm = parseFloat(els.rtAmp.value); state.activeStep = null; refreshSuite(); });
    if (els.rtGate) els.rtGate.addEventListener('input', () => { state.rt_motion.gateMm = parseFloat(els.rtGate.value); state.activeStep = null; refreshSuite(); });
    if (els.rtMlcw) els.rtMlcw.addEventListener('input', () => { state.rt_motion.mlcWidthMm = parseFloat(els.rtMlcw.value); state.activeStep = null; refreshSuite(); });

    // Shared Suite Coverage & Resample
    els.covBtns.forEach((btn) => btn.addEventListener('click', () => { state.coverage = parseFloat(btn.getAttribute('data-suite-cov')); state.activeStep = null; refreshSuite(); }));
    if (els.resampleBtn) els.resampleBtn.addEventListener('click', () => { state.seed = ((state.seed + 104729) >>> 0) || 20260616; refreshSuite(); });

    // Linked Voxel Hover / Tap across Panel 03 <-> Panel 01/02
    function handleP3Pointer(ev, isClick) {
      if (!p3HitGeometry || !state.lastResult) return;
      const rect = els.cP3.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      if (y < p3HitGeometry.topY || y > p3HitGeometry.bottomY || x < p3HitGeometry.pad.left || x > p3HitGeometry.pad.left + p3HitGeometry.pw) {
        if (!isClick && state.hoveredIdx !== null) {
          state.hoveredIdx = null;
          if (els.tooltip) els.tooltip.hidden = true;
          renderCanvases();
        }
        return;
      }
      let bestIdx = null;
      let bestDist = Infinity;
      for (let i = 0; i < p3HitGeometry.barHits.length; i++) {
        const d = Math.abs(x - p3HitGeometry.barHits[i].x);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = p3HitGeometry.barHits[i].testIndex;
        }
      }
      if (bestIdx !== null && bestDist < 12) {
        state.hoveredIdx = isClick && state.hoveredIdx === bestIdx ? null : bestIdx;
        if (state.hoveredIdx === null) {
          if (els.tooltip) els.tooltip.hidden = true;
          renderCanvases();
          return;
        }
        const tr = state.lastResult.testResults[state.hoveredIdx];
        const cfg = getCatConfig(state.lastResult);
        if (els.tooltip && tr) {
          els.tooltip.innerHTML = [
            `<strong>Voxel #${tr.testIndex}</strong> (${cfg.hatSym} = ${(tr.hat * cfg.scale).toFixed(cfg.decimals)} vs ${(tr.trueVal * cfg.scale).toFixed(cfg.decimals)})`,
            `Naive CI: [${(tr.naiveLo * cfg.scale).toFixed(cfg.decimals)}, ${(tr.naiveHi * cfg.scale).toFixed(cfg.decimals)}] (${tr.naiveHit ? 'HIT' : 'MISS'})`,
            `Conf CI:  [${(tr.confLo * cfg.scale).toFixed(cfg.decimals)}, ${(tr.confHi * cfg.scale).toFixed(cfg.decimals)}] (${tr.confHit ? 'HIT' : 'MISS'})`,
          ].join('<br>');
          els.tooltip.style.left = `${clamp(ev.clientX + 14, 10, window.innerWidth - 260)}px`;
          els.tooltip.style.top = `${clamp(ev.clientY - 12, 10, window.innerHeight - 90)}px`;
          els.tooltip.hidden = false;
        }
        renderCanvases();
      }
    }
    if (els.cP3) {
      els.cP3.addEventListener('mousemove', (ev) => handleP3Pointer(ev, false));
      els.cP3.addEventListener('click', (ev) => handleP3Pointer(ev, true));
      els.cP3.addEventListener('mouseleave', () => {
        if (state.hoveredIdx !== null) {
          state.hoveredIdx = null;
          if (els.tooltip) els.tooltip.hidden = true;
          renderCanvases();
        }
      });
    }

    // Panel PNG & Python Copy
    const exportPanel = (cvs, prefix) => {
      if (!state.lastResult) return;
      const meta = MOD_META[state.activeMod];
      exportCanvasPNG(cvs, `${meta.label} — ${prefix}`, `${meta.subtitle}`, `qmri_${state.activeMod}_${prefix}.png`);
    };
    if (els.btnPng1) els.btnPng1.addEventListener('click', () => exportPanel(els.cP1, 'panel1'));
    if (els.btnPng2) els.btnPng2.addEventListener('click', () => exportPanel(els.cP2, 'panel2'));
    if (els.btnPng3) els.btnPng3.addEventListener('click', () => exportPanel(els.cP3, 'caterpillar'));
    if (els.btnCopyPy) {
      els.btnCopyPy.addEventListener('click', () => {
        if (els.pyCode && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(els.pyCode.textContent).catch(() => {});
        }
        const prev = els.btnCopyPy.textContent;
        els.btnCopyPy.textContent = 'Copied ✓';
        setTimeout(() => { els.btnCopyPy.textContent = prev; }, 1400);
      });
    }

    // Shared Topbar Handlers (active ONLY when activeMod !== 'ivim')
    if (els.btnCopyLink) {
      els.btnCopyLink.addEventListener('click', () => {
        if (state.activeMod === 'ivim') return;
        syncUrlQuery();
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(window.location.href).catch(() => {});
        }
        const prev = els.btnCopyLink.textContent;
        els.btnCopyLink.textContent = 'Copied ✓';
        setTimeout(() => { els.btnCopyLink.textContent = prev; }, 1400);
      });
    }

    if (els.btnExportCsv) {
      els.btnExportCsv.addEventListener('click', () => {
        if (state.activeMod === 'ivim' || !state.lastResult) return;
        const res = state.lastResult;
        const rows = ['test_voxel,true_val,estimate,naive_lo,naive_hi,naive_hit,conf_lo,conf_hi,conf_hit'];
        for (let i = 0; i < res.testResults.length; i++) {
          const t = res.testResults[i];
          rows.push([t.testIndex, t.trueVal.toFixed(4), t.hat.toFixed(4), t.naiveLo.toFixed(4), t.naiveHi.toFixed(4), t.naiveHit ? 1 : 0, t.confLo.toFixed(4), t.confHi.toFixed(4), t.confHit ? 1 : 0].join(','));
        }
        triggerDownload(new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' }), `qmri_${res.modality}_cohort.csv`);
      });
    }

    if (els.btnExportJson) {
      els.btnExportJson.addEventListener('click', () => {
        if (state.activeMod === 'ivim' || !state.lastResult) return;
        triggerDownload(new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ...state.lastResult }, null, 2)], { type: 'application/json' }), `qmri_${state.activeMod}_cohort.json`);
      });
    }

    function openSuiteMethods() {
      if (state.activeMod === 'ivim') return;
      if (els.methodsText) els.methodsText.textContent = buildSuiteMethodsText(state.activeMod, state, state.lastResult);
      if (els.methodsCopyTip) els.methodsCopyTip.textContent = '';
      if (els.methodsDialog && typeof els.methodsDialog.showModal === 'function' && !els.methodsDialog.open) {
        els.methodsDialog.showModal();
      }
    }
    if (els.btnMethodsText) els.btnMethodsText.addEventListener('click', openSuiteMethods);
    if (els.btnFooterMethods) els.btnFooterMethods.addEventListener('click', openSuiteMethods);

    function populateSuiteQA() {
      if (state.activeMod === 'ivim') return;
      const res = state.lastResult;
      const modInfo = MOD_META[state.activeMod];
      const permalink = `https://demo.averynik.org/?${buildSearchParams().toString()}`;
      const qrSvg = QRGen && QRGen.toSVGString ? QRGen.toSVGString(permalink, { sizePx: 112, quietZone: 3, fg: '#121b2d', bg: '#ffffff' }) : '';
      let snapSrc = '';
      try {
        if (els.cP1 && els.cP1.width > 0) snapSrc = els.cP1.toDataURL('image/png');
      } catch (_) {}
      const rows = els.kpis.slice(0, 5).map((k) => `<tr><td>${escapeHtml(k.label.textContent)}</td><td>${escapeHtml(k.val.textContent)}</td><td>${escapeHtml(k.sub.textContent)}</td></tr>`).join('');
      const html = `
        <div class="qa-sheet-card">
          <div class="qa-sheet-head">
            <div>
              <div class="qa-sheet-kicker">Medical Physics UQ Explorer v8 · Protocol Quality Assurance</div>
              <h2 class="qa-sheet-title">${escapeHtml(modInfo.label)} Protocol QA Summary</h2>
            </div>
            <div class="qa-sheet-meta">
              <div>Target Coverage: ${(state.coverage * 100).toFixed(0)}% · Cohort N = 120</div>
              <div>Seed: #${state.seed} · Runtime: ${res ? res.elapsedMs.toFixed(0) : '—'} ms</div>
            </div>
          </div>
          <table class="qa-sheet-table">
            <thead><tr><th>Diagnostic Metric</th><th>Observed Value</th><th>Protocol Context</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
          ${snapSrc ? `<div class="qa-sheet-snapshot"><img src="${snapSrc}" alt="Active modality diagnostic snapshot" /></div>` : ''}
          <div class="qa-sheet-footer">
            <div class="qa-url-block">
              <div class="qa-url-label">Reproducible Deep-Link Permalink</div>
              <div class="qa-url-text">${escapeHtml(permalink)}</div>
            </div>
            <div class="qa-qr-box">${qrSvg}</div>
          </div>
        </div>`;
      if (els.qaDialogPreview) els.qaDialogPreview.innerHTML = html;
      if (els.qaPrintSheet) els.qaPrintSheet.innerHTML = html;
    }

    if (els.btnQaReport) {
      els.btnQaReport.addEventListener('click', () => {
        if (state.activeMod === 'ivim') return;
        populateSuiteQA();
        if (els.qaDialog && typeof els.qaDialog.showModal === 'function' && !els.qaDialog.open) els.qaDialog.showModal();
      });
    }
    if (els.btnPrintQa) {
      els.btnPrintQa.addEventListener('click', () => {
        if (state.activeMod === 'ivim') return;
        populateSuiteQA();
        window.print();
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeprint', () => {
        if (state.activeMod !== 'ivim') populateSuiteQA();
      });
      window.addEventListener('qmri:themechange', () => {
        if (state.activeMod !== 'ivim') renderCanvases();
      });
      window.addEventListener('resize', () => {
        if (state.activeMod !== 'ivim') requestAnimationFrame(renderCanvases);
      });
    }

    initWorker();
    syncControls();
    if (state.activeMod !== 'ivim') {
      dispatch(state.activeMod, buildPayload());
    }

    const suiteApi = {
      getState: () => state,
      switchModality,
      refreshSuite,
    };
    if (typeof window !== 'undefined') {
      window.__QMRI_SUITE_API__ = suiteApi;
    }
    return suiteApi;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initQMRISuite);
    } else {
      initQMRISuite();
    }
  }

  return {
    MOD_META,
    initQMRISuite,
    buildSuitePythonSnippet,
    buildSuiteMethodsText,
  };
});
