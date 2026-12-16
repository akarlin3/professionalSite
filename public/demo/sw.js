/* ============================================================================
 * Medical Physics UQ Explorer v8 — Offline Cache-First Service Worker
 * Zero upfront CDN calls · Pre-caches static workbench assets
 * ============================================================================ */
const CACHE_NAME = 'medphys-uq-v8';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './nifti_parser.js',
  './qr_svg.js',
  './ivim_worker.js',
  './qmri_worker.js',
  './webgpu_ivim.js',
  './ivim_explorer.js',
  './qmri_suite.js',
  './story_mode.js',
  './pyodide_sandbox.js',
  './manifest.json',
  './icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;

  // Network-first with offline cache fallback: fresh updates online, full offline capability when disconnected
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200 && resp.type === 'basic') {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('', { status: 503, statusText: 'Offline' });
        })
      )
  );
});
