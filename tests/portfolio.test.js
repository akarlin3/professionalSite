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

test('7-package AuditReport baseline ledger matches SHA-256 checksums and master lock', () => {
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

  assert.equal(reports.length, 7);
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
