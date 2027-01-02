// Custom font specifications shared by custom apps, custom components, and slide themes.
import Type, { type Static } from "typebox";

export const MAX_CUSTOM_FONTS = 8;

/**
 * A Google Font family name (such as "Playfair Display" or "Space Grotesk:wght@400;500;700")
 * or an HTTPS font stylesheet/file URL (such as a Google Fonts CSS2 URL or a hosted .woff2).
 */
export const CustomFont = Type.String({
  minLength: 1,
  maxLength: 500,
  pattern: "^[^\\r\\n<>\"'`{}]+$",
  description:
    'A Google Font family name (such as "Playfair Display" or "Inter:wght@400;600;700") or an HTTPS font stylesheet or .woff2/.woff/.ttf/.otf URL.',
});
export type CustomFont = Static<typeof CustomFont>;

export const CustomFonts = Type.Array(CustomFont, {
  maxItems: MAX_CUSTOM_FONTS,
  uniqueItems: true,
  description:
    "Custom fonts loaded by Dipper's server and inlined as @font-face rules so they render inside the no-network frame.",
});
export type CustomFonts = Static<typeof CustomFonts>;

/** Common OS/generic fonts that browsers already have locally and never need fetching. */
const SYSTEM_FONTS = new Set(
  [
    "arial,avenir,avenir next,calibri,cambria,candara,century gothic,comic sans ms,consolas",
    "courier,courier new,cursive,fantasy,franklin gothic medium,garamond,geneva,georgia,gill sans",
    "helvetica,helvetica neue,impact,lucida console,lucida grande,lucida sans,lucida sans unicode",
    "menlo,monaco,monospace,optima,palatino,palatino linotype,plus jakarta sans",
    "plus jakarta sans variable,sans-serif,segoe ui,serif,sf mono,sf pro,sf pro display",
    "sf pro text,system-ui,tahoma,times,times new roman,trebuchet ms,ui-monospace,ui-rounded",
    "ui-sans-serif,ui-serif,verdana,-apple-system,blinkmacsystemfont",
  ]
    .join(",")
    .split(","),
);

/**
 * Clean family name derived from a font URL: the family a Google stylesheet's URL asks for, or
 * else the file's name, such as BrandSans.woff2 -> BrandSans.
 */
export function fontNameFromUrl(url: string): string {
  const parsed = URL.parse(url);
  const asked = parsed?.searchParams.get("family")?.split(":")[0];
  const file = (parsed?.pathname ?? "").split("/").pop() ?? "CustomFont";
  const stem = asked ?? file.replace(/\.(?:woff2|woff|ttf|otf)$/iu, "");
  const clean = stem.replace(/[^A-Za-z0-9 _-]/gu, " ").trim();
  return clean === "" ? "CustomFont" : clean;
}

/**
 * Normalizes a font spec or CSS font-family stack into a single loadable spec:
 * strips fallback families after a comma and surrounding quotes while preserving `:axes` and URLs.
 */
function normalizeFontSpec(spec: string): string {
  const trimmed = spec.trim();
  if (/^https?:\/\//iu.test(trimmed)) {
    return trimmed;
  }
  // Preserve comma inside Google Fonts axis syntax like "Inter:ital,wght@0,400;1,700".
  const colon = trimmed.indexOf(":");
  if (colon !== -1) {
    const family = trimmed
      .slice(0, colon)
      .trim()
      .replace(/^["']|["']$/gu, "");
    const axes = trimmed.slice(colon + 1).trim();
    return family === "" ? "" : `${family}:${axes}`;
  }
  const first = trimmed.split(",")[0] ?? trimmed;
  return first.trim().replace(/^["']|["']$/gu, "");
}

/** Primary family name from a font spec or CSS font-family stack, stripped of quotes and weights. */
export function primaryFontFamily(spec: string): string {
  const trimmed = spec.trim();
  if (/^https?:\/\//iu.test(trimmed)) {
    return fontNameFromUrl(trimmed);
  }
  const normalized = normalizeFontSpec(trimmed);
  const colon = normalized.indexOf(":");
  return (colon === -1 ? normalized : normalized.slice(0, colon)).trim();
}

/** Whether a font name is a built-in system or generic font that does not need network loading. */
export function isSystemFont(spec: string): boolean {
  const trimmed = spec.trim();
  if (trimmed === "" || /^https?:\/\//iu.test(trimmed)) {
    return false;
  }
  return SYSTEM_FONTS.has(primaryFontFamily(trimmed).toLowerCase());
}

/** Unique non-system font specs from a list of optional font names (such as a slide theme). */
export function customFontsFrom(specs: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of specs) {
    const spec = raw === undefined ? "" : normalizeFontSpec(raw);
    if (spec === "" || isSystemFont(spec) || seen.has(spec)) {
      continue;
    }
    seen.add(spec);
    out.push(spec);
    if (out.length >= MAX_CUSTOM_FONTS) {
      break;
    }
  }
  return out;
}
