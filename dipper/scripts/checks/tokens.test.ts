import { beforeAll, describe, expect, test } from "bun:test";
import {
  classReader,
  inCode,
  inSheet,
  strayColors,
  unknownTokens,
  type ReadClass,
} from "./tokens.ts";

let readClass: ReadClass;
beforeAll(async () => {
  readClass = await classReader();
});

const values = (found: readonly { value: string; line: number }[]): string[] =>
  found.map(({ line, value }) => `${String(line)}: ${value}`);
const code = (...lines: string[]): string[] =>
  values(inCode("sample.tsx", lines.join("\n"), readClass));

describe("a class", () => {
  test("that writes a size, a corner, a shadow or a color is found, whatever comes before it", () => {
    expect(
      code(
        '<p className="flex text-[13px] md:text-sm" />',
        '<p className={cn("text-body rounded-lg", open && "rounded hover:shadow-md")} />',
        '<p className="bg-white hover:text-red-500 [&_a]:bg-[#fff]" />',
        "const LOOK = `p-2 text-lg ${tone}`;",
        '<p className="[font-size:13px] flex" />',
      ),
    ).toEqual([
      "1: text-[13px]",
      "1: md:text-sm",
      "2: rounded-lg",
      "2: rounded",
      "2: hover:shadow-md",
      "3: bg-white",
      "3: hover:text-red-500",
      "3: [&_a]:bg-[#fff]",
      "4: text-lg",
      "5: [font-size:13px]",
    ]);
  });

  test("that names no token is found, since it draws nothing", () => {
    expect(
      code('<p className="flex rounded-panel text-fg hover:outline-border-strong" />'),
    ).toEqual(["1: rounded-panel", "1: text-fg", "1: hover:outline-border-strong"]);
  });

  test("that writes its own timing, or asks for motion nothing makes, is found", () => {
    expect(
      code(
        '<p className="transition-colors duration-150 ease-out" />',
        '<p className="flex data-[state=open]:animate-in data-[side=top]:slide-in-from-top-2" />',
        '<p className="transition-[width] duration-move motion-reduce:transition-none" />',
        '<p className="flex animate-spin transition-opacity" />',
      ),
    ).toEqual([
      "1: duration-150",
      "1: ease-out",
      "2: data-[state=open]:animate-in",
      "2: data-[side=top]:slide-in-from-top-2",
    ]);
  });

  test("that draws its own focus ring, or leaves the spacing scale, is found", () => {
    expect(
      code(
        '<p className="focus-visible:ring-2 focus-visible:outline-ring has-focus:ring-ring" />',
        '<p className="pl-[7px] gap-[0.3rem]" />',
        '<p className="has-focus-visible:focus-ring focus-visible:outline-none ring-2" />',
        '<p className="p-1.5 -mx-px mt-[18px] pl-[max(1rem,4vw)]" />',
      ),
    ).toEqual([
      "1: focus-visible:ring-2",
      "1: focus-visible:outline-ring",
      "1: has-focus:ring-ring",
      "2: pl-[7px]",
      "2: gap-[0.3rem]",
    ]);
  });

  test("that takes its look from a token passes, as do a circle and a share of a color", () => {
    expect(
      code(
        '<p className="text-label text-fg-2 rounded-t-card shadow-pop bg-hover/60" />',
        '<p className="rounded-full rounded-[24%] shadow-none ring-3 text-center border" />',
        '<p className="[&_td]:shadow-[inset_0_1px_0_var(--theme-border)]" />',
        "<p className={`flex bg-look-${color}`} />",
      ),
    ).toEqual([]);
  });
});

describe("a style prop", () => {
  test("that writes a value is found, in either branch", () => {
    expect(
      code(
        '<p style={{ fontSize: 13, borderRadius: "3px" }} />',
        '<p style={{ boxShadow: on ? "0 0 4px var(--theme-info)" : "none" }} />',
        '<text fontSize={11} fill="white" stroke="#123456" />',
        'node.style.fontSize = "12px";',
        '<g style={{ transition: "opacity 0.15s" }} />',
      ),
    ).toEqual([
      "1: 13px",
      "1: 3px",
      "2: 0 0 4px var(--theme-info)",
      "3: 11px",
      "3: white",
      "3: #123456",
      "4: 12px",
      "5: opacity 0.15s",
    ]);
  });

  test("that reads a token or works its value out passes", () => {
    expect(
      code(
        '<p style={{ fontSize: "var(--theme-size-label)", borderRadius: "50%" }} />',
        "<p style={{ fontSize: size * 0.5, borderRadius: 0 }} />",
        '<g style={{ transition: "opacity var(--theme-quick) var(--theme-ease)" }} />',
        "<motion.g transition={{ duration: MOVE_MS / 1000 }} />",
        "// A comment may say #fff.",
        'const text = "Black and white, in 13px";',
      ),
    ).toEqual([]);
  });
});

test("a stylesheet's own values and the classes it applies are found", () => {
  const css = [
    "/* 13px, #fff */",
    ".a { font-size: 13px; color: #fff; border-radius: 9999px; }",
    ".b { font: 14px/1.5 serif; box-shadow: 0 1px 2px var(--theme-border); }",
    ".c { font-size: clamp(var(--theme-size-title), 4vw, var(--theme-size-display)); }",
    ".d { @apply flex text-sm text-foreground; }",
    ".e { transition: left var(--theme-move) var(--theme-ease), top 240ms linear 0s; }",
    ".f { transition: none; }",
    ".g { outline: 2px solid var(--theme-info); padding: 7px 10px; margin: 0 auto; }",
    ".h { outline: var(--theme-focus); padding: 0.375rem calc(100% - 82rem) 1px 24px; }",
  ].join("\n");
  expect(values(inSheet(css, readClass))).toEqual([
    "2: 13px",
    "2: #fff",
    "3: 14px/1.5 serif",
    "3: 0 1px 2px var(--theme-border)",
    "6: left var(--theme-move) var(--theme-ease), top 240ms linear 0s",
    "8: 2px solid var(--theme-info)",
    "8: 7px 10px",
    "5: text-sm",
  ]);
});

test("a token nothing defines is found", () => {
  const defined = new Set(["--theme-card"]);
  expect(
    values(
      unknownTokens("var(--theme-card)\nvar(--theme-panel) var(--theme-series-${n})", defined),
    ),
  ).toEqual(["2: --theme-panel"]);
});

test("a page that repeats the tokens' colors may use only colors they have", () => {
  expect(values(strayColors('<p fill="#f6f9fc" />\n<p fill="#abcdef" />', "#f6f9fc;"))).toEqual([
    "2: #abcdef",
  ]);
});
