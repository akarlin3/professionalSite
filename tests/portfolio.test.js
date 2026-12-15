'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workerSrc = fs.readFileSync(path.join(ROOT, 'worker.js'), 'utf8');

test('Navigation exposes exactly 5 academic tabs and matching panels', () => {
  const expectedTabs = [
    { id: 'tab-about', target: 'about', label: 'About' },
    { id: 'tab-research', target: 'research', label: 'Research &amp; Publications' },
    { id: 'tab-software', target: 'software', label: 'Software' },
    { id: 'tab-cv', target: 'cv', label: 'CV' },
    { id: 'tab-contact', target: 'contact', label: 'Contact' },
  ];

  const tabMatches = html.match(/<button[^>]+role="tab"[^>]+id="tab-[^"]+"/g) || [];
  assert.equal(tabMatches.length, 5, 'Expected exactly 5 top-level tabs');

  for (const t of expectedTabs) {
    assert.ok(html.includes(`id="${t.id}"`), `Missing tab ${t.id}`);
    assert.ok(html.includes(`data-target="${t.target}"`), `Missing data-target="${t.target}"`);
    assert.ok(html.includes(`id="panel-${t.target}"`), `Missing panel-${t.target}`);
    assert.ok(html.includes(`aria-labelledby="${t.id}"`), `Missing aria-labelledby="${t.id}"`);
    assert.ok(html.includes(`<span class="lbl">${t.label}</span>`), `Missing label ${t.label}`);
  }
});

test('Required academic credentials, publications, software, and links are present', () => {
  const requiredTokens = [
    'Columbia University',
    'M.S. in Medical Physics',
    'University of Colorado Boulder',
    'M.S. in Computer Science',
    'University of Pennsylvania',
    'Memorial Sloan Kettering Cancer Center',
    '10.1002/nbm.70467',
    'NMR in Biomedicine',
    'Sextant',
    'Gauge',
    '#MRM-26-27626',
    'Compass',
    'avery-compass',
    'sextantIVIM',
    'conformalIVIM',
    'weakSINDY',
    'IVIMBench',
    'limboAudit',
    'pancData3',
    '0000-0003-3848-6782',
    'ak5232@columbia.edu',
    'github.com/akarlin3',
    'linkedin.com/in/averykarlin',
  ];

  for (const tok of requiredTokens) {
    assert.ok(html.includes(tok), `Missing required academic content: ${tok}`);
  }
});

test('5-package AuditReport baseline ledger matches SHA-256 checksums and master lock', () => {
  const reportsMatch = html.match(/const BASELINE_REPORTS = (\[[\s\S]*?\n\s{6}\]);/);
  const shasMatch = html.match(/const EXPECTED_SHAS = (\{[\s\S]*?\n\s{6}\});/);
  const lockMatch = html.match(/const EXPECTED_MASTER_LOCK = '([a-f0-9]{64})';/);

  assert.ok(reportsMatch, 'BASELINE_REPORTS not found in index.html');
  assert.ok(shasMatch, 'EXPECTED_SHAS not found in index.html');
  assert.ok(lockMatch, 'EXPECTED_MASTER_LOCK not found in index.html');

  const reports = new Function(`return ${reportsMatch[1]};`)();
  const expectedShas = new Function(`return ${shasMatch[1]};`)();
  const expectedMaster = lockMatch[1];

  function canonicalize(val) {
    if (val === null || typeof val !== 'object') return JSON.stringify(val);
    if (Array.isArray(val)) return '[' + val.map(canonicalize).join(',') + ']';
    return '{' + Object.keys(val).sort().map((k) => JSON.stringify(k) + ':' + canonicalize(val[k])).join(',') + '}';
  }

  function sha256(str) {
    return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
  }

  assert.equal(reports.length, 5);
  const lockEntries = [];
  for (const r of reports) {
    const digest = sha256(canonicalize(r));
    assert.equal(digest, expectedShas[r.package], `SHA-256 mismatch for ${r.package}`);
    lockEntries.push({ package: r.package, version: r.version, report_sha256: digest });
  }

  const masterDigest = sha256(canonicalize({
    schema: 'AuditAttestationLock/v1',
    seed: 42,
    packages: lockEntries,
  }));
  assert.equal(masterDigest, expectedMaster, 'Master audit-lock SHA-256 mismatch');
});

