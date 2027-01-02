// What custom code may not do, read from its text without running it (concept/custom-code.md). The
// compiler and the frame's own limits enforce the same rules; this says so early, in plain words.
import { importProblem } from "@dipper/contracts";

/** A file some editors save starts with a byte order mark. */
const STATEMENT = /(?:^|;)[ \t\uFEFF]*(?:import|export)\b/gm;
/**
 * What follows, up to the module it names: only names, braces and comments, so words on a page such
 * as from "old" aren't an import.
 */
const FROM =
  /^(?:(?:[\p{ID_Continue}$*{},\s]|\/\/.*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*?\bfrom)?\s*["']([^"']+)["']/u;
/** How far after the word to look, so a file of unfinished imports stays quick to read. */
const LONGEST_STATEMENT = 4000;
const DYNAMIC = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

const UNSAFE: readonly { readonly pattern: RegExp; readonly message: string }[] = [
  {
    pattern: /\bdocument\.cookie\b/,
    message: "references document.cookie, which is blocked in the sandbox",
  },
  {
    pattern: /\bwindow\.(?:parent|top)\b/,
    message: "references window.parent or window.top; use Dipper's SDK instead",
  },
  {
    pattern: /\b(?:localStorage|sessionStorage)\b/,
    message:
      "uses browser storage, which is blocked in the sandbox; use dipper.preferences instead",
  },
  {
    pattern: /\b(?:eval\s*\(|new\s+Function\b)/,
    message: "uses dynamic code evaluation (eval / new Function), which is disallowed",
  },
  {
    pattern: /\b(?:fetch|WebSocket|EventSource)\s*\(\s*["'`]https?:\/\//i,
    message: "makes an external network request, which is blocked by CSP",
  },
  {
    pattern: /\bnew\s+XMLHttpRequest\b/,
    message: "uses XMLHttpRequest, which is blocked by CSP",
  },
];

/** Every module the file imports, once each, by the name it uses. */
export function importsOf(content: string): string[] {
  const statements = [...content.matchAll(STATEMENT)].map(({ index, 0: { length } }) => {
    const start = index + length;
    return FROM.exec(content.slice(start, start + LONGEST_STATEMENT));
  });
  // Without semicolons, what follows an export can reach into the next line's import.
  const named = [...statements, ...content.matchAll(DYNAMIC)].flatMap((match) => match?.[1] ?? []);
  return [...new Set(named)];
}

const isRelative = (specifier: string): boolean =>
  specifier.startsWith("./") || specifier.startsWith("../");

/** Why the file can't run, from its imports and the browser features it names. */
export function sourceProblems(path: string, content: string): string[] {
  const imports = importsOf(content).flatMap((specifier) => {
    const problem = isRelative(specifier) ? undefined : importProblem(specifier);
    return problem === undefined ? [] : [`${path}: can't import ${problem}`];
  });
  const unsafe = UNSAFE.filter(({ pattern }) => pattern.test(content)).map(
    ({ message }) => `${path}: ${message}.`,
  );
  return [...imports, ...unsafe];
}
