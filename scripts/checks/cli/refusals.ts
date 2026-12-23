// Core never sends someone to a file or to the web app for something Dipper can do: it names the
// command. This finds the words that do.
import ts from "typescript";
import type { Problems } from "./exceptions.ts";
import { inPackages, walk, type Tree } from "./tree.ts";

/** Telling someone to change a file themselves. "Written by hand" only says how a file came to be. */
const BY_HAND =
  /\b(?:add|edit|change|fix|put|set|write|operator writes|(?:is|are|it's) (?:changed|edited|renamed|written))\b(?:(?!written by hand)[^.])*\b(?:by hand|in the client repo|settings folder)\b/i;
/** Sending someone to the web app. */
const WEB_ONLY =
  /\b(?:(?:sign(?:ed)? in to|needs?|use|go to) Dipper['’]s web app|open (?:the|it|this) [\w ]*in Dipper['’]s web (?:app|server))\b/i;
/** Ruling a way out, or giving the CLI as another. */
const FINE = /\bnever\b|\bCLI\b/i;

/** The sentences in a text that send someone away from the command line. */
export function sendsAway(text: string): string[] {
  return text
    .split(/(?<=[.:]) /)
    .filter(
      (sentence) => !FINE.test(sentence) && (BY_HAND.test(sentence) || WEB_ONLY.test(sentence)),
    );
}

/** The words of a string, with each value it takes as an ellipsis. */
function wordsOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) {
    return node.text;
  }
  return ts.isTemplateExpression(node)
    ? node.templateSpans.reduce((text, { literal }) => `${text}…${literal.text}`, node.head.text)
    : undefined;
}

const LONGEST = 100;

/** Every sentence in core's strings that sends someone to a file or the web app. */
export function refusalProblems(tree: Tree): Problems {
  const problems = new Map<string, string>();
  for (const [file, source] of tree.files) {
    if (!inPackages(file, ["core"])) {
      continue;
    }
    walk(source, (node) => {
      for (const sentence of sendsAway(wordsOf(node) ?? "")) {
        problems.set(
          `${file} ${sentence.trim().slice(0, LONGEST)}`,
          `${file} sends someone away from Dipper's commands: "${sentence.trim()}" Name the command that does it.`,
        );
      }
    });
  }
  return problems;
}
