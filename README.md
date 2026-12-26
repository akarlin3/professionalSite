# Avery Karlin — Academic Research Portfolio

Focused academic portfolio designed for prospective PhD advisors and research collaborators in **Medical Physics**, **Quantitative MRI**, **Biomedical Engineering**, and **Scientific Computing**.

## Overview

- **Research Focus:** Quantitative diffusion and perfusion MRI (`IVIM`, multi-echo `T2-IVIM`, anomalous diffusion, `DCE-MRI`), MR-Linac biologically adaptive radiotherapy, nonlinear inverse-problem identifiability, and distribution-free conformal uncertainty quantification.
- **Navigation Sections (`index.html`):**
  - `§ About` — Academic biography, degrees, research focus, and core links.
  - `I Research & Publications`: Research pillars, peer-reviewed publications (including *Sextant* published Dec 2026 in *NMR in Biomedicine*, DOI `10.1002/nbm.70467`), active manuscripts (*Gauge* R2 finalized `#MRM-26-27626`, *Compass*, *Levy*, *Tracer*, *Limbo*, *Procrustes*, *pancData3*, *Quorum*, *Threshold*), and AAPM 2027 abstracts (*Gauge*, *Fluence*).
  - `II Software` — Open-source quantitative MRI & radiotherapy toolkits (`sextantIVIM`, `conformalIVIM`, `IVIMBench`, `Compass`, `pancData3`), the live interactive **IVIM UQ Explorer** (`https://demo.averynik.org`), inverse-problem/verification libraries (`weakSINDY`, `limboAudit`), interactive quickstart snippets, and an in-browser SHA-256 `AuditReport` verifier.
  - `III CV` — Education, research & teaching appointments, technical skills, graduate coursework, and print-to-PDF CV export.
  - `IV Contact` — Academic email (`ak5232@columbia.edu`), ORCID (`0000-0003-3848-6782`), GitHub, LinkedIn, and reproducibility archive links.

## Local Development & Verification

```bash
npm run build        # Sync canonical assets (index.html, favicon.svg, llms.txt) into public/
npm run build:check  # Verify public/ matches root with zero stale files
npm run lint         # Validate HTML, metadata, JS syntax, internal links, and portfolio hygiene
npm test             # Run Node test suite (tabs, content invariants, SHA-256 audit ledger, worker)
npm start            # Serve public/ locally via superstatic (requires npm install)
```

## Deployment

- **Cloudflare Workers:** Configured via `wrangler.jsonc` and `worker.js` serving static assets from `./public` with strict CSP and security headers.
- **Firebase Hosting / App Hosting:** Configured via `firebase.json` and `apphosting.yaml` serving `./public`.
- **GitHub Pages:** Root `index.html`, `favicon.svg`, and `llms.txt` can be served directly or deployed from `./public`.

## Pre-Push Customization Notes

- **Google Scholar URL:** Add your Google Scholar profile link in `index.html` (`Contact` panel and masthead/bio links once available).
- **Canonical URL:** Update `<link rel="canonical">` and OpenGraph URL tags in `index.html` if deploying to a custom domain.
- **Static CV PDF (optional):** The `CV` panel includes a print-optimized `@media print` stylesheet and **Print / Save CV as PDF** button; if you also want a pre-compiled `cv.pdf` download, place `cv.pdf` in the repository root and register it in `scripts/build.js`.
