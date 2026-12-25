// The styles custom code starts with (concept/custom-code.md#styles): Dipper's tokens, and the
// Tailwind classes its own files name, against the theme the web app uses.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CommandError, type CodeKind } from "@dipper/core";
import { compile } from "tailwindcss";

const client = (file: string): string =>
  fileURLToPath(new URL(`../../ui/src/client/${file}`, import.meta.url));
const require = createRequire(import.meta.url);

/** The file that defines every token. */
export const TOKENS = client("tokens.css");

const BOX = "html,body,#root{margin:0;padding:0;min-height:100%;box-sizing:border-box;}";
const TEXT = "color:var(--theme-text);font-family:var(--theme-font);";

/** A component sits on a card, and an app on the page. */
const RESET: Readonly<Record<CodeKind, string>> = {
  app: `${BOX}html,body,#root{background:var(--theme-page);${TEXT}}`,
  component: [
    BOX,
    `html,body{background:var(--theme-card);${TEXT}-webkit-font-smoothing:antialiased;}`,
    // On the body alone: Tailwind's sizes are parts of the size on html, which the page leaves at 16px.
    "body{font-size:var(--theme-size-body);line-height:1.45;accent-color:var(--theme-text-2);}",
    // In a layer, so Tailwind's outline classes win. Inside the control, since the frame cuts off its edges.
    "@layer base{:focus-visible{outline:2px solid var(--theme-accent);outline-offset:-2px;}}",
    "*{print-color-adjust:exact;}",
    "@media (prefers-reduced-motion:reduce){*,::before,::after{animation-duration:0.01ms!important;animation-iteration-count:1!important;transition-duration:0.01ms!important;scroll-behavior:auto!important;}}",
  ].join("\n"),
};

const FONT = "@fontsource-variable/plus-jakarta-sans/index.css";
const FONT_FILE = /url\(\.\/(files\/[\w-]*-latin(?:-ext)?-wght-normal\.woff2)\)/u;

/** The web app's font, for Latin text, inside the CSS. A frame has no network to load it with. */
async function fontFaces(): Promise<string> {
  const path = createRequire(client("main.tsx")).resolve(FONT);
  const faces = (await readFile(path, "utf8")).match(/@font-face \{[^}]*\}/gu) ?? [];
  const inlined = faces.map(async (face) => {
    const file = FONT_FILE.exec(face)?.[1];
    if (file === undefined) {
      return "";
    }
    const data = await readFile(join(dirname(path), file), "base64");
    return face.replace(FONT_FILE, `url(data:font/woff2;base64,${data})`);
  });
  return (await Promise.all(inlined)).filter((face) => face !== "").join("\n");
}

let fonts: Promise<string> | undefined;

/** Dipper's tokens and font, and the page's own background and text. */
export async function baseStyles(kind: CodeKind): Promise<string> {
  fonts ??= fontFaces();
  return [await fonts, await readFile(TOKENS, "utf8"), RESET[kind]].join("\n");
}

const TAILWIND: Readonly<Record<string, string>> = {
  "tailwindcss/theme.css": require.resolve("tailwindcss/theme.css"),
  "tailwindcss/preflight.css": require.resolve("tailwindcss/preflight.css"),
  "tailwindcss/utilities.css": require.resolve("tailwindcss/utilities.css"),
  "dipper-theme.css": client("tailwind-theme.css"),
};

/**
 * Preflight clears the browser's own styles. Custom apps came before it, and one that relies on a
 * heading's or a button's usual look must keep it, so only components start from it.
 */
const input = (kind: CodeKind): string => `
@layer theme, base, components, utilities;
@import "tailwindcss/theme.css" layer(theme);
${kind === "component" ? '@import "tailwindcss/preflight.css" layer(base);' : ""}
@import "tailwindcss/utilities.css" layer(utilities);
@import "dipper-theme.css";
`;

async function loadStylesheet(id: string, base: string) {
  const path = TAILWIND[id];
  if (path === undefined) {
    throw new CommandError("invalid_input", `Can't import the stylesheet ${id}.`);
  }
  return { path, base, content: await readFile(path, "utf8") };
}

/** Every word in the code that could be a class. Tailwind leaves out the ones that aren't. */
function wordsIn(files: Readonly<Record<string, string>>): string[] {
  const code = Object.entries(files).filter(([path]) => /\.(?:tsx|ts|jsx|js)$/u.test(path));
  return [...new Set(code.flatMap(([, text]) => text.match(/[^\s"'`]+/gu) ?? []))];
}

/** The Tailwind classes the code names, as CSS. */
export async function utilityStyles(
  kind: CodeKind,
  files: Readonly<Record<string, string>>,
): Promise<string> {
  const compiler = await compile(input(kind), { base: "/", loadStylesheet });
  return compiler.build(wordsIn(files));
}
