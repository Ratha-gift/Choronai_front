"use client";
import { useEffect } from "react";

const KEY = "choronai-products-list-scroll";

type SavedScroll = { table: number; page: number; window: number };

function scrollAreas() {
  return {
    table: document.querySelector<HTMLElement>(
      ".page .data-table-wrap .table-responsive",
    ),
    page: document.querySelector<HTMLElement>("main.page"),
  };
}

const maxScroll = (element: HTMLElement) =>
  Math.max(0, element.scrollHeight - element.clientHeight);

/** Saves the list scroll before opening the edit page. */
export function rememberProductsScroll() {
  if (typeof window === "undefined") return;
  const { table, page } = scrollAreas();
  const saved: SavedScroll = {
    table: table?.scrollTop ?? 0,
    page: page?.scrollTop ?? 0,
    window: window.scrollY,
  };
  try {
    if (saved.table > 0 || saved.page > 0 || saved.window > 0)
      sessionStorage.setItem(KEY, JSON.stringify(saved));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Private mode may block sessionStorage; leaving at the top is fine.
  }
}

/** Puts the list back where the user was after an edit returns to it. */
export function useRestoreProductsScroll() {
  useEffect(() => {
    let saved: SavedScroll;
    try {
      const raw = sessionStorage.getItem(KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SavedScroll>;
      saved = {
        table: Number(parsed.table ?? 0),
        page: Number(parsed.page ?? 0),
        window: Number(parsed.window ?? 0),
      };
    } catch {
      return;
    }
    if (
      !Number.isFinite(saved.table) ||
      !Number.isFinite(saved.page) ||
      !Number.isFinite(saved.window) ||
      (saved.table <= 0 && saved.page <= 0 && saved.window <= 0)
    )
      return;

    let cancelled = false;
    let frame = 0;
    let reachedAt = 0;
    const started = performance.now();
    const clear = () => {
      try {
        sessionStorage.removeItem(KEY);
      } catch {
        // Ignore storage failures; the scroll itself still works.
      }
    };
    const stop = () => {
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("wheel", onUser);
      window.removeEventListener("touchstart", onUser);
      window.removeEventListener("pointerdown", onUser);
      window.removeEventListener("keydown", onUser);
    };
    const done = () => {
      clear();
      stop();
    };
    const onUser = () => done();
    const tick = () => {
      if (cancelled) return;
      const { table, page } = scrollAreas();
      let waiting = false;

      if (saved.table > 0) {
        if (!table) waiting = true;
        else {
          const max = maxScroll(table);
          const target = Math.min(saved.table, max);
          if (max < saved.table) waiting = true;
          if (Math.abs(table.scrollTop - target) > 1) {
            table.scrollTop = target;
            waiting = true;
          }
        }
      }
      if (saved.page > 0) {
        if (!page) waiting = true;
        else {
          const max = maxScroll(page);
          const target = Math.min(saved.page, max);
          if (max < saved.page) waiting = true;
          if (Math.abs(page.scrollTop - target) > 1) {
            page.scrollTop = target;
            waiting = true;
          }
        }
      }
      if (saved.window > 0) {
        const max = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight,
        );
        const target = Math.min(saved.window, max);
        if (max < saved.window) waiting = true;
        if (Math.abs(window.scrollY - target) > 1) {
          window.scrollTo(0, target);
          waiting = true;
        }
      }

      if (waiting) {
        reachedAt = 0;
      } else if (!reachedAt) {
        reachedAt = performance.now();
      }
      // Hold the restored spots briefly in case the router finishes its own
      // scroll-to-top after this effect runs.
      if (reachedAt && performance.now() - reachedAt > 350) {
        done();
        return;
      }
      if (performance.now() - started > 2000) {
        done();
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    window.addEventListener("wheel", onUser, { passive: true });
    window.addEventListener("touchstart", onUser, { passive: true });
    window.addEventListener("pointerdown", onUser, { passive: true });
    window.addEventListener("keydown", onUser);
    frame = requestAnimationFrame(tick);
    return stop;
  }, []);
}
