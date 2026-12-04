// list_apps' hubs (concept/external-mcp.md): the hubs the person can see, each with its apps in
// tab order, beside the apps app.list returns.
import type { CallToolResult } from "@modelcontextprotocol/server";
import Type from "typebox";
import { Value } from "typebox/value";
import { structured } from "./result.ts";

/** What a tool's extra step reaches: the person's commands, and where the server's failures go. */
export interface Follow {
  readonly run: (name: string, input: unknown) => Promise<CallToolResult>;
  readonly logError?: ((error: Error) => void) | undefined;
}

const Listed = Type.Object({ result: Type.Array(Type.Unknown()) });

/** The part of list_apps' input hub.list takes too. */
const Archived = Type.Object({ archived: Type.Optional(Type.Boolean()) });

function hubInput(args: unknown): { archived?: boolean } {
  return Value.Check(Archived, args) && args.archived !== undefined
    ? { archived: args.archived }
    : {};
}

function errorText(called: CallToolResult): string {
  return called.content.map((part) => (part.type === "text" ? part.text : "")).join(" ");
}

/**
 * list_apps' result with the hubs under `hubs`, so `result` stays the list of apps. Archived apps
 * come with the archived hubs. When the hubs can't be listed, `hubsError` says why, and the failure
 * is logged as the server's own, since app.list worked as the same person.
 */
export async function withHubs(
  apps: CallToolResult,
  args: unknown,
  { run, logError }: Follow,
): Promise<CallToolResult> {
  const listed = apps.structuredContent;
  if (apps.isError === true || !Value.Check(Listed, listed)) {
    return apps;
  }
  const hubs = await run("hub.list", hubInput(args));
  const found = hubs.structuredContent;
  if (hubs.isError !== true && Value.Check(Listed, found)) {
    return structured({ ...listed, hubs: found.result });
  }
  const why = hubs.isError === true ? errorText(hubs) : "hub.list returned no list.";
  logError?.(new Error(`list_apps couldn't list hubs: ${why}`));
  return structured({ ...listed, hubsError: `The hubs couldn't be listed: ${why}` });
}
