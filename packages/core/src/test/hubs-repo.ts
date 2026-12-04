// A client repo for the hub commands' tests: the sales app, a margins app with a date range named
// period, and a hub over both.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import type { CubeConnection } from "../cube/client.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { memoryPins } from "../home/pins.ts";
import { clientRepo, contextIn } from "../commands/client-repo.ts";

/** The sales app, with a date range and a channel. */
const SALES = `id: sales
title: Weekly sales
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
inputs:
  range: { type: date_range, default: { operator: in_current, unit: month } }
  channel: { type: select, options: [web, pos] }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals, field: orders.count }
`;

/** An app only marketing sees, whose date range is named period. */
const ADS = `id: ads
title: Ads
access: { visibility: restricted, groups: [marketing] }
inputs:
  period: { type: date_range }
  channel: { type: number }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals, field: orders.count }
`;

/** A hub over both apps, which finance and marketing each see part of. */
export const HUB = `# Everything about revenue.
id: revenue
title: Revenue
apps:
  - sales
  - { app: ads, inputs: { range: period } }
filters:
  range: { type: date_range, default: { operator: in_current, unit: quarter } }
`;

export interface HubsRepo {
  readonly repoDir: string;
  readonly run: (email: string, name: string, input: unknown) => ReturnType<typeof runCommand>;
  readonly as: (email: string) => Context;
  /** The text of a hub's file. */
  readonly hubFile: (id?: string) => Promise<string>;
}

/** A client repo with its own history, holding the two apps and, unless left out, the hub. */
export async function hubsRepo(cube: CubeConnection, hub: string | null = HUB): Promise<HubsRepo> {
  const repoDir = await clientRepo(true, SALES);
  await mkdir(join(repoDir, "apps", "ads"), { recursive: true });
  await writeFile(join(repoDir, "apps", "ads", "app.yaml"), ADS);
  if (hub !== null) {
    await mkdir(join(repoDir, "hubs"), { recursive: true });
    await writeFile(join(repoDir, "hubs", "revenue.yaml"), hub);
  }
  await git(repoDir, ["add", "."]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Add the hub"]);
  const pins = memoryPins();
  const as = (email: string): Context => ({ ...contextIn(repoDir, email, cube), pins });
  return {
    repoDir,
    as,
    run: async (email, name, input) => runCommand(name, input, as(email)),
    hubFile: async (id = "revenue") => readFile(join(repoDir, "hubs", `${id}.yaml`), "utf8"),
  };
}
