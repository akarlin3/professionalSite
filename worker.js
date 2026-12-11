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

const SECTION_ALIASES = {
  "/about": "/#about",
  "/research": "/#research",
  "/publications": "/#research",
  "/software": "/#software",
  "/cv": "/#cv",
  "/contact": "/#contact",
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  const contentType = headers.get("content-type") || "";
  if (contentType.includes("text/html")) {
    headers.set("Content-Security-Policy", STRICT_CSP);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cleanPath = url.pathname.replace(/\/+$/, "") || "/";

    if (Object.prototype.hasOwnProperty.call(SECTION_ALIASES, cleanPath)) {
      return Response.redirect(new URL(SECTION_ALIASES[cleanPath], url.origin).toString(), 302);
    }

    if (cleanPath === "/" || cleanPath === "/index.html") {
      const rootUrl = new URL("/", url.origin);
      const res = await env.ASSETS.fetch(new Request(rootUrl.toString(), request));
      return withSecurityHeaders(res);
    }

    return withSecurityHeaders(await env.ASSETS.fetch(request));
  },
};
