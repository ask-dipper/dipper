// Usage events, as the registry records them for every surface (concept/measurement.md).
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context, Surface } from "../command.ts";
import { downloadDataset, runCommand } from "../registry.ts";
import type { UsageEvent } from "./events.ts";
import { memoryUsage } from "./memory.ts";
import { touchedApp } from "./record.ts";
import { usageLog } from "./store.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
let access: string;

beforeAll(async () => {
  access = await readAccessFile(repoDir);
});

const CLI: Surface = { name: "cli" };
const MCP: Surface = { name: "mcp" };
const SESSION: Surface = { name: "web", via: "session" };
const PICKER: Surface = { name: "web", via: "picker" };
const TOKEN: Surface = { name: "web", via: "token" };

/** A context whose clock moves 250 ms each time it is read, and the events its calls record. */
function recording(surface: Surface, email = "sam@acme.com") {
  const events: UsageEvent[] = [];
  let reads = 0;
  const context: Context = {
    person: findPerson(access, email),
    // No Cube listens here, so a command that asks Cube fails with `upstream`.
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    timezone: "America/New_York",
    weekStart: "monday",
    repoDir,
    now: () => new Date(Date.parse("2026-11-18T12:00:00.000Z") + 250 * reads++),
    surface,
    usage: { record: (event) => events.push(event), opened: async () => Promise.resolve([]) },
  };
  return { context, events };
}

