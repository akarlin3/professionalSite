const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' mailto:",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const DEMO_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://cdn.jsdelivr.net https://pypi.org https://files.pythonhosted.org",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' mailto:",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const SECTION_ALIASES = {
  "/about": "/#about",
  "/research": "/#research",
  "/publications": "/#research",
  "/software": "/#software",
  "/cv": "/#cv",
  "/contact": "/#contact",
};

function withSecurityHeaders(response, csp = STRICT_CSP) {
  const headers = new Headers(response.headers);
  const contentType = headers.get("content-type") || "";
  if (contentType.includes("text/html")) {
    headers.set("Content-Security-Policy", csp);
  }
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), geolocation=(), microphone=()");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function fetchAssetFollowRedirects(request, env, origin, assetPath, csp = STRICT_CSP) {
  let targetUrl = new URL(assetPath, origin);
  const init = {
    method: request.method,
    headers: request.headers,
  };
  let res = await env.ASSETS.fetch(new Request(targetUrl.toString(), init));
  let hops = 0;
  while ((res.status === 301 || res.status === 302 || res.status === 307 || res.status === 308) && hops < 4) {
    const loc = res.headers.get("location");
    if (!loc) break;
    targetUrl = new URL(loc, targetUrl);
    res = await env.ASSETS.fetch(new Request(targetUrl.toString(), init));
    hops += 1;
  }
  return withSecurityHeaders(res, csp);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const isDemoHost = host === "demo" || host.startsWith("demo.");
    const isDemoPath = url.pathname === "/demo" || url.pathname.startsWith("/demo/");
    const cleanPath = url.pathname.replace(/\/+$/, "") || "/";

    // Subdomain rewrite: any demo.<domain> host serves ./public/demo/* at root
    if (isDemoHost) {
      if (cleanPath === "/favicon.svg" || cleanPath === "/llms.txt") {
        const rootAssetUrl = new URL(cleanPath, url.origin);
        return withSecurityHeaders(await env.ASSETS.fetch(new Request(rootAssetUrl.toString(), request)), STRICT_CSP);
      }
      if (cleanPath === "/" || cleanPath === "/index.html" || cleanPath === "/demo" || cleanPath === "/demo/index.html") {
        return fetchAssetFollowRedirects(request, env, url.origin, "/demo/", DEMO_CSP);
      }
      const subPath = url.pathname.startsWith("/demo/") ? url.pathname : `/demo${url.pathname}`;
      return fetchAssetFollowRedirects(request, env, url.origin, subPath, DEMO_CSP);
    }

    // Path-based canonical trailing slash for /demo -> /demo/ so relative assets resolve cleanly
    if (url.pathname === "/demo") {
      return Response.redirect(new URL(`/demo/${url.search}`, url.origin).toString(), 301);
    }

    if (Object.prototype.hasOwnProperty.call(SECTION_ALIASES, cleanPath)) {
      return Response.redirect(new URL(SECTION_ALIASES[cleanPath], url.origin).toString(), 302);
    }

    if (cleanPath === "/" || cleanPath === "/index.html") {
      return fetchAssetFollowRedirects(request, env, url.origin, "/", STRICT_CSP);
    }

    return withSecurityHeaders(await env.ASSETS.fetch(request), isDemoPath ? DEMO_CSP : STRICT_CSP);
  },
};
