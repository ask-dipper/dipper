// source.pipe.remove (concept/connectors.md#a-published-pipe): unpublishes a client's own pipe in
// one commit as the person, has Dagster load the client without it, and refuses while a client
// model or a run of its load still needs the pipe.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../command.ts";
import { ifMissing } from "../repo/files.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { pipeText } from "../pipes/draft.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import type { ActiveRun, Runs } from "../dagster/run-reader.ts";
import { messageOf } from "../test/sources.ts";
import { HELPDESK_CODE, HELPDESK_PYTHON } from "../test/pipes.ts";
import { clientRepoWith, contextIn, logOf, supportContext } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com"; // a developer
const LI = "li@acme.com"; // an editor
const HELPDESK = { pipe: "helpdesk" };
const AUTHOR = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

const CLIENT_YAML = `version: 1
# What the brand loads.
sources:
  klaviyo:
pipes:
  helpdesk:
    schedule:
      refresh: daily
`;
const PIPE = "pipes/helpdesk.yaml";
const CODE = "pipes/helpdesk.py";
const DECLARED = "transform/models/staging/helpdesk/_helpdesk__sources.yml";
const DECLARED_TEXT =
  "version: 2\nsources:\n  - name: helpdesk\n    schema: raw_helpdesk\n    tables:\n      - name: tickets\n";

const HELPDESK_LOAD: Load = {
  name: "pipe_helpdesk_load",
  title: "Helpdesk",
  location: "ingestion",
  settings: [],
  schedules: [],
};
const KLAVIYO_LOAD: Load = { ...HELPDESK_LOAD, name: "klaviyo_load", title: "Klaviyo" };

let repoDir: string;
let loads: { [K in keyof LoadRunner]: ReturnType<typeof vi.fn<LoadRunner[K]>> };

