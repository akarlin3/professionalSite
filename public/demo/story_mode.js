/* ============================================================================
 * Medical Physics UQ Explorer v8 — 60-Second Guided "Story Mode" Walkthrough
 * - 5-step interactive narrative auto-driving real UI controls & modality tabs
 * - Supports ?tour=1 query param, topbar button, and dismissible first-visit pill
 * - Full state snapshot/restore if exited early (Esc / Skip / Exit)
 * ============================================================================ */
(function (root) {
  'use strict';

  const SEEN_KEY = 'medphys_uq_tour_seen_v8';
  const INITIAL_TOUR_REQUESTED =
    typeof window !== 'undefined' &&
    window.location &&
    new URLSearchParams(window.location.search).get('tour') === '1';

  const STEPS = [
    {
      kicker: 'Step 1 / 5 · The Hidden Railing Wall',
      title: 'Bound-Railing Breaks Naive Uncertainty Intervals',
      body:
        'Here on a sparse clinical b-schedule (SNR = 30, true D* = 65 x 10^-3 mm^2/s), bounded NLLS pins unstable fits against solver walls. Naive Fisher-CRLB intervals under-cover, while the Observable-Signal Classifier routes high-D* voxels from raw low-b decay before fitting.',
      selector: '#canvas-hist',
      fallbackSelector: '#tabpanel-cohort',
      apply() {
        const suite = root.__QMRI_SUITE_API__;
        const demo = root.__IVIM_DEMO_API__;
        if (suite) suite.switchModality('ivim');
        if (demo) {
          demo.applyTourPatch({
            activeTab: 'cohort',
            scheduleId: 'clinical_sparse_6b',
            tissuePreset: 'custom',
            snr: 30,
            D_e3: 1.1,
            Ds_e3: 65,
            f: 0.2,
            estimator: 'nlls',
            shift: 'none',
            reality: 'biexp',
            conformalMode: 'constant',
            revDiagOpen: true,
            routeMode: 'observable',
            rescan: false,
            abstentionOn: false,
          });
        }
      },
    },
    {
      kicker: 'Step 2 / 5 · Spatial & Clinical Impact',
      title: 'Abdominal Perfusion Maps & Conformal Abstention Gate',
      body:
        'Switching to the 2D Phantom Map shows how boundary-railed pixels inject speckle bias across anatomical ROIs. Enabling the Conformal Abstention Gate and Decision Curve Analysis (DCA) flags uncertain voxels instead of mis-stratifying patients.',
      selector: '#dca-panel',
      fallbackSelector: '#canvas-pm-fit',
      apply() {
        const suite = root.__QMRI_SUITE_API__;
        const demo = root.__IVIM_DEMO_API__;
        if (suite) suite.switchModality('ivim');
        if (demo) {
          demo.applyTourPatch({
            activeTab: 'phantom',
            abstentionOn: true,
            abstentionCutoff: 55,
          });
        }
      },
    },
    {
      kicker: 'Step 3 / 5 · Physics & Acquisition Rescue',
      title: '2D Multi-Echo (b, TE) Relaxes the Identifiability Wall',
      body:
        'Acquiring diffusion across multiple echo times separates longer-T2 microvascular blood (150 ms) from shorter-T2 parenchyma (45 ms). Fisher-CRLB sharpens, boundary-railing drops sharply, and split-conformal intervals tighten while preserving coverage.',
      selector: '#kpi-card-crlb',
      fallbackSelector: '#canvas-cat',
      apply() {
        const suite = root.__QMRI_SUITE_API__;
        const demo = root.__IVIM_DEMO_API__;
        if (suite) suite.switchModality('ivim');
        if (demo) {
          demo.applyTourPatch({
            activeTab: 'cohort',
            scheduleId: 'multi_echo_2d',
            abstentionOn: false,
            revDiagOpen: false,
          });
        }
      },
    },
    {
      kicker: 'Step 4 / 5 · Deployment Shift Guard',
      title: 'Two-Family Batch Shift Monitor Catches Unlabeled Drift',
      body:
        'When a scanner experiences an unlabeled SNR drop or protocol shift, Feature Hotelling T^2 and Residual KS diagnostics trigger ALERT before silent undercoverage—and Importance-Weighted Conformal adapts intervals automatically.',
      selector: '#shift-power-panel',
      fallbackSelector: '#kpi-card-shift',
      apply() {
        const suite = root.__QMRI_SUITE_API__;
        const demo = root.__IVIM_DEMO_API__;
        if (suite) suite.switchModality('ivim');
        if (demo) {
          demo.applyTourPatch({
            activeTab: 'cohort',
            scheduleId: 'osipi_10b',
            Ds_e3: 45,
            shift: 'snr_drop',
            conformalMode: 'iw',
            nTestBatch: 120,
          });
        }
      },
    },
    {
      kicker: 'Step 5 / 5 · Beyond IVIM: 6 Modalities & Tools',
      title: 'Cross-Modality UQ, WebGPU DICOM Auditing & Live Python',
      body:
        'Explore the same identifiability-and-conformal failure modes across DCE-MRI Perfusion, Anomalous Diffusion, CPMG T2 / EPG, Spectral CT, and RT Motion in the top switcher—plus WebGPU NIfTI/DICOM auditing (Tab 4) and the client-side NumPy sandbox (Tab 6).',
      selector: '.modality-bar',
      fallbackSelector: '#ivim-explorer-app',
      apply() {
        const suite = root.__QMRI_SUITE_API__;
        const demo = root.__IVIM_DEMO_API__;
        if (suite) suite.switchModality('ivim');
        if (demo) {
          demo.applyTourPatch({
            activeTab: 'cohort',
            shift: 'none',
            conformalMode: 'constant',
          });
        }
      },
    },
  ];

  function createOverlayDOM() {
    const ring = document.createElement('div');
    ring.id = 'story-highlight-ring';
    ring.className = 'story-highlight-ring';
    ring.hidden = true;

    const card = document.createElement('section');
    card.id = 'story-card';
    card.className = 'story-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'false');
    card.setAttribute('aria-labelledby', 'story-card-title');
    card.hidden = true;
    card.innerHTML = [
      '<div class="story-card-top">',
      '  <span class="story-step-pill" id="story-step-pill">Step 1 / 5</span>',
      '  <div class="story-progress-dots" id="story-progress-dots" aria-hidden="true"></div>',
      '</div>',
      '<h2 class="story-card-title" id="story-card-title"></h2>',
      '<p class="story-card-body" id="story-card-body"></p>',
      '<div class="story-card-actions">',
      '  <button type="button" class="story-btn" id="story-btn-skip">Skip / Exit</button>',
      '  <div class="story-nav-btns">',
      '    <button type="button" class="story-btn" id="story-btn-back">← Back</button>',
      '    <button type="button" class="story-btn story-btn-primary" id="story-btn-next">Next →</button>',
      '  </div>',
      '</div>',
      '<div class="story-kbd-hint">Keys: Left/Right arrows to step · Esc to exit &amp; restore</div>',
    ].join('');

    document.body.appendChild(ring);
    document.body.appendChild(card);
    return {
      ring,
      card,
      pill: card.querySelector('#story-step-pill'),
      dots: card.querySelector('#story-progress-dots'),
      title: card.querySelector('#story-card-title'),
      body: card.querySelector('#story-card-body'),
      btnSkip: card.querySelector('#story-btn-skip'),
      btnBack: card.querySelector('#story-btn-back'),
      btnNext: card.querySelector('#story-btn-next'),
    };
  }

  function initStoryMode() {
    const tourBtn = document.getElementById('btn-story-tour');
    const promptPill = document.getElementById('story-first-visit-pill');
    const promptStartBtn = document.getElementById('btn-first-visit-start');
    const promptDismissBtn = document.getElementById('btn-first-visit-dismiss');
    if (!tourBtn) return;

    const ui = createOverlayDOM();
    let active = false;
    let stepIdx = 0;
    let snapshot = null;
    let positionRaf = 0;

    function markSeen() {
      try {
        localStorage.setItem(SEEN_KEY, '1');
      } catch (_) {}
      if (promptPill) promptPill.hidden = true;
    }

    function hasSeen() {
      try {
        return localStorage.getItem(SEEN_KEY) === '1';
      } catch (_) {
        return false;
      }
    }

    function pickTarget(step) {
      let el = step.selector ? document.querySelector(step.selector) : null;
      if (el && !el.hidden) {
        const r = el.getBoundingClientRect();
        if (r.width > 8 && r.height > 8) return el;
      }
      el = step.fallbackSelector ? document.querySelector(step.fallbackSelector) : null;
      if (el && !el.hidden) return el;
      return document.body;
    }

    function updatePosition() {
      if (!active) return;
      const step = STEPS[stepIdx];
      const target = pickTarget(step);
      const rect = target.getBoundingClientRect();
      const pad = 6;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const rTop = Math.max(4, Math.min(vh - 24, rect.top - pad));
      const rLeft = Math.max(4, Math.min(vw - 24, rect.left - pad));
      const rWidth = Math.max(40, Math.min(vw - rLeft - 4, rect.width + pad * 2));
      const rHeight = Math.max(36, Math.min(vh - rTop - 4, rect.height + pad * 2));

      ui.ring.style.top = `${rTop}px`;
      ui.ring.style.left = `${rLeft}px`;
      ui.ring.style.width = `${rWidth}px`;
      ui.ring.style.height = `${rHeight}px`;

      const cardW = Math.min(410, vw - 24);
      const cardRect = ui.card.getBoundingClientRect();
      const cardH = Math.max(185, cardRect.height || 205);

      let cardTop = rTop + rHeight + 14;
      if (cardTop + cardH > vh - 12) {
        cardTop = rTop - cardH - 14;
      }
      if (cardTop < 12) {
        cardTop = Math.max(12, vh - cardH - 14);
      }
      let cardLeft = Math.max(12, Math.min(vw - cardW - 12, rLeft));
      ui.card.style.top = `${Math.round(cardTop)}px`;
      ui.card.style.left = `${Math.round(cardLeft)}px`;
    }

    function schedulePosition() {
      if (positionRaf) cancelAnimationFrame(positionRaf);
      positionRaf = requestAnimationFrame(updatePosition);
    }

    function renderStep(idx, shouldScroll = true) {
      stepIdx = Math.max(0, Math.min(STEPS.length - 1, idx));
      const step = STEPS[stepIdx];
      step.apply();

      ui.pill.textContent = step.kicker;
      ui.title.textContent = step.title;
      ui.body.textContent = step.body;
      ui.btnBack.disabled = stepIdx === 0;
      ui.btnNext.textContent = stepIdx === STEPS.length - 1 ? 'Finish Tour ✓' : 'Next →';
      ui.dots.innerHTML = STEPS.map((_, i) => `<span class="story-dot${i === stepIdx ? ' is-active' : ''}"></span>`).join('');

      ui.ring.hidden = false;
      ui.card.hidden = false;

      setTimeout(() => {
        if (!active) return;
        const target = pickTarget(step);
        if (shouldScroll && target && typeof target.scrollIntoView === 'function') {
          const r = target.getBoundingClientRect();
          if (r.top < 40 || r.bottom > window.innerHeight - 180) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
        updatePosition();
        setTimeout(updatePosition, 260);
      }, 90);
    }

    function stripTourParam() {
      if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;
      const url = new URL(window.location.href);
      if (url.searchParams.has('tour')) {
        url.searchParams.delete('tour');
        const q = url.searchParams.toString();
        window.history.replaceState(null, '', q ? `${url.pathname}?${q}` : url.pathname);
      }
    }

    function stopTour(restoreState) {
      active = false;
      ui.ring.hidden = true;
      ui.card.hidden = true;
      stripTourParam();

      if (restoreState && snapshot) {
        const suite = root.__QMRI_SUITE_API__;
        const demo = root.__IVIM_DEMO_API__;
        if (suite && snapshot.mod && snapshot.mod !== 'ivim') {
          suite.switchModality(snapshot.mod);
        } else {
          if (suite) suite.switchModality('ivim');
          if (demo && snapshot.ivim) demo.restoreStateSnapshot(snapshot.ivim);
        }
        if (typeof window.scrollTo === 'function') {
          window.scrollTo({ top: snapshot.scrollY || 0, behavior: 'auto' });
        }
      }
      snapshot = null;
    }

    function startTour(startStep = 0) {
      markSeen();
      const suite = root.__QMRI_SUITE_API__;
      const demo = root.__IVIM_DEMO_API__;
      if (!active) {
        snapshot = {
          mod: suite ? suite.getState().activeMod : (root.__QMRI_ACTIVE_MOD__ || 'ivim'),
          ivim: demo ? demo.getStateSnapshot() : null,
          scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
        };
      }
      active = true;
      renderStep(startStep, true);
    }

    tourBtn.addEventListener('click', () => startTour(0));
    if (promptStartBtn) promptStartBtn.addEventListener('click', () => startTour(0));
    if (promptDismissBtn) promptDismissBtn.addEventListener('click', markSeen);

    ui.btnSkip.addEventListener('click', () => stopTour(true));
    ui.btnBack.addEventListener('click', () => {
      if (stepIdx > 0) renderStep(stepIdx - 1, true);
    });
    ui.btnNext.addEventListener('click', () => {
      if (stepIdx >= STEPS.length - 1) {
        stopTour(false);
      } else {
        renderStep(stepIdx + 1, true);
      }
    });

    window.addEventListener('resize', schedulePosition);
    window.addEventListener('scroll', schedulePosition, { passive: true });
    document.addEventListener('keydown', (ev) => {
      if (!active) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        stopTour(true);
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        if (stepIdx >= STEPS.length - 1) stopTour(false);
        else renderStep(stepIdx + 1, true);
      } else if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        if (stepIdx > 0) renderStep(stepIdx - 1, true);
      }
    });

    const params = typeof window !== 'undefined' && window.location ? new URLSearchParams(window.location.search) : null;
    if (INITIAL_TOUR_REQUESTED || (params && params.get('tour') === '1')) {
      setTimeout(() => startTour(0), 220);
    } else if (promptPill && !hasSeen()) {
      promptPill.hidden = false;
    }

    root.__STORY_MODE_API__ = { startTour, stopTour, isActive: () => active, getStep: () => stepIdx };
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initStoryMode);
    } else {
      initStoryMode();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
