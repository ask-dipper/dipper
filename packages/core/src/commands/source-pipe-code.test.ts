import { ENCRYPTION, prepareSettings } from "../test/source-encryption.ts";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { dagsterPipeChecks } from "../dagster/client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import listing from "../dagster/fixtures/listing-source-check.json" with { type: "json" };
import started from "../dagster/fixtures/started.json" with { type: "json" };
import { memoryDrafts } from "../drafts/store.ts";
import { ifMissing } from "../repo/files.ts";
import type { PipeDraftBody } from "../pipes/draft.ts";
import { runCommand } from "../registry.ts";
import { commitFile, git } from "../repo/git.ts";
import { scratchCommit } from "../repo/scratch.ts";
import { doneLine, fakeSandbox, type RunSide } from "../sandbox/fake.ts";
import {
  checkHelpdesk,
  HELPDESK,
  HELPDESK_CODE,
  HELPDESK_PYTHON,
  passedPipeCheck,
} from "../test/pipes.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SETTINGS_ONLY = {
  client_yaml: { cadences: ["daily"], lanes: {}, settings: { sources: ["klaviyo"] } },
  startable_jobs: { by_source: {} },
  secrets_folder: { encryption: ENCRYPTION, files: { klaviyo: "klaviyo.json" }, forms: {} },
};
const CONTRACT = { ...SETTINGS_ONLY, client_pipes: { python: { imports: ["json", "re"] } } };

const OMAR = "omar@acme.com"; // a developer
const LI = "li@acme.com"; // an editor
const KEY = {
  source: "helpdesk",
  confirmed: { file: "helpdesk.json", hosts: ["api.helpdesk.example"] },
  values: { client_secret: "secret-value" },
};
const PII = { tickets: [] };
const PAGES = [
  { method: "POST", path: "token", json: { token: "t" } },
  { path: "tickets", json: { data: [{ id: 1, subject: "Hi" }] } },
];
const TRIED = {
  rows: 1,
  columns: { id: "bigint", subject: "text" },
  sample: [{ id: 1, subject: "Hi" }],
  requests: [
    { method: "POST", path: "token", params: "" },
    { method: "GET", path: "tickets", params: "" },
  ],
  capped: false,
};

let repoDir: string;
let contract: string;
let settingsDir: string;
let dagster: FakeDagster;
let drafts: ReturnType<typeof memoryDrafts<PipeDraftBody>>;

beforeEach(async () => {
  repoDir = await clientRepoWith("client.yaml", "version: 1\n", true);
  const folder = await mkdtemp(join(tmpdir(), "dipper-pipe-code-"));
  contract = join(folder, "contract.json");
  await writeFile(contract, JSON.stringify(CONTRACT));
  await prepareSettings(join(folder, "settings"));
  settingsDir = join(folder, "settings");
  dagster = await startFakeDagster();
  drafts = memoryDrafts<PipeDraftBody>();
});

afterEach(() => {
  dagster.close();
});

const as = (email: string, parts: Partial<Context> = {}): Context => ({
  ...contextIn(repoDir, email, CUBE),
  surface: { name: "web", via: "session" },
  draftStores: { "source.pipe": drafts },
  pipeChecks: dagsterPipeChecks(dagster.url),
  sources: { contract, settingsDir },
  ...parts,
});

/** A sandbox that keeps the script it was sent and ends as `done` says. */
function sandboxEnding(done: Record<string, unknown>) {
  const sent: string[] = [];
  const sandbox = fakeSandbox(async (run: RunSide) => {
    sent.push((await run.read()) ?? "");
    run.write(doneLine(done));
  });
  return { sandbox, sent };
}

/** The text under a key of a JSON object. */
function textIn(json: string, key: string): string {
  const value: unknown = JSON.parse(json);
  const found: unknown =
    typeof value === "object" && value !== null
      ? Object.entries(value).find(([k]) => k === key)?.[1]
      : "";
  return typeof found === "string" ? found : "";
}