/** Writes files in the client repo and commits them. */
async function commitFiles(files: readonly { file: string; text: string }[]) {
  for (const { file, text } of files) {
    await mkdir(join(repoDir, file, ".."), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await git(repoDir, ["add", "--all"]);
  await git(repoDir, [...AUTHOR, "commit", "--quiet", "--message=Publish helpdesk"]);
}

const read = async (file: string) =>
  readFile(join(repoDir, file), "utf8").catch(ifMissing(undefined));

const as = (email: string): Context => ({
  ...contextIn(repoDir, email, CUBE),
  surface: { name: "web", via: "session" },
  loads,
});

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

const run = (id: string, job: string, status: ActiveRun["status"]): ActiveRun => ({
  id,
  job,
  status,
  queuedAt: "2026-11-18T13:00:00.000Z",
});

beforeEach(async () => {
  repoDir = await clientRepoWith("client.yaml", CLIENT_YAML, true);
  await commitFiles([
    { file: PIPE, text: pipeText(HELPDESK_PYTHON) },
    { file: CODE, text: HELPDESK_CODE },
    { file: "transform/dbt_project.yml", text: "name: acme\n" },
    { file: DECLARED, text: DECLARED_TEXT },
  ]);
  loads = {
    list: vi.fn<LoadRunner["list"]>().mockResolvedValue([KLAVIYO_LOAD, HELPDESK_LOAD]),
    locations: vi.fn<LoadRunner["locations"]>().mockResolvedValue(["ingestion"]),
    start: vi.fn<LoadRunner["start"]>(),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload: vi.fn<LoadRunner["reload"]>().mockResolvedValue({ ok: true }),
  };
});

describe("source.pipe.remove", () => {
  it("deletes the pipe's files and its listing in one commit, and Dagster drops its load", async () => {
    const removed = await runCommand("source.pipe.remove", HELPDESK, as(OMAR));
    expect(removed).toMatchObject({
      ok: true,
      result: {
        pipe: "helpdesk",
        deleted: [PIPE, CODE, DECLARED],
        removed: "helpdesk:\n  schedule:\n    refresh: daily",
      },
    });
    const text = JSON.stringify(removed);
    expect(text).toContain("pipe_helpdesk_load and its schedule are gone from Dagster");
    expect(text).toContain("source.data.remove");
    for (const file of [PIPE, CODE, DECLARED]) {
      expect(await read(file)).toBeUndefined();
    }
    const yaml = await read("client.yaml");
    expect(yaml).toContain("klaviyo");
    expect(yaml).not.toContain("helpdesk");
    expect((await logOf(repoDir))[0]).toBe("omar@acme.com: Remove pipe helpdesk");
    const changed = await git(repoDir, ["show", "--name-only", "--format=", "HEAD"]);
    expect(changed.trim().split("\n").toSorted()).toEqual(
      [CODE, PIPE, DECLARED, "client.yaml"].toSorted(),
    );
    const until = loads.reload.mock.calls[0]?.[0];
    expect(until?.settled([KLAVIYO_LOAD])).toBe(true);
    expect(until?.settled([KLAVIYO_LOAD, HELPDESK_LOAD])).toBe(false);
  });

  it("puts it all back and reports both reloads when Dagster can't load the client", async () => {
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "a sensor names the load" });
    const before = await read("client.yaml");
    const removed = await runCommand("source.pipe.remove", HELPDESK, as(OMAR));
    expect(removed).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(removed)).toMatch(
      /a sensor names the load\nDipper put the pipe back: its files, and its listing in client\.yaml\. Dagster reloaded the restored configuration\./u,
    );
    expect(await read("client.yaml")).toBe(before);
    expect(await read(PIPE)).toBe(pipeText(HELPDESK_PYTHON));
    expect(await read(CODE)).toBe(HELPDESK_CODE);
    expect(await read(DECLARED)).toBe(DECLARED_TEXT);
    expect(loads.reload).toHaveBeenCalledTimes(2);
    expect((await logOf(repoDir)).slice(0, 2)).toEqual([
      "omar@acme.com: Put pipe helpdesk back: Dagster couldn't load the client without it",
      "omar@acme.com: Remove pipe helpdesk",
    ]);
  });

  it("refuses a pipe that isn't published", async () => {
    const removed = await runCommand("source.pipe.remove", { pipe: "returns" }, as(OMAR));
    expect(removed).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(removed)).toContain("No pipe named returns is published");
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("refuses while a model reads its raw tables with source(), and says dbt.remove goes first", async () => {
    await commitFiles([
      {
        file: "transform/models/staging/helpdesk/stg_helpdesk__tickets.sql",
        text: "select * from {{ source('helpdesk', 'tickets') }}\n",
      },
      {
        file: "transform/models/marts/fct_tickets.sql",
        text: "select * from {{ ref('stg_helpdesk__tickets') }}\n",
      },
    ]);
    const commits = await logOf(repoDir);
    const removed = await runCommand("source.pipe.remove", HELPDESK, as(OMAR));
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    const message = messageOf(removed);
    expect(message).toContain("The pipe helpdesk stays published.");
    expect(message).toContain("The model stg_helpdesk__tickets reads its raw tables with source()");
    expect(message).toContain("dbt.remove takes it out first");
    expect(message).not.toContain("fct_tickets");
    expect(await logOf(repoDir)).toEqual(commits);
    expect(await read(PIPE)).toBe(pipeText(HELPDESK_PYTHON));
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("refuses while a run of its load is queued or running, and goes ahead past others", async () => {
    const runs = runsWith([
      run("r-load", "pipe_helpdesk_load", "queued"),
      run("r-other", "klaviyo_load", "running"),
    ]);
    const refused = await runCommand("source.pipe.remove", HELPDESK, { ...as(OMAR), runs });
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    const message = messageOf(refused);
    expect(message).toContain("r-load (pipe_helpdesk_load, queued)");
    expect(message).toContain("run.cancel");
    expect(message).not.toContain("r-other");
    expect(await read(PIPE)).toBe(pipeText(HELPDESK_PYTHON));
    const others = runsWith([run("r-other", "klaviyo_load", "running")]);
    const removed = await runCommand("source.pipe.remove", HELPDESK, { ...as(OMAR), runs: others });
    expect(removed).toMatchObject({ ok: true });
  });

  it("deletes a pipe with no Python, dbt source, or listing, and says Dagster catches up later", async () => {
    await git(repoDir, ["rm", "--quiet", CODE, DECLARED]);
    await commitFiles([{ file: "client.yaml", text: "version: 1\n" }]);
    const { loads: _none, ...without } = as(OMAR);
    const removed = await runCommand("source.pipe.remove", HELPDESK, without);
    expect(removed).toMatchObject({ ok: true, result: { pipe: "helpdesk", deleted: [PIPE] } });
    expect(JSON.stringify(removed)).not.toContain('"removed"');
    expect(JSON.stringify(removed)).toContain("drops the pipe's load when it next starts");
    expect(await read(PIPE)).toBeUndefined();
    expect(await read("client.yaml")).toBe("version: 1\n");
  });

  it("is for developers and Dipper's support account, and not external MCP", async () => {
    const editor = await runCommand("source.pipe.remove", HELPDESK, as(LI));
    expect(editor).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const mcp = { ...as(OMAR), surface: { name: "mcp", scope: "write" } } satisfies Context;
    const external = await runCommand("source.pipe.remove", HELPDESK, mcp);
    expect(external).toMatchObject({ ok: false });
    expect(await read(PIPE)).toBe(pipeText(HELPDESK_PYTHON));
    const support = { ...supportContext(repoDir, CUBE), loads };
    const removed = await runCommand("source.pipe.remove", HELPDESK, support);
    expect(removed).toMatchObject({ ok: true });
    expect((await logOf(repoDir))[0]).toBe("support@dipper.dev: Remove pipe helpdesk");
  });
});
