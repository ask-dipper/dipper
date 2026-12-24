// The exact commands Claude, ChatGPT, and other MCP hosts can run on each profile
// (concept/external-mcp.md#profiles). A command is offered on both unless it says `mcp: false` or
// `mcp: "developer"`, so these lists are what keep a new command from reaching a third party's
// model by default.
import { describe, expect, it } from "bun:test";
import { commands } from "./registry.ts";
import { offers } from "./surface.ts";

const DECIDE =
  'A command\'s MCP offer changed. Decide whether Claude, ChatGPT, and other MCP hosts should run it. If not, give it `mcp: false`. If only on the developer profile, give it `mcp: "developer"` and add its name to the developer list. If on both, add its name to the analyst list and, for a write, describe it on the consent page (packages/ui/src/consent-coverage.test.ts).';

const READS = [
  "alert.from_dataset",
  "alert.get",
  "alert.list",
  "alert.preview",
  "alert.runs",
  "app.check",
  "app.draft.get",
  "app.filters",
  "app.get",
  "app.history",
  "app.list",
  "app.recent",
  "app.table.find",
  "app.workbook.preview",
  "app.workbook.read",
  "calendar.get",
  "code.read",
  "command.describe",
  "command.list",
  "context.get",
  "cube.list",
  "dataset.run",
  "discover",
  "docs.get",
  "docs.search",
  "event.list",
  "freshness.list",
  "guide.get",
  "guide.list",
  "home.metric.list",
  "home.metric.run",
  "hub.get",
  "hub.list",
  "input.options",
  "load.history",
  "load.history.preview",
  "load.list",
  "metric.list",
  "pin.list",
  "query.run",
  "run.get",
  "run.history",
  "run.list",
  "run.wait",
  "skill.get",
  "skill.list",
  "stats.anomaly",
  "stats.cluster",
  "stats.compare",
  "stats.correlate",
  "stats.drivers",
  "stats.trend",
  "term.list",
  "theme.get",
  "usage.status",
  "view.open",
  "view.screenshot",
  "whoami",
];

const WRITES = [
  "alert.create",
  "alert.pause",
  "alert.remove",
  "alert.resume",
  "alert.run",
  "alert.update",
  "app.create",
  "app.discard",
  "app.draft.undo",
  "app.edit",
  "app.publish",
  "app.restore_version",
  "app.set",
  "app.workbook.create",
  "app.workbook.edit",
  "app.workbook.refresh",
  "code.run",
  "context.publish",
  "event.publish",
  "event.remove",
  "hub.remove",
  "hub.save",
  "load.schedule",
  "load.start",
  "term.publish",
  "term.remove",
];

/** The reads the developer profile adds to the analyst profile's. */
const DEVELOPER_READS = [
  "access.list",
  "ai.model.list",
  "ai.settings.get",
  "app.component.get",
  "app.custom.check",
  "app.custom.get",
  "app.custom.interact",
  "cube.get",
  "cube.join.preview",
  "cube.view.get",
  "dagster.asset.list",
  "dagster.job.list",
  "dagster.sensor.list",
  "dbt.cleanup.list",
  "dbt.get",
  "dbt.project.get",
  "dbt.snapshot.get",
  "draft.check.get",
  "draft.get",
  "draft.list",
  "draft.preview",
  "draft.query",
  "event.preview",
  "hub.history",
  "lake.move.preview",
  "lineage.get",
  "load.cadence.preview",
  "load.history.trim.status",
  "load.schedule.preview",
  "mart.get",
  "mart.list",
  "mart.sql",
  "routine.get",
  "routine.list",
  "routine.runs",
  "run.logs",
  "schedule.status",
  "settings.get",
  "settings.list",
  "skill.preview",
  "skill.reference",
  "source.declared",
  "source.key.form",
  "source.key.list",
  "source.list",
  "source.pipe.diagnose.get",
  "source.pipe.get",
  "source.pipe.list",
  "source.table.empty.status",
  "source.tables",
  "stack.config",
  "stack.get",
  "term.preview",
  "toolkit.get",
  "usage.totals",
  "warehouse.catalog",
  "warehouse.get",
  "warehouse.query",
  "workspace.validate",
];

