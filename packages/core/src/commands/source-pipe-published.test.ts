// source.pipe.list, source.pipe.get, source.pipe.diagnose, and source.pipe.diagnose.get: reading a pipe as it is published in
// the client repo, and checking it again without a draft, to find why its load fails.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../command.ts";
import { dagsterPipeChecks } from "../dagster/client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import listing from "../dagster/fixtures/listing-source-check.json" with { type: "json" };
import passed from "../dagster/fixtures/pipe-check-passed.json" with { type: "json" };
import failed from "../dagster/fixtures/pipe-check-published-failed.json" with { type: "json" };
import started from "../dagster/fixtures/started.json" with { type: "json" };
import { memoryDrafts } from "../drafts/store.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { pipeText, type PipeDraftBody } from "../pipes/draft.ts";
import { runCommand } from "../registry.ts";
import { commitFile, git } from "../repo/git.ts";
import { HELPDESK, HELPDESK_CODE, HELPDESK_PYTHON } from "../test/pipes.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com"; // a developer
const LI = "li@acme.com"; // an editor

const HELPDESK_LOAD: Load = {
  name: "pipe_helpdesk_load",
  title: "Helpdesk",
  location: "ingestion",
  settings: [],
  schedules: [],
};

let repoDir: string;
let dagster: FakeDagster;
let drafts: ReturnType<typeof memoryDrafts<PipeDraftBody>>;

/** Commits a file to the client repo, as publishing does. */
async function publish(file: string, text: string): Promise<void> {
  await mkdir(join(repoDir, "pipes"), { recursive: true });
  await writeFile(join(repoDir, file), text);
  await git(repoDir, ["add", file]);
  await commitFile(repoDir, file, { author: OMAR, message: `Add ${file}` });
}

beforeEach(async () => {
  repoDir = await clientRepoWith("client.yaml", "version: 1\n", true);
  await mkdtemp(join(tmpdir(), "dipper-pipe-published-"));
  dagster = await startFakeDagster();
  drafts = memoryDrafts<PipeDraftBody>();
  await publish("pipes/helpdesk.yaml", pipeText(HELPDESK));
});

afterEach(() => {
  dagster.close();
});

const as = (email: string): Context => ({
  ...contextIn(repoDir, email, CUBE),
  surface: { name: "web", via: "session" },
  draftStores: { "source.pipe": drafts },
  pipeChecks: dagsterPipeChecks(dagster.url),
});

const loads = (): LoadRunner => ({
  list: vi.fn<LoadRunner["list"]>().mockResolvedValue([HELPDESK_LOAD]),
  locations: vi.fn<LoadRunner["locations"]>(),
  start: vi.fn<LoadRunner["start"]>(),
  switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
  reload: vi.fn<LoadRunner["reload"]>(),
});

