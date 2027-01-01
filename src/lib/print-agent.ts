/**
 * Local print agent bridge: rasterizes the on-screen receipt with the web
 * fonts into a 576-dot ESC/POS bitmap and posts it to the local agent so the
 * thermal printer cuts right after the slip (no browser header/footer and no
 * blank paper tail). Falls back to window.print() when the agent is absent.
 */

const AGENT_URL = "http://127.0.0.1:9123";
// Lay the slip out at the printer's 72 mm page width (its 80(72.1) media) so
// the CSS 4 mm side padding becomes the safe margin inside the 576-dot head.
const LAYOUT_WIDTH_PX = (72 * 96) / 25.4;
const PRINT_FONTS = [
  '400 13px "Noto Sans Khmer"',
  '500 13px "Noto Sans Khmer"',
  '700 13px "Noto Sans Khmer"',
  '400 13px "Inter"',
  '500 13px "Inter"',
  '600 13px "Inter"',
  '700 13px "Inter"',
];
const PRINT_SAMPLE = "កខគឃចឆ ABC abc 0123 ៛$.,—";

export type PrintAgentHealth = {
  ok: boolean;
  version: string;
  printer: string;
  widthDots: number;
};

let fontCssPromise: Promise<string> | null = null;
const fontDataCache = new Map<string, Promise<string>>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function getFontDataUrl(path: string): Promise<string> {
  let pending = fontDataCache.get(path);
  if (!pending) {
    pending = fetch(path, { cache: "force-cache" })
      .then((response) => {
        if (!response.ok) throw new Error(`Font ${path}: ${response.status}`);
        return response.arrayBuffer();
      })
      .then(
        (buffer) =>
          `data:font/woff2;base64,${bytesToBase64(new Uint8Array(buffer))}`,
      );
    fontDataCache.set(path, pending);
  }
  return pending;
}

async function buildFontCss(): Promise<string> {
  const response = await fetch("/fonts/fonts.css", { cache: "force-cache" });
  if (!response.ok) throw new Error(`fonts.css: ${response.status}`);
  let css = await response.text();
  const paths = Array.from(
    new Set(
      Array.from(css.matchAll(/url\(["']?(\/fonts\/[^"')]+)["']?\)/g)).map(
        (match) => match[1],
      ),
    ),
  );
  const dataUrls = await Promise.all(paths.map((path) => getFontDataUrl(path)));
  paths.forEach((path, index) => {
    const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    css = css.replace(
      new RegExp(`url\\(["']?${escaped}["']?\\)`, "g"),
      `url("${dataUrls[index]}")`,
    );
  });
  return css;
}

function getFontCss(): Promise<string> {
  if (!fontCssPromise) {
    fontCssPromise = buildFontCss().catch((error) => {
      fontCssPromise = null;
      throw error;
    });
  }
  return fontCssPromise;
}

function collectRule(rule: CSSRule, out: string[], inPrint: boolean): void {
  const type = rule.type;
  if (type === CSSRule.FONT_FACE_RULE || type === CSSRule.PAGE_RULE) return;
  if (rule instanceof CSSMediaRule || type === CSSRule.MEDIA_RULE) {
    const media = rule as CSSMediaRule;
    const condition = media.conditionText || media.media.mediaText || "";
    const isPrint = /(^|,)\s*print\s*$/i.test(condition) || /^\s*print\b/i.test(condition);
    if (inPrint || isPrint) {
      for (const child of Array.from(media.cssRules)) {
        collectRule(child, out, true);
      }
    }
    return;
  }
  if (inPrint && rule instanceof CSSSupportsRule) {
    for (const child of Array.from(rule.cssRules)) collectRule(child, out, true);
    return;
  }
  out.push(rule.cssText);
}

function collectDocumentCss(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    for (const rule of Array.from(rules)) collectRule(rule, out, false);
  }
  out.push(
    `@page { margin: 0; } html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; } body { width: ${LAYOUT_WIDTH_PX}px; }`,
  );
  return out.join("\n");
}

function waitForIframeFonts(win: Window): Promise<void> {
  const fonts = win.document.fonts;
  if (!fonts?.load) return Promise.resolve();
  const loads = Promise.all(
    PRINT_FONTS.map((font) => fonts.load(font, PRINT_SAMPLE)),
  ).catch(() => []);
  const ready = Promise.all([loads, fonts.ready]);
  const cap = new Promise<void>((resolve) => window.setTimeout(resolve, 1800));
  return Promise.race([ready.then(() => undefined), cap]);
}

export type RasterResult = {
  widthDots: number;
  heightDots: number;
  bitmap: Uint8Array;
};

