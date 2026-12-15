#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

const FORBIDDEN_TOKENS = [
  'averycorp',
  'averynik',
  'isaac teachings',
  'physics of illusion',
  'working without illusion',
  'disillusioned science',
  'asymptotic illusion',
  'conservation trilogies',
  'symmetryproductivity',
  'symmetricalproductivity',
  'fretramp',
  'fretstep',
  'routine studio',
  'routinestudio',
  'langstep',
  'gmassistant',
  'gamemasters assistant',
  'aiconvo',
  'aiconversation',
  'voxpaper',
  'limboauditpro',
  'ledger-eval',
  'judaica',
  'project sefer',
  'monsoon',
  'prismtask',
  'stripe.com',
  'site-lock',
  'site-studio',
  'watchman\'s rest',
  'isaac conjecture',
  'averyloop',
  'proteusmine',
  'proteus-mine',
  'chimeraanneal',
  'chimera-anneal',
];

const ROUTE_ALIASES = new Set([
  'about',
  'research',
  'publications',
  'projects',
  'software',
  'cv',
  'resume',
  'contact',
  'main-content',
]);

function stripJsonComments(str) {
  return str
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function listAuditFiles(dir, base = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const rel = base ? path.posix.join(base, entry.name) : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listAuditFiles(abs, rel));
    } else if (/\.(html|js|mjs|json|jsonc|svg|txt|md|yml|yaml)$/i.test(entry.name)) {
      if (rel === 'scripts/siteAudit.mjs' || rel === 'tests/portfolio.test.js') continue;
      out.push({ rel, abs });
    }
  }
  return out;
}

