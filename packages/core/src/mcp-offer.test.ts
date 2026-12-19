// The exact commands Claude, ChatGPT, and other MCP hosts can run on each profile
// (concept/external-mcp.md#profiles). A command is offered on both unless it says `mcp: false` or
// `mcp: "developer"`, so these lists are what keep a new command from reaching a third party's
// model by default.
import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { commands } from "./registry.ts";
import { offers } from "./surface.ts";

const DECIDE =
  'A command\'s MCP offer changed. Decide whether Claude, ChatGPT, and other MCP hosts should run it. If not, give it `mcp: false`. If only on the developer profile, give it `mcp: "developer"` and add its name to the developer list. If on both, add its name to the analyst list and, for a write, describe it on the consent page (packages/ui/src/consent-coverage.test.ts).';

const READS = [
  "discover",
  "query.run",
  "stats.correlate",
  "stats.trend",
  "stats.anomaly",
  "stats.compare",
  "stats.cluster",
  "stats.drivers",
  "metric.list",
  "term.list",
  "event.list",
  "context.get",
  "skill.list",
  "skill.get",
  "app.list",
  "app.get",
  "app.filters",
  "app.workbook.read",
  "app.workbook.preview",
  "app.draft.get",
  "app.check",
  "app.history",
  "app.table.find",
  "hub.list",
  "hub.get",
  "input.options",
  "dataset.run",
  "theme.get",
  "calendar.get",
  "pin.list",
  "app.recent",
  "alert.list",
  "alert.get",
  "alert.preview",
  "alert.runs",
  "alert.from_dataset",
  "home.metric.list",
  "home.metric.run",
  "freshness.list",
  "cube.list",
  "load.list",
  "load.history",
  "run.list",
  "run.history",
  "run.get",
  "run.wait",
  "docs.search",
  "docs.get",
  "guide.list",
  "guide.get",
  "usage.status",
  "view.open",
  "command.list",
  "command.describe",
];

const WRITES = [
  "term.publish",
  "term.remove",
  "event.publish",
  "event.remove",
  "context.publish",
  "app.set",
  "app.create",
  "app.edit",
  "app.workbook.create",
  "app.workbook.edit",
  "app.workbook.refresh",
  "app.draft.undo",
  "app.discard",
  "app.publish",
  "app.restore_version",
  "hub.save",
  "hub.remove",
  "alert.create",
  "alert.update",
  "alert.pause",
  "alert.resume",
  "alert.remove",
  "load.start",
  "load.schedule",
];

/** The reads the developer profile adds to the analyst profile's. */
const DEVELOPER_READS = [
  "draft.get",
  "draft.list",
  "draft.check.get",
  "draft.preview",
  "cube.join.preview",
  "cube.get",
  "mart.list",
  "mart.get",
  "mart.sql",
  "lineage.get",
  "cube.view.get",
  "dbt.get",
  "dbt.snapshot.get",
  "dbt.cleanup.list",
  "term.preview",
  "event.preview",
  "skill.reference",
  "skill.preview",
  "hub.history",
  "app.custom.get",
  "app.custom.check",
  "access.list",
  "routine.list",
  "routine.get",
  "routine.runs",
  "stack.get",
  "toolkit.get",
  "warehouse.get",
  "warehouse.query",
  "lake.move.preview",
  "load.history.trim.status",
  "load.cadence.preview",
  "load.schedule.preview",
  "run.logs",
  "dagster.job.list",
  "dagster.sensor.list",
  "dagster.asset.list",
  "source.list",
  "source.tables",
  "source.declared",
  "source.key.form",
  "source.pipe.list",
  "source.pipe.get",
  "source.pipe.diagnose.get",
];

