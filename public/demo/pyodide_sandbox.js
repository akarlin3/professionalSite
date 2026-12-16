/* ============================================================================
 * Medical Physics UQ Explorer v8 — Lazy-Loaded In-Browser Python (Pyodide) Sandbox
 * - ZERO upfront CDN fetches on initial page load; loads v0.27.2 strictly on demand
 * - Injects pure-NumPy `ivim_sandbox` bridge synced to live UI state + canvas plot()
 * - Includes 3 reproducible starter experiments & optional micropip PyPI installer
 * ============================================================================ */
(function (root) {
  'use strict';

  const PYODIDE_BASE = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/';
  const PYODIDE_SCRIPT_URL = `${PYODIDE_BASE}pyodide.js`;

  const STARTER_SCRIPTS = {
    custom_conformal: {
      label: 'Custom Estimator + Split-Conformal Wrapper',
      code: [
        'import numpy as np',
        'import ivim_sandbox as isb',
        '',
        'isb.clear_plot()',
        '',
        'st = isb.STATE',
        'b = np.array(st["b_values"], dtype=float)',
        'tp = st["true_params"]',
        'snr = float(st["snr"])',
        'alpha = float(st["alpha"])',
        '',
        'print(f"Active schedule: {st[\'scheduleLabel\']} ({len(b)} pts) | SNR={snr:.0f} | true D*={tp[\'Dstar_e3\']:.1f} x 1e-3")',
        '',
        '# Custom regularized two-step IVIM estimator wrapped in Split-Conformal UQ',
        'def my_shrunk_estimator(b_vals, y_sig):',
        '    d_hat, ds_hat, f_hat, _ = isb.fit_bounded_ivim(b_vals, y_sig)',
        '    # Mild empirical shrinkage toward physiological center 40e-3 when near walls',
        '    if ds_hat <= 3.1e-3 or ds_hat >= 149.0e-3:',
        '        ds_hat = 0.75 * ds_hat + 0.25 * 40.0e-3',
        '    return ds_hat',
        '',
        'n_cal, n_test = 60, 60',
        'D_t, Ds_t, f_t = tp["D_e3"] * 1e-3, tp["Dstar_e3"] * 1e-3, tp["f"]',
        'cal_y = isb.simulate_rician_ivim(b, D=D_t, Dstar=Ds_t, f=f_t, snr=snr, n=n_cal, seed=101)',
        'test_y = isb.simulate_rician_ivim(b, D=D_t, Dstar=Ds_t, f=f_t, snr=snr, n=n_test, seed=202)',
        '',
        'cal_hat = np.array([my_shrunk_estimator(b, y) for y in cal_y])',
        'test_hat = np.array([my_shrunk_estimator(b, y) for y in test_y])',
        'lo, hi, q_hat = isb.split_conformal_intervals(cal_hat, np.full(n_cal, Ds_t), test_hat, alpha=alpha)',
        '',
        'cov = np.mean((Ds_t >= lo) & (Ds_t <= hi)) * 100.0',
        'print(f"Target {(1-alpha)*100:.0f}% | Split q_hat = +/-{q_hat*1e3:.1f} x1e-3 | Test Coverage = {cov:.1f}% | Mean Width = {np.mean(hi-lo)*1e3:.1f}")',
        '',
        'order = np.argsort(test_hat)',
        'idx = np.arange(1, n_test + 1)',
        'isb.plot(idx, test_hat[order] * 1e3, label="Custom Est D*", color="#e6c55a", xlabel="Sorted Test Voxel", ylabel="D* (x1e-3 mm^2/s)", title="Split-Conformal Intervals Around Custom Estimator")',
        'isb.plot(idx, hi[order] * 1e3, label="Conformal Upper", color="#2dd4bf", dashed=True)',
        'isb.plot(idx, lo[order] * 1e3, label="Conformal Lower", color="#2dd4bf", dashed=True)',
        'isb.plot(idx, np.full(n_test, Ds_t * 1e3), label="True D*", color="#fb7185", dashed=True)',
      ].join('\n'),
    },
    continuous_sweep: {
      label: 'Continuous Coverage vs. True D* Sweep',
      code: [
        'import numpy as np',
        'import ivim_sandbox as isb',
        '',
        'isb.clear_plot()',
        'st = isb.STATE',
        'b = np.array(st["b_values"], dtype=float)',
        'snr = float(st["snr"])',
        'alpha = float(st["alpha"])',
        'D_t = st["true_params"]["D_e3"] * 1e-3',
        'f_t = st["true_params"]["f"]',
        'dstar_grid = np.array([10.0, 20.0, 30.0, 45.0, 60.0, 80.0, 100.0])',
        '',
        '# Fit a stratified calibration cohort across the D* continuum',
        'cal_hats, cal_trues = [], []',
        'for i, ds_e3 in enumerate(dstar_grid):',
        '    ys = isb.simulate_rician_ivim(b, D=D_t, Dstar=ds_e3 * 1e-3, f=f_t, snr=snr, n=15, seed=300 + i)',
        '    for y in ys:',
        '        _, ds_h, _, _ = isb.fit_bounded_ivim(b, y)',
        '        cal_hats.append(ds_h)',
        '        cal_trues.append(ds_e3 * 1e-3)',
        'cal_hats, cal_trues = np.array(cal_hats), np.array(cal_trues)',
        '',
        'z_star = 1.64485 if abs(alpha - 0.10) < 0.02 else (1.95996 if alpha < 0.08 else 1.28155)',
        'naive_cov, conf_cov, biases = [], [], []',
        'print("True_D* | Naive_Cov% | Split_Conf% | Bias(x1e-3)")',
        'for i, ds_e3 in enumerate(dstar_grid):',
        '    ds_true = ds_e3 * 1e-3',
        '    ys = isb.simulate_rician_ivim(b, D=D_t, Dstar=ds_true, f=f_t, snr=snr, n=25, seed=700 + i)',
        '    n_ok, c_ok, b_list = [], [], []',
        '    hats = []',
        '    se_list = []',
        '    for y in ys:',
        '        dh, dsh, fh, sig = isb.fit_bounded_ivim(b, y)',
        '        se = isb.compute_crlb(b, dh, dsh, fh, max(sig, 1.0/snr))[1]',
        '        hats.append(dsh)',
        '        se_list.append(min(se, 0.14))',
        '        n_ok.append((dsh - z_star*se <= ds_true) and (ds_true <= dsh + z_star*se))',
        '        b_list.append((dsh - ds_true) * 1e3)',
        '    lo, hi, _ = isb.split_conformal_intervals(cal_hats, cal_trues, np.array(hats), alpha=alpha)',
        '    c_ok = (ds_true >= lo) & (ds_true <= hi)',
        '    nc, cc, mb = np.mean(n_ok)*100.0, np.mean(c_ok)*100.0, np.mean(b_list)',
        '    naive_cov.append(nc); conf_cov.append(cc); biases.append(mb)',
        '    print(f"{ds_e3:7.1f} | {nc:9.1f}% | {cc:10.1f}% | {mb:+10.2f}")',
        '',
        'isb.plot(dstar_grid, conf_cov, label="Split-Conformal %", color="#2dd4bf", xlabel="True D* (x1e-3 mm^2/s)", ylabel="Empirical Coverage %", title="Continuous Conditional Coverage vs. True D*")',
        'isb.plot(dstar_grid, naive_cov, label="Naive CRLB %", color="#fb7185", dashed=True)',
        'isb.plot(dstar_grid, np.full_like(dstar_grid, (1-alpha)*100), label="Target (1-alpha)", color="#e6c55a", dashed=True)',
      ].join('\n'),
    },
    observable_routing: {
      label: 'Observable-Signal High-D* Routing Experiment',
      code: [
        'import numpy as np',
        'import ivim_sandbox as isb',
        '',
        'isb.clear_plot()',
        'st = isb.STATE',
        'b = np.array(st["b_values"], dtype=float)',
        'snr = float(st["snr"])',
        'D_t, f_t = st["true_params"]["D_e3"] * 1e-3, st["true_params"]["f"]',
        'bins = [12.0, 20.0, 30.0, 45.0, 65.0, 85.0, 100.0]',
        '',
        '# Collect observable low-b features without relying on noisy/railed plug-in D*',
        'feats, y_high, plug_high, railed_flag = [], [], [], []',
        'for k, ds_e3 in enumerate(bins):',
        '    ys = isb.simulate_rician_ivim(b, D=D_t, Dstar=ds_e3*1e-3, f=f_t, snr=snr, n=24, seed=900+k)',
        '    for y in ys:',
        '        _, ds_h, _, _ = isb.fit_bounded_ivim(b, y)',
        '        fdict = isb.extract_observable_features(b, y)',
        '        feats.append([fdict["r_early"], fdict["low_b_curvature"], fdict["fast_decay_ratio"]])',
        '        y_high.append(1 if ds_e3 >= 50.0 else 0)',
        '        plug_high.append(1 if ds_h * 1e3 >= 50.0 else 0)',
        '        railed_flag.append((ds_h <= 3.05e-3) or (ds_h >= 149.5e-3))',
        '',
        'X = np.array(feats)',
        'y_h = np.array(y_high)',
        'p_h = np.array(plug_high)',
        'r_fl = np.array(railed_flag)',
        '',
        '# Simple standardized ridge/logistic threshold on fast-decay & curvature features',
        'mu, sd = X.mean(axis=0), np.maximum(X.std(axis=0), 1e-4)',
        'Xn = (X - mu) / sd',
        'w = np.zeros(3); b0 = 0.0',
        'for _ in range(60):',
        '    z = np.clip(Xn @ w + b0, -15, 15)',
        '    pr = 1.0 / (1.0 + np.exp(-z))',
        '    err = pr - y_h',
        '    w -= 0.35 * ((Xn.T @ err) / len(y_h) + 0.05 * w)',
        '    b0 -= 0.35 * err.mean()',
        '',
        'obs_pred = (1.0 / (1.0 + np.exp(-np.clip(Xn @ w + b0, -15, 15))) >= 0.5).astype(int)',
        'plug_acc = np.mean(p_h == y_h) * 100.0',
        'obs_acc = np.mean(obs_pred == y_h) * 100.0',
        'print(f"Total Voxels: {len(y_h)} | Railed: {r_fl.sum()} ({r_fl.mean()*100:.1f}%)")',
        'print(f"Plug-in D*_hat Routing Accuracy  : {plug_acc:.1f}%")',
        'print(f"Observable-Signal Routing Acc   : {obs_acc:.1f}%")',
        'if r_fl.any():',
        '    print(f"Railing-Induced Misroute (Plug) : {np.mean(p_h[r_fl] != y_h[r_fl])*100:.1f}%")',
        '    print(f"Railing-Induced Misroute (Obs)  : {np.mean(obs_pred[r_fl] != y_h[r_fl])*100:.1f}%")',
        '',
        '# Plot per-bin detection rate of High-D* regime',
        'plug_rate, obs_rate = [], []',
        'for k in range(len(bins)):',
        '    sl = slice(k*24, (k+1)*24)',
        '    plug_rate.append(p_h[sl].mean() * 100.0)',
        '    obs_rate.append(obs_pred[sl].mean() * 100.0)',
        'isb.plot(bins, obs_rate, label="Observable P(High-D*) %", color="#2dd4bf", xlabel="True D* (x1e-3 mm^2/s)", ylabel="Predicted High-D* %", title="Regime Classifier vs. Plug-in D*_hat Sensitivity Curve")',
        'isb.plot(bins, plug_rate, label="Plug-in D*_hat >= 50 %", color="#fb7185", dashed=True)',
      ].join('\n'),
    },
  };

  const IVIM_SANDBOX_PY = `
import sys, types, json
import numpy as np

mod = types.ModuleType("ivim_sandbox")
mod.STATE = json.loads(r'''__INITIAL_STATE_JSON__''')

def _norm_b(b_values):
    b = np.asarray(b_values, dtype=float)
    return b

def simulate_rician_ivim(b_values, D=1.1e-3, Dstar=45e-3, f=0.20, snr=30.0, n=120, seed=42):
    b = _norm_b(b_values)
    rng = np.random.default_rng(int(seed))
    clean = f * np.exp(-b * Dstar) + (1.0 - f) * np.exp(-b * D)
    sigma = 1.0 / float(snr)
    n1 = rng.normal(0.0, sigma, size=(int(n), len(b)))
    n2 = rng.normal(0.0, sigma, size=(int(n), len(b)))
    return np.hypot(clean[None, :] + n1, n2)

def fit_bounded_ivim(b_values, y_sig):
    b = _norm_b(b_values)
    y = np.maximum(np.asarray(y_sig, dtype=float), 1e-6)
    n = len(b)
    min_i = int(np.argmin(b))
    s0 = max(float(y[min_i]), 1e-6)
    yn = y / s0

    hi_mask = b >= 200.0
    if np.sum(hi_mask) < 2:
        hi_mask = np.arange(n) >= (n // 2)
    bh = b[hi_mask]
    yh = np.log(np.maximum(yn[hi_mask], 1e-5))
    wh = np.maximum(yn[hi_mask] ** 2, 1e-6)
    mb = np.average(bh, weights=wh)
    my = np.average(yh, weights=wh)
    sbb = np.sum(wh * (bh - mb) ** 2)
    if sbb > 1e-8:
        slope = np.sum(wh * (bh - mb) * (yh - my)) / sbb
        d_e3 = float(np.clip(-slope * 1e3, 0.1, 4.0))
        intercept = my - slope * mb
        f_est = float(np.clip(1.0 - np.exp(intercept), 0.0, 0.70))
    else:
        d_e3, f_est = 1.1, 0.20

    def rss_e3(d3, ds3, fv):
        pred = fv * np.exp(-b * (ds3 * 1e-3)) + (1.0 - fv) * np.exp(-b * (d3 * 1e-3))
        diff = pred - yn
        return float(np.dot(diff, diff))

    ds_e3 = 35.0
    best_cost = rss_e3(d_e3, ds_e3, f_est)
    for cand in (8.0, 22.0, 48.0, 100.0):
        c = rss_e3(d_e3, cand, f_est)
        if c < best_cost:
            best_cost, ds_e3 = c, cand

    lam = 1e-3
    bs = b * 1e-3
    for _ in range(24):
        ed = np.exp(-bs * d_e3)
        eds = np.exp(-bs * ds_e3)
        pred = f_est * eds + (1.0 - f_est) * ed
        r = pred - yn
        J = np.column_stack([
            -(1.0 - f_est) * bs * ed,
            -f_est * bs * eds,
            eds - ed,
        ])
        H = J.T @ J + np.diag([max(lam * np.sum(J[:, 0]**2), 1e-6),
                               max(lam * np.sum(J[:, 1]**2), 1e-6),
                               max(lam * np.sum(J[:, 2]**2), 1e-6)])
        g = J.T @ r
        try:
            step = np.linalg.solve(H, -g)
        except np.linalg.LinAlgError:
            lam *= 4.0
            continue
        cd = float(np.clip(d_e3 + step[0], 0.1, 4.0))
        cds = float(np.clip(ds_e3 + step[1], 3.0, 150.0))
        cf = float(np.clip(f_est + step[2], 0.0, 0.70))
        cc = rss_e3(cd, cds, cf)
        if cc < best_cost:
            d_e3, ds_e3, f_est, best_cost = cd, cds, cf, cc
            lam = max(lam * 0.35, 1e-6)
            if abs(step[0]) + 0.05 * abs(step[1]) + abs(step[2]) < 1e-5:
                break
        else:
            lam = min(lam * 4.0, 1e6)

    sig_hat = float(np.sqrt(best_cost / max(n - 3, 1)))
    return d_e3 * 1e-3, ds_e3 * 1e-3, f_est, sig_hat

def compute_crlb(b_values, D, Dstar, f, sigma):
    b = _norm_b(b_values)
    ed = np.exp(-b * D)
    eds = np.exp(-b * Dstar)
    J = np.column_stack([-(1.0 - f) * b * ed, -f * b * eds, eds - ed])
    I = (J.T @ J) / max(float(sigma) ** 2, 1e-12) + 1e-10 * np.eye(3)
    try:
        cov = np.linalg.inv(I)
        return np.sqrt(np.maximum(np.diag(cov), 0.0))
    except np.linalg.LinAlgError:
        return np.array([np.inf, np.inf, np.inf])

def split_conformal_intervals(cal_preds, cal_true, test_preds, alpha=0.10):
    res = np.abs(np.asarray(cal_preds, dtype=float) - np.asarray(cal_true, dtype=float))
    n = len(res)
    rank = min(n - 1, max(0, int(np.ceil((n + 1) * (1.0 - float(alpha)))) - 1))
    q_hat = float(np.sort(res)[rank]) if n > 0 else 0.0
    tp = np.asarray(test_preds, dtype=float)
    lo = np.maximum(3.0e-3, tp - q_hat)
    hi = np.minimum(150.0e-3, tp + q_hat)
    return lo, hi, q_hat

def extract_observable_features(b_values, y_sig):
    b = _norm_b(b_values)
    y = np.maximum(np.asarray(y_sig, dtype=float), 1e-5)
    min_b = np.min(b)
    s0 = float(np.mean(y[np.abs(b - min_b) <= 1e-6]))
    early_mask = (b >= 5.0) & (b <= 35.0)
    if np.any(early_mask):
        s_early = float(np.mean(y[early_mask]))
        b_early = float(np.mean(b[early_mask]))
    else:
        pos = b > 0
        idx = int(np.argmin(b[pos])) if np.any(pos) else 0
        s_early = float(y[pos][idx]) if np.any(pos) else s0
        b_early = float(b[pos][idx]) if np.any(pos) else 10.0

    mid_mask = (b >= 50.0) & (b <= 125.0)
    s_mid = float(np.mean(y[mid_mask])) if np.any(mid_mask) else s_early
    b_mid = float(np.mean(b[mid_mask])) if np.any(mid_mask) else max(b_early * 2.2, 60.0)

    hi_mask = b >= 200.0
    slope_t = 1.1e-3
    inter_t = np.log(max(0.8 * s0, 1e-4))
    if np.sum(hi_mask) >= 2:
        bh = b[hi_mask]
        yh = np.log(y[hi_mask])
        mb, my = np.mean(bh), np.mean(yh)
        sbb = np.sum((bh - mb) ** 2)
        if sbb > 1e-6:
            slope_t = float(np.clip(-np.sum((bh - mb) * (yh - my)) / sbb, 0.1e-3, 4.0e-3))
        inter_t = min(np.log(s0 * 0.99), my + slope_t * mb)

    s_slow0 = float(np.clip(np.exp(inter_t), 0.25 * s0, 0.99 * s0))
    p0 = max(s0 - s_slow0, 0.025 * s0)
    low_pos = (b > 0) & (b <= 60.0)
    if np.any(low_pos):
        p_mean = float(np.mean(y[low_pos] - np.exp(inter_t - slope_t * b[low_pos])))
        fast_decay_ratio = float(np.clip(1.0 - p_mean / p0, -0.4, 1.4))
    else:
        fast_decay_ratio = float(np.clip(1.0 - (s_early - np.exp(inter_t - slope_t * b_early)) / p0, -0.4, 1.4))

    r_early = float(np.clip((s0 - s_early) / max(s0, 1e-6), -0.3, 0.9))
    s_e = -np.log(np.clip(s_early / s0, 1e-4, 1.5)) / max(b_early, 1.0)
    s_m = -np.log(np.clip(s_mid / max(s_early, 1e-4), 1e-4, 1.5)) / max(b_mid - b_early, 15.0)
    low_b_curv = float(np.clip((s_e - s_m) * 100.0, -3.0, 6.0))
    return {"r_early": r_early, "low_b_curvature": low_b_curv, "fast_decay_ratio": fast_decay_ratio}

def plot(x, y, label="Series", color=None, dashed=False, xlabel=None, ylabel=None, title=None):
    import js
    xa = np.asarray(x, dtype=float).ravel().tolist()
    ya = np.asarray(y, dtype=float).ravel().tolist()
    js.__IVIM_PY_PLOT_BRIDGE__.addSeries(
        json.dumps(xa), json.dumps(ya), str(label), color or "", bool(dashed),
        xlabel or "", ylabel or "", title or ""
    )

def clear_plot():
    import js
    js.__IVIM_PY_PLOT_BRIDGE__.clear()

async def try_install_pypi(package="conformal-ivim"):
    try:
        import micropip
        await micropip.install(package)
        print(f"Installed {package} from PyPI successfully.")
        return True
    except Exception as exc:
        print(f"[Offline / Pre-PyPI fallback] Could not install '{package}': {exc}")
        return False

mod.simulate_rician_ivim = simulate_rician_ivim
mod.fit_bounded_ivim = fit_bounded_ivim
mod.compute_crlb = compute_crlb
mod.split_conformal_intervals = split_conformal_intervals
mod.extract_observable_features = extract_observable_features
mod.plot = plot
mod.clear_plot = clear_plot
mod.try_install_pypi = try_install_pypi
sys.modules["ivim_sandbox"] = mod
`;

  function initPyodideSandbox() {
    const editorEl = document.getElementById('pyodide-editor');
    const consoleEl = document.getElementById('pyodide-console');
    const plotCanvas = document.getElementById('canvas-pyodide-plot');
    const initBtn = document.getElementById('btn-init-pyodide');
    const runBtn = document.getElementById('btn-py-run');
    const syncBtn = document.getElementById('btn-py-sync');
    const resetBtn = document.getElementById('btn-py-reset');
    const clearBtn = document.getElementById('btn-py-clear');
    const clearPlotBtn = document.getElementById('btn-py-clear-plot');
    const plotPngBtn = document.getElementById('btn-py-plot-png');
    const statusPill = document.getElementById('pyodide-status-pill');
    const statusMsg = document.getElementById('pyodide-status-msg');
    const stateBadge = document.getElementById('py-state-badge');
    const starterBtns = Array.from(document.querySelectorAll('[data-py-starter]'));
    if (!editorEl || !consoleEl) return;

    let currentStarter = 'custom_conformal';
    let pyodide = null;
    let loadPromise = null;
    let plotModel = { series: [], xlabel: 'x', ylabel: 'y', title: '' };

    function renderPlotCanvas() {
      if (!plotCanvas) return;
      const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      const rect = plotCanvas.getBoundingClientRect();
      const w = Math.max(260, Math.round(rect.width || 460));
      const h = Math.max(160, Math.round(rect.height || 205));
      if (plotCanvas.width !== Math.round(w * dpr) || plotCanvas.height !== Math.round(h * dpr)) {
        plotCanvas.width = Math.round(w * dpr);
        plotCanvas.height = Math.round(h * dpr);
      }
      const ctx = plotCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isLight = document.documentElement.dataset.theme === 'light';
      const bg = isLight ? '#ffffff' : '#0d1423';
      const grid = isLight ? 'rgba(18,27,45,0.1)' : 'rgba(148,163,184,0.14)';
      const axis = isLight ? 'rgba(18,27,45,0.35)' : 'rgba(148,163,184,0.38)';
      const ink = isLight ? '#121b2d' : '#f1f5f9';
      const ink3 = isLight ? '#526079' : '#94a3b8';

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      if (!plotModel.series.length) {
        ctx.fillStyle = ink3;
        ctx.font = '11px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('Call ivim_sandbox.plot(x, y, label=...) in Python to render curves here.', w / 2, h / 2);
        return;
      }

      let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
      for (const s of plotModel.series) {
        for (let i = 0; i < Math.min(s.x.length, s.y.length); i++) {
          const xv = s.x[i], yv = s.y[i];
          if (Number.isFinite(xv)) { xMin = Math.min(xMin, xv); xMax = Math.max(xMax, xv); }
          if (Number.isFinite(yv)) { yMin = Math.min(yMin, yv); yMax = Math.max(yMax, yv); }
        }
      }
      if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) return;
      if (Math.abs(xMax - xMin) < 1e-12) { xMin -= 1; xMax += 1; }
      const yPad = Math.max((yMax - yMin) * 0.08, 1e-6);
      yMin -= yPad;
      yMax += yPad;

      const pad = { top: plotModel.title ? 24 : 14, right: 14, bottom: 32, left: 48 };
      const pw = w - pad.left - pad.right;
      const ph = h - pad.top - pad.bottom;
      const xOf = (v) => pad.left + ((v - xMin) / (xMax - xMin)) * pw;
      const yOf = (v) => pad.top + ph * (1 - (v - yMin) / (yMax - yMin));

      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.font = '9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = ink3;
      ctx.textAlign = 'right';
      for (let k = 0; k <= 3; k++) {
        const yv = yMin + ((yMax - yMin) * k) / 3;
        const y = yOf(yv);
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + pw, y); ctx.stroke();
        ctx.fillText(Math.abs(yv) >= 100 ? yv.toFixed(0) : Math.abs(yv) >= 1 ? yv.toFixed(1) : yv.toFixed(3), pad.left - 5, y + 3);
      }
      ctx.textAlign = 'center';
      for (let k = 0; k <= 4; k++) {
        const xv = xMin + ((xMax - xMin) * k) / 4;
        const x = xOf(xv);
        ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + ph); ctx.stroke();
        ctx.fillText(Math.abs(xv) >= 10 ? xv.toFixed(0) : xv.toFixed(1), x, pad.top + ph + 13);
      }

      const defaultColors = ['#e6c55a', '#2dd4bf', '#fb7185', '#a78bfa'];
      plotModel.series.forEach((s, idx) => {
        const col = s.color || defaultColors[idx % defaultColors.length];
        ctx.save();
        if (s.dashed) ctx.setLineDash([4, 3]);
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        const len = Math.min(s.x.length, s.y.length);
        for (let i = 0; i < len; i++) {
          const x = xOf(s.x[i]);
          const y = yOf(s.y[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      });

      if (plotModel.title) {
        ctx.fillStyle = ink;
        ctx.textAlign = 'left';
        ctx.font = '600 10.5px "JetBrains Mono", monospace';
        ctx.fillText(plotModel.title, pad.left + 4, 15);
      }
      // Compact top-right legend
      let lx = pad.left + pw - 4;
      ctx.textAlign = 'right';
      ctx.font = '9.5px "JetBrains Mono", monospace';
      for (let i = plotModel.series.length - 1; i >= 0; i--) {
        const s = plotModel.series[i];
        const col = s.color || defaultColors[i % defaultColors.length];
        ctx.fillStyle = col;
        ctx.fillText(s.label, lx, pad.top + 11);
        lx -= ctx.measureText(s.label).width + 12;
      }

      ctx.strokeStyle = axis;
      ctx.strokeRect(pad.left, pad.top, pw, ph);
      ctx.fillStyle = ink3;
      ctx.textAlign = 'center';
      ctx.fillText(plotModel.xlabel || 'x', pad.left + pw / 2, h - 6);
    }

    root.__IVIM_PY_PLOT_BRIDGE__ = {
      clear: () => {
        plotModel = { series: [], xlabel: 'x', ylabel: 'y', title: '' };
        renderPlotCanvas();
      },
      addSeries: (xJson, yJson, label, color, dashed, xlabel, ylabel, title) => {
        const x = JSON.parse(xJson);
        const y = JSON.parse(yJson);
        plotModel.series.push({ x, y, label, color, dashed });
        if (xlabel) plotModel.xlabel = xlabel;
        if (ylabel) plotModel.ylabel = ylabel;
        if (title) plotModel.title = title;
        renderPlotCanvas();
      },
    };

    function getUiStateSnapshot() {
      const api = root.__IVIM_DEMO_API__;
      if (api && typeof api.getPythonBridgeState === 'function') {
        return api.getPythonBridgeState();
      }
      return {
        scheduleId: 'osipi_10b',
        scheduleLabel: 'OSIPI TF2.4 (Abdominal 10-b)',
        b_values: [0, 10, 20, 30, 50, 80, 100, 200, 400, 800],
        snr: 30,
        coverage: 0.9,
        alpha: 0.1,
        true_params: { D_e3: 1.1, Dstar_e3: 45, f: 0.2 },
      };
    }

    function updateStateBadge() {
      if (!stateBadge) return;
      const st = getUiStateSnapshot();
      stateBadge.textContent = `UI Synced: ${st.scheduleId} · SNR ${st.snr} · D*=${st.true_params.Dstar_e3}`;
    }

    function appendConsole(text) {
      if (!text) return;
      consoleEl.textContent += (consoleEl.textContent.endsWith('\n') ? '' : '\n') + text;
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }

    async function ensurePyodideLoaded() {
      if (pyodide) return pyodide;
      if (loadPromise) return loadPromise;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const msg = 'Browser is currently offline. Connect once to initialize Pyodide (~12 MB WebAssembly from jsDelivr), or keep using the instant built-in Web Worker / WebGPU workbench.';
        if (statusMsg) statusMsg.textContent = msg;
        if (statusPill) statusPill.textContent = 'Runtime: Offline (Unavailable)';
        throw new Error(msg);
      }

      loadPromise = (async () => {
        if (initBtn) {
          initBtn.disabled = true;
          initBtn.textContent = 'Loading Pyodide v0.27.2 + NumPy…';
        }
        if (statusPill) statusPill.textContent = 'Runtime: Downloading WebAssembly…';

        if (typeof root.loadPyodide !== 'function') {
          await new Promise((resolve, reject) => {
            const sc = document.createElement('script');
            sc.src = PYODIDE_SCRIPT_URL;
            sc.async = true;
            sc.onload = resolve;
            sc.onerror = () => reject(new Error('Could not reach jsDelivr Pyodide CDN (offline or network blocked).'));
            document.head.appendChild(sc);
          });
        }

        const py = await root.loadPyodide({ indexURL: PYODIDE_BASE });
        if (statusPill) statusPill.textContent = 'Runtime: Loading NumPy & micropip…';
        await py.loadPackage(['numpy', 'micropip']);

        py.setStdout({ batched: (line) => appendConsole(line) });
        py.setStderr({ batched: (line) => appendConsole(`[stderr] ${line}`) });

        const stJson = JSON.stringify(getUiStateSnapshot()).replace(/'''/g, '\\x27\\x27\\x27');
        await py.runPythonAsync(IVIM_SANDBOX_PY.replace('__INITIAL_STATE_JSON__', stJson));

        pyodide = py;
        if (statusPill) {
          statusPill.textContent = 'Runtime: Pyodide + NumPy Ready';
          statusPill.classList.remove('is-cpu');
          statusPill.classList.add('is-webgpu');
        }
        if (statusMsg) {
          statusMsg.textContent = 'Pyodide v0.27.2 WebAssembly + NumPy active in browser RAM. ivim_sandbox module synced with active UI parameters.';
        }
        if (initBtn) {
          initBtn.textContent = 'Python Runtime Ready ✓';
        }
        updateStateBadge();
        return py;
      })().catch((err) => {
        loadPromise = null;
        const msg = err && err.message ? err.message : String(err);
        if (statusPill) statusPill.textContent = 'Runtime: Offline / Load Failed';
        if (statusMsg) statusMsg.textContent = `Pyodide initialization failed (${msg}). Built-in Web Worker and WebGPU features remain 100% functional offline.`;
        if (initBtn) {
          initBtn.disabled = false;
          initBtn.textContent = 'Retry Initialize Python Runtime';
        }
        appendConsole(`[Runtime Notice] ${msg}`);
        throw err;
      });

      return loadPromise;
    }

    async function syncStateIntoPython() {
      updateStateBadge();
      if (!pyodide) return;
      const stJson = JSON.stringify(getUiStateSnapshot()).replace(/'''/g, '\\x27\\x27\\x27');
      await pyodide.runPythonAsync(`import json, ivim_sandbox\nivim_sandbox.STATE = json.loads(r'''${stJson}''')`);
      appendConsole('[Synced active UI parameters & cohort into ivim_sandbox.STATE]');
    }

    async function runEditorScript() {
      consoleEl.textContent = '';
      try {
        const py = await ensurePyodideLoaded();
        await syncStateIntoPython();
        if (runBtn) {
          runBtn.disabled = true;
          runBtn.textContent = 'Running…';
        }
        await py.runPythonAsync(editorEl.value);
      } catch (err) {
        if (err && err.message) appendConsole(`\n${err.message}`);
      } finally {
        if (runBtn) {
          runBtn.disabled = false;
          runBtn.textContent = '▶ Run Script (Ctrl+Enter)';
        }
      }
    }

    function loadStarter(key) {
      if (!STARTER_SCRIPTS[key]) return;
      currentStarter = key;
      editorEl.value = STARTER_SCRIPTS[key].code;
      starterBtns.forEach((b) => {
        const active = b.getAttribute('data-py-starter') === key;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    // Bind controls (zero network traffic until user clicks Initialize or Run)
    loadStarter('custom_conformal');
    updateStateBadge();
    renderPlotCanvas();

    starterBtns.forEach((btn) => {
      btn.addEventListener('click', () => loadStarter(btn.getAttribute('data-py-starter')));
    });
    if (initBtn) {
      initBtn.addEventListener('click', () => {
        ensurePyodideLoaded().catch(() => {});
      });
    }
    if (runBtn) runBtn.addEventListener('click', runEditorScript);
    if (syncBtn) syncBtn.addEventListener('click', syncStateIntoPython);
    if (resetBtn) resetBtn.addEventListener('click', () => loadStarter(currentStarter));
    if (clearBtn) clearBtn.addEventListener('click', () => { consoleEl.textContent = ''; });
    if (clearPlotBtn) clearPlotBtn.addEventListener('click', () => root.__IVIM_PY_PLOT_BRIDGE__.clear());
    if (plotPngBtn && plotCanvas) {
      plotPngBtn.addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = plotCanvas.toDataURL('image/png');
        a.download = `ivim_python_${currentStarter}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      });
    }

    editorEl.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        runEditorScript();
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        const s = editorEl.selectionStart;
        const e = editorEl.selectionEnd;
        editorEl.value = `${editorEl.value.slice(0, s)}    ${editorEl.value.slice(e)}`;
        editorEl.selectionStart = editorEl.selectionEnd = s + 4;
      }
    });

    root.__PYODIDE_SANDBOX_ON_TAB__ = () => {
      updateStateBadge();
      requestAnimationFrame(renderPlotCanvas);
    };
    root.__PYODIDE_SANDBOX_RESIZE__ = () => {
      requestAnimationFrame(renderPlotCanvas);
    };
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initPyodideSandbox);
    } else {
      initPyodideSandbox();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
