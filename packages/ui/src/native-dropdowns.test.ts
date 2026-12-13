import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const NATIVE =
  /<select(?=[\s/>])|\b(?:createElement|jsx|jsxs)\s*\(\s*["']select["']|["'][^"'\n]*\/native-select(?:\.[jt]sx?)?["']/giu;

function nativeDropdowns(source: string): string[] {
  return [...source.matchAll(NATIVE)].map((match) => {
    const line = source.slice(0, match.index).split("\n").length;
    return `${String(line)}: ${match[0]}`;
  });
}

test("finds raw selects and imports of the native-select component", () => {
  expect(
    nativeDropdowns(
      `<select />\nimport { NativeSelect as Picker } from './native-select.tsx';\ncreateElement("select");\n<StyledSelect />`,
    ),
  ).toEqual(["1: <select", "2: './native-select.tsx'", '3: createElement("select"']);
});

test("Dipper uses styled menus instead of browser-native dropdowns", () => {
  const files = globSync(["src/**/*.{ts,tsx,html}", "*.html"], { cwd: PACKAGE }).filter(
    (file) => !/\.test\.tsx?$/u.test(file),
  );
  expect(files.some((file) => file.endsWith(".tsx"))).toBe(true);
  const found = files
    .toSorted()
    .flatMap((file) =>
      nativeDropdowns(readFileSync(`${PACKAGE}/${file}`, "utf8")).map((hit) => `${file}:${hit}`),
    );
  expect(found, "Use the shared Choice or a styled dropdown menu instead.").toEqual([]);
});
