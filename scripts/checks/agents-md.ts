// AGENTS.md stays short, and each rule in it names the checks that enforce it or is marked as
// advice. Agents skim long instruction files, and a rule with no check goes out of date.
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { resolve } from "node:path";
import { report, ROOT } from "./files.ts";

const MAX_LINES = 80;
const MARKER = /\*\((?:advice|check: (.+))\)\*$/;

/** Joins each top-level list item with its indented continuation lines. */
function listItems(lines: readonly string[]): string[] {
  const items: string[] = [];
  let current: string | undefined;
  for (const line of lines) {
    if (line.startsWith("- ")) {
      current = line;
      items.push(current);
    } else if (current !== undefined && /^\s+\S/.test(line)) {
      current = `${current} ${line.trim()}`;
      items[items.length - 1] = current;
    } else {
      current = undefined;
    }
  }
  return items;
}

/** Describes every problem in the text of AGENTS.md. */
export function agentsProblems(text: string, exists: (name: string) => boolean): string[] {
  const lines = text.trimEnd().split("\n");
  const problems: string[] = [];
  if (lines.length > MAX_LINES) {
    problems.push(
      `AGENTS.md has ${String(lines.length)} lines. The limit is ${String(MAX_LINES)}.`,
    );
  }
  for (const item of listItems(lines)) {
    const marker = MARKER.exec(item);
    const start = item.slice(2, 50);
    if (marker === null) {
      problems.push(`The rule "${start}…" must end with *(check: \`name\`)* or *(advice)*.`);
      continue;
    }
    for (const [, name = ""] of (marker[1] ?? "").matchAll(/`([^`]+)`/g)) {
      if (!exists(name)) {
        problems.push(
          `The rule "${start}…" names \`${name}\`, which is not a file or a pnpm script.`,
        );
      }
    }
  }
  return problems;
}

function isFileOrScript(name: string): boolean {
  if (name.startsWith("pnpm ")) {
    const manifest: unknown = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
    const scripts =
      typeof manifest === "object" && manifest !== null && "scripts" in manifest
        ? manifest.scripts
        : {};
    return typeof scripts === "object" && scripts !== null && name.slice(5) in scripts;
  }
  return existsSync(resolve(ROOT, name));
}

function claudeProblems(): string[] {
  const claude = resolve(ROOT, "CLAUDE.md");
  const linked =
    existsSync(claude) &&
    lstatSync(claude).isSymbolicLink() &&
    readlinkSync(claude) === "AGENTS.md";
  return linked
    ? []
    : ["CLAUDE.md must be a symbolic link to AGENTS.md, so both agents read one file."];
}

if (import.meta.main) {
  const text = readFileSync(resolve(ROOT, "AGENTS.md"), "utf8");
  report("agents-md", [...agentsProblems(text, isFileOrScript), ...claudeProblems()]);
}
