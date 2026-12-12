// A client repo for the draft commands' tests: the sales app with two components side by side, and
// one draft store that everyone in a test shares, as on one stack.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach } from "bun:test";
import { git } from "../repo/git.ts";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn } from "../commands/client-repo.ts";
import { fakeCube, type StartedCube } from "./fake-cube.ts";

/** The sales app li owns, with orders and margin side by side. */
export const SALES = `# What sold each week.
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
  const as = (email: string): Context => ({ ...contextIn(repoDir, email, cube), drafts });
  return {
    repoDir,
    drafts,
    as,
    run: async (email, name, input) => runCommand(name, input, as(email)),
  };
}

/** Changes the sales app's file outside Dipper, as someone working in the repo, and commits it. */
export async function commitOutside(repoDir: string, text: string): Promise<void> {
  await writeFile(join(repoDir, "apps", "sales", "app.yaml"), text);
  const who = ["-c", "user.name=Dev", "-c", "user.email=dev@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--all", "--message=By hand"]);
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

/** A KPI on the totals dataset. */
export const kpi = (id: string, title: string): Record<string, unknown> => ({
  id,
  type: "kpi",
  title,
  dataset: "totals",
  field: "orders.count",
});

/** The two publish tests' edits: a trend KPI below the others, and the margin KPI retitled. */
export const addTrend = { op: "component.add", component: kpi("trend", "Revenue trend") };
export const retitleMargin = {
  op: "component.update",
  id: "margin",
  set: { title: "Cost of goods" },
};
