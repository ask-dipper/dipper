// The guidance people saved for an app, given to the agent before its first change to it
// (concept/skills.md#scoped-skills). Dipper looks it up itself, so following it never rests on the
// AI model remembering to. It arrives the way a command set's rules do (set-rules.ts).
import { createHash } from "node:crypto";
import type { RunAsk } from "@dipper/core";
import { changesApp, editedApp } from "../content/command-names.ts";
import type { AgentContext } from "../runtime.ts";

export interface GuidanceBlock {
  /** By its words, so guidance that covers two apps comes once, and again when someone edits it. */
  readonly key: string;
  readonly block: string;
  readonly stop: boolean;
}

/** The guidance for each app named, or for a new one where undefined. */
export async function guidanceBlocks(
  as: Pick<AgentContext, "guidance" | "origin">,
  apps: ReadonlySet<string | undefined>,
): Promise<GuidanceBlock[]> {
  const unattended = as.origin?.routine !== undefined;
  const found = await Promise.all([...apps].map(async (app) => as.guidance(app, unattended)));
  const blocks = found.flatMap((guidance) =>
    guidance === undefined
      ? []
      : [
          {
            key: `guidance:${createHash("sha256").update(guidance.text).digest("hex")}`,
            block: `<guidance>\n${guidance.text}\n</guidance>`,
            stop: guidance.stop,
          },
        ],
  );
  return [...new Map(blocks.map((each) => [each.key, each])).values()];
}

/** The apps these calls change. A new one has no name anyone could have saved guidance under. */
export const appsChanged = (asks: readonly RunAsk[]): ReadonlySet<string | undefined> =>
  new Set(
    asks.flatMap(({ command, input }) => (changesApp(command) ? [editedApp(command, input)] : [])),
  );
