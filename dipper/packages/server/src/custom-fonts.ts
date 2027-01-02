// Fetches Google Fonts and HTTPS custom fonts on Dipper's server and inlines them as sanitized
// data:-URL @font-face CSS, so sandboxed frames and Dipper pages render custom typography without
// any browser requests to third-party font hosts.
import { request as httpsRequest } from "node:https";
import { customFontsFrom, fontNameFromUrl, proxyFetch } from "@dipper/core";
import { errorName, log } from "./telemetry/log.ts";

export type FontFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface FontLoader {
  /** Resolves font specs into sanitized @font-face CSS with inlined data: font URLs. */
  readonly loadCss: (specs: readonly string[]) => Promise<string>;
}

const GOOGLE_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);
const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SPEC_TIMEOUT_MS = 15_000;
const NEGATIVE_CACHE_MS = 60_000;
const MAX_CSS_BYTES = 256 * 1024;
const MAX_FONT_FILE_BYTES = 512 * 1024;
const MAX_SPEC_BYTES = 1_500_000;
const MAX_FACES_PER_SPEC = 16;
const MAX_CACHED_SPECS = 64;
const NO_BODY_STATUS = new Set([204, 205, 304]);

/** Valid Google Fonts CSS2 axis specifier, such as "wght@400;500;700" or "ital,wght@0,400;1,700". */
const VALID_AXES = /^[A-Za-z,]+@[0-9.,;]+$/u;

const ALLOWED_DESCRIPTORS = new Set([
  "font-family",
  "font-style",
  "font-weight",
  "font-stretch",
  "font-display",
  "unicode-range",
]);

interface FontMagic {
  readonly mime: string;
  readonly format: string;
  readonly pattern: RegExp;
}

const FONT_MAGICS: readonly FontMagic[] = [
  { mime: "font/woff2", format: "woff2", pattern: /^774f4632/u },
  { mime: "font/woff", format: "woff", pattern: /^774f4646/u },
  { mime: "font/otf", format: "opentype", pattern: /^4f54544f/u },
  { mime: "font/ttf", format: "truetype", pattern: /^(?:00010000|74727565)/u },
];

/** Identifies a font format from its magic bytes alone, never trusting Content-Type. */
function detectFontType(bytes: Uint8Array): Pick<FontMagic, "mime" | "format"> | undefined {
  const head = Buffer.from(bytes.subarray(0, 4)).toString("hex");
  const found = FONT_MAGICS.find(({ pattern }) => pattern.test(head));
  return found === undefined ? undefined : { mime: found.mime, format: found.format };
}

