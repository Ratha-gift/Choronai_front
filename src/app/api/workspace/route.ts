import { isSameOrigin } from "@/server/request-origin";
import { apiRequest } from "@/server/laravel";
import { localGet, localPost } from "@/server/local-workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The browser's shared collections.
 * - CHORONAI_WORKSPACE=laravel: Laravel + PostgreSQL (GET/POST
 *   /api/v1/frontend/workspace). Needs `php artisan migrate` on the backend.
 * - anything else (default for now): the old SQLite file in .data/.
 */
const useLocal = () => process.env.CHORONAI_WORKSPACE !== "laravel";
const MAX_COMMIT = 25_000_000;
// Bump when the snapshot shape changes but the revision does not.
const CACHE_VERSION = "w3";

/**
 * A full snapshot is safe to keep in the browser's private cache: the ETag
 * names the revision and the permission/branch scope, so another login or a
 * changed permission set always revalidates to a full response.
 */
function etagFor(revision: unknown, scope: unknown) {
  if (revision === null || revision === undefined || revision === "") return "";
  const value =
    typeof revision === "number" ? revision : Number(String(revision));
  const hash = String(scope ?? "");
  return Number.isFinite(value) && hash
    ? `"choronai-workspace-${CACHE_VERSION}-${value}-${hash}"`
    : "";
}

const cacheHeaders = (etag: string) => ({
  "Cache-Control": "private, no-cache, no-transform",
  Vary: "Cookie, Authorization, Accept-Encoding",
  ETag: etag,
});

const matches = (header: string, etag: string) =>
  header.split(",").some((value) => value.trim().replace(/^W\//, "") === etag);

const etagFromHeaders = (headers: Headers) =>
  etagFor(
    headers.get("x-workspace-revision"),
    headers.get("x-workspace-scope"),
  );

/**
 * Streams Laravel's successful response straight to the browser: a 25 MB
 * workspace used to be parsed to an object and serialized again here, which
 * cost seconds of CPU and memory on every reload. Errors are tiny and still
 * get their { message } turned into the { error } sync.ts shows.
 */
async function relay(upstream: Response, etag = "") {
  if (upstream.ok) {
    const headers = new Headers();
    const type = upstream.headers.get("content-type");
    if (type) headers.set("Content-Type", type);
    // `?stale=1` arrives gzipped without Content-Encoding so Node's fetch
    // leaves the bytes compressed for the relay to pass through untouched.
    // Keep the custom header too: proxies may compress the response again,
    // and the browser client uses it to unpack the inner gzip layer.
    if (upstream.headers.get("x-choronai-encoding") === "gzip") {
      headers.set("Content-Encoding", "gzip");
      headers.set("X-Choronai-Encoding", "gzip");
    }
    for (const name of [
      "x-workspace-revision",
      "x-workspace-scope",
      "x-workspace-current",
    ]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (etag) {
      headers.set("Cache-Control", "private, no-cache, no-transform");
      headers.set("Vary", "Cookie, Authorization, Accept-Encoding");
      headers.set("ETag", etag);
    } else {
      headers.set("Cache-Control", "no-store");
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers,
    });
  }
  const raw = await upstream.json().catch(() => null);
  const body =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const result = body.error
    ? body
    : {
        ...body,
        error:
          upstream.status === 401
            ? "Sign in required"
            : (typeof body.message === "string" && body.message) ||
              `Server error (${upstream.status})`,
      };
  return Response.json(result, {
    status: upstream.status,
    headers: { "Cache-Control": "no-store" },
  });
}

const unreachable = () =>
  Response.json(
    { error: "Cannot reach the Choronai API. Check that it is running." },
    { status: 503 },
  );

export async function GET(request: Request) {
  if (useLocal()) return localGet(request);
  try {
    // Pass the browser's ?since= on: Laravel answers with only the rows saved
    // after that revision (the change log). ?revision= is the older poll, and
    // ?meta=1 asks for the revision alone (a conflict retry needs no data).
    const params = new URL(request.url).searchParams;
    const since = params.get("since");
    const revision = params.get("revision");
    const stale = params.get("stale") === "1";
    const query = /^\d+$/.test(since ?? "")
      ? `?since=${since}`
      : /^\d+$/.test(revision ?? "")
        ? `?revision=${revision}`
        : params.get("meta") === "1"
          ? "?meta=1"
          : stale
            ? "?stale=1"
            : "";
    const full = query === "" || query === "?stale=1";
    // A reload asks for the full workspace again. Revalidate with the tiny
    // revision/scope answer first: when it matches, the browser keeps its
    // cached snapshot and Laravel never serializes (or sends) the collections.
    const ifNoneMatch = request.headers.get("if-none-match");
    let knownTag = "";
    if (full && ifNoneMatch) {
      try {
        const meta = await apiRequest("frontend/workspace?meta=1");
        if (meta.ok) {
          const body = await meta.json();
          knownTag = etagFor(body?.revision, body?.scope);
          if (knownTag && matches(ifNoneMatch, knownTag))
            return new Response(null, {
              status: 304,
              headers: cacheHeaders(knownTag),
            });
        }
      } catch {
        // The full request below reports a real server/network failure.
      }
    }
    const upstream = await apiRequest(`frontend/workspace${query}`);
    const etag = full
      ? etagFromHeaders(upstream.headers) || knownTag
      : "";
    return await relay(upstream, etag);
  } catch {
    return unreachable();
  }
}

export async function POST(request: Request) {
  if (useLocal()) return localPost(request);
  const origin = request.headers.get("origin");
  if (origin && !isSameOrigin(request))
    return Response.json({ error: "Forbidden" }, { status: 403 });
  const text = await request.text();
  if (text.length > MAX_COMMIT)
    return Response.json(
      { error: "Workspace update too large" },
      { status: 413 },
    );
  const offline = request.headers.get("x-choronai-offline") === "1";
  try {
    return await relay(
      await apiRequest("frontend/workspace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(offline ? { "X-Choronai-Offline": "1" } : {}),
        },
        body: text,
      }),
    );
  } catch {
    return unreachable();
  }
}
