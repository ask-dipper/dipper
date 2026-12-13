// draft.publish of a pipe turns the published pipe's load on: it lists the pipe in client.yaml and has
// Dagster load it (pipes/turn-on.ts).
import { ENCRYPTION, prepareSettings } from "../test/source-encryption.ts";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { Context } from "../command.ts";
import { dagsterPipeChecks } from "../dagster/client.ts";
import { startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { CommandError } from "../errors.ts";
import { DROPS, type Drops } from "../loads/drop-runner.ts";
import type { Load, LoadRunner, Reloaded } from "../loads/runner.ts";
import type { PipeDraftBody } from "../pipes/draft.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { lockFileFor } from "../repo/lock.ts";
import { checkHelpdesk, HELPDESK, passedPipeCheck } from "../test/pipes.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const CONTRACT = {
  client_yaml: { cadences: ["daily"], lanes: {}, settings: { sources: ["klaviyo"] } },
  startable_jobs: { by_source: {} },
  secrets_folder: { encryption: ENCRYPTION, files: { klaviyo: "klaviyo.json" }, forms: {} },
};
const CLIENT_YAML = "version: 1\n# What the brand loads.\nsources:\n  klaviyo:\n";
const OMAR = "omar@acme.com"; // a developer
const PUBLISH = {
  kind: "source.pipe",
  name: "helpdesk",
  version: 1,
  pii: { tickets: ["requester_email"] },
};
const LISTING = "pipes:\n  helpdesk:\n    schedule:\n      refresh: daily\n";

const ORDERS: Load = {
  name: "klaviyo_load",
  title: "Klaviyo",
  location: "ingestion",
  settings: [],
  schedules: [],
};
const BUILD: Load = {
  name: "dbt_build",
  title: "Build models",
  location: "transformations",
  settings: [],
  schedules: [],
};
const HELPDESK_LOAD: Load = {
  name: "pipe_helpdesk_load",
  title: "Helpdesk",
  location: "ingestion",
  settings: [],
  schedules: [
    {
      name: "pipe_helpdesk_refresh_schedule",
      title: "Refresh",
      when: "Daily",
      cron: "12 6 * * *",
      on: false,
    },
  ],
};

/** A Dagster that lists the pipe's load once it reloads, or already with `loaded`. */
function runner(reloaded: Reloaded = { ok: true }, loaded = false) {
  const list = vi.fn<LoadRunner["list"]>();
  if (!loaded) {
    list.mockResolvedValueOnce([ORDERS]);
  }
  list.mockResolvedValue(reloaded.ok ? [ORDERS, HELPDESK_LOAD] : [ORDERS]);
  return {
    list,
    locations: vi.fn<LoadRunner["locations"]>().mockResolvedValue(["ingestion"]),
    start: vi.fn<LoadRunner["start"]>(),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload: vi.fn<LoadRunner["reload"]>().mockResolvedValue(reloaded),
  };
}

let repoDir: string;
let base: Omit<Context, "loads">;
let dagster: FakeDagster;
let drafts: ReturnType<typeof memoryDrafts<PipeDraftBody>>;
let checked: string;

const clientYaml = async () => readFile(join(repoDir, "client.yaml"), "utf8");
const subjects = async () => (await git(repoDir, ["log", "--format=%ae %s"])).split("\n");

beforeEach(async () => {
  repoDir = await clientRepoWith("client.yaml", CLIENT_YAML, true);
  const folder = await mkdtemp(join(tmpdir(), "dipper-pipe-publish-"));
  const contract = join(folder, "contract.json");
  await writeFile(contract, JSON.stringify(CONTRACT));
  await prepareSettings(join(folder, "settings"));
  dagster = await startFakeDagster();
  drafts = memoryDrafts<PipeDraftBody>();
  const as = (email: string): Omit<Context, "loads"> => ({
    ...contextIn(repoDir, email, CUBE),
    surface: { name: "web", via: "session" },
    draftStores: { "source.pipe": drafts },
    pipeChecks: dagsterPipeChecks(dagster.url),
    sources: { contract, settingsDir: join(folder, "settings") },
  });
  await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
  const key = {
    source: "helpdesk",
    confirmed: { file: "helpdesk.json", hosts: ["api.helpdesk.example"] },
    values: { api_token: "secret-token" },
  };
  await runCommand("source.key.set", key, as(OMAR));
  checked = await checkHelpdesk(dagster, as(OMAR));
  dagster.replies.push(passedPipeCheck(checked));
  base = as(OMAR);
});

afterEach(() => {
  dagster.close();
});

