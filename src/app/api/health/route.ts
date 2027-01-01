import { apiUrl } from "@/server/laravel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UPSTREAM_TIMEOUT = 4_000;
// All branches share this Next server's IP, and Laravel throttles /health to
// 60 calls a minute. A short cache + in-flight dedupe keeps probes far below it.
const CACHE_MS = 2_000;

let cached: { ok: boolean; at: number } | undefined;
let inflight: Promise<boolean> | undefined;

async function upstreamHealth(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT);
  try {
    const response = await fetch(apiUrl("health"), {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const body = (await response.json().catch(() => null)) as {
      ok?: unknown;
    } | null;
    return body?.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function healthy(): Promise<boolean> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.ok;
  if (!inflight) {
    inflight = upstreamHealth()
      .then((ok) => {
        cached = { ok, at: Date.now() };
        return ok;
      })
      .finally(() => {
        inflight = undefined;
      });
  }
  return inflight;
}

export async function GET() {
  const ok =
    process.env.CHORONAI_WORKSPACE !== "laravel" ? true : await healthy();
  return Response.json(
    { ok },
    {
      status: ok ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