test('Cloudflare worker.js enforces strict CSP without Stripe or commercial routes', () => {
  assert.match(workerSrc, /Content-Security-Policy/);
  assert.match(workerSrc, /X-Content-Type-Options/);
  assert.match(workerSrc, /Referrer-Policy/);
  assert.equal(workerSrc.includes('stripe.com'), false);
  assert.equal(workerSrc.includes('/company'), false);
});

test('build:check and siteAudit pass with zero errors', () => {
  const buildOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.js'), '--check'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.match(buildOut, /build:check passed/);

  const auditOut = execFileSync(process.execPath, [path.join(ROOT, 'scripts/siteAudit.mjs')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.match(auditOut, /siteAudit passed/);
});

test('IVIM UQ Explorer physics, Fisher-CRLB, boundary-railing, and split-conformal engine invariants', () => {
  const explorer = require(path.join(ROOT, 'demo/ivim_explorer.js'));

  // 1. Determinism under Mulberry32 seed
  const runA = explorer.runCohortExperiment({ ...explorer.SCENARIOS.healthy_liver, seed: 20260613 });
  const runB = explorer.runCohortExperiment({ ...explorer.SCENARIOS.healthy_liver, seed: 20260613 });
  assert.deepEqual(runA.cohortFitsDs, runB.cohortFitsDs, 'Monte Carlo cohort must be deterministic');
  assert.ok(runA.elapsedMs < 100, `Expected <100ms cohort runtime, got ${runA.elapsedMs.toFixed(1)}ms`);

  // 2. High-D* single-echo collapse vs. Split-Conformal finite-sample rescue
  const wall = explorer.runCohortExperiment({ ...explorer.SCENARIOS.high_dstar_wall, seed: 20260613 });
  assert.ok(wall.metrics.railingPct > 20, 'High-D* sparse schedule should trigger substantial boundary railing');
  assert.ok(wall.metrics.crlbTercileRatio > 1.5, 'High-D* sparse CRLB(D*) should exceed physiological tercile width');
  assert.ok(
    wall.metrics.conformalCoveragePct > wall.metrics.naiveCoveragePct,
    'Split-conformal coverage must outperform collapsing naive local-linear CRLB coverage'
  );
  assert.ok(wall.metrics.conformalCoveragePct >= 85.0, 'Split-conformal 90% intervals should hold nominal finite-sample coverage');

  // 3. 2D Multi-Echo (b, TE) identifiability rescue
  const rescue = explorer.runCohortExperiment({ ...explorer.SCENARIOS.multi_echo_rescue, seed: 20260613 });
  assert.ok(rescue.metrics.railingPct < wall.metrics.railingPct, '2D multi-echo must reduce boundary railing');
  assert.ok(rescue.metrics.crlbDs_e3 < wall.metrics.crlbDs_e3 * 0.35, '2D multi-echo must sharply contract CRLB(D*)');
  assert.ok(
    rescue.metrics.meanConformalWidth_e3 < wall.metrics.meanConformalWidth_e3,
    '2D multi-echo must tighten split-conformal prediction interval width'
  );

  // 4. Live IVIM UQ Explorer links (https://demo.averynik.org) open safely in a new tab
  const demoAnchors = html.match(/<a\b[^>]*href="https:\/\/demo\.averynik\.org"[^>]*>/g) || [];
  assert.ok(demoAnchors.length >= 7, `Expected >= 7 live demo.averynik.org links, found ${demoAnchors.length}`);
  for (const tag of demoAnchors) {
    assert.match(tag, /\btarget="_blank"/, `Missing target="_blank" on ${tag}`);
    assert.match(tag, /\brel="noopener noreferrer"/, `Missing rel="noopener noreferrer" on ${tag}`);
  }

  // 5. Proteus and Anneal are completely removed from index.html and llms.txt
  const llmsTxt = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8');
  for (const removed of ['proteus', 'chimeraanneal', 'chimera-anneal', 'anneal']) {
    assert.equal(html.toLowerCase().includes(removed), false, `index.html must not contain "${removed}"`);
    assert.equal(llmsTxt.toLowerCase().includes(removed), false, `llms.txt must not contain "${removed}"`);
  }
});

test('Cloudflare worker.js supports domain-agnostic demo.* subdomain rewrites and /demo redirect', async () => {
  const { pathToFileURL } = require('node:url');
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'worker.js')).href);
  const worker = workerMod.default;

  const fetchedPaths = [];
  const mockEnv = {
    ASSETS: {
      async fetch(req) {
        const u = new URL(req.url);
        fetchedPaths.push(u.pathname);
        return new Response('<!doctype html><title>Demo</title>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
  };

  // Subdomain root rewrites to /demo/
  const subRes = await worker.fetch(new Request('https://demo.example.edu/'), mockEnv);
  assert.equal(subRes.status, 200);
  assert.equal(fetchedPaths.at(-1), '/demo/');
  assert.ok(subRes.headers.get('Content-Security-Policy')?.includes("default-src 'self'"));

  // Subdomain relative asset rewrites to /demo/ivim_explorer.js
  await worker.fetch(new Request('https://demo.example.edu/ivim_explorer.js'), mockEnv);
  assert.equal(fetchedPaths.at(-1), '/demo/ivim_explorer.js');

  // Explicit demo.averynik.org subdomain routing checks
  const demoRootRes = await worker.fetch(new Request('https://demo.averynik.org/'), mockEnv);
  assert.equal(demoRootRes.status, 200);
  assert.equal(fetchedPaths.at(-1), '/demo/');
  assert.ok(demoRootRes.headers.get('Content-Security-Policy')?.includes("default-src 'self'"));

  const demoCssRes = await worker.fetch(new Request('https://demo.averynik.org/styles.css'), mockEnv);
  assert.equal(demoCssRes.status, 200);
  assert.equal(fetchedPaths.at(-1), '/demo/styles.css');

  const demoJsRes = await worker.fetch(new Request('https://demo.averynik.org/ivim_explorer.js'), mockEnv);
  assert.equal(demoJsRes.status, 200);
  assert.equal(fetchedPaths.at(-1), '/demo/ivim_explorer.js');

  const demoFavRes = await worker.fetch(new Request('https://demo.averynik.org/favicon.svg'), mockEnv);
  assert.equal(demoFavRes.status, 200);
  assert.equal(fetchedPaths.at(-1), '/favicon.svg');

  const demoLlmsRes = await worker.fetch(new Request('https://demo.averynik.org/llms.txt'), mockEnv);
  assert.equal(demoLlmsRes.status, 200);
  assert.equal(fetchedPaths.at(-1), '/llms.txt');

  // Main portfolio host remains unaffected (zero regression)
  const mainRootRes = await worker.fetch(new Request('https://averynik.org/'), mockEnv);
  assert.equal(mainRootRes.status, 200);
  assert.equal(fetchedPaths.at(-1), '/');

  const mainSlashRes = await worker.fetch(new Request('https://averynik.org/demo'), mockEnv);
  assert.equal(mainSlashRes.status, 301);
  assert.equal(mainSlashRes.headers.get('location'), 'https://averynik.org/demo/');

  // Main host /demo without slash redirects to /demo/
  const slashRes = await worker.fetch(new Request('https://example.edu/demo'), mockEnv);
  assert.equal(slashRes.status, 301);
  assert.equal(slashRes.headers.get('location'), 'https://example.edu/demo/');
});