/** The writes the developer profile adds to the analyst profile's. */
const DEVELOPER_WRITES = [
  "draft.check",
  "draft.publish",
  "draft.discard",
  "metric.draft",
  "segment.draft",
  "cube.remove",
  "cube.join.add",
  "cube.join.remove",
  "cube.access.draft",
  "cube.edit",
  "dimension.draft",
  "cube.change",
  "model.rename",
  "cube.draft",
  "cube.view.draft",
  "cube.view.remove",
  "cube.view.edit",
  "dbt.draft",
  "dbt.edit",
  "dbt.remove",
  "dbt.cleanup",
  "dbt.snapshot.draft",
  "dbt.snapshot.edit",
  "dbt.snapshot.remove",
  "dbt.seed.draft",
  "dbt.seed.edit",
  "dbt.seed.remove",
  "skill.publish",
  "skill.remove",
  "app.copy",
  "app.custom.create",
  "app.custom.edit",
  "app.table.insert",
  "app.table.update",
  "app.table.delete",
  "hub.restore",
  "access.edit",
  "access.person.invite",
  "theme.series.set",
  "routine.create",
  "routine.update",
  "routine.pause",
  "routine.resume",
  "routine.remove",
  "routine.run",
  "routine.grant.revoke",
  "home.mirror.refresh",
  "lake.move.start",
  "load.history.extend",
  "load.history.trim.preview",
  "load.history.trim.apply",
  "load.history.trim.rebuild",
  "load.history.start",
  "load.history.cancel",
  "load.cadence.set",
  "load.schedule.apply",
  "load.time.set",
  "run.cancel",
  "source.declare",
  "source.key.remove",
  "source.add",
  "source.table.options",
  "source.table.estimate",
  "source.table.add",
  "source.table.remove",
  "source.table.data.remove",
  "source.remove",
  "source.data.remove",
  "source.schedule.add",
  "source.pipe.draft",
  "source.pipe.test",
  "source.pipe.diagnose",
  "source.pipe.remove",
];

/** Never on any profile: a key typed into a tool call would pass through the host's AI model. */
const NEVER = ["source.key.set", "token.create", "token.list", "token.revoke", "code.run"];

const offeredOn = (profile: "analyst" | "developer" | undefined) =>
  commands.filter((command) =>
    offers({ name: "mcp", scope: "write", ...(profile === undefined ? {} : { profile }) }, command),
  );

const namesOf = (offered: typeof commands, reads: boolean): string[] =>
  offered.filter(({ effects }) => (effects === "read") === reads).map(({ name }) => name);

const sorted = (names: readonly string[]): string[] => names.toSorted();

describe.each([undefined, "analyst"] as const)(
  "the commands the external MCP offers the analyst profile (profile %s)",
  (profile) => {
    const offered = offeredOn(profile);

    it("are exactly the pinned reads", () => {
      assert.deepEqual(sorted(namesOf(offered, true)), sorted(READS), DECIDE);
    });

    it("are exactly the pinned writes", () => {
      assert.deepEqual(sorted(namesOf(offered, false)), sorted(WRITES), DECIDE);
    });
  },
);

describe("the commands the external MCP offers the developer profile", () => {
  const offered = offeredOn("developer");

  it("are the analyst reads and exactly the pinned developer reads", () => {
    assert.deepEqual(
      sorted(namesOf(offered, true)),
      sorted([...READS, ...DEVELOPER_READS]),
      DECIDE,
    );
  });

  it("are the analyst writes and exactly the pinned developer writes", () => {
    assert.deepEqual(
      sorted(namesOf(offered, false)),
      sorted([...WRITES, ...DEVELOPER_WRITES]),
      DECIDE,
    );
  });

  it("leave out key entry, tokens, and code runs", () => {
    const names = new Set(offered.map(({ name }) => name));
    assert.deepEqual(
      NEVER.filter((name) => names.has(name)),
      [],
    );
  });

  it("include none that needs a web session, since refusal checks offers alone", () => {
    const needSession = offered.filter(({ webSession }) => webSession === true);
    assert.deepEqual(
      needSession.map(({ name }) => name),
      [],
      "A command that needs a signed-in web session must also say `mcp: false`.",
    );
  });

  it("include no external command", () => {
    assert.deepEqual(
      offered.filter(({ effects }) => effects === "external"),
      [],
    );
  });
});
