// Files that contribute colors and shadows to the web client and its charts.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PACKAGES = fileURLToPath(new URL("../../..", import.meta.url));

export function styleSources(): string[] {
  return ["ui/src", "charts/src"]
    .flatMap((folder) =>
      readdirSync(`${PACKAGES}/${folder}`, { recursive: true, encoding: "utf8" })
        .map((file) => `${folder}/${file.replaceAll("\\", "/")}`)
        .filter((file) => /\.(?:ts|tsx|css)$/.test(file) && !/\.test\.tsx?$/.test(file)),
    )
    .toSorted();
}

export const readStyleSource = (file: string): string =>
  readFileSync(`${PACKAGES}/${file}`, "utf8");

/** The token sheet, without its comments. */
export const TOKENS_CSS = readStyleSource("ui/src/client/tokens.css").replaceAll(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** The --theme-* tokens of the first block whose selector is exactly the given one. */
export function tokens(selector: string): Map<string, string> {
  const start = TOKENS_CSS.indexOf(`\n${selector} {\n`);
  const body = TOKENS_CSS.slice(start, TOKENS_CSS.indexOf("}", start));
  return new Map(
    [...body.matchAll(/(--theme-[\w-]+):\s*([^;]+);/g)].map(([, name = "", value = ""]) => [
      name,
      value.trim(),
    ]),
  );
}
