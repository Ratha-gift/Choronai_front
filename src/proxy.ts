import { NextResponse, type NextRequest } from "next/server";

/**
 * Server-side first line: pages need the sign-in cookie. The API routes check
 * the real session themselves, so they stay out of this check.
 * AuthGate still guards the UI; this stops a forged localStorage session from
 * even rendering the shell.
 */
const PUBLIC =
  /^\/(login|api\/|_next\/|fonts\/|brand\/|products\/|favicon|icon|apple-icon)/;

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC.test(pathname)) return NextResponse.next();
  if (
    request.cookies.has("choronai_api_token") ||
    request.cookies.has("choronai_session")
  )
    return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/((?!_next|fonts|brand|products|favicon\\.ico|icon\\.png|apple-icon\\.png).*)",
  ],
};
