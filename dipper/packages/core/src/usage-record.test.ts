import { expect, it } from "bun:test";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "./command.ts";
import { currentViewer } from "./access/subjects.ts";
import { contextFor } from "./context.ts";
import { runCommand } from "./registry.ts";
import { clientRepo, SALES } from "./test/client-repo.ts";
import { fakeCube } from "./test/fake-cube.ts";
import { memoryNotes } from "./test/memory-notes.ts";
import { activityOrigin } from "./usage/activity.ts";
import { memoryUsage } from "./usage/memory.ts";
import { usageLog } from "./usage/store.ts";
import { recorded } from "./usage-record.ts";

const cube = fakeCube();

async function recording() {
  const repo = await clientRepo(false);
  const store = memoryUsage();
  const usage = usageLog(store, (error) => {
    throw error;
  });
  const context = { ...cube.as("maya@acme.com", repo), usage };
  return { context, store, usage };
}

it("one user request with retries differs from a schedule under the same principal", async () => {
  const { context, store, usage } = await recording();
  const human = activityOrigin({
    trigger: "human",
    initiator: "li@acme.com",
    executor: "worker",
    workId: "r_1",
  });
  const schedule = activityOrigin({
    trigger: "schedule",
    initiator: null,
    executor: "worker",
    workId: "r_2",
  });
  for (const activity of [human, human, schedule]) {
    await runCommand("context.get", {}, { ...context, activity });
  }
  await usage.settled();
  const events = store.events();
  expect(events).toHaveLength(3);
  expect(new Set(events.map((e) => e.activity?.attemptId)).size).toBe(3);
  expect(events.map((e) => e.activity?.rootId)).toEqual([
    human.rootId,
    human.rootId,
    schedule.rootId,
  ]);
  expect(events[0]).toMatchObject({ person: "maya@acme.com", activity: human });
  expect(events[2]).toMatchObject({ person: "maya@acme.com", activity: schedule });
});

it("links child attempts to the immediate parent without mutating reusable context", async () => {
  const { context, store, usage } = await recording();
  const outer = { command: "context.get", input: {}, context };
  await recorded(outer, async (child: Context) => runCommand("context.get", {}, child));
  await runCommand("context.get", {}, context);
  await usage.settled();
  const [child, parent, next] = store.events().map((e) => e.activity);
  expect(parent?.attemptId).toBeString();
  expect(child?.rootId).toBe(parent?.rootId);
  expect(child?.parentId).toBe(parent?.attemptId);
  expect(next?.rootId).not.toBe(parent?.rootId);
  expect(next?.parentId).toBeUndefined();
});

it("does not infer intent from surfaces, store input, or count rendering and poll noise", async () => {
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
    { app: "sensitive-guess", trigger: "human", rootId: "fake-id" },
    context,
  );
  await runCommand("context.get", {}, { ...context, surface: { name: "chat" } });
  await runCommand("context.get", {}, { ...context, surface: { name: "web", via: "token" } });
  await usage.settled();
  const events = store.events();
  expect(events).toHaveLength(3);
  for (const event of events) {
    expect(event.activity).toMatchObject({ trigger: "unknown", initiator: null });
  }
  expect(events[0]).toMatchObject({ app: null, ok: false, activity: { reason: "invalid_input" } });
  expect(JSON.stringify(events)).not.toMatch(/sensitive-guess|fake-id/);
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

it("links only an authorized target to the same ID returned by the resolver", async () => {
  const { context, store, usage } = await recording();
  await runCommand("subject.initialize", {}, context);
  const answer = await runCommand("subject.resolve", { kind: "app", name: "sales" }, context);
  expect(answer.ok).toBe(true);
  await runCommand("app.get", { app: "sales" }, context);
  const other = { ...cube.as("ana@acme.com", context.repoDir), usage };
  await runCommand("app.get", { app: "sales" }, other);
  await usage.settled();
  const [, resolve, open, denied] = store.events();
  expect(resolve?.activity?.subject?.kind).toBe("app");
  expect(open?.activity?.subject).toEqual(resolve?.activity?.subject);
  expect(denied).toMatchObject({ app: null, ok: false });
  expect(denied?.activity).not.toHaveProperty("subject");
  expect(JSON.stringify(store.events())).not.toContain("Weekly sales");
});

it("links notes and activity to the same subjects without recording the note's words", async () => {
  const { context, store, usage } = await recording();
  expect(await runCommand("subject.initialize", {}, context)).toMatchObject({ ok: true });
  const author = { ...context, signsIn: true, notes: memoryNotes() };
  const subjects = [
    { kind: "app", name: "sales" },
    { kind: "workspace", name: "workspace" },
  ];
  for (const subject of subjects) {
    expect(await runCommand("subject.resolve", subject, author)).toMatchObject({ ok: true });
  }
  const text = "This dashboard was kept small on purpose.";
  const note = await runCommand("note.create", { text, subjects }, author);
  await usage.settled();
  const refs = store
    .events()
    .filter((event) => event.command === "subject.resolve")
    .map((event) => event.activity?.subject);
  expect(refs).toMatchObject([{ kind: "app" }, { kind: "workspace" }]);
  expect(note).toMatchObject({ ok: true, result: { subjects: refs } });
  expect(JSON.stringify(store.events())).not.toContain(text);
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
  const ops = [
    { op: "person.remove", email },
    { op: "person.add", email, role: "viewer", groups: ["finance"] },
  ];
  expect(await runCommand("access.edit", { ops }, context)).toMatchObject({ ok: true });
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
  await runCommand("context.get", {}, context);
  await usage.settled();
  expect(store.events()[0]?.activity?.attemptId).toBeString();
  await store.rollUp("2027-02-17");
  expect(store.events()).toEqual([]);
});