function encodeEscPos(widthDots: number, heightDots: number, bitmap: Uint8Array): Uint8Array {
  const bytesPerRow = Math.ceil(widthDots / 8);
  const header = [
    0x1b, 0x40, // ESC @ initialize
    0x1d, 0x76, 0x30, 0x00,
    bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff,
    heightDots & 0xff, (heightDots >> 8) & 0xff,
  ];
  const footer = [
    0x1b, 0x64, 0x02, // ESC d 2 feed 2 lines
    0x1d, 0x56, 0x42, 0x00, // GS V 66 0 feed and partial cut
  ];
  const out = new Uint8Array(header.length + bitmap.length + footer.length);
  out.set(header, 0);
  out.set(bitmap, header.length);
  out.set(footer, header.length + bitmap.length);
  return out;
}

function packRaster(
  pixels: ImageData,
  widthDots: number,
  heightDots: number,
): Uint8Array {
  const bytesPerRow = Math.ceil(widthDots / 8);
  const bitmap = new Uint8Array(bytesPerRow * heightDots);
  let k = 0;
  const data = pixels.data;
  const width = pixels.width;
  for (let y = 0; y < heightDots; y++) {
    const rowStart = y * width * 4;
    for (let bx = 0; bx < bytesPerRow; bx++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = bx * 8 + bit;
        if (x >= widthDots) break;
        const i = rowStart + x * 4;
        const alpha = data[i + 3];
        const lum =
          alpha < 128
            ? 255
            : 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (lum < 165) byte |= 0x80 >> bit;
      }
      bitmap[k++] = byte;
    }
  }
  return bitmap;
}

function visibleColor(value: string): string | null {
  if (!value || value === "transparent") return null;
  const match = /^rgba?\(([^)]+)\)$/.exec(value);
  if (match) {
    const parts = match[1].split(/[,\s/]+/).filter(Boolean);
    if (parts.length >= 4 && parseFloat(parts[3]) === 0) return null;
    return value;
  }
  return value;
}

function drawBorderSide(
  ctx: CanvasRenderingContext2D,
  cs: CSSStyleDeclaration,
  side: "Top" | "Right" | "Bottom" | "Left",
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const style = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
  if (!style || style === "none" || style === "hidden") return;
  const width = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) || 0;
  if (width <= 0) return;
  const color = visibleColor(cs.getPropertyValue(`border-${side.toLowerCase()}-color`));
  if (!color) return;
  ctx.fillStyle = color;
  if (side === "Top") ctx.fillRect(x, y, w, Math.min(width, h));
  else if (side === "Bottom") ctx.fillRect(x, y + Math.max(0, h - width), w, Math.min(width, h));
  else if (side === "Left") ctx.fillRect(x, y, Math.min(width, w), h);
  else ctx.fillRect(x + Math.max(0, w - width), y, Math.min(width, w), h);
}

type TextLine = {
  top: number;
  bottom: number;
  left: number;
  height: number;
  text: string;
};

function paintTextNode(
  ctx: CanvasRenderingContext2D,
  doc: Document,
  node: Text,
  cs: CSSStyleDeclaration,
): void {
  const text = node.nodeValue ?? "";
  if (!text.trim()) return;
  const color = visibleColor(cs.color);
  if (!color) return;
  const fontSize = parseFloat(cs.fontSize) || 13;
  const range = doc.createRange();
  const lines: TextLine[] = [];
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const top = rect.top;
    let line = lines[lines.length - 1];
    if (
      !line ||
      Math.abs(top - line.top) > Math.max(1, rect.height * 0.45)
    ) {
      line = {
        top,
        bottom: rect.bottom,
        left: rect.left,
        height: rect.height,
        text: "",
      };
      lines.push(line);
    } else {
      line.top = Math.min(line.top, top);
      line.bottom = Math.max(line.bottom, rect.bottom);
      line.height = Math.max(line.height, rect.height);
    }
    if (!line.text && ch.trim() === "") continue;
    if (!line.text) line.left = rect.left;
    line.text += ch;
  }

  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const metrics = ctx.measureText("Mg");
  const ascent = metrics.fontBoundingBoxAscent || fontSize * 0.8;
  const descent = metrics.fontBoundingBoxDescent || fontSize * 0.2;
  for (const line of lines) {
    const value = line.text.replace(/\s+$/, "");
    if (!value.trim()) continue;
    const baseline =
      line.top +
      Math.max(0, (line.height - (ascent + descent)) / 2) +
      ascent;
    ctx.fillText(value, line.left, baseline);
  }
}