/** The writes the developer profile adds to the analyst profile's. */
const DEVELOPER_WRITES = [
  "access.edit",
  "access.person.invite",
  "ai.models.set",
  "app.copy",
  "app.custom.create",
  "app.custom.edit",
  "app.custom.test",
  "app.table.delete",
  "app.table.insert",
  "app.table.update",
  "cube.access.draft",
  "cube.change",
  "cube.draft",
  "cube.edit",
  "cube.join.add",
  "cube.join.remove",
  "cube.organize",
  "cube.remove",
  "cube.view.draft",
  "cube.view.edit",
  "cube.view.remove",
  "dbt.cleanup",
  "dbt.draft",
  "dbt.edit",
  "dbt.project.edit",
  "dbt.remove",
  "dbt.seed.draft",
  "dbt.seed.edit",
  "dbt.seed.remove",
  "dbt.snapshot.draft",
  "dbt.snapshot.edit",
  "dbt.snapshot.remove",
  "dimension.draft",
  "draft.check",
  "draft.discard",
  "draft.publish",
  "home.mirror.refresh",
  "hub.restore",
  "lake.move.start",
  "load.cadence.set",
  "load.history.cancel",
  "load.history.extend",
  "load.history.start",
  "load.history.trim.apply",
  "load.history.trim.preview",
  "load.history.trim.rebuild",
  "load.schedule.apply",
  "load.time.set",
  "metric.draft",
  "model.rename",
  "person.name.set",
  "routine.create",
  "routine.grant.revoke",
  "routine.pause",
  "routine.remove",
  "routine.resume",
  "routine.run",
  "routine.update",
  "run.cancel",
  "schedule.run",
  "segment.draft",
  "settings.set",
  "skill.publish",
  "skill.remove",
  "source.add",
  "source.data.remove",
  "source.declare",
  "source.key.remove",
  "source.pipe.diagnose",
  "source.pipe.draft",
  "source.pipe.remove",
  "source.pipe.test",
  "source.remove",
  "source.schedule.add",
  "source.set",
  "source.table.add",
  "source.table.data.remove",
  "source.table.empty.apply",
  "source.table.empty.preview",
  "source.table.options",
  "source.table.remove",
  "source.table.set",
  "stack.migrate",
  "theme.palette.set",
  "theme.series.set",
  "usage.limits.set",
];

/**
 * What the spec says no profile offers. A name that ends in a dot stands for every command that
 * starts with it.
 */
const NEVER = [
  // A key typed into a tool call would pass through the host's AI model.
  "source.key.set",
  "ai.key.",
  // An address decides who receives every conversation.
  "ai.provider.",
  "ai.model.test",
  // A person's own sign-in, so an app can't make or end credentials.
  "token.",
  "session.",
  "connection.",
  // These need the chat or the browser.
  "answer.",
  "app.add_answer",
  "view.set",
  // Hosts make their own files and read the web themselves.
  "export.",
  "web.read",
  // A person's own Home stays in Dipper.
  "pin.add",
  "pin.remove",
  "home.set",
  "home.offer.",
  "feedback.file",
  // Outside MCP servers are for Dipper's own chat and CLI.
  "mcp.",
];

const offeredOn = (profile?: "analyst" | "developer") =>
  commands.filter((command) =>
    offers({ name: "mcp", scope: "write", ...(profile === undefined ? {} : { profile }) }, command),
  );

const namesOf = (offered: typeof commands, reads: boolean): string[] =>
  offered
    .filter(({ effects }) => (effects === "read") === reads)
    .map(({ name }) => name)
    .toSorted();

describe.each([undefined, "analyst"] as const)(
  "the commands the external MCP offers the analyst profile (profile %s)",
  (profile) => {
    const offered = offeredOn(profile);

    it("are exactly the pinned reads", () => {
      expect(namesOf(offered, true), DECIDE).toEqual(READS.toSorted());
    });

    it("are exactly the pinned writes", () => {
      expect(namesOf(offered, false), DECIDE).toEqual(WRITES.toSorted());
    });
  },
);

describe("the commands the external MCP offers the developer profile", () => {
  const offered = offeredOn("developer");

  it("are the analyst reads and exactly the pinned developer reads", () => {
    expect(namesOf(offered, true), DECIDE).toEqual([...READS, ...DEVELOPER_READS].toSorted());
  });

  it("are the analyst writes and exactly the pinned developer writes", () => {
    expect(namesOf(offered, false), DECIDE).toEqual([...WRITES, ...DEVELOPER_WRITES].toSorted());
  });

  // The analyst profile's commands are among these, so this holds for both.
  it.each(NEVER)("leave out %s, as the spec says", (never) => {
    const matches = (name: string) =>
      never.endsWith(".") ? name.startsWith(never) : name === never;
    expect(commands.some(({ name }) => matches(name))).toBe(true);
    expect(offered.map(({ name }) => name).filter(matches)).toEqual([]);
  });

  it("include none that needs a web session, since refusal checks offers alone", () => {
    expect(offered.filter(({ webSession }) => webSession === true)).toEqual([]);
  });

  it("include no external command", () => {
    expect(offered.filter(({ effects }) => effects === "external")).toEqual([]);
  });
});
