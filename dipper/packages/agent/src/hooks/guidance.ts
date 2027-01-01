// The instructions people saved for the workspace's apps, and for one app, given to the agent
// before its first change to it (concept/apps.md#instructions). Dipper looks them up itself, so
// following them never rests on the AI model remembering to. They arrive the way a command set's
// rules do (set-rules.ts).
import { createHash } from "node:crypto";
import type { RunAsk } from "@dipper/core";
import { changesApp, editedApp } from "../content/command-names.ts";
import type { AgentContext } from "../runtime.ts";

export interface GuidanceBlock {
  /** By its words, so the workspace's come once, and any come again when someone edits them. */
  readonly key: string;
  readonly block: string;
}

/** The instructions for each app named, or for a new one where undefined. */
export async function guidanceBlocks(
  as: Pick<AgentContext, "guidance">,
  apps: ReadonlySet<string | undefined>,
): Promise<GuidanceBlock[]> {
  const found = await Promise.all([...apps].map(async (app) => as.guidance(app)));
  return [...new Set(found.flat())].map((text) => ({
    key: `guidance:${createHash("sha256").update(text).digest("hex")}`,
    block: `<guidance>\n${text}\n</guidance>`,
  }));
}

/** The apps these calls change. A new one has no name anyone could have saved instructions under. */
export const appsChanged = (asks: readonly RunAsk[]): ReadonlySet<string | undefined> =>
  new Set(
    asks.flatMap(({ command, input }) => (changesApp(command) ? [editedApp(command, input)] : [])),
  );
