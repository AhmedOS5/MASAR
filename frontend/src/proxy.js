import { NextResponse } from "next/server";
import { AUTH_COOKIE, STATUS_COOKIE } from "@/lib/session";
import { evaluateAccess } from "@/lib/access";
import { buildCsp, createNonce } from "@/lib/csp";

/**
 * Route guard + Content-Security-Policy (Next.js 16 "proxy", formerly "middleware").
 * Cookies are HttpOnly and written only by /api/auth/login | session | organization/o.
 * The guard is a UX layer; the backend API remains the authority and must itself reject unauthenticated requests.
 * Every page response gets a CSP with a fresh nonce (see lib/csp.js); Next.js reads the nonce from the request header
 * below and stamps it on its scripts, which is why pages render per request.
 */
export function proxy(request) {
  const { pathname } = request.nextUrl;
  const csp = buildCsp(createNonce(), { dev: process.env.NODE_ENV === "development" });
  const nonce = /'nonce-([^']+)'/.exec(csp)[1];

  const decision = evaluateAccess({
    pathname,
    token: request.cookies.get(AUTH_COOKIE)?.value,
    rawStatus: request.cookies.get(STATUS_COOKIE)?.value,
  });

  if (decision) {
    const url = new URL(decision.redirect, request.url);
    if (decision.withNext) url.searchParams.set("next", pathname);
    const redirect = NextResponse.redirect(url);
    redirect.headers.set("Content-Security-Policy", csp);
    return redirect;
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

// Pages only: the BFF routes under /api, build assets and static images neither need the guard nor a CSP.
export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
