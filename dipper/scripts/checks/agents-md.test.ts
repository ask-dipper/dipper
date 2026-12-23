import { expect, test } from "bun:test";
import { agentsProblems } from "./agents-md.ts";

const known = new Set(["eslint.config.js", "pnpm check"]);
const exists = (name: string): boolean => known.has(name);

test("accepts rules that name existing checks or are advice", () => {
  const text = [
    "# Agent instructions",
    "",
    "- Use typed code. *(check: `eslint.config.js`, `pnpm check`)*",
    "- Read the spec first, and keep",
    "  changes small. *(advice)*",
  ].join("\n");
  expect(agentsProblems(text, exists)).toEqual([]);
});

test("rejects a rule with no marker", () => {
  expect(agentsProblems("- Write good code.", exists)).toEqual([
    'The rule "Write good code.…" must end with *(check: `name`)* or *(advice)*.',
  ]);
});

test("rejects a check that does not exist", () => {
  expect(agentsProblems("- Lint it. *(check: `lint.config.js`)*", exists)).toEqual([
    'The rule "Lint it. *(check: `lint.config.js`)*…" names `lint.config.js`, which is not a file or a pnpm script.',
  ]);
});

test("rejects a file over the line limit", () => {
  expect(agentsProblems("x\n".repeat(81), exists)).toEqual([
    "AGENTS.md has 81 lines. The limit is 80.",
  ]);
});