/** Why a command refused, or undefined when it ran. */
async function refusal(
  name: string,
  input: unknown,
  context: Context,
): Promise<string | undefined> {
  const outcome = await runCommand(name, input, context);
  return outcome.ok ? undefined : `${outcome.error.code}: ${outcome.error.message}`;
}

const inRepo = async (file: string): Promise<string | undefined> =>
  readFile(join(repoDir, file), "utf8").catch(ifMissing(undefined));

describe("a pipe's draft with Python", () => {
  it("saves the code and names the file publishing would write it to", async () => {
    await expect(runCommand("source.pipe.draft", HELPDESK_PYTHON, as(OMAR))).resolves.toMatchObject(
      {
        ok: true,
        result: {
          file: "pipes/helpdesk.yaml",
          code_file: "pipes/helpdesk.py",
          settings: ["client_secret"],
          version: 1,
        },
      },
    );
    const kept = await runCommand("draft.get", { kind: "source.pipe", name: "helpdesk" }, as(OMAR));
    expect(kept).toMatchObject({ ok: true, result: { definition: { code: HELPDESK_CODE } } });
  });

  it("is refused where Pipelines runs settings only", async () => {
    await writeFile(contract, JSON.stringify(SETTINGS_ONLY));
    await expect(runCommand("source.pipe.draft", HELPDESK_PYTHON, as(OMAR))).resolves.toMatchObject(
      { ok: false, error: { code: "not_set_up" } },
    );
  });
});

describe("source.pipe.test", () => {
  const trial = { pipe: "helpdesk", resource: "tickets", pages: PAGES, since: "2026-01-01" };

  beforeEach(async () => {
    await runCommand("source.pipe.draft", HELPDESK_PYTHON, as(OMAR));
  });

  it("runs the function in the sandbox against the saved pages, under Pipelines' rules", async () => {
    const { sandbox, sent } = sandboxEnding({ answer: JSON.stringify(TRIED) });
    await expect(runCommand("source.pipe.test", trial, as(OMAR, { sandbox }))).resolves.toEqual({
      ok: true,
      result: { pipe: "helpdesk", resource: "tickets", version: 1, ...TRIED },
    });
    const script = textIn(sent[0] ?? "{}", "code");
    expect(script).toContain("from dipper_data_core.sandbox.pipe_code import try_out");
    const literal = /try_out\((".*")\)\)$/su.exec(script)?.[1] ?? '""';
    expect(JSON.parse(textIn(`{"spec":${literal}}`, "spec"))).toEqual({
      code: HELPDESK_CODE,
      function: "tickets",
      pages: PAGES,
      since: "2026-01-01",
      settings: ["client_secret"],
      imports: ["json", "re"],
    });
  });

  it("says why the code stopped", async () => {
    const { sandbox } = sandboxEnding({ error: "PipeCodeError: pipe.py line 1 may not import os" });
    expect(await refusal("source.pipe.test", trial, as(OMAR, { sandbox }))).toMatch(
      /^invalid_input: .*may not import os/su,
    );
  });

  it("tries only a resource that names a function, and only for developers", async () => {
    const { sandbox } = sandboxEnding({ answer: JSON.stringify(TRIED) });
    expect(
      await refusal("source.pipe.test", { ...trial, resource: "notes" }, as(OMAR, { sandbox })),
    ).toContain("names no Python function");
    await expect(runCommand("source.pipe.test", trial, as(LI, { sandbox }))).resolves.toMatchObject(
      { ok: false, error: { code: "forbidden" } },
    );
    await expect(runCommand("source.pipe.test", trial, as(OMAR))).resolves.toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });
});

