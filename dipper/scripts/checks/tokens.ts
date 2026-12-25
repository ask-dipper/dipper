// The design token check. A type size, a corner, a shadow, the focus ring, a transition's timing and
// a color come from the --theme-* tokens in packages/ui/src/client/tokens.css, so the interface keeps
// one look and a theme or a mode changes all of it (DESIGN.md). Space comes from Tailwind's scale. It reads what a browser would: Tailwind classes as the CSS they
// compile to, stylesheets, and style props. One set of rules covers all three.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { __unstable__loadDesignSystem as loadDesignSystem } from "tailwindcss";
import ts from "typescript";
import { repoFiles, report, ROOT } from "./files.ts";

const CLIENT = "packages/ui/src/client/";
/** The one file that writes values. */
const TOKENS = `${CLIENT}tokens.css`;
/** Served while the web app is down, so it can't load the tokens and repeats their colors. */
const STANDALONE = `${CLIENT}states/maintenance.html`;

const SCANNED =
  /^packages\/(?:(?:ui|charts|app-kit)\/src\/.*\.(?:tsx?|css|html)|ui\/[\w-]+\.html)$/;
const TEST = /\.test\.tsx?$/;

/** Values that may stay in a file, each with a reason. An entry nothing uses fails. */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  // SVG mask stops, where white means "show this part", whatever the theme.
  "packages/charts/src/grid.tsx": ["white"],
  // Words inside a diagram, in the drawing's own units, which scale with it.
  "packages/ui/src/docs/styles.css": ["9.5px", "10.5px", "11.5px", "13px", "14.5px", "17px"],
  // The bird's head and eye follow the pointer, so they keep up with it.
  "packages/ui/src/client/brand/bird.tsx": [
    "transform 90ms var(--theme-ease)",
    "transform 70ms var(--theme-ease)",
  ],
  // Home's sun crosses the sky slowly when the hour changes.
  "packages/ui/src/client/pages/home/home.css": ["transform 1200ms var(--theme-ease)"],
  // The line around the part of a document that a question is about, which is not focus.
  "packages/ui/src/client/document/document.css": ["1.5px solid var(--theme-info)"],
};

const read = (file: string): string => readFileSync(resolve(ROOT, file), "utf8");

/** The text with its comments blanked, keeping every line where it was. */
const withoutComments = (text: string): string =>
  text.replaceAll(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (comment) =>
    comment.replaceAll(/[^\n]/g, " "),
  );

