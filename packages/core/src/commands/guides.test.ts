import { rejects } from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { savedRoutineSkill, validateSkills } from "../skills/repo.ts";
import { validateContent } from "../routines/validate.ts";
import { clientRepo, contextIn, supportContext } from "./client-repo.ts";

const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const dashboard = { name: "build-a-dashboard" };
const spreadsheet = { name: "build-a-spreadsheet" };
const settings = { name: "configure-settings" };
const access = { name: "manage-access" };
const schedules = { name: "schedule-loads" };
const analysis = [
  { name: "choose-a-visualisation" },
  { name: "compare-periods" },
  { name: "investigate-a-change" },
  { name: "verify-a-number" },
];
const general = [...analysis, { name: "get-started" }, settings].toSorted((a, b) =>
  a.name.localeCompare(b.name),
);
const appGuides = [
  dashboard,
  { name: "build-a-driver-tree" },
  spreadsheet,
  ...general,
  { name: "work-with-filters" },
];
const modeling = ["build-a-cube", "build-a-mart", "build-a-pipeline"].map((name) => ({ name }));

it("lists summaries, not instructions, and applies the same role checks to individual guides", async () => {
  const repo = await clientRepo(false);
  const editor = contextIn(repo, "li@acme.com", cube);
  const viewer = contextIn(repo, "sam@acme.com", cube);
  expect(await runCommand("guide.list", {}, viewer)).toMatchObject({
    ok: true,
    result: general,
  });
  const list = await runCommand("guide.list", {}, editor);
  expect(list).toMatchObject({ ok: true, result: appGuides });
  expect(JSON.stringify(list)).not.toContain("instructions");
  const loaded = await runCommand("guide.get", dashboard, editor);
  expect(loaded).toMatchObject({ ok: true, result: dashboard });
  expect(loaded).toHaveProperty("result.instructions", expect.stringContaining("app.check"));
  for (const input of [dashboard, { name: "unknown" }]) {
    expect(await runCommand("guide.get", input, viewer)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  }
  expect(await runCommand("guide.get", { name: "../private" }, editor)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  for (const input of modeling) {
    expect(await runCommand("guide.get", input, editor)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await runCommand("guide.get", input, supportContext(repo, cube))).toMatchObject({
      ok: true,
    });
  }
});

it("makes analytical guides available to a viewer without adding them to skills", async () => {
  const viewer = contextIn(await clientRepo(false), "sam@acme.com", cube);
  const read = { ...viewer, surface: { name: "mcp", scope: "read" } } as const;
  for (const input of analysis) {
    expect(await runCommand("guide.get", input, read)).toMatchObject({ ok: true, result: input });
    expect(await runCommand("skill.get", input, read)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  }
  for (const [name, guide] of [
    ["stats.anomaly", "investigate-a-change"],
    ["calendar.get", "compare-periods"],
    ["dataset.run", "verify-a-number"],
    ["answer.chart", "choose-a-visualisation"],
  ]) {
    expect(
      await runCommand("command.describe", { name }, { ...viewer, surface: { name: "chat" } }),
    ).toMatchObject({
      ok: true,
      result: { guides: [guide] },
    });
  }
});

it("only recommends guides usable on this connection, including command.describe", async () => {
  const dev = contextIn(await clientRepo(false), "omar@acme.com", cube);
  const mcp = { ...dev, surface: { name: "mcp", scope: "write" } } as const;
  expect(
    await runCommand("guide.list", {}, { ...dev, surface: { name: "mcp", scope: "read" } }),
  ).toMatchObject({ ok: true, result: general });
  expect(await runCommand("guide.list", {}, mcp)).toMatchObject({
    ok: true,
    result: appGuides,
  });
  expect(await runCommand("guide.get", { name: "build-a-cube" }, mcp)).toMatchObject({ ok: false });
  const builder = { ...dev, surface: { ...mcp.surface, profile: "developer" } } as const;
  expect(await runCommand("guide.get", { name: "build-a-cube" }, builder)).toMatchObject({
    ok: true,
  });
  expect(await runCommand("guide.get", { name: "build-a-pipeline" }, builder)).toMatchObject({
    ok: false,
  });
  expect(await runCommand("command.describe", { name: "app.workbook.edit" }, mcp)).toMatchObject({
    ok: true,
    result: { guides: [spreadsheet.name] },
  });
});

it("matches the available schedule and access commands without inferring a role from admin", async () => {
  const repo = await clientRepo(false);
  const admin = contextIn(repo, "nia@acme.com", cube);
  expect(await runCommand("guide.list", {}, admin)).toMatchObject({
    ok: true,
    result: [...general, access].toSorted((a, b) => a.name.localeCompare(b.name)),
  });
  expect(await runCommand("guide.get", schedules, admin)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  const dev = contextIn(repo, "omar@acme.com", cube);
  const chat = { ...dev, surface: { name: "chat" } } as const;
  expect(await runCommand("guide.get", schedules, chat)).toMatchObject({ ok: false });
  const mcp = { ...dev, surface: { name: "mcp", profile: "developer", scope: "write" } } as const;
  expect(await runCommand("guide.get", schedules, mcp)).toHaveProperty(
    "result.instructions",
    expect.stringContaining("load.schedule.apply"),
  );
  expect(await runCommand("command.describe", { name: "access.edit" }, admin)).toMatchObject({
    ok: true,
    result: { guides: [access.name] },
  });
  expect(await runCommand("command.describe", { name: "app.filters" }, admin)).not.toHaveProperty(
    "result.guides",
  );
  expect(await runCommand("command.describe", { name: "app.filters" }, dev)).toMatchObject({
    ok: true,
    result: { guides: ["work-with-filters"] },
  });
});

it("resolves old saved builds only for eligible owners and respects switches and overrides", async () => {
  const repo = await clientRepo(false);
  const editor = contextIn(repo, "li@acme.com", cube);
  expect((await savedRoutineSkill(editor, "build-app"))?.instructions).toContain("app.check");
  expect(await validateContent(editor, { skill: "build-app" }, "build-app")).toMatchObject({
    skill: "build-app",
  });
  expect(
    await savedRoutineSkill(contextIn(repo, "sam@acme.com", cube), "build-app"),
  ).toBeUndefined();
  await writeFile(join(repo, "dipper.config.yaml"), "skills: { off: [build-app] }\n");
  expect(await savedRoutineSkill(editor, "build-app")).toBeUndefined();
});

it("keeps old scheduled questions and tours working, without reviving setup or allowing new bindings", async () => {
  const ctx = contextIn(await clientRepo(false), "sam@acme.com", cube);
  const skill = "why-did-this-change";
  const content = { skill, skillInputs: { change: "Returns rose this week" } };
  expect(await validateContent(ctx, content, skill)).toMatchObject(content);
  await rejects(validateContent(ctx, content), /There is no skill/);
  for (const name of ["my-data", "dipper-101"]) {
    expect((await savedRoutineSkill(ctx, name))?.instructions).toContain("discover");
  }
  expect(await savedRoutineSkill(ctx, "shopify-sales")).toBeUndefined();
});

it("keeps guides independent of disabled and client-authored skills, and out of new routines", async () => {
  const repo = await clientRepo(false);
  const dev = contextIn(repo, "omar@acme.com", cube);
  await writeFile(join(repo, "dipper.config.yaml"), "skills: { off: [build-app, build-a-mart] }\n");
  expect(await validateSkills(repo, [])).toEqual([]);
  expect(await runCommand("skill.get", { name: "build-a-mart" }, dev)).toMatchObject({ ok: false });
  for (const skill of ["build-app", "build-a-mart", spreadsheet.name]) {
    await rejects(validateContent(dev, { skill }), /There is no skill/);
  }
  const folder = join(repo, "skills", "build-a-mart");
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "SKILL.md"),
    "---\nname: build-a-mart\ndescription: A client job.\n---\nOnly client instructions.",
  );
  const input = { name: "build-a-mart" };
  expect(await savedRoutineSkill(dev, input.name)).toMatchObject({ kind: "client" });
  expect(await runCommand("skill.get", input, dev)).toMatchObject({
    ok: true,
    result: { kind: "client", instructions: "Only client instructions." },
  });
  expect(await runCommand("guide.get", input, dev)).toHaveProperty(
    "result.instructions",
    expect.stringContaining("dbt.draft"),
  );
});