describe("checking and publishing a pipe with Python", () => {
  beforeEach(async () => {
    await runCommand("source.pipe.draft", HELPDESK_PYTHON, as(OMAR));
    await runCommand("source.key.set", KEY, as(OMAR));
  });

  it("commits the code beside the settings for the check", async () => {
    dagster.replies.push(...jobReplies(listing, "source_check"), { body: started });
    const checked = await runCommand(
      "draft.check",
      { kind: "source.pipe", name: "helpdesk" },
      as(OMAR),
    );
    expect(checked).toMatchObject({ ok: true });
    const commit = (await git(repoDir, ["rev-parse", "dipper/source-check/helpdesk"])).trim();
    expect(await git(repoDir, ["show", `${commit}:pipes/helpdesk.py`])).toBe(HELPDESK_CODE);
    expect(await git(repoDir, ["show", `${commit}:pipes/helpdesk.yaml`])).toContain(
      "python: tickets",
    );
  });

  it("publishes both checked files in one commit", async () => {
    const checked = await checkHelpdesk(dagster, as(OMAR));
    dagster.replies.push(passedPipeCheck(checked));
    await expect(
      runCommand(
        "draft.publish",
        { kind: "source.pipe", name: "helpdesk", version: 1, pii: PII },
        as(OMAR),
      ),
    ).resolves.toMatchObject({
      ok: true,
      result: { file: "pipes/helpdesk.yaml", code_file: "pipes/helpdesk.py" },
    });
    expect(await inRepo("pipes/helpdesk.py")).toBe(HELPDESK_CODE);
    await expect(
      git(repoDir, [
        "diff",
        "--exit-code",
        checked,
        "HEAD",
        "--",
        "pipes/helpdesk.yaml",
        "pipes/helpdesk.py",
      ]),
    ).resolves.toBe("");
    expect(await git(repoDir, ["show", "--stat", "--format=%s", "HEAD~1"])).toMatch(
      /Add pipe helpdesk[\s\S]*helpdesk\.py[\s\S]*helpdesk\.yaml/u,
    );
  });
});

describe("publishing a pipe that drops Python", () => {
  const publish = { kind: "source.pipe", name: "helpdesk", version: 1, pii: PII };
  const python = "pipes/helpdesk.py";
  const settings = "pipes/helpdesk.yaml";
  let commit: string;

  beforeEach(async () => {
    await mkdir(join(repoDir, "pipes"));
    await writeFile(join(repoDir, python), HELPDESK_CODE);
    await commitFile(repoDir, python, { author: OMAR, message: "Add the old pipe code" });
    await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
    await runCommand(
      "source.key.set",
      {
        source: "helpdesk",
        confirmed: { file: "helpdesk.json", hosts: ["api.helpdesk.example"] },
        values: { api_token: "t" },
      },
      as(OMAR),
    );
    commit = await checkHelpdesk(dagster, as(OMAR));
  });

  it("refuses a check of the new YAML with the old Python still present", async () => {
    const yaml = await git(repoDir, ["show", `${commit}:${settings}`]);
    const wrong = await scratchCommit(repoDir, {
      files: [{ file: settings, text: yaml }],
      author: OMAR,
      message: "Check the new YAML with the old Python still present",
      branch: "check-with-old-python",
    });
    dagster.replies.push(passedPipeCheck(wrong));
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    const refused = await runCommand("draft.publish", publish, as(OMAR));
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(refused.ok ? "" : refused.error.message).toContain(python);
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(await inRepo(python)).toBe(HELPDESK_CODE);
    expect(await drafts.list()).toHaveLength(1);
  });

  it("removes the Python file when the checked commit omits it", async () => {
    dagster.replies.push(passedPipeCheck(commit));
    await expect(runCommand("draft.publish", publish, as(OMAR))).resolves.toMatchObject({
      ok: true,
    });
    expect(await inRepo(python)).toBeUndefined();
    expect(await git(repoDir, ["ls-tree", "-r", "--name-only", "HEAD", "pipes"])).toBe(
      "pipes/helpdesk.yaml\n",
    );
  });
});
