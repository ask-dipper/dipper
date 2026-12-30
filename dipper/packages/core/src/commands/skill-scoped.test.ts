import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { contextFor } from "../context.ts";
import { InboxItem } from "../inbox/schema.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { answer } from "../test/result.ts";

const AUTH = { secret: "s".repeat(32) };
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
type: instruction
title: Editing standard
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
type: instruction
title: Editing standard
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

  it("asks an admin or developer through Inbox, whose yes publishes exactly what they saw", async () => {
    const { repoDir, as, maya } = await setup();
    const sam = await as("sam@acme.com"); // viewer
    const text = workspaceSkill("proposed-rule");
    const ask = async (to: string) =>
      runCommand(
        "inbox.request",
        { to, commands: [{ command: "skill.publish", input: { skill: "proposed-rule", text } }] },
        sam,
      );
    // An editor may run skill.publish, but not for the whole workspace.
    expect(await ask("priya@acme.com")).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const item = answer(InboxItem, await ask("maya@acme.com"));
    const asked = item.messages[0]?.request;
    expect(asked?.description).toBe("Publish a skill · proposed-rule · new");
    expect(asked?.details).toContain("Include full monthly tables.");
    const allow = async ({ id, version }: InboxItem, context = maya) =>
      runCommand("inbox.answer", { id, version, decision: "allow" }, context);
    const web = await as("maya@acme.com");
    expect((await allow(item, sam)).ok).toBe(false);
    expect((await allow(item, { ...web, surface: { name: "schedule" } })).ok).toBe(false);
    // Someone published that name since, so Maya is shown it again before her yes counts.
    const other = workspaceSkill("proposed-rule", "Show weeks.");
    const published = { skill: "proposed-rule", text: other };
    expect((await runCommand("skill.publish", published, maya)).ok).toBe(true);
    const changed = answer(InboxItem, await allow(item));
    expect(changed.messages[0]?.request).toMatchObject({
      state: "changed",
      description: "Publish a skill · proposed-rule · replaces the current one",
    });
    const file = join(repoDir, "skills/proposed-rule/SKILL.md");
    expect(await readFile(file, "utf8")).toBe(other);
    const done = answer(InboxItem, await allow(changed));
    expect(done.messages[0]?.request).toMatchObject({
      state: "succeeded",
      result: "Skill published.",
    });
    expect(await readFile(file, "utf8")).toBe(text);
  });

  it("lets an admin whose role is viewer allow a skill", async () => {
    const { repoDir, as } = await setup();
    const path = join(repoDir, "access.yaml");
    const access = await readFile(path, "utf8");
    const viewer = access.replace(/(maya@acme\.com,\s+role: )editor/u, "$1viewer");
    expect(viewer).not.toBe(access);
    await writeFile(path, viewer);
    const input = { skill: "steps", text: workspaceSkill("steps") };
    const item = answer(
      InboxItem,
      await runCommand(
        "inbox.request",
        { to: "maya@acme.com", commands: [{ command: "skill.publish", input }] },
        await as("sam@acme.com"),
      ),
    );
    const done = await runCommand(
      "inbox.answer",
      { id: item.id, version: item.version, decision: "allow" },
      await as("maya@acme.com"),
    );
    expect(answer(InboxItem, done).messages[0]?.request?.state).toBe("succeeded");
  });
});
