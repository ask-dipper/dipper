import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "bun:test";
import { contextFor, readTestStack, runCommand } from "@dipper/core";
import { LiveApp } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { makeAcmeRepo } from "./acme-repo.ts";
import { seedDemo } from "./demo.ts";

test("Acme keeps the promotion scenario in review and shows Sam the published plan on restart", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "acme-demo-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  const config = { ...readTestStack(), dataDir, repoDir: join(dataDir, "repo") };
  await makeAcmeRepo(config.repoDir);
  const maya = await contextFor(config, "maya@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const sam = await contextFor(config, "sam@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  await seedDemo(maya);
  const app = "promotion-plan";
  const opened = await runCommand("app.get", { app }, sam);
  if (!opened.ok || !Value.Check(LiveApp, opened.result) || !opened.result.workbook) {
    throw new Error(JSON.stringify(opened));
  }
  const { revision } = opened.result.workbook;
  const sheetId = "sheet-1";
  const read = async (range: string) =>
    runCommand("app.workbook.read", { app, revision, sheetId, range }, sam);
  expect(await read("B7")).toMatchObject({ result: { cells: [{ result: "Within capacity" }] } });
  const editor = await runCommand("app.get", { app }, maya);
  if (!editor.ok) {
    throw new Error(editor.error.message);
  }
  const book = Value.Parse(LiveApp, editor.result).workbook;
  expect(
    await runCommand(
      "app.workbook.edit",
      {
        app,
        revision: book?.revision,
        ops: [{ op: "setCells", sheetId, cells: { B3: { value: 0.25 } } }],
      },
      maya,
    ),
  ).toMatchObject({ result: { draft: { outputs: ["orders_over_capacity"] } } });
  await seedDemo(maya);
  expect(await read("B3")).toMatchObject({ result: { cells: [{ result: 0.1 }] } });
  const changes: unknown = expect.arrayContaining([
    expect.objectContaining({ address: "B7", after: "Book extra help" }),
  ]);
  expect(await runCommand("app.draft.get", { app }, maya)).toMatchObject({
    result: { review: { changes } },
  });
  await makeAcmeRepo(config.repoDir, { reset: true });
  await seedDemo(maya, { reset: true });
  expect(await read("B3")).toMatchObject({ result: { cells: [{ result: 0.1 }] } });
  expect((await maya.drafts?.get(app))?.draft).toBeUndefined();
}, 60000);

test("demo resumes setup before preview or sharing and skips archived dashboards", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "acme-retry-"));
  onTestFinished(async () => rm(dataDir, { recursive: true, force: true }));
  const config = { ...readTestStack(), dataDir, repoDir: join(dataDir, "repo") };
  await makeAcmeRepo(config.repoDir);
  const maya = await contextFor(config, "maya@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const sam = await contextFor(config, "sam@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const app = "promotion-plan";
  const title = "Setting up Acme promotion plan";
  expect(await runCommand("app.workbook.create", { app, title }, maya)).toMatchObject({ ok: true });
  await seedDemo(maya);
  expect(await runCommand("app.set", { app, title, visibility: "restricted" }, maya)).toMatchObject(
    { ok: true },
  );
  expect(
    await runCommand("app.set", { app: "inventory-health", archived: true }, maya),
  ).toMatchObject({ ok: true });
  await seedDemo(maya);
  expect(await runCommand("app.get", { app }, sam)).toMatchObject({
    result: { title: "Promotion plan" },
  });
}, 60000);
