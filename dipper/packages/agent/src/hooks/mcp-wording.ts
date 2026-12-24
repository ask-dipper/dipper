// What Dipper asks before calling an outside MCP server's tool, or changing which servers the chat
// can use and what their tools may do (concept/mcp-servers.md). The words are Dipper's own: a
// server's own title or description of a tool never reaches the question.
import { fieldsOf, listed } from "@dipper/core";
import type { WritePreview } from "../runtime.ts";
import type { Wording } from "./approval.ts";

const USE: Readonly<Record<string, string>> = {
  allow: "run without asking",
  ask: "ask first",
  never: "never run",
};

const textOf = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value, undefined, 2);

const useText = (use: unknown): string => USE[textOf(use)] ?? textOf(use);

/** The server's title where the workspace has one, or else its ID. */
const nameOf = (input: unknown, shown?: WritePreview): string =>
  shown?.title ?? String(fieldsOf(input).get("server"));

/** Characters that don't show, break a line, or turn text around, which JSON leaves as they are. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

/** The character as JSON would escape it: two escapes for one beyond the first 65,536. */
const escaped = (char: string): string =>
  char
    .split("")
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");

/**
 * An argument on one line, as JSON, so nothing in it can pass for a line of Dipper's own or push
 * the next one out of sight.
 */
const argumentLine = ([key, value]: readonly [string, unknown]): string =>
  `${JSON.stringify(key)}: ${JSON.stringify(value)}`.replaceAll(UNSEEN, escaped);

function callWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const sent = [...fieldsOf(fields.get("arguments"))];
  const count = `${String(sent.length)} ${sent.length === 1 ? "value" : "values"}`;
  return {
    question: `Run ${String(fields.get("tool"))} in ${nameOf(input, shown)}?`,
    allowing: [
      shown?.summary,
      sent.length === 0 ? "Sends nothing with it." : `Sends the ${count} above.`,
      "Takes effect there straight away.",
    ]
      .filter(Boolean)
      .join(" "),
    ...(sent.length === 0 ? {} : { sends: sent.map(argumentLine).join("\n") }),
  };
}

/** A line for each group or tool the change names. */
function useLines(input: unknown): string[] {
  const fields = fieldsOf(input);
  const groups = [
    ["Tools that only read", fields.get("reads")],
    ["Tools that can make changes", fields.get("changes")],
  ].flatMap(([label, use]) =>
    use === undefined
      ? []
      : [`${String(label)}: ${use === null ? "follow the workspace’s limit" : useText(use)}.`],
  );
  const tools = [...fieldsOf(fields.get("tools"))].map(([name, use]) => {
    const tool = name.replaceAll(UNSEEN, escaped);
    return use === null ? `${tool}: same as its group.` : `${tool}: ${useText(use)}.`;
  });
  return [...groups, ...tools];
}

const usesWording =
  (who: string) =>
  (input: unknown, shown?: WritePreview): Wording => ({
    question: `Change what ${nameOf(input, shown)}’s tools may do for ${who}?`,
    allowing: [...useLines(input), "Holds in every chat and routine, straight away."].join("\n"),
  });

/** What applies once an optional setting is cleared, where that isn't nothing. */
const UNSET: Readonly<Record<string, string>> = {
  scopes: "whatever the server asks for, which can be everything it offers",
  keyHeader: "the usual one, Authorization",
};

/** The settings a server is added or changed with, other than its ID. */
function settingLines(input: unknown): string[] {
  const labels: Readonly<Record<string, string>> = {
    title: "Name",
    url: "Address",
    signIn: "Sign-in",
    scopes: "Scopes",
    clientId: "Client ID",
    keyHeader: "Key header",
  };
  const signIn: Readonly<Record<string, string>> = {
    person: "each person as themselves",
    key: "one shared key",
    none: "none",
  };
  return [...fieldsOf(input)].flatMap(([key, value]) => {
    const label = labels[key];
    if (label === undefined) {
      return [];
    }
    if (value === null || (Array.isArray(value) && value.length === 0)) {
      return [`${label}: ${UNSET[key] ?? "none"}`];
    }
    // Escape before formatting: some list formatters add their own direction marks
    // around an item containing a bidirectional control.
    const said = Array.isArray(value)
      ? listed(value.map((item: unknown) => textOf(item).replaceAll(UNSEEN, escaped)))
      : textOf(value);
    const shown = key === "signIn" ? (signIn[said] ?? said) : said;
    return [`${label}: ${shown.replaceAll(UNSEEN, escaped)}`];
  });
}

const addWording = (input: unknown, shown?: WritePreview): Wording => ({
  question: `Add the MCP server ${nameOf(input, shown)}?`,
  allowing: [
    ...settingLines(input),
    ...(shown?.summary?.split("\n").map((line) => line.replaceAll(UNSEEN, escaped)) ?? []),
    "Everyone in the workspace can use it in chat. Tools that only read run without asking, and all others ask first.",
  ].join("\n"),
});

const editWording = (input: unknown, shown?: WritePreview): Wording => ({
  question: `Change the MCP server ${nameOf(input, shown)}?`,
  allowing: [
    ...settingLines(input),
    ...(fieldsOf(input).has("url")
      ? ["Saved keys and sign-ins stop working, so people sign in again."]
      : []),
    ...(shown?.summary === undefined ? [] : [shown.summary]),
    "Takes effect straight away.",
  ].join("\n"),
});

const removeWording = (input: unknown, shown?: WritePreview): Wording => ({
  question: `Remove the MCP server ${nameOf(input, shown)}?`,
  allowing:
    shown?.summary === undefined
      ? "The chat can’t use it any more. This also deletes its key, everyone’s sign-ins to it, and what its tools may do."
      : `The chat can’t use it any more. This also deletes everyone’s sign-ins to it, and what its tools may do. ${shown.summary}`,
});

export const MCP_WORDINGS: Readonly<
  Record<string, (input: unknown, shown?: WritePreview) => Wording>
> = {
  "mcp.call": callWording,
  "mcp.limit.set": usesWording("everyone"),
  "mcp.choice.set": usesWording("you"),
  "mcp.server.add": addWording,
  "mcp.server.edit": editWording,
  "mcp.server.remove": removeWording,
};
