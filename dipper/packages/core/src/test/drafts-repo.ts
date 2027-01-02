// A client repo for the draft commands' tests: the sales app with two components side by side, and
// one draft store that everyone in a test shares, as on one stack.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach } from "bun:test";
import type { AppOp } from "@dipper/contracts";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { memoryCheckRuns } from "../apps/custom/check-runs.ts";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn } from "./client-repo.ts";
import { fakeCube, type StartedCube } from "./fake-cube.ts";

/** The sales app li owns, with orders and margin side by side. */
const SALES = `# What sold each week.
id: sales
title: Weekly sales
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
datasets:
  totals: { measures: [orders.count, orders.cogs] } # both measures
layout:
  - {
      id: orders,
      type: kpi,
      title: Orders,
      at: { x: 0, y: 0, w: 6, h: 8 },
      dataset: totals,
      field: orders.count,
    }
  - {
      id: margin,
      type: kpi,
      title: Margin,
      at: { x: 6, y: 0, w: 6, h: 8 },
      dataset: totals,
      field: orders.cogs,
    }
`;

export interface DraftsRepo {
  readonly repoDir: string;
  readonly drafts: AppDraftStore;
  /** Runs a command as the person with this email. */
  readonly run: (email: string, name: string, input: unknown) => ReturnType<typeof runCommand>;
  readonly as: (email: string) => Context;
}

/** A client repo with its own history, holding the sales app. */
export async function draftsRepo(
  cube: CubeConnection,
  app = SALES,
  drafts: AppDraftStore = memoryAppDrafts(),
): Promise<DraftsRepo> {
  const repoDir = await clientRepo(true, app);
  const checkRuns = memoryCheckRuns();
  const customState = memoryCustomState();
  const as = (email: string): Context => ({
    ...contextIn(repoDir, email, cube),
    drafts,
    checkRuns,
    customState,
  });
  return {
    repoDir,
    drafts,
    as,
    run: async (email, name, input) => runCommand(name, input, as(email)),
  };
}

/** Creates a custom app as omar, publishes it, and shares it with the workspace. */
export async function shareCustomApp(
  repo: Pick<DraftsRepo, "run">,
  input: { readonly app: string; readonly [field: string]: unknown },
): Promise<void> {
  const { app } = input;
  for (const [name, given] of [
    ["app.create", { kind: "custom", ...input }],
    ["draft.publish", { kind: "app", name: app, version: 1 }],
    ["app.set", { app, visibility: "workspace" }],
  ] as const) {
    const outcome = await repo.run("omar@acme.com", name, given);
    if (!outcome.ok) {
      throw new Error(`Setup ${name} failed: ${outcome.error.message}`);
    }
  }
}

/**
 * A fake Cube for the file's tests, as fakeCube starts one. Before each test, everyone sees
 * orders.count and finance sees orders.cogs.
 */
export function salesCube(): StartedCube {
  const fake = fakeCube();
  beforeEach(() => {
    fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
    fake.members.set("finance", [{ name: "orders.cogs", kind: "measure" }]);
  });
  return fake;
}

/** How a command's input names an app: by kind and name where it takes other things too. */
export const namingApp = (command: string, app: string): Record<string, string> =>
  /^(?:draft|version)\./.test(command) ? { kind: "app", name: app } : { app };

/**
 * Leaves a slide deck's draft as one from before decks saved live, holding these changes: to the
 * published deck, or to `deck`, one that was never published.
 */
export async function leaveDeckDraft(
  { repoDir, drafts }: Pick<DraftsRepo, "repoDir" | "drafts">,
  { app, by, ops, deck }: { app: string; by: string; ops: readonly AppOp[]; deck?: string },
): Promise<void> {
  const at = new Date().toISOString();
  const text = deck ?? (await readFile(join(repoDir, "apps", app, "app.yaml"), "utf8"));
  const { version } = await drafts.get(app);
  await drafts.update(app, version, {
    app,
    base: { text, hash: deck === undefined ? hashOf(text) : null },
    entries: ops.map((op) => ({
      ...{ kind: "op", id: crypto.randomUUID(), by, at, fixedSections: true, op },
    })),
    ...{ createdAt: at, createdBy: by, updatedAt: at },
  });
}
