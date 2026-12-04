// The exact commands Claude, ChatGPT, and other MCP hosts can run (concept/external-mcp.md). A
// command is offered unless it says `mcp: false`, so this list is what keeps a new command from
// reaching a third party's model by default.
import { assert, describe, it } from "vitest";
import { commands } from "./registry.ts";
import { offers } from "./surface.ts";

const DECIDE =
  "A command's MCP offer changed. Decide whether Claude, ChatGPT, and other MCP hosts should run it. If not, give it `mcp: false`. If so, add its name to this list and, for a write, describe it on the consent page (packages/ui/src/server/consent-coverage.test.ts).";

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
  "app.draft.get",
  "app.check",
  "app.history",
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

/** Every command the external MCP offers a connection that may write. */
const offered = commands.filter((command) => offers({ name: "mcp", scope: "write" }, command));

const sorted = (names: readonly string[]): string[] => names.toSorted();

describe("the commands the external MCP offers", () => {
  it("are exactly the pinned reads", () => {
    const reads = offered.filter(({ effects }) => effects === "read").map(({ name }) => name);
    assert.deepEqual(sorted(reads), sorted(READS), DECIDE);
  });

  it("are exactly the pinned writes", () => {
    const writes = offered.filter(({ effects }) => effects !== "read").map(({ name }) => name);
    assert.deepEqual(sorted(writes), sorted(WRITES), DECIDE);
  });

  it("include none that needs a web session, since refusal checks offers alone", () => {
    const needSession = offered.filter(({ webSession }) => webSession === true);
    assert.deepEqual(
      needSession.map(({ name }) => name),
      [],
      "A command that needs a signed-in web session must also say `mcp: false`.",
    );
  });
});
