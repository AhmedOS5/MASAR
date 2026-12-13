// Content-Security-Policy, built per request by src/proxy.js with a fresh nonce.
//
// - script-src: only scripts that carry this request's nonce (Next.js adds it to its own scripts when it sees it in the
//   request's CSP header, and app/layout.js adds it to the theme boot script). 'strict-dynamic' lets those scripts load
//   the route chunks. Anything an attacker injects as markup has no nonce and does not run.
// - style-src keeps 'unsafe-inline' for style attributes and Next's inline <style>; styles cannot run code, and a nonce
//   there would make every style="" attribute in the app a violation.
// - Everything else is same-origin: the app talks only to its own /api (the BFF), fonts are self-hosted by next/font,
//   there are no frames, plugins or third-party hosts.
// - Development needs 'unsafe-eval' (React's debugging) and websockets (hot reload); production needs neither.

export function createNonce() {
  return btoa(crypto.randomUUID());
}

export function buildCsp(nonce, { dev = false } = {}) {
  const directives = [
    ["default-src", "'self'"],
    ["script-src", `'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`],
    ["style-src", "'self' 'unsafe-inline'"],
    ["img-src", "'self' data: blob:"],
    ["font-src", "'self' data:"],
    ["connect-src", `'self'${dev ? " ws: wss:" : ""}`],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
  ];
  return directives.map(([name, value]) => `${name} ${value}`).join("; ");
}
