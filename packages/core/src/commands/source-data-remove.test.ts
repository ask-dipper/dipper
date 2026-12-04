// source.data.remove (concept/connectors.md#removing-a-sources-data): starts Pipelines' source_drop
// with the source's name, never a table's, once the source is off and none of its runs is in
// flight, for developers from the chat and the CLI.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "../command.ts";
import { DROPS, type Drops } from "../loads/drop-runner.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import type { ActiveRun, Runs } from "../dagster/run-reader.ts";
import { messageOf, setUp } from "../test/sources.ts";

const AUTHOR = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
const TAGS = { "dipper/started-by": "omar@acme.com", "dipper/surface": "web" };

/** Dagster's runs in flight, as run.list reads them. */
function runsWith(active: ActiveRun[]): Runs {
  return {
    active: vi.fn<Runs["active"]>().mockResolvedValue({ runs: active }),
    get: vi.fn<Runs["get"]>(),
    history: vi.fn<Runs["history"]>(),
    logs: vi.fn<Runs["logs"]>(),
    cancel: vi.fn<Runs["cancel"]>(),
  };
}

const run = (id: string, job: string): ActiveRun => ({
  id,
  job,
  status: "running",
  queuedAt: "2026-11-18T13:00:00.000Z",
});

/** The client repo and Pipelines' library, with a Dagster that starts drops and runs nothing. */
async function dropping(email?: string, active: ActiveRun[] = []) {
  const set = await setUp(email);
  const start = vi.fn<Drops["start"]>().mockResolvedValue({ id: "drop-1", status: "queued" });
  const context: Context = { ...set.context, drops: { start }, runs: runsWith(active) };
  return { ...set, context, start };
}

/** Commits the change to a file in the client repo: its text, or its deletion. */
async function commit(repoDir: string, file: string, text: string | undefined): Promise<void> {
  await mkdir(join(repoDir, file, ".."), { recursive: true });
  await (text === undefined ? rm(join(repoDir, file)) : writeFile(join(repoDir, file), text));
  await git(repoDir, ["add", "--all"]);
  await git(repoDir, [...AUTHOR, "commit", "--quiet", `--message=Change ${file}`]);
}

describe("source.data.remove", () => {
  it("starts source_drop with the name of a source that is off, and no table", async () => {
    const { context, start } = await dropping();
    const removed = await runCommand("source.data.remove", { source: "klaviyo" }, context);
    expect(removed).toMatchObject({
      ok: true,
      result: { source: "klaviyo", drop: { id: "drop-1", status: "queued" } },
    });
    expect(JSON.stringify(removed)).toContain("run.wait waits for it");
    expect(start).toHaveBeenCalledExactlyOnceWith(DROPS.sourceData, "klaviyo", TAGS, undefined);
  });

  it("names a connection as <source>.<connection>", async () => {
    const { context, start } = await dropping();
    const input = { source: "bigquery", connection: "goodday" };
    const removed = await runCommand("source.data.remove", input, context);
    expect(removed).toMatchObject({ ok: true, result: { source: "bigquery.goodday" } });
    expect(start.mock.calls[0]?.[1]).toBe("bigquery.goodday");
  });

  it("refuses while client.yaml turns the source on, before starting anything", async () => {
    const { context, start } = await dropping();
    const removed = await runCommand("source.data.remove", { source: "shopify_orders" }, context);
    expect(removed).toEqual({
      ok: false,
      error: {
        code: "conflict",
        message:
          "shopify_orders's data stays. client.yaml turns it on: source.remove turns it off first.",
      },
    });
    expect(start).not.toHaveBeenCalled();
  });

  it("refuses while a run of its jobs is queued or running, and not for other sources' runs", async () => {
    const active = [run("r-1", "klaviyo_load"), run("r-2", "shopify_orders_dlt_load")];
    const { context, start } = await dropping(undefined, active);
    const removed = await runCommand("source.data.remove", { source: "klaviyo" }, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(removed)).toContain(
      "Runs of its jobs are queued or running: r-1 (klaviyo_load, running).",
    );
    expect(messageOf(removed)).not.toContain("r-2");
    expect(start).not.toHaveBeenCalled();
  });

  it("is for developers, and not on external MCP", async () => {
    const editor = await dropping("li@acme.com");
    const asEditor = await runCommand("source.data.remove", { source: "klaviyo" }, editor.context);
    expect(asEditor).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const { context, start } = await dropping();
    const mcp: Context = { ...context, surface: { name: "mcp", scope: "write" } };
    const onMcp = await runCommand("source.data.remove", { source: "klaviyo" }, mcp);
    expect(onMcp).toMatchObject({ ok: false, error: { code: "unknown_command" } });
    const chat: Context = { ...context, surface: { name: "chat" } };
    expect(await runCommand("source.data.remove", { source: "klaviyo" }, chat)).toMatchObject({
      ok: true,
    });
    expect(editor.start).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledOnce();
  });

  it("starts the drop of a pipe source.pipe.remove unpublished, by the pipe's name", async () => {
    const { context, repoDir, start } = await dropping();
    await commit(repoDir, "pipes/helpdesk.yaml", "resources: []\n");
    await commit(repoDir, "pipes/helpdesk.yaml", undefined);
    const removed = await runCommand("source.data.remove", { source: "helpdesk" }, context);
    expect(removed).toMatchObject({ ok: true, result: { source: "helpdesk" } });
    expect(start.mock.calls[0]?.[1]).toBe("helpdesk");
  });

  it("refuses a pipe client.yaml still lists, or whose load is running", async () => {
    const { context, repoDir, start } = await dropping(undefined, [
      run("r-3", "pipe_helpdesk_load"),
    ]);
    await commit(repoDir, "pipes/helpdesk.yaml", "resources: []\n");
    const yaml = "version: 1\nclient: acme\npipes:\n  helpdesk:\n    cadence: daily\n";
    await commit(repoDir, "client.yaml", yaml);
    const removed = await runCommand("source.data.remove", { source: "helpdesk" }, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(removed)).toBe(
      "helpdesk's data stays. client.yaml turns it on: source.pipe.remove turns it off first. Runs of its jobs are queued or running: r-3 (pipe_helpdesk_load, running). run.cancel stops them, or they end by themselves.",
    );
    expect(start).not.toHaveBeenCalled();
  });

  it("refuses a name that is neither a library source nor a pipe the client published", async () => {
    const { context, start } = await dropping();
    const removed = await runCommand("source.data.remove", { source: "helpdesk" }, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(removed)).toContain("never published a pipe by that name");
    const dotted = await runCommand("source.data.remove", { source: "raw.orders" }, context);
    expect(dotted).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(start).not.toHaveBeenCalled();
  });

  it("says Dagster isn't set up where there is no Dagster", async () => {
    const { context } = await dropping();
    const { drops: _none, ...without } = context;
    const removed = await runCommand("source.data.remove", { source: "klaviyo" }, without);
    expect(removed).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });
});
