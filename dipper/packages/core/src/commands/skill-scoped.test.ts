import { rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const AUTH = { secret: "s".repeat(32), databaseUrl: "postgres://unused" };
const CLI = { name: "cli" as const, via: "process" as const, scope: "write" as const };
const SESSION = { name: "web" as const, via: "session" as const };
const fake = fakeCube();

async function setup() {
  const repoDir = await fixtureRepo();
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const as = async (
    email: string,
    surface: typeof CLI | typeof SESSION | { name: "schedule" } = SESSION,
  ) => contextFor({ repoDir, cube: fake.cube, auth: AUTH }, email, surface, { stores });
  const maya = await as("maya@acme.com", CLI);
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  const appRes = await runCommand("subject.resolve", { kind: "app", name: "weekly-sales" }, maya);
  const appId =
    appRes.ok &&
    typeof appRes.result === "object" &&
    appRes.result !== null &&
    "id" in appRes.result
      ? String(appRes.result.id)
      : "";
  return { repoDir, stores, as, maya, appId };
}

const scopedSkill = (name: string, appId: string, body = "Keep cards compact.") => `---
name: ${name}
description: Guidance for editing weekly-sales.
activation: automatic
applies:
  subjects:
    - { kind: app, id: ${appId} }
  tasks: [edit]
summary: ${body}
---

${body}
`;

const workspaceSkill = (name: string, body = "Include full monthly tables.") => `---
name: ${name}
description: Workspace editing standard.
activation: automatic
applies:
  tasks: [edit]
summary: ${body}
---

${body}
`;

describe("scoped skills (#1153, #1149)", () => {
  it("lets an app editor publish guidance for their app directly, refuses broader scope, and stops on subject removal", async () => {
    const { repoDir, as, maya, appId } = await setup();
    const priya = await as("priya@acme.com"); // editor in marketing (can edit weekly-sales)
    const dev = await as("dev@acme.com");
    // Editor can publish scoped skill for weekly-sales directly without a second approval.
    expect(
      await runCommand(
        "skill.publish",
        { skill: "sales-layout", text: scopedSkill("sales-layout", appId) },
        priya,
      ),
    ).toMatchObject({ ok: true });
    // Editor cannot publish a workspace-wide skill directly.
    expect(
      await runCommand(
        "skill.publish",
        { skill: "global-style", text: workspaceSkill("global-style") },
        priya,
      ),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    // Developer can publish workspace-wide skill directly.
    expect(
      await runCommand(
        "skill.publish",
        { skill: "global-style", text: workspaceSkill("global-style") },
        dev,
      ),
    ).toMatchObject({ ok: true });
    // Workspace + app automatic skills conflict: interactive lets person choose, unattended pauses.
    const subject = [{ kind: "app" as const, id: appId }];
    expect(
      await runCommand("skill.resolve", { subjects: subject, task: "edit" }, priya),
    ).toMatchObject({ ok: true, result: { status: "conflict", reason: "conflict" } });
    expect(
      await runCommand(
        "skill.resolve",
        { subjects: subject, task: "edit", unattended: true },
        priya,
      ),
    ).toMatchObject({ ok: true, result: { status: "paused", reason: "conflict" } });
    expect(
      await runCommand(
        "skill.resolve",
        { subjects: subject, task: "edit", choice: "sales-layout" },
        priya,
      ),
    ).toMatchObject({
      ok: true,
      result: { status: "ready", applied: [{ name: "sales-layout", scope: "subject" }] },
    });
    // Removing the app immediately stops the app-scoped skill from matching!
    await rm(join(repoDir, "apps/weekly-sales"), { recursive: true });
    expect(
      await runCommand("skill.resolve", { subjects: subject, task: "edit" }, maya),
    ).toMatchObject({
      ok: true,
      result: { status: "ready", applied: [{ name: "global-style", scope: "workspace" }] },
    });
  });

  it("binds proposals to exact digest, rejects stale/mismatched/scheduled approvals, and supports idempotent retries", async () => {
    const { as, maya } = await setup();
    const sam = await as("sam@acme.com"); // viewer
    const proposed = await runCommand(
      "skill.propose",
      { skill: "proposed-rule", text: workspaceSkill("proposed-rule"), approver: "maya@acme.com" },
      sam,
    );
    expect(proposed.ok).toBe(true);
    const id =
      proposed.ok &&
      typeof proposed.result === "object" &&
      proposed.result !== null &&
      "id" in proposed.result
        ? String(proposed.result.id)
        : "";
    const digest =
      proposed.ok &&
      typeof proposed.result === "object" &&
      proposed.result !== null &&
      "digest" in proposed.result
        ? String(proposed.result.digest)
        : "";
    // Wrong digest is refused (edits never inherit approval).
    expect(await runCommand("skill.approve", { id, digest: "0".repeat(64) }, maya)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    // Scheduled bypass is refused.
    expect(
      await runCommand(
        "skill.approve",
        { id, digest },
        await as("maya@acme.com", { name: "schedule" }),
      ),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    // Authorized approval publishes and an identical retry is idempotent.
    expect(await runCommand("skill.approve", { id, digest }, maya)).toMatchObject({
      ok: true,
      result: { alreadyPublished: false },
    });
    expect(await runCommand("skill.approve", { id, digest }, maya)).toMatchObject({
      ok: true,
      result: { alreadyPublished: true },
    });
  });
});
