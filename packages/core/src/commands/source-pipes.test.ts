import { ENCRYPTION, expectEncrypted, prepareSettings } from "../test/source-encryption.ts";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Context } from "../command.ts";
import { dagsterPipeChecks } from "../dagster/client.ts";
import { jobReplies, startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import checkNone from "../dagster/fixtures/check-none.json" with { type: "json" };
import passed from "../dagster/fixtures/pipe-check-passed.json" with { type: "json" };
import listing from "../dagster/fixtures/listing-source-check.json" with { type: "json" };
import started from "../dagster/fixtures/started.json" with { type: "json" };
import { memoryDrafts } from "../drafts/store.ts";
import { checkHelpdesk, HELPDESK, passedPipeCheck } from "../test/pipes.ts";
import { pipeText, type PipeDraftBody } from "../pipes/draft.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { setUp } from "../test/sources.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const CONTRACT = {
  client_yaml: { cadences: ["daily"], lanes: {}, settings: { sources: ["klaviyo"] } },
  startable_jobs: { by_source: {} },
  secrets_folder: { encryption: ENCRYPTION, files: { klaviyo: "klaviyo.json" }, forms: {} },
};

const OMAR = "omar@acme.com"; // a developer
const MAYA = "maya@acme.com"; // an admin who is an editor
const LI = "li@acme.com"; // an editor

let repoDir: string;
let settingsDir: string;
let contract: string;
let dagster: FakeDagster;
let drafts: ReturnType<typeof memoryDrafts<PipeDraftBody>>;

beforeEach(async () => {
  repoDir = await clientRepoWith("client.yaml", "version: 1\n", true);
  const folder = await mkdtemp(join(tmpdir(), "dipper-pipes-"));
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

const as = (email: string, surface: Context["surface"]["name"] = "web"): Context => ({
  ...contextIn(repoDir, email, CUBE),
  surface: { name: surface, via: "session" },
  draftStores: { "source.pipe": drafts },
  pipeChecks: dagsterPipeChecks(dagster.url),
  sources: { contract, settingsDir },
});

const KEY = {
  source: "helpdesk",
  confirmed: { file: "helpdesk.json", hosts: ["api.helpdesk.example"] },
  values: { api_token: "secret-token" },
};
const PII = { tickets: [] };

/** Why a command refused, or undefined when it ran. */
async function refusal(
  name: string,
  input: unknown,
  context: Context,
): Promise<string | undefined> {
  const outcome = await runCommand(name, input, context);
  return outcome.ok ? undefined : outcome.error.message;
}

describe("source.pipe.draft", () => {
  it("saves the draft and returns the file publishing would write", async () => {
    const drafted = await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
    expect(drafted).toMatchObject({
      ok: true,
      result: {
        pipe: "helpdesk",
        file: "pipes/helpdesk.yaml",
        settings: ["api_token"],
        version: 1,
      },
    });
  });

  it("refuses a pipe that breaks a rule, and saves nothing", async () => {
    const bad = { ...HELPDESK, client: { ...HELPDESK.client, base_url: "https://evil.example/" } };
    expect(await refusal("source.pipe.draft", bad, as(OMAR))).toContain("one of hosts");
    expect(await drafts.list()).toEqual([]);
  });

  it("refuses a library source's name", async () => {
    expect(
      await refusal("source.pipe.draft", { ...HELPDESK, pipe: "klaviyo" }, as(OMAR)),
    ).toContain("taken");
  });

  it("refuses a name whose key file is a library source's connection's", async () => {
    const { context } = await setUp();
    const library = { ...context, draftStores: { "source.pipe": drafts } };
    const named = { ...HELPDESK, pipe: "bigquery_vendor" };
    expect(await refusal("source.pipe.draft", named, library)).toBe(
      "bigquery_vendor is taken by Pipelines' library (bigquery, bigquery_<connection>.json). Name the pipe something else.",
    );
    expect(await drafts.list()).toEqual([]);
  });

  it("never sets a key through a draft whose file the library came to read", async () => {
    const named = { ...HELPDESK, pipe: "bigquery_vendor" };
    expect(await runCommand("source.pipe.draft", named, as(OMAR))).toMatchObject({
      ok: true,
    });
    const withBigquery = await setUp();
    const library = { ...withBigquery.context, draftStores: { "source.pipe": drafts } };
    const input = {
      source: "bigquery_vendor",
      confirmed: { file: "bigquery_vendor.json", hosts: ["api.helpdesk.example"] },
      values: { api_token: "secret-token" },
    };
    const set = await runCommand("source.key.set", input, library);
    expect(set).toMatchObject({ ok: false, error: { code: "not_found" } });
    const file = join(withBigquery.settingsDir, "bigquery_vendor.json");
    expect((await rejectionOf(stat(file))).message).toMatch(/ENOENT/u);
  });

  it("never checks or publishes a draft whose file the library came to read", async () => {
    const named = { ...HELPDESK, pipe: "bigquery_vendor" };
    await runCommand("source.pipe.draft", named, as(OMAR));
    const withBigquery = await setUp();
    const library = { ...as(OMAR), sources: withBigquery.context.sources };
    const input = { kind: "source.pipe", name: "bigquery_vendor" };
    const taken =
      "bigquery_vendor is taken by Pipelines' library (bigquery, bigquery_<connection>.json). Name the pipe something else.";
    expect(await refusal("draft.check", input, library)).toBe(taken);
    expect(await refusal("draft.publish", { ...input, version: 1, pii: PII }, library)).toBe(taken);
  });

  it("is for developers, not editors", async () => {
    expect(await runCommand("source.pipe.draft", HELPDESK, as(LI))).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});

describe("the pipe's key", () => {
  it("draws its form from the draft, bound to the draft's hosts", async () => {
    await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
    expect(await runCommand("source.key.form", { source: "helpdesk" }, as(OMAR))).toMatchObject({
      ok: true,
      result: {
        file: "helpdesk.json",
        hosts: ["api.helpdesk.example"],
        fields: [{ name: "api_token", label: "API token", secret: true }],
        key: { set: false },
      },
    });
    expect(await runCommand("source.key.set", KEY, as(OMAR))).toMatchObject({
      ok: true,
      result: { key: { set: true, hosts: ["api.helpdesk.example"] } },
    });
    await expectEncrypted(join(settingsDir, KEY.confirmed.file), KEY.values, KEY.confirmed.hosts);
  });

  it("keeps the published key when a new draft changes the hosts", async () => {
    await mkdir(join(repoDir, "pipes"));
    await writeFile(join(repoDir, "pipes/helpdesk.yaml"), pipeText(HELPDESK));
    await writeFile(join(repoDir, "client.yaml"), "version: 1\npipes:\n  helpdesk:\n");
    const context = as(OMAR);
    await runCommand("source.pipe.draft", HELPDESK, context);
    expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
    const path = join(settingsDir, KEY.confirmed.file);
    const previous = await readFile(path, "utf8");
    const hosts = [...HELPDESK.hosts, "files.helpdesk.example"];
    const draft = { ...HELPDESK, hosts };
    expect(await runCommand("source.pipe.draft", draft, context)).toMatchObject({ ok: true });
    const next = {
      ...KEY,
      confirmed: { ...KEY.confirmed, hosts },
      values: { api_token: "new-token" },
    };
    expect(await runCommand("source.key.set", next, context)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await readFile(path, "utf8")).toBe(previous);
    expect(await runCommand("source.key.form", { source: KEY.source }, context)).toMatchObject({
      ok: true,
      result: { key: { set: true, hosts: KEY.confirmed.hosts } },
    });
  });
});

describe("draft.check", () => {
  it("refuses until the key is set for the draft's hosts", async () => {
    await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
    expect(
      await refusal("draft.check", { kind: "source.pipe", name: "helpdesk" }, as(OMAR)),
    ).toContain("no key");
    await runCommand("source.key.set", KEY, as(OMAR));
    const moved = { ...HELPDESK, hosts: ["api.helpdesk.example", "files.helpdesk.example"] };
    await runCommand("source.pipe.draft", moved, as(OMAR));
    expect(
      await refusal("draft.check", { kind: "source.pipe", name: "helpdesk" }, as(OMAR)),
    ).toContain("other hosts");
    expect(dagster.received).toEqual([]);
  });

  it("commits the draft beside the history and starts source_check on that commit", async () => {
    await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
    await runCommand("source.key.set", KEY, as(OMAR));
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    dagster.replies.push(...jobReplies(listing, "source_check"), { body: started });

    const checked = await runCommand(
      "draft.check",
      { kind: "source.pipe", name: "helpdesk", version: 1 },
      as(OMAR),
    );

    expect(checked).toMatchObject({ ok: true, result: { run: { status: "queued" }, version: 1 } });
    const commit = (await git(repoDir, ["rev-parse", "dipper/source-check/helpdesk"])).trim();
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(await git(repoDir, ["show", `${commit}:pipes/helpdesk.yaml`])).toContain(
      "base_url: https://api.helpdesk.example/v1/",
    );
    expect(dagster.received[2]?.variables).toMatchObject({
      params: {
        selector: { jobName: "source_check" },
        runConfigData: {
          ops: { check_source_draft: { config: { ref: commit, name: "helpdesk" } } },
        },
      },
    });
  });
});

describe("draft.check.get", () => {
  beforeEach(async () => {
    await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
  });

  it("masks sample rows for a person without the pii scope", async () => {
    dagster.replies.push({ body: passed });
    const got = await runCommand(
      "draft.check.get",
      { kind: "source.pipe", name: "helpdesk" },
      as(OMAR),
    );
    expect(got).toMatchObject({
      ok: true,
      result: {
        version: 1,
        check: {
          run: { status: "succeeded" },
          current: true,
          dataset: "check_helpdesk",
          hosts: ["api.helpdesk.example"],
          tables: [
            {
              name: "tickets",
              rows: 250,
              columns: { id: "bigint", subject: "text" },
              sample: [{ id: "(masked)", subject: "(masked)", requester_email: "(masked)" }],
            },
          ],
        },
      },
    });
  });

  it("returns no check for a draft nobody has checked", async () => {
    dagster.replies.push({ body: checkNone });
    expect(
      await runCommand("draft.check.get", { kind: "source.pipe", name: "helpdesk" }, as(OMAR)),
    ).toEqual({ ok: true, result: { version: 1 } });
  });
});

describe("draft.publish of a pipe", () => {
  beforeEach(async () => {
    await runCommand("source.pipe.draft", HELPDESK, as(OMAR));
    await runCommand("source.key.set", KEY, as(OMAR));
  });

  it("is for developers, so an admin without the role is refused", async () => {
    expect(
      await runCommand(
        "draft.publish",
        { kind: "source.pipe", name: "helpdesk", version: 1, pii: PII },
        as(MAYA),
      ),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("refuses a version no check has loaded", async () => {
    dagster.replies.push({ body: checkNone });
    expect(
      await refusal(
        "draft.publish",
        { kind: "source.pipe", name: "helpdesk", version: 1, pii: PII },
        as(OMAR),
      ),
    ).toContain("draft.check");
  });

  describe("after a passing check", () => {
    let checked: string;

    beforeEach(async () => {
      checked = await checkHelpdesk(dagster, as(OMAR));
      dagster.replies.push(passedPipeCheck(checked));
    });

    it("commits the checked pipe as the developer", async () => {
      expect(
        await runCommand(
          "draft.publish",
          { kind: "source.pipe", name: "helpdesk", version: 1, pii: PII },
          as(OMAR),
        ),
      ).toMatchObject({
        ok: true,
        result: { file: "pipes/helpdesk.yaml", hosts: ["api.helpdesk.example"] },
      });
      expect(await git(repoDir, ["log", "-1", "--skip=1", "--format=%ae %s"])).toBe(
        `${OMAR} Add pipe helpdesk\n`,
      );
      expect(
        await git(repoDir, ["diff", "--exit-code", checked, "HEAD", "--", "pipes/helpdesk.yaml"]),
      ).toBe("");
      expect(await drafts.list()).toEqual([]);
    });
  });
});
