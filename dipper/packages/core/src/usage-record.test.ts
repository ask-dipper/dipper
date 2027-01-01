import { expect, it } from "bun:test";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { currentViewer } from "./access/subjects.ts";
import { contextFor } from "./context.ts";
import { memoryJobs } from "./jobs/store.ts";
import { runCommand } from "./registry.ts";
import { clientRepo, SALES } from "./test/client-repo.ts";
import { fakeCube } from "./test/fake-cube.ts";
import { memoryUsage } from "./usage/memory.ts";
import { usageLog } from "./usage/store.ts";

const cube = fakeCube();

async function recording() {
  const repo = await clientRepo(false);
  const store = memoryUsage();
  const usage = usageLog(store, (error) => {
    throw error;
  });
  const context = { ...cube.as("maya@acme.com", repo), usage, work: memoryJobs() };
  return { context, store, usage };
}

it("does not let a broken usage sink undo a read or replace a refusal", async () => {
  const { context, usage } = await recording();
  const broken = {
    ...context,
    usage: {
      ...usage,
      record: () => {
        throw new Error("offline");
      },
    },
  };
  expect(await runCommand("whoami", {}, broken)).toMatchObject({ ok: true });
  expect(await runCommand("app.get", {}, broken)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("a recent app follows its identity through a rename, never a replacement with the old name", async () => {
  const { context: admin, usage } = await recording();
  const { repoDir } = admin;
  await runCommand("subject.initialize", {}, admin);
  const context = await currentViewer(admin);
  await runCommand("app.get", { app: "sales" }, context);
  await usage.settled();
  const old = join(repoDir, "apps", "sales");
  const next = join(repoDir, "apps", "orders");
  await rename(old, next);
  await writeFile(join(next, "app.yaml"), SALES.replace("id: sales", "id: orders"));
  await mkdir(old);
  await writeFile(join(old, "app.yaml"), SALES);
  await runCommand("subject.initialize", {}, context);
  const recent = async () => runCommand("app.recent", {}, context);
  expect(await recent()).toMatchObject({ result: [{ id: "orders" }] });
  await runCommand("app.set", { app: "orders", archived: true }, context);
  expect(await recent()).toMatchObject({ result: [] });
  await runCommand("app.set", { app: "orders", archived: false }, context);
  expect(await recent()).toMatchObject({ result: [{ id: "orders" }] });
});

it("personal usage cannot follow a reassigned email address", async () => {
  const { context, usage, store } = await recording();
  const email = "sam@acme.com";
  await writeFile(join(context.repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  const config = { repoDir: context.repoDir, cube: context.cube };
  const fresh = async () => ({
    ...(await contextFor(config, email, { name: "web", via: "session" })),
    usage,
    now: context.now,
  });
  await runCommand("subject.initialize", {}, context);
  const first = await fresh();
  expect(await runCommand("app.get", { app: "sales" }, first)).toMatchObject({ ok: true });
  await usage.settled();
  expect(await runCommand("app.recent", {}, first)).toMatchObject({ result: [{ id: "sales" }] });
  for (const op of [
    { op: "person.remove", email },
    { op: "person.add", email, role: "viewer", groups: ["finance"] },
  ]) {
    expect(await runCommand("access.edit", { ops: [op] }, context)).toMatchObject({ ok: true });
  }
  expect(await runCommand("app.recent", {}, await fresh())).toMatchObject({ result: [] });
  expect(await runCommand("app.recent", {}, first)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(
    store.events().find((event) => event.person === email)?.activity?.principalId,
  ).toBeString();
});

it("correlations leave with named usage, not in a second permanent log", async () => {
  const { context, store, usage } = await recording();
  await runCommand("app.list", {}, context);
  await usage.settled();
  expect(store.events()[0]?.activity?.attemptId).toBeString();
  await store.rollUp("2027-02-17");
  expect(store.events()).toEqual([]);
});