/** Reads up to `max` bytes from a Response body, returning undefined if it exceeds the limit. */
async function readBounded(response: Response, max: number): Promise<Uint8Array | undefined> {
  const body: ReadableStream<Uint8Array> | null = response.body;
  if (body === null) {
    return new Uint8Array(0);
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) {
      break;
    }
    const chunk: Uint8Array = next.value;
    total += chunk.length;
    if (total > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function directHttpsGet(url: URL, init?: RequestInit): Promise<Response> {
  const headers = Object.fromEntries(new Headers(init?.headers));
  const signal = init?.signal ?? undefined;
  return await new Promise((resolve, reject) => {
    const req = httpsRequest(url, { method: "GET", headers, signal }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_FONT_FILE_BYTES) {
          chunks.push(chunk);
        } else {
          res.destroy();
          req.destroy();
          reject(new Error("Font response exceeded size limit."));
        }
      });
      res.on("end", () => {
        const status = res.statusCode ?? 502;
        const body = NO_BODY_STATUS.has(status) ? null : Buffer.concat(chunks);
        resolve(new Response(body, { status }));
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

function fetcherFor(outboundProxyUrl: string | undefined, customFetch?: FontFetch): FontFetch {
  if (customFetch !== undefined) {
    return customFetch;
  }
  if (outboundProxyUrl !== undefined) {
    const proxied = proxyFetch(outboundProxyUrl);
    return async (url, init) => proxied(url, init);
  }
  // Without an outbound proxy, only the pinned Google Fonts hosts may be reached (no SSRF risk).
  return async (url, init) => {
    const parsed = URL.parse(url);
    if (parsed?.protocol !== "https:" || !GOOGLE_HOSTS.has(parsed.hostname)) {
      throw new Error("Custom font URLs outside Google Fonts require Dipper's outbound proxy.");
    }
    return directHttpsGet(parsed, init);
  };
}

function googleCssUrls(spec: string): string[] {
  const colon = spec.indexOf(":");
  if (colon !== -1) {
    const family = spec.slice(0, colon).trim();
    const axes = spec.slice(colon + 1).trim();
    if (family === "" || !VALID_AXES.test(axes)) {
      return [];
    }
    const encoded = encodeURIComponent(family).replaceAll("%20", "+");
    return [`https://fonts.googleapis.com/css2?family=${encoded}:${axes}&display=swap`];
  }
  const encoded = encodeURIComponent(spec).replaceAll("%20", "+");
  return [
    `https://fonts.googleapis.com/css2?family=${encoded}:wght@400;500;600;700&display=swap`,
    `https://fonts.googleapis.com/css2?family=${encoded}:wght@400;700&display=swap`,
    `https://fonts.googleapis.com/css2?family=${encoded}&display=swap`,
  ];
}

function candidateUrls(spec: string): string[] {
  if (/^https:\/\//iu.test(spec)) {
    return [spec];
  }
  if (/^http:\/\//iu.test(spec)) {
    return [];
  }
  return googleCssUrls(spec);
}

interface RawFace {
  readonly subset: string | undefined;
  readonly body: string;
}

const FACE_BLOCK = /(?:\/\*\s*([a-z0-9-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/giu;
const LATIN_SUBSETS = new Set(["latin", "latin-ext"]);

function extractFaces(css: string): RawFace[] {
  const all: RawFace[] = [];
  for (const match of css.matchAll(FACE_BLOCK)) {
    all.push({ subset: match[1]?.toLowerCase(), body: match[2] ?? "" });
  }
  const hasLatin = all.some((face) => face.subset !== undefined && LATIN_SUBSETS.has(face.subset));
  const selected = hasLatin
    ? all.filter((face) => face.subset === undefined || LATIN_SUBSETS.has(face.subset))
    : all;
  return selected.slice(0, MAX_FACES_PER_SPEC);
}

function hasBalancedQuotes(value: string): boolean {
  const singles = value.match(/'/gu)?.length ?? 0;
  const doubles = value.match(/"/gu)?.length ?? 0;
  return singles % 2 === 0 && doubles % 2 === 0;
}

/** Rejects descriptor values that could break out of a CSS declaration, comment, or reference URLs. */
function isSafeDescriptor(value: string): boolean {
  return (
    hasBalancedQuotes(value) && !/[{};<>\\/\r\n]|url\s*\(|expression\s*\(|@import/iu.test(value)
  );
}

function parseFaceBody(body: string): {
  readonly descriptors: readonly [string, string][];
  readonly src: string | undefined;
} {
  const descriptors: [string, string][] = [];
  let src: string | undefined;
  for (const raw of body.split(";")) {
    const colon = raw.indexOf(":");
    if (colon === -1) {
      continue;
    }
    const name = raw.slice(0, colon).trim().toLowerCase();
    const value = raw.slice(colon + 1).trim();
    if (name === "src") {
      src = value;
    } else if (ALLOWED_DESCRIPTORS.has(name) && value !== "" && isSafeDescriptor(value)) {
      descriptors.push([name, value]);
    }
  }
  return { descriptors, src };
}

function bestFontUrl(src: string, baseUrl: string): string | undefined {
  const urls: string[] = [];
  for (const match of src.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/giu)) {
    const raw = match[2]?.trim();
    if (raw === undefined || raw === "" || raw.startsWith("data:")) {
      continue;
    }
    const resolved = URL.parse(raw, baseUrl);
    if (resolved?.protocol === "https:") {
      urls.push(resolved.href);
    }
  }
  return urls.find((url) => /\.woff2(?:$|\?)/iu.test(url)) ?? urls[0];
}

async function fetchWithHeaders(
  runFetch: FontFetch,
  url: string,
  accept: string,
  signal: AbortSignal,
): Promise<Response> {
  return runFetch(url, {
    headers: { "user-agent": CHROME_UA, accept },
    signal,
  });
}

async function inlineFace(
  face: RawFace,
  baseUrl: string,
  runFetch: FontFetch,
  budget: { remaining: number },
  signal: AbortSignal,
): Promise<string | undefined> {
  const { descriptors, src } = parseFaceBody(face.body);
  if (src === undefined || !descriptors.some(([name]) => name === "font-family")) {
    return undefined;
  }
  const fontUrl = bestFontUrl(src, baseUrl);
  if (fontUrl === undefined) {
    return undefined;
  }
  const response = await fetchWithHeaders(
    runFetch,
    fontUrl,
    "font/woff2,font/*;q=0.8,*/*;q=0.1",
    signal,
  );
  if (!response.ok) {
    await response.body?.cancel();
    return undefined;
  }
  const max = Math.min(MAX_FONT_FILE_BYTES, budget.remaining);
  const bytes = await readBounded(response, max);
  if (bytes === undefined) {
    return undefined;
  }
  const kind = detectFontType(bytes);
  if (kind === undefined) {
    return undefined;
  }
  budget.remaining -= bytes.length;
  const b64 = Buffer.from(bytes).toString("base64");
  const lines = descriptors.map(([name, value]) => `  ${name}: ${value};`);
  if (!descriptors.some(([name]) => name === "font-display")) {
    lines.push("  font-display: swap;");
  }
  lines.push(`  src: url(data:${kind.mime};base64,${b64}) format('${kind.format}');`);
  return `@font-face {\n${lines.join("\n")}\n}`;
}

async function resolveCssResponse(
  response: Response,
  url: string,
  runFetch: FontFetch,
  signal: AbortSignal,
): Promise<string> {
  const bytes = await readBounded(response, MAX_FONT_FILE_BYTES);
  if (bytes === undefined) {
    return "";
  }
  // Direct binary font file URL (e.g. https://cdn.example.com/BrandSans.woff2).
  const directFont = detectFontType(bytes);
  if (directFont !== undefined) {
    const family = fontNameFromUrl(url);
    const b64 = Buffer.from(bytes).toString("base64");
    return `@font-face {\n  font-family: '${family}';\n  font-display: swap;\n  src: url(data:${directFont.mime};base64,${b64}) format('${directFont.format}');\n}`;
  }
  if (bytes.length > MAX_CSS_BYTES) {
    return "";
  }
  const css = new TextDecoder().decode(bytes);
  const baseUrl = response.url === "" ? url : response.url;
  const faces = extractFaces(css);
  const budget = { remaining: MAX_SPEC_BYTES };
  const rules: string[] = [];
  for (const face of faces) {
    if (budget.remaining <= 0) {
      break;
    }
    const rule = await inlineFace(face, baseUrl, runFetch, budget, signal);
    if (rule !== undefined) {
      rules.push(rule);
    }
  }
  return rules.join("\n");
}

async function fetchSpec(spec: string, runFetch: FontFetch): Promise<string> {
  const urls = candidateUrls(spec);
  const signal = AbortSignal.timeout(SPEC_TIMEOUT_MS);
  for (const url of urls) {
    const response = await fetchWithHeaders(
      runFetch,
      url,
      "text/css,font/woff2,font/*;q=0.8,*/*;q=0.1",
      signal,
    );
    if (response.status === 400 && urls.length > 1) {
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return "";
    }
    return resolveCssResponse(response, url, runFetch, signal);
  }
  return "";
}

interface CacheEntry {
  readonly css: string;
  readonly expiresAt: number | undefined;
}

function lruCache(now: () => number) {
  const map = new Map<string, CacheEntry>();
  return {
    get(key: string): string | undefined {
      const entry = map.get(key);
      if (entry === undefined) {
        return undefined;
      }
      if (entry.expiresAt !== undefined && now() >= entry.expiresAt) {
        map.delete(key);
        return undefined;
      }
      map.delete(key);
      map.set(key, entry);
      return entry.css;
    },
    set(key: string, css: string): void {
      if (map.has(key)) {
        map.delete(key);
      }
      const expiresAt = css === "" ? now() + NEGATIVE_CACHE_MS : undefined;
      map.set(key, { css, expiresAt });
      if (map.size > MAX_CACHED_SPECS) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) {
          map.delete(oldest);
        }
      }
    },
  };
}

/** Creates a cached, sanitized server-side font loader for custom apps, components, and slides. */
export function createFontLoader(
  options: {
    readonly outboundProxyUrl?: string | undefined;
    readonly fetch?: FontFetch | undefined;
    readonly now?: (() => number) | undefined;
  } = {},
): FontLoader {
  const runFetch = fetcherFor(options.outboundProxyUrl, options.fetch);
  const cache = lruCache(options.now ?? Date.now);
  const pending = new Map<string, Promise<string>>();

  async function loadOne(spec: string): Promise<string> {
    const hit = cache.get(spec);
    if (hit !== undefined) {
      return hit;
    }
    const inFlight = pending.get(spec);
    if (inFlight !== undefined) {
      return inFlight;
    }
    const work = fetchSpec(spec, runFetch)
      .then((css) => {
        cache.set(spec, css);
        return css;
      })
      .catch((error: unknown) => {
        log("warn", "custom_font_failed", { error: errorName(error) });
        cache.set(spec, "");
        return "";
      })
      .finally(() => {
        pending.delete(spec);
      });
    pending.set(spec, work);
    return work;
  }

  return {
    async loadCss(specs) {
      const unique = customFontsFrom(specs);
      if (unique.length === 0) {
        return "";
      }
      const parts = await Promise.all(unique.map(loadOne));
      return parts.filter((css) => css !== "").join("\n");
    },
  };
}