describe("draft.publish of a pipe turns the pipe's load on", () => {
  it("keeps the draft unpublished if its key is removed while fetching the last check", async () => {
    const checks = dagsterPipeChecks(dagster.url);
    const before = await subjects();
    const original = await drafts.get("helpdesk");
    const pipeChecks = {
      ...checks,
      latest: async (pipe: string) => {
        const latest = await checks.latest(pipe);
        const removed = await runCommand("source.key.remove", { source: pipe }, base);
        expect(removed).toMatchObject({ ok: true });
        return latest;
      },
    };
    const published = await runCommand("draft.publish", PUBLISH, {
      ...base,
      pipeChecks,
      loads: runner(),
    });
    expect(published).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await subjects()).toEqual(before);
    expect(await clientYaml()).toBe(CLIENT_YAML);
    expect(await drafts.get("helpdesk")).toEqual(original);
  });

  it("lists the pipe in client.yaml as the developer, and Dagster lists its load", async () => {
    const loads = runner();
    const drop = vi.fn<Drops["start"]>().mockResolvedValue({ id: "d-1", status: "queued" });
    const drops = { start: drop };
    const published = await runCommand("draft.publish", PUBLISH, { ...base, loads, drops });
    expect(published).toMatchObject({
      ok: true,
      result: {
        file: "pipes/helpdesk.yaml",
        load: { name: "pipe_helpdesk_load", schedules: [{ on: false }] },
      },
    });
    expect(JSON.stringify(published)).toContain("its schedule is off");
    const text = await clientYaml();
    expect(text).toContain("# What the brand loads.");
    expect(text).toContain(LISTING);
    expect((await subjects()).slice(0, 2)).toEqual([
      `${OMAR} Load pipe helpdesk daily`,
      `${OMAR} Add pipe helpdesk`,
    ]);
    expect(loads.reload).toHaveBeenCalledOnce();
    expect(await drafts.list()).toEqual([]);
    expect(await git(repoDir, ["branch", "--list", "dipper/*"])).toBe("");
    expect(drop.mock.calls.map(([job, name]) => [job, name])).toEqual([
      [DROPS.pipeScratch, "helpdesk"],
    ]);
  });

  it("removes the draft under the write lock, once the load is on", async () => {
    const { path } = await lockFileFor(repoDir);
    const held: boolean[] = [];
    const update = drafts.update.bind(drafts);
    vi.spyOn(drafts, "update").mockImplementation(async (name, expected, next) => {
      held.push(
        await stat(path).then(
          () => true,
          () => false,
        ),
      );
      return update(name, expected, next);
    });
    const published = await runCommand("draft.publish", PUBLISH, { ...base, loads: runner() });
    expect(published).toMatchObject({ ok: true });
    expect(held).toEqual([true]);
  });

  it("keeps a draft saved while Dagster loads the pipe, with its check's branch and scratch", async () => {
    const loads = runner();
    const again = { ...HELPDESK, description: "Drafted again while it published." };
    loads.reload.mockImplementation(async () => {
      await runCommand("source.pipe.draft", again, base);
      return { ok: true };
    });
    const drop = vi.fn<Drops["start"]>().mockResolvedValue({ id: "d-1", status: "queued" });

    const published = await runCommand("draft.publish", PUBLISH, {
      ...base,
      loads,
      drops: { start: drop },
    });

    expect(published).toMatchObject({ ok: true, result: { file: "pipes/helpdesk.yaml" } });
    expect(await drafts.list()).toMatchObject([{ name: "helpdesk", version: 2 }]);
    expect(await git(repoDir, ["branch", "--list", "dipper/*"])).toContain("source-check/helpdesk");
    expect(drop).not.toHaveBeenCalled();
  });

  it("says why its scratch dataset stays when source_check_drop doesn't start", async () => {
    const drop = vi
      .fn<Drops["start"]>()
      .mockRejectedValue(new CommandError("upstream", "Dagster didn't answer."));
    const published = await runCommand("draft.publish", PUBLISH, {
      ...base,
      loads: runner(),
      drops: { start: drop },
    });
    expect(published).toMatchObject({
      ok: true,
      result: { dropProblem: "source_check_drop didn't start: Dagster didn't answer." },
    });
    expect(await drafts.list()).toEqual([]);
  });

  it("declares the pipe's raw tables to dbt, in the commit that adds the pipe", async () => {
    await mkdir(join(repoDir, "transform"));
    await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
    const published = await runCommand("draft.publish", PUBLISH, {
      ...base,
      loads: runner(),
    });
    const file = "transform/models/staging/helpdesk/_helpdesk__sources.yml";
    expect(published).toMatchObject({ ok: true, result: { source_file: file } });
    const text = await readFile(join(repoDir, file), "utf8");
    expect(text).toContain("schema: raw_helpdesk");
    expect(text).toMatch(/name: requester_email[\s\S]*?pii: true/u);
    expect(await git(repoDir, ["show", "--stat", "--format=%s", "HEAD~1"])).toMatch(
      /Add pipe helpdesk[\s\S]*_helpdesk__sources\.yml/u,
    );
  });

  it("refuses to publish until every table's personal data is decided", async () => {
    const input = { ...PUBLISH, pii: {} };
    const published = await runCommand("draft.publish", input, { ...base, loads: runner() });
    expect(published).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(JSON.stringify(published)).toContain("tickets too");
    expect(await clientYaml()).not.toContain("helpdesk");
  });

  it("undoes a new listing, reports both refusals, and keeps the draft so publish can be retried", async () => {
    const loads = runner({ ok: false, reason: "the code location is unavailable" });
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "pipes is not a setting" });
    const published = await runCommand("draft.publish", PUBLISH, { ...base, loads });
    expect(loads.reload).toHaveBeenCalledTimes(2);
    expect(published).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(published.ok ? "" : published.error.message).toMatch(
      /pipes is not a setting\nDipper removed the new listing from client\.yaml\. Recovery reload failed.*the code location is unavailable/u,
    );
    expect(await clientYaml()).toBe(CLIENT_YAML);
    expect(await git(repoDir, ["ls-tree", "--name-only", "HEAD", "pipes/helpdesk.yaml"])).toBe(
      "pipes/helpdesk.yaml\n",
    );
    expect(await drafts.list()).toHaveLength(1);

    dagster.replies.push(passedPipeCheck(checked));
    const retried = await runCommand("draft.publish", PUBLISH, { ...base, loads: runner() });
    expect(retried).toMatchObject({ ok: true, result: { load: { name: "pipe_helpdesk_load" } } });
    expect(await clientYaml()).toContain(LISTING);
    expect((await subjects()).filter((line) => line.endsWith("Add pipe helpdesk"))).toHaveLength(1);
    expect(await drafts.list()).toEqual([]);
  });

  it("keeps an existing listing and the draft when Dagster refuses to load the pipe", async () => {
    const before = `${CLIENT_YAML}pipes:\n  helpdesk:\n    schedule:\n      refresh: weekly\n`;
    await writeFile(join(repoDir, "client.yaml"), before);
    const loads = runner({ ok: false, reason: "the pipe failed to load" });
    const published = await runCommand("draft.publish", PUBLISH, { ...base, loads });
    expect(await clientYaml()).toBe(before);
    expect(loads.reload).toHaveBeenCalledOnce();
    expect(await drafts.list()).toHaveLength(1);
    expect(published).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(published.ok ? "" : published.error.message).toMatch(
      /the pipe failed to load\nDipper left client\.yaml as it was/u,
    );
  });

  it("reloads the location that holds the pipe's load, where another location's load is listed first", async () => {
    const loads = runner();
    loads.list.mockReset();
    loads.list.mockResolvedValueOnce([BUILD, ORDERS]);
    loads.list.mockResolvedValue([BUILD, ORDERS, HELPDESK_LOAD]);
    loads.locations.mockResolvedValue(["transformations", "ingestion"]);
    loads.reload.mockImplementation(async ({ location }) =>
      Promise.resolve(
        location === "ingestion"
          ? { ok: true }
          : { ok: false, reason: "Its code location reloaded with the schedule as it was." },
      ),
    );
    const published = await runCommand("draft.publish", PUBLISH, { ...base, loads });
    expect(published).toMatchObject({ ok: true, result: { load: { name: "pipe_helpdesk_load" } } });
    expect(loads.reload.mock.calls.map(([until]) => until.location)).toEqual([
      "transformations",
      "ingestion",
    ]);
    expect(await clientYaml()).toContain(LISTING);
  });

  it("turns on a client's first pipe, whose code location holds no load yet", async () => {
    const loads = runner();
    loads.list.mockReset();
    loads.list.mockResolvedValueOnce([BUILD]);
    loads.list.mockResolvedValue([BUILD, HELPDESK_LOAD]);
    loads.locations.mockResolvedValue(["transformations", "ingestion"]);
    loads.reload.mockImplementation(async ({ location }) =>
      Promise.resolve(
        location === "ingestion"
          ? { ok: true }
          : { ok: false, reason: "Its code location reloaded with the schedule as it was." },
      ),
    );
    const published = await runCommand("draft.publish", PUBLISH, { ...base, loads });
    expect(published).toMatchObject({ ok: true, result: { load: { name: "pipe_helpdesk_load" } } });
    expect(loads.reload.mock.calls.map(([until]) => until.location)).toEqual([
      "transformations",
      "ingestion",
    ]);
  });

  it("leaves a pipe that already loads as it is when a new version is published", async () => {
    await writeFile(
      join(repoDir, "client.yaml"),
      `${CLIENT_YAML}pipes:\n  helpdesk:\n    schedule:\n      refresh: weekly\n`,
    );
    const loads = runner({ ok: true }, true);
    const published = await runCommand("draft.publish", PUBLISH, { ...base, loads });
    expect(published).toMatchObject({ ok: true, result: { load: { name: "pipe_helpdesk_load" } } });
    expect(await clientYaml()).toContain("refresh: weekly");
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("lists the pipe without Dagster, for when it next starts", async () => {
    const published = await runCommand("draft.publish", PUBLISH, base);
    expect(published).toMatchObject({ ok: true });
    expect(JSON.stringify(published)).toContain("when it next starts");
    expect(await clientYaml()).toContain(LISTING);
  });
});