export function runAudit() {
  const errors = [];

  // 1. Validate JSON/JSONC configs and worker.js syntax
  for (const rel of ['package.json', 'firebase.json']) {
    try {
      JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    } catch (err) {
      errors.push(`${rel}: invalid JSON (${err.message})`);
    }
  }
  try {
    const wranglerRaw = fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');
    JSON.parse(stripJsonComments(wranglerRaw));
  } catch (err) {
    errors.push(`wrangler.jsonc: invalid JSONC (${err.message})`);
  }
  try {
    execFileSync(process.execPath, ['--check', path.join(ROOT, 'worker.js')], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    errors.push(`worker.js: syntax error (${err.stderr?.toString() || err.message})`);
  }

  // 2. Validate build mirror sync
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.js'), '--check'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    errors.push(`build:check failed (${err.stderr?.toString() || err.stdout?.toString() || err.message})`);
  }

  // 3. Validate index.html metadata, scripts, links, and headings
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  if (!/<html[^>]+lang=["']en["']/i.test(html)) {
    errors.push('index.html: missing <html lang="en">');
  }
  if (!/<title>[^<]+<\/title>/i.test(html)) {
    errors.push('index.html: missing <title>');
  }
  if (!/<meta[^>]+name=["']description["'][^>]+content=["'][^"']+["']/i.test(html)) {
    errors.push('index.html: missing meta description');
  }
  if (!/<link[^>]+rel=["']canonical["'][^>]+href=["']https?:\/\/[^"']+["']/i.test(html)) {
    errors.push('index.html: missing canonical link');
  }
  for (const prop of ['og:type', 'og:title', 'og:description']) {
    const re = new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["'][^"']+["']`, 'i');
    if (!re.test(html)) {
      errors.push(`index.html: missing OpenGraph tag ${prop}`);
    }
  }
  if (!/class=["'][^"']*skip-link[^"']*["']/i.test(html)) {
    errors.push('index.html: missing skip link');
  }

  const h1Matches = html.match(/<h1\b/gi) || [];
  if (h1Matches.length !== 1) {
    errors.push(`index.html: expected exactly 1 <h1>, found ${h1Matches.length}`);
  }

  // Validate inline scripts (JS + JSON-LD)
  const scriptRe = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let sm;
  let scriptIndex = 0;
  while ((sm = scriptRe.exec(html))) {
    scriptIndex += 1;
    const attrs = sm[1] || '';
    const body = sm[2] || '';
    if (/\bsrc=/i.test(attrs)) continue;
    if (/type=["']application\/ld\+json["']/i.test(attrs)) {
      try {
        JSON.parse(body);
      } catch (err) {
        errors.push(`index.html: invalid JSON-LD block #${scriptIndex} (${err.message})`);
      }
    } else {
      try {
        new vm.Script(body, { filename: `index.html#script-${scriptIndex}` });
      } catch (err) {
        errors.push(`index.html: invalid inline JS syntax in script #${scriptIndex} (${err.message})`);
      }
    }
  }

  // Collect all HTML ids
  const htmlIds = new Set();
  const idRe = /\bid=["']([^"']+)["']/gi;
  let im;
  while ((im = idRe.exec(html))) {
    htmlIds.add(im[1]);
  }

  // Validate internal href and src attributes
  let internalLinksChecked = 0;
  const linkRe = /<(?:a|link|script|img)\b[^>]*\b(?:href|src)=["']([^"']+)["']/gi;
  let lm;
  while ((lm = linkRe.exec(html))) {
    const ref = lm[1].trim();
    if (
      !ref ||
      ref.startsWith('http://') ||
      ref.startsWith('https://') ||
      ref.startsWith('mailto:') ||
      ref.startsWith('tel:') ||
      ref.startsWith('javascript:')
    ) {
      continue;
    }
    internalLinksChecked += 1;
    if (ref.startsWith('#')) {
      const frag = ref.slice(1);
      if (!htmlIds.has(frag) && !ROUTE_ALIASES.has(frag)) {
        errors.push(`index.html: broken internal anchor ${ref}`);
      }
    } else {
      const cleanRef = ref.split('#')[0].split('?')[0].replace(/^\.\//, '').replace(/^\//, '');
      if (cleanRef && !fs.existsSync(path.join(ROOT, cleanRef)) && !fs.existsSync(path.join(ROOT, 'public', cleanRef))) {
        errors.push(`index.html: missing internal asset/link target ${ref}`);
      }
    }
  }

  // Validate sequential heading hierarchy within body (no skipped downward jumps like h2 -> h4)
  const bodyStart = html.indexOf('<body>');
  const bodyOnly = bodyStart >= 0 ? html.slice(bodyStart) : html;
  const headingRe = /<h([1-6])\b[^>]*>/gi;
  let hm;
  let prevLevel = 0;
  while ((hm = headingRe.exec(bodyOnly))) {
    const level = Number(hm[1]);
    if (prevLevel > 0 && level > prevLevel + 1) {
      const line = bodyOnly.slice(0, hm.index).split('\n').length;
      errors.push(`index.html: skipped heading level h${prevLevel} -> h${level} around body line ${line}`);
    }
    prevLevel = level;
  }

  // 4. Forbidden token hygiene scan across repository files
  let filesScanned = 0;
  const files = listAuditFiles(ROOT);
  for (const { rel, abs } of files) {
    filesScanned += 1;
    const content = fs
      .readFileSync(abs, 'utf8')
      .toLowerCase()
      .replaceAll('https://demo.averynik.org', '')
      .replaceAll('demo.averynik.org', '');
    for (const tok of FORBIDDEN_TOKENS) {
      if (content.includes(tok)) {
        errors.push(`${rel}: forbidden token "${tok}" found`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    internalLinksChecked,
    filesScanned,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const res = runAudit();
  if (!res.ok) {
    console.error('siteAudit failed:');
    for (const e of res.errors) console.error('  -', e);
    process.exit(1);
  }
  console.log(
    `siteAudit passed: ${res.internalLinksChecked} internal links/assets valid, 0 broken links, 0 forbidden tokens across ${res.filesScanned} files.`
  );
}
