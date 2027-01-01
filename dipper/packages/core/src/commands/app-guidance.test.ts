// An app's instructions through its life, and what the agent is given of them and of the
// workspace's (concept/apps.md#instructions).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import Type from "typebox";
import { beforeEach, describe, expect, it } from "bun:test";
import { git } from "../repo/git.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";
import { guidanceFor } from "./app-guidance.ts";

const fake = salesCube();
const LI = "li@acme.com";
const SIX = "Keep it to six cards.\n\n- Sales first.";

let repo: DraftsRepo;
let version = 0;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  await settings("timezone: America/New_York\n");
  version = 0;
});

const View = Type.Object({ version: Type.Integer() });

async function ok(name: string, input: object): Promise<unknown> {
  const answer = await repo.run(LI, name, input);
  expect(answer).toMatchObject({ ok: true });
  return answer.ok ? answer.result : undefined;
}

/** Changes the draft of sales, and keeps its version for the next change. */
async function edit(text: string | null): Promise<void> {
  const ops = [{ op: "app.instructions", text }];
  ({ version } = Value.Parse(View, await ok("app.edit", { app: "sales", version, ops })));
}

async function publish(): Promise<void> {
  await ok("draft.publish", { kind: "app", name: "sales", version });
  // The next change starts a new draft.
  version = 0;
}

const given = async (app: string | undefined, email = LI) => guidanceFor(repo.as(email), app);

const settings = async (text: string): Promise<void> =>
  writeFile(join(repo.repoDir, "dipper.config.yaml"), text);

describe("a dashboard's instructions", () => {
  it("come back with a restored version", async () => {
    await edit(SIX);
    await publish();
    const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
    await edit(null);
    await publish();
    expect(await given("sales")).toEqual([]);
    await ok("version.restore", { kind: "app", name: "sales", commit, version });
    ({ version } = await repo.drafts.get("sales"));
    await publish();
    expect(await given("sales")).toEqual([expect.stringContaining(SIX)]);
  });
});

describe("what the agent is given", () => {
  it("leaves out the instructions of an app the person can't open", async () => {
    await edit(SIX);
    await publish();
    expect(await given("sales", "ana@acme.com")).toEqual([]);
  });
});

it("drafts and publishes a custom app's instructions", async () => {
  await ok("app.create", { kind: "custom", app: "crm", title: "CRM" });
  await ok("app.custom.edit", { app: "crm", version: 1, instructions: SIX });
  expect(await given("crm")).toEqual([expect.stringContaining(SIX)]);
  await ok("draft.publish", { kind: "app", name: "crm", version: 2 });
  expect(await ok("app.get", { app: "crm" })).toMatchObject({ instructions: SIX });
});

it("saves a spreadsheet's at once, and sends any other app to its draft", async () => {
  await ok("app.create", { kind: "spreadsheet", app: "plan", title: "Plan" });
  await ok("app.set", { app: "plan", instructions: SIX });
  expect(await given("plan")).toEqual([expect.stringContaining(SIX)]);
  await ok("app.set", { app: "plan", instructions: null });
  expect(await given("plan")).toEqual([]);
  expect(await repo.run(LI, "app.set", { app: "sales", instructions: SIX })).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: matching(/app\.edit/u) },
  });
});
