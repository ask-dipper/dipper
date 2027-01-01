import { expect, it, spyOn } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "./command.ts";
import { contextFor } from "./context.ts";
import { memoryJobs } from "./jobs/store.ts";
import { runCommand } from "./registry.ts";
import { clientRepo } from "./test/client-repo.ts";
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

it("records ordinary reads as usage without starting work", async () => {
  const { context, store, usage } = await recording();
  const added = spyOn(context.work, "add");
  await runCommand("app.list", {}, context);
  await runCommand("app.get", { app: "sales" }, context);
  await usage.settled();
  expect(store.events()).toMatchObject([
    { command: "app.list", ok: true },
    { command: "app.get", ok: true },
  ]);
  expect(added).not.toHaveBeenCalled();
});

it("stores no input, and does not count rendering and poll noise", async () => {
  const { context, store, usage } = await recording();
  const web: Context = { ...context, surface: { name: "web", via: "session" } };
  await runCommand("dataset.run", {}, web);
  await runCommand("conversation.read", {}, web);
  await runCommand("conversation.wait", {}, web);
  await runCommand("run.get", {}, web);
  await runCommand(
    "app.get",
    { app: "sales" },
    { ...context, surface: { name: "web", via: "render" } },
  );
  await runCommand(
    "app.get",
    { app: "sensitive-guess", trigger: "human", rootId: "made-up" },
    context,
  );
  await runCommand("app.list", {}, { ...context, surface: { name: "chat" } });
  await runCommand("app.list", {}, { ...context, surface: { name: "web", via: "token" } });
  await usage.settled();
  const events = store.events();
  expect(events).toHaveLength(3);
  expect(events[0]).toMatchObject({ app: null, ok: false });
  expect(JSON.stringify(events)).not.toMatch(/sensitive-guess|made-up/);
});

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

it("a recent app goes while it is archived, and comes back", async () => {
  const { context, usage } = await recording();
  await runCommand("app.get", { app: "sales" }, context);
  await usage.settled();
  const recent = async () => runCommand("app.recent", {}, context);
  expect(await recent()).toMatchObject({ result: [{ id: "sales" }] });
  await runCommand("app.set", { app: "sales", archived: true }, context);
  expect(await recent()).toMatchObject({ result: [] });
  await runCommand("app.set", { app: "sales", archived: false }, context);
  expect(await recent()).toMatchObject({ result: [{ id: "sales" }] });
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
  expect(store.events().some(({ person, app }) => person === email && app === "sales")).toBe(false);
});
