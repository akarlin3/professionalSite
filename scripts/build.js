#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const CANONICAL_FILES = [
  'index.html',
  'favicon.svg',
  'llms.txt',
  'demo/index.html',
  'demo/styles.css',
  'demo/nifti_parser.js',
  'demo/qr_svg.js',
  'demo/ivim_worker.js',
  'demo/qmri_worker.js',
  'demo/webgpu_ivim.js',
  'demo/ivim_explorer.js',
  'demo/qmri_suite.js',
  'demo/story_mode.js',
  'demo/pyodide_sandbox.js',
  'demo/icon.svg',
  'demo/manifest.json',
  'demo/sw.js',
];
const CHECK = process.argv.includes('--check');

function listFilesRecursive(dir, base = '') {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? path.posix.join(base, entry.name) : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(abs, rel));
    } else {
      results.push(rel);
    }
  }
  return results.sort();
}

function main() {
  if (CHECK) {
    const errors = [];
    for (const rel of CANONICAL_FILES) {
      const src = path.join(ROOT, rel);
      const dst = path.join(PUBLIC_DIR, rel);
      if (!fs.existsSync(src)) {
        errors.push(`Missing canonical source: ${rel}`);
        continue;
      }
      if (!fs.existsSync(dst)) {
        errors.push(`Missing build output: public/${rel}`);
        continue;
      }
      if (Buffer.compare(fs.readFileSync(src), fs.readFileSync(dst)) !== 0) {
        errors.push(`Drift detected: public/${rel} differs from ${rel}`);
      }
    }

    const actualPublic = listFilesRecursive(PUBLIC_DIR);
    const expectedSet = new Set(CANONICAL_FILES);
    for (const rel of actualPublic) {
      if (!expectedSet.has(rel)) {
        errors.push(`Stale extra file in build directory: public/${rel}`);
      }
    }

    if (errors.length) {
      console.error('build:check failed:');
      for (const e of errors) console.error('  -', e);
      process.exit(1);
    }
    console.log(`build:check passed: ${CANONICAL_FILES.length} canonical files synced in public/ with zero stale files.`);
    return;
  }

  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  const expectedSet = new Set(CANONICAL_FILES);

  for (const rel of listFilesRecursive(PUBLIC_DIR)) {
    if (!expectedSet.has(rel)) {
      fs.rmSync(path.join(PUBLIC_DIR, rel), { force: true });
    }
  }

  for (const rel of CANONICAL_FILES) {
    const src = path.join(ROOT, rel);
    const dst = path.join(PUBLIC_DIR, rel);
    if (!fs.existsSync(src)) {
      console.error(`Missing canonical source file: ${rel}`);
      process.exit(1);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }

  console.log(`build complete: copied ${CANONICAL_FILES.join(', ')} -> public/.`);
}

if (require.main === module) {
  main();
}

module.exports = { CANONICAL_FILES };