describe("a command call", () => {
  it("is recorded once, with the command, person, surface, app, time taken, and outcome", async () => {
    const { context, events } = recording(SESSION);
    await runCommand("app.get", { app: "weekly-sales" }, context);
    expect(events).toEqual([
      {
        at: "2026-11-18T12:00:00.000Z",
        command: "app.get",
        person: "sam@acme.com",
        surface: "web",
        app: "weekly-sales",
        ms: 250,
        ok: true,
      },
    ]);
  });

  it("never records arguments, results, or text, only the fields of an event", async () => {
    const { context, events } = recording(CLI);
    const secret = "what did Dana Whitfield order";
    await runCommand("app.get", { app: "weekly-sales", note: secret }, context);
    await runCommand("app.get", { app: secret }, context);
    await runCommand("discover", { text: secret }, context);
    await runCommand("app.list", {}, context);
    expect(events).toHaveLength(4);
    for (const event of events) {
      expect(Object.keys(event).toSorted()).toEqual(
        ["app", "at", "command", "ms", "ok", "person", "surface"].toSorted(),
      );
    }
    // Neither the question, nor a title that only a result holds.
    expect(JSON.stringify(events)).not.toContain("Dana");
    expect(JSON.stringify(events)).not.toContain("Weekly sales");
    // Text in place of an app id isn't an app. app.get takes no note, so that call failed, and a
    // failed call names no app either.
    expect(events.map(({ app }) => app)).toEqual([null, null, null, null]);
  });

  it("is recorded when the surface refuses it", async () => {
    // A personal token only reads.
    const { context, events } = recording(TOKEN);
    await expect(runCommand("pin.add", { app: "weekly-sales" }, context)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(events).toMatchObject([{ command: "pin.add", app: null, ok: false }]);
  });

  it("is recorded without its app when it fails, since the app is then only what the caller typed", async () => {
    const { context, events } = recording(SESSION);
    await expect(runCommand("app.get", { app: "no-such-app" }, context)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    // Sam can't see it, so for Sam it isn't there either.
    await runCommand("app.get", { app: "margins" }, context);
    expect(events).toEqual([
      {
        at: "2026-11-18T12:00:00.000Z",
        command: "app.get",
        person: "sam@acme.com",
        surface: "web",
        app: null,
        ms: 250,
        ok: false,
      },
      expect.objectContaining({ command: "app.get", app: null, ok: false }),
    ]);
  });

  it("isn't recorded for a name that is no command, which is only what the caller typed", async () => {
    const { context, events } = recording(CLI);
    await runCommand("what did Dana order", {}, context);
    expect(events).toEqual([]);
  });

  it("records the streamed dataset download too", async () => {
    const { context, events } = recording(SESSION);
    await downloadDataset({ app: "weekly-sales", dataset: "by_channel" }, context);
    // No Cube listens, so the download fails, and a failed call names no app.
    expect(events).toMatchObject([{ command: "export.dataset", app: null, ok: false }]);
  });
});

describe("drawing an app", () => {
  const draw = async (context: Context) => {
    await runCommand("app.get", { app: "weekly-sales" }, context);
    await runCommand("theme.get", {}, context);
    await runCommand("calendar.get", {}, context);
    await runCommand("input.options", { app: "weekly-sales", input: "channel" }, context);
    await runCommand("dataset.run", { app: "weekly-sales", dataset: "by_channel" }, context);
    await runCommand("dataset.run", { app: "weekly-sales", dataset: "totals" }, context);
  };

  it("counts once, as the app being opened, on the web and in the external MCP's view", async () => {
    for (const surface of [SESSION, PICKER, MCP]) {
      const { context, events } = recording(surface);
      await draw(context);
      expect(events.map(({ command, app }) => [command, app])).toEqual([
        ["app.get", "weekly-sales"],
      ]);
    }
  });

  it("leaves browser draft checks out of usage and records explicit calls", async () => {
    for (const surface of [SESSION, CLI, TOKEN]) {
      const { context, events } = recording(surface, "maya@acme.com");
      const result = await runCommand(
        "app.draft.get",
        { app: "weekly-sales" },
        {
          ...context,
          drafts: memoryAppDrafts(),
        },
      );
      expect(result).toMatchObject({ ok: false, error: { code: "not_found" } });
      expect(events.map(({ command }) => command)).toEqual(
        surface === SESSION ? [] : ["app.draft.get"],
      );
    }
  });

  it("is a call of each command where no page draws: the CLI, and a script with a token", async () => {
    for (const surface of [CLI, TOKEN]) {
      const { context, events } = recording(surface);
      await draw(context);
      expect(events.map(({ command }) => command)).toEqual([
        "app.get",
        "theme.get",
        "calendar.get",
        "input.options",
        "dataset.run",
        "dataset.run",
      ]);
    }
  });
});

describe("touchedApp", () => {
  it("reads only an app id from the input", () => {
    expect(touchedApp({ app: "weekly-sales", dataset: "weekly" }, true)).toBe("weekly-sales");
    expect(touchedApp({ app: "Weekly sales for Dana" }, true)).toBeNull();
    expect(touchedApp({ question: "weekly-sales" }, true)).toBeNull();
  });
});

describe("the usage log", () => {
  const event: UsageEvent = {
    at: "2026-11-18T12:00:00.000Z",
    command: "app.list",
    person: "sam@acme.com",
    surface: "cli",
    app: null,
    ms: 3,
    ok: true,
  };

  it("doesn't make the command wait for the write", async () => {
    const store = memoryUsage();
    let written = (): void => undefined;
    const log = usageLog(
      {
        ...store,
        insert: async (each) => {
          await new Promise<void>((resolve) => (written = resolve));
          return store.insert(each);
        },
      },
      () => undefined,
    );
    const { context } = recording(CLI);
    await expect(runCommand("app.list", {}, { ...context, usage: log })).resolves.toMatchObject({
      ok: true,
    });
    expect(store.events()).toEqual([]);
    // Lets the write, which starts after the command answers, reach the store.
    await new Promise((resolve) => setImmediate(resolve));
    written();
    await log.settled();
    expect(store.events()).toMatchObject([{ command: "app.list" }]);
  });

  it("reports a store that throws instead of rejecting", async () => {
    const reported: unknown[] = [];
    const broken = new Error("Broken.");
    const log = usageLog(
      {
        ...memoryUsage(),
        insert: () => {
          throw broken;
        },
      },
      (error) => reported.push(error),
    );
    expect(() => {
      log.record(event);
    }).not.toThrow();
    await log.settled();
    expect(reported).toEqual([broken]);
  });
});