const NAMED = "white|black|red|green|blue|yellow|orange|purple|pink|gray|grey";
/** A hex color, but not an HTML entity such as &#39;, a color function, or a color's name. */
const COLOR = new RegExp(
  String.raw`(?<![&\w-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b(?!;)` +
    String.raw`|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^)]*\)|(?<![\w-])(?:${NAMED})(?![\w-])`,
  "g",
);
/** Tailwind's own palette. Dipper's colors compile to the token they stand for. */
const STOCK_COLOR = /var\(--color-[\w-]+/g;
/** Tailwind's way to say no shadow. */
const CLEAR = "#0000";

/** A size, a corner or a shadow that is the token itself, or none, or a share of what's around it. */
const RELATIVE = String.raw`|0|inherit|initial|unset|[\d.]+(?:em|%)`;
interface Family {
  readonly property: RegExp;
  readonly allows: RegExp;
  readonly use: string;
}
const FAMILIES: readonly Family[] = [
  {
    property: /^font(?:-size)?$/,
    allows: new RegExp(String.raw`^(?:${RELATIVE}|smaller|larger)$|var\(--theme-size-[a-z]+\)`),
    use: "a type size: text-display, headline, title, lead, body, label, caption or badge, or var(--theme-size-*)",
  },
  {
    property: /^border-(?:(?:top|bottom|start|end)-(?:left|right|start|end)-)?radius$/,
    // A pill's infinite corner is as round as it can be, whatever its size.
    allows: new RegExp(
      String.raw`^(?:(?:${RELATIVE}|0px|9999px|calc\(infinity \* 1px\)|var\(--theme-radius-[a-z]+\))\s*)+$`,
    ),
    use: "a corner: rounded-card, control, md, chip, mark, full or none, or var(--theme-radius-*)",
  },
  {
    property: /^(?:box-shadow|--tw-shadow|--tw-inset-shadow|--tw-drop-shadow(?:-size)?)$/,
    // An unblurred line inside the edge is a border drawn where a border can't be.
    allows:
      /^(?:none|initial|inherit|0 0 #0000|var\(--theme-shadow-[a-z]+\)|var\(--tw-[\s\S]*|inset (?:0|-?[12]px) (?:0|-?[12]px) 0 [\s\S]*)$/,
    use: "a shadow: shadow-card, pop, panel or none, or var(--theme-shadow-*)",
  },
  {
    property: /^(?:transition(?:-duration|-timing-function)?|--tw-duration|--tw-ease)$/,
    // Any value with no time and no easing of its own.
    allows:
      /^(?![\s\S]*(?:(?<![\w.-])(?!0m?s)[\d.]+m?s\b|(?<![\w-])(?:ease|linear|steps|cubic-bezier)\b|var\(--ease-))/,
    use: "a transition as it comes, or duration-move for a change of place or size, or var(--theme-quick), var(--theme-move) and var(--theme-ease)",
  },
  {
    property: /^outline$/,
    // A transparent one is how outline-hidden leaves it to high contrast mode.
    allows: /^(?:2px solid transparent$|(?![\s\S]*(?<![\w.-])[\d.]+(?:px|r?em)))/,
    use: "the focus ring every control has, or var(--theme-focus)",
  },
  {
    property: /^(?:padding|margin|(?:row-|column-)?gap)(?:-[a-z]+)*$/,
    // Every length in it is a whole number of half steps, or a hairline of 1px.
    allows:
      /^(?![\s\S]*(?<![\w.])(?!(?:1|\d*[02468])px|\d*(?:\.(?:0|125|25|375|5|625|75|875)0*)?rem)[\d.]+(?:px|rem))/,
    use: "a step of the spacing scale, 4px or half of one, such as p-3, gap-1.5 or 6px",
  },
];

interface Problem {
  /** What the file says, such as text-[13px] or #fff. */
  readonly value: string;
  readonly problem: string;
}

/** Each part of a property's value that is written out where a token belongs. */
export function problemsIn(property: string, value: string): Problem[] {
  const text = value.trim();
  const family = FAMILIES.find((each) => each.property.test(property));
  if (family !== undefined && !family.allows.test(text)) {
    return [{ value: text, problem: `Use ${family.use}.` }];
  }
  return [...(text.match(COLOR) ?? []), ...(text.match(STOCK_COLOR) ?? [])]
    .filter((color) => color !== CLEAR)
    .map((color) => ({
      value: color,
      problem: "Use a color token, such as text-fg-2 or var(--theme-text-2).",
    }));
}

interface Found extends Problem {
  readonly line: number;
}

/** Every declaration of a stylesheet, with the line its property is on. */
function declarations(css: string): { property: string; value: string; line: number }[] {
  return [...css.matchAll(/(?<=[;{}]\s*)([\w-]+)\s*:([^;{}]*)(?=[;}])/g)].map((match) => ({
    property: match[1] ?? "",
    value: match[2] ?? "",
    line: css.slice(0, match.index).split("\n").length,
  }));
}

/** What a stylesheet, or a page's own styles, write out. */
export function inStyles(css: string): Found[] {
  return declarations(withoutComments(css)).flatMap(({ property, value, line }) =>
    problemsIn(property, value).map((problem) => ({ line, ...problem })),
  );
}

/** Whether a word is a Tailwind class, and what is wrong with it when it is. */
export type ReadClass = (word: string) => { readonly known: boolean; readonly problem?: string };

/** Reads classes with the web app's own theme. */
export async function classReader(): Promise<ReadClass> {
  const require = createRequire(resolve(ROOT, "packages/ui/package.json"));
  const system = await loadDesignSystem('@import "tailwindcss";\n@import "./tailwind-theme.css";', {
    base: resolve(ROOT, CLIENT),
    loadStylesheet: async (id, base) => {
      const path = id.startsWith(".") ? resolve(base, id) : require.resolve(`${id}/index.css`);
      return Promise.resolve({ path, base, content: readFileSync(path, "utf8") });
    },
  });
  const compile = (word: string): ReturnType<ReadClass> => {
    const css = system.candidatesToCss([word])[0] ?? null;
    if (css === null) {
      return { known: false };
    }
    // The starting values Tailwind registers for its own variables are not the class's.
    const [found] = inStyles(css.replaceAll(/@property [^{]*\{[^}]*\}/g, ""));
    return found === undefined ? { known: true } : { known: true, problem: found.problem };
  };
  const seen = new Map<string, ReturnType<ReadClass>>();
  return (word) => {
    const known = seen.get(word) ?? compile(word);
    seen.set(word, known);
    return known;
  };
}

/** The CSS name of a style prop, such as font-size for fontSize. */
const cssName = (name: string): string =>
  name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The values a style may take that the code writes out. A worked-out one, such as `size * 0.5`, is not. */
function literals(node: ts.Expression | undefined): string[] {
  if (node === undefined) {
    return [];
  }
  if (ts.isJsxExpression(node)) {
    return literals(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  }
  if (ts.isNumericLiteral(node)) {
    return [node.text === "0" ? "0" : `${node.text}px`];
  }
  return ts.isStringLiteralLike(node) ? [node.text] : [];
}

/** The name and value of a style prop, an SVG attribute, or a style that code sets. */
function named(node: ts.Node): [ts.Node, ts.Expression | undefined] | undefined {
  if (ts.isPropertyAssignment(node) || ts.isJsxAttribute(node)) {
    return [node.name, node.initializer];
  }
  const sets = ts.isBinaryExpression(node) && ts.isPropertyAccessExpression(node.left);
  return sets && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ? [node.left.name, node.right]
    : undefined;
}

/** What a style prop writes out. Its colors are found with every other string's. */
function inProp(node: ts.Node): Problem[] {
  const [name, initializer] = named(node) ?? [];
  const property = name === undefined ? "" : cssName(name.getText());
  return FAMILIES.some((family) => family.property.test(property))
    ? literals(initializer).flatMap((value) => problemsIn(property, value))
    : [];
}

/** A name that asks for a color, a size, a corner, a shadow or motion, and isn't a CSS property's own. */
const LOOK =
  /^(?:[^\s:]+:)*(?:bg|text|border|fill|stroke|rounded|shadow|ring|outline|divide|decoration|caret|accent|placeholder|from|via|to|animate|fade|zoom|slide|duration|ease)-(?!opacity|width|color|radius)[a-z][\w-]*[a-z\d]$/;

/** A focus ring drawn by hand: a ring or an outline that shows only with focus. */
const OWN_FOCUS =
  /(?:^|:)(?:has-)?focus[^\s:]*:(?:[^\s:]+:)*(?:ring|outline)(?!-(?:none|hidden)$)(?:-|$)/;

/** What the classes in a string write out, and those that name nothing. */
function inClasses(words: readonly string[], readClass: ReadClass): Problem[] {
  const classes = words.map((word) => ({ word, ...readClass(word) }));
  const isList = classes.some(({ known }) => known);
  return classes.flatMap(({ word, known, problem }) => {
    if (problem !== undefined) {
      return [{ value: word, problem }];
    }
    if (known && OWN_FOCUS.test(word)) {
      return [
        {
          value: word,
          problem:
            "Every control has the focus ring already. For a box around a field, use has-focus-visible:focus-ring.",
        },
      ];
    }
    return isList && !known && LOOK.test(word)
      ? [
          {
            value: word,
            problem: "Neither Tailwind nor a token makes this class, so it does nothing.",
          },
        ]
      : [];
  });
}

/** What one string writes out: its classes, then any color outside them. */
function inText(text: string, readClass: ReadClass): Problem[] {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const rest = words.filter((word) => !readClass(word).known).join(" ");
  // A color's name is a color only as the whole value, such as fill="white".
  const colors = problemsIn("", rest).filter(
    ({ value }) => !/^[a-z]+$/.test(value) || value === text,
  );
  return [...inClasses(words, readClass), ...colors];
}

/** What code writes out, in its style props and its strings. */
export function inCode(file: string, text: string, readClass: ReadClass): Found[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Found[] = [];
  const visit = (node: ts.Node): void => {
    const isText =
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node);
    const problems = [...inProp(node), ...(isText ? inText(node.text, readClass) : [])];
    if (problems.length > 0) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      found.push(...problems.map((problem) => ({ line, ...problem })));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Colors a page that can't load the tokens repeats, and that no token has. */
export function strayColors(page: string, tokens: string): Found[] {
  return withoutComments(page)
    .split("\n")
    .flatMap((text, index) =>
      [...text.matchAll(/(?<=["\s])#[0-9a-f]{6}\b/gi)]
        .filter(([color]) => !tokens.includes(color))
        .map(([color]) => ({ line: index + 1, value: color, problem: "No token has this color." })),
    );
}

/** What a stylesheet writes out, in its own rules and in the classes it applies. */
export function inSheet(css: string, readClass: ReadClass): Found[] {
  const applied = [...withoutComments(css).matchAll(/@apply ([^;]*);/g)].flatMap((match) =>
    inClasses((match[1] ?? "").split(/\s+/), readClass).map((problem) => ({
      line: css.slice(0, match.index).split("\n").length,
      ...problem,
    })),
  );
  return [...inStyles(css), ...applied];
}

/** The tokens a file reads that nothing defines, so they have no value. */
export function unknownTokens(text: string, defined: ReadonlySet<string>): Found[] {
  return [...text.matchAll(/var\((--theme-[\w-]*[a-z\d])(?=\s*[,)])/g)]
    .filter(([, token = ""]) => !defined.has(token))
    .map((match) => ({
      line: text.slice(0, match.index).split("\n").length,
      value: match[1] ?? "",
      problem: "tokens.css has no such token.",
    }));
}

/** Every value written out in a file, whether or not it is allowed. */
function inFile(file: string, readClass: ReadClass): Found[] {
  const text = read(file);
  if (file === STANDALONE) {
    return strayColors(text, read(TOKENS));
  }
  if (file === TOKENS) {
    return [];
  }
  return /\.tsx?$/.test(file) ? inCode(file, text, readClass) : inSheet(text, readClass);
}

if (import.meta.main) {
  const readClass = await classReader();
  const defined = new Set(read(TOKENS).match(/--theme-[\w-]+(?=\s*:)/g));
  const found = repoFiles()
    .filter((file) => SCANNED.test(file) && !TEST.test(file))
    .flatMap((file) =>
      [...inFile(file, readClass), ...unknownTokens(read(file), defined)].map((each) => ({
        file,
        ...each,
      })),
    );
  const allowed = ({ file, value }: { file: string; value: string }): boolean =>
    ALLOWED[file]?.includes(value) ?? false;
  const unused = Object.entries(ALLOWED).flatMap(([file, values]) =>
    values
      .filter((value) => !found.some((each) => each.file === file && each.value === value))
      .map(
        (value) => `ALLOWED lists ${value} in ${file}, which no longer has it. Remove the entry.`,
      ),
  );
  report("tokens", [
    ...found
      .filter((each) => !allowed(each))
      .map(({ file, line, value, problem }) => `${file}:${String(line)}: ${value}: ${problem}`),
    ...unused,
  ]);
}