describe("source.pipe.get", () => {
  it("returns the pipe as the client repo holds it, with its hosts, settings, and load", async () => {
    const got = await runCommand(
      "source.pipe.get",
      { pipe: "helpdesk" },
      { ...as(OMAR), loads: loads() },
    );
    expect(got).toMatchObject({
      ok: true,
      result: {
        pipe: "helpdesk",
        file: "pipes/helpdesk.yaml",
        description: "Tickets from the help desk.",
        hosts: ["api.helpdesk.example"],
        settings: ["api_token"],
        load: { name: "pipe_helpdesk_load" },
      },
    });
    expect(JSON.stringify(got)).toContain("base_url: https://api.helpdesk.example/v1/");
    expect(JSON.stringify(got)).not.toContain("problems");
  });

  it("returns the pipe's Python beside its settings", async () => {
    await publish("pipes/helpdesk.yaml", pipeText(HELPDESK_PYTHON));
    await publish("pipes/helpdesk.py", HELPDESK_CODE);
    const got = await runCommand("source.pipe.get", { pipe: "helpdesk" }, as(OMAR));
    expect(got).toMatchObject({
      ok: true,
      result: {
        code_file: "pipes/helpdesk.py",
        code: HELPDESK_CODE,
        settings: ["client_secret"],
      },
    });
  });

  it("masks what looks like a key in a file someone wrote by hand", async () => {
    const pasted = pipeText(HELPDESK).replace("setting: api_token", "Bearer made-up-value-0001");
    await publish("pipes/helpdesk.yaml", pasted);
    const got = await runCommand("source.pipe.get", { pipe: "helpdesk" }, as(OMAR));
    expect(got).toMatchObject({ ok: true });
    expect(JSON.stringify(got)).not.toContain("made-up-value-0001");
    expect(JSON.stringify(got)).toContain("problems");
  });

  it("says when a draft of the pipe waits, by its version", async () => {
    await runCommand("source.pipe.draft", HELPDESK, {
      ...as(OMAR),
      sources: undefined,
    });
    const got = await runCommand("source.pipe.get", { pipe: "helpdesk" }, as(OMAR));
    expect(got).toMatchObject({ ok: true, result: { draft: 1 } });
  });

  it("knows no pipe that isn't published, and is for developers", async () => {
    const missing = await runCommand("source.pipe.get", { pipe: "wiki" }, as(OMAR));
    expect(missing).toMatchObject({ ok: false, error: { code: "not_found" } });
    const refused = await runCommand("source.pipe.get", { pipe: "helpdesk" }, as(LI));
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});

describe("source.pipe.list", () => {
  it("lists the published pipes with their hosts and loads", async () => {
    await publish(
      "pipes/wiki.yaml",
      pipeText({ ...HELPDESK, pipe: "wiki", description: "Pages." }),
    );
    const listed = await runCommand("source.pipe.list", {}, { ...as(OMAR), loads: loads() });
    expect(listed).toEqual({
      ok: true,
      result: [
        {
          pipe: "helpdesk",
          description: "Tickets from the help desk.",
          hosts: ["api.helpdesk.example"],
          load: "pipe_helpdesk_load",
        },
        { pipe: "wiki", description: "Pages.", hosts: ["api.helpdesk.example"] },
      ],
    });
  });
});

describe("source.pipe.diagnose", () => {
  it("starts source_check on the published commit, and commits nothing", async () => {
    const head = (await git(repoDir, ["rev-parse", "HEAD"])).trim();
    dagster.replies.push(...jobReplies(listing, "source_check"), { body: started });

    const checked = await runCommand("source.pipe.diagnose", { pipe: "helpdesk" }, as(OMAR));

    expect(checked).toMatchObject({
      ok: true,
      result: { run: { status: "queued" }, commit: head, dataset: "check_helpdesk" },
    });
    expect((await git(repoDir, ["rev-parse", "HEAD"])).trim()).toBe(head);
    expect(await git(repoDir, ["branch", "--list", "dipper/*"])).toBe("");
    expect(dagster.received[2]?.variables).toMatchObject({
      params: {
        selector: { jobName: "source_check" },
        runConfigData: {
          ops: { check_source_draft: { config: { ref: head, name: "helpdesk" } } },
        },
        executionMetadata: {
          tags: [
            { key: "dipper/pipe-draft", value: "helpdesk" },
            { key: "dipper/pipe-draft-version", value: "0" },
            { key: "dipper/started-by", value: OMAR },
            { key: "dipper/surface", value: "web" },
          ],
        },
      },
    });
  });

  it("refuses a pipe that isn't published", async () => {
    const refused = await runCommand("source.pipe.diagnose", { pipe: "wiki" }, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(dagster.received).toEqual([]);
  });
});

describe("source.pipe.diagnose.get", () => {
  it("gives the check's reason with no draft, as version 0", async () => {
    dagster.replies.push({ body: failed });
    const got = await runCommand("source.pipe.diagnose.get", { pipe: "helpdesk" }, as(OMAR));
    expect(got).toMatchObject({
      ok: true,
      result: { version: 0, check: { version: 0, current: true, run: { status: "failed" } } },
    });
    expect(JSON.stringify(got)).toContain("answered HTTP 500 Internal Server Error");
  });

  it("leaves out a check of the pipe's draft, which draft.check.get reads", async () => {
    dagster.replies.push({ body: passed });
    await expect(
      runCommand("source.pipe.diagnose.get", { pipe: "helpdesk" }, as(OMAR)),
    ).resolves.toEqual({ ok: true, result: { version: 0 } });
  });

  it("refuses a pipe that isn't published", async () => {
    const refused = await runCommand("source.pipe.diagnose.get", { pipe: "wiki" }, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(dagster.received).toEqual([]);
  });
});

describe("draft.check.get of a published pipe", () => {
  it("refuses a pipe with no draft", async () => {
    const refused = await runCommand(
      "draft.check.get",
      { kind: "source.pipe", name: "helpdesk" },
      as(OMAR),
    );
    expect(refused).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(dagster.received).toEqual([]);
  });

  it("leaves out a check of the pipe as published, once it has a draft", async () => {
    await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
    dagster.replies.push({ body: failed });
    await expect(
      runCommand("draft.check.get", { kind: "source.pipe", name: "helpdesk" }, as(OMAR)),
    ).resolves.toEqual({ ok: true, result: { version: 1 } });
  });
});