function paintElement(
  ctx: CanvasRenderingContext2D,
  win: Window,
  el: Element,
): void {
  const cs = win.getComputedStyle(el);
  if (cs.display === "none") return;
  const rect = el.getBoundingClientRect();
  const x = rect.left;
  const y = rect.top;
  const w = rect.width;
  const h = rect.height;
  const hidden = cs.visibility === "hidden" || cs.visibility === "collapse";

  if (!hidden && w > 0 && h > 0) {
    const bg = visibleColor(cs.backgroundColor);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, w, h);
    }
    drawBorderSide(ctx, cs, "Top", x, y, w, h);
    drawBorderSide(ctx, cs, "Right", x, y, w, h);
    drawBorderSide(ctx, cs, "Bottom", x, y, w, h);
    drawBorderSide(ctx, cs, "Left", x, y, w, h);
    if (el.tagName === "IMG") {
      const img = el as HTMLImageElement;
      const src = img.currentSrc || img.src || "";
      const safe = src.startsWith("data:") || src.startsWith("blob:") || src.startsWith(location.origin);
      if (safe && img.complete && img.naturalWidth > 0) {
        try {
          ctx.drawImage(img, x, y, w, h);
        } catch {
          // image cannot be read onto this canvas; skip it
        }
      }
    }
  }

  if (el.tagName === "IMG") return;
  const doc = el.ownerDocument;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (!hidden) paintTextNode(ctx, doc, child as Text, cs);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      paintElement(ctx, win, child as Element);
    }
  }
}

export async function rasterizeElement(
  target: HTMLElement,
  widthDots = 576,
): Promise<RasterResult> {
  const fontCss = await getFontCss();
  const pageCss = collectDocumentCss();
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${LAYOUT_WIDTH_PX}px;height:4000px;border:0;opacity:0;pointer-events:none;`;
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) throw new Error("print snapshot iframe unavailable");
    doc.open();
    doc.write(
      `<!doctype html><html><head><meta charset="utf-8"><style>${fontCss}\n${pageCss}</style></head><body>${target.outerHTML}</body></html>`,
    );
    doc.close();
    await new Promise<void>((resolve) => {
      if (doc.readyState === "complete") resolve();
      else {
        iframe.addEventListener("load", () => resolve(), { once: true });
        window.setTimeout(resolve, 600);
      }
    });
    await waitForIframeFonts(win);
    const el = doc.body.firstElementChild as HTMLElement | null;
    if (!el) throw new Error("receipt element missing");
    const root = el.getBoundingClientRect();
    if (root.width <= 0 || root.height <= 0) {
      throw new Error("receipt has no layout");
    }
    const rootStyle = win.getComputedStyle(el);
    const padBottom = parseFloat(rootStyle.paddingBottom) || 0;
    const heightCss = Math.max(1, root.height - padBottom);
    const scale = widthDots / Math.max(1, root.width);
    const heightDots = Math.max(1, Math.ceil(heightCss * scale));
    const canvas = doc.createElement("canvas");
    canvas.width = widthDots;
    canvas.height = heightDots;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, widthDots, heightDots);
    ctx.setTransform(scale, 0, 0, scale, -root.left * scale, -root.top * scale);
    paintElement(ctx, win, el);
    const pixels = ctx.getImageData(0, 0, widthDots, heightDots);
    return {
      widthDots,
      heightDots,
      bitmap: packRaster(pixels, widthDots, heightDots),
    };
  } finally {
    iframe.remove();
  }
}

export async function checkPrintAgent(timeoutMs = 800): Promise<PrintAgentHealth | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${AGENT_URL}/health`, {
      method: "GET",
      mode: "cors",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as Partial<PrintAgentHealth> | null;
    if (!data || data.ok !== true) return null;
    return {
      ok: true,
      version: String(data.version ?? ""),
      printer: String(data.printer ?? ""),
      widthDots: Number(data.widthDots) || 576,
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function newJobId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function printElementViaAgent(target: HTMLElement): Promise<boolean> {
  const health = await checkPrintAgent();
  if (!health) return false;
  try {
    const raster = await rasterizeElement(target, health.widthDots || 576);
    const escpos = encodeEscPos(raster.widthDots, raster.heightDots, raster.bitmap);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${AGENT_URL}/print`, {
        method: "POST",
        mode: "cors",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: newJobId(),
          data: bytesToBase64(escpos),
        }),
        signal: controller.signal,
      });
      if (!response.ok) return false;
      const result = (await response.json()) as { ok?: boolean } | null;
      return result?.ok === true;
    } finally {
      window.clearTimeout(timer);
    }
  } catch (error) {
    console.warn("Print agent unavailable, falling back to browser print.", error);
    return false;
  }
}
