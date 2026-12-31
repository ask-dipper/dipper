import { expect, it, spyOn } from "bun:test";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "./command.ts";
import { currentViewer } from "./access/subjects.ts";
import { contextFor } from "./context.ts";
import { memoryWork } from "./kernel/store.ts";
import { runCommand } from "./registry.ts";
import { clientRepo, SALES } from "./test/client-repo.ts";
import { fakeCube } from "./test/fake-cube.ts";
import { memoryNotes } from "./test/memory-notes.ts";
import { memoryOrigins } from "./tasks/activity.ts";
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
  const context = { ...cube.as("maya@acme.com", repo), usage, work: memoryWork() };
  return { context, store, usage };
}

it("records ordinary reads as usage without starting work", async () => {
  const { context, store, usage } = await recording();
  const added = spyOn(context.work, "add");
  await runCommand("event.list", {}, context);
  await runCommand("app.get", { app: "sales" }, context);
  await usage.settled();
  expect(store.events()).toMatchObject([
    { command: "event.list", ok: true },
    { command: "app.get", ok: true },
  ]);
  expect(added).not.toHaveBeenCalled();
});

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
    await runCommand("event.list", {}, { ...context, activity });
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
  const outer = { command: "event.list", input: {}, context };
  await recorded(outer, async (child: Context) => runCommand("event.list", {}, child));
  await runCommand("event.list", {}, context);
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
  await runCommand("event.list", {}, { ...context, surface: { name: "chat" } });
  await runCommand("event.list", {}, { ...context, surface: { name: "web", via: "token" } });
  await usage.settled();
  const events = store.events();
  expect(events).toHaveLength(3);
  for (const event of events) {
    expect(event.activity).toMatchObject({ trigger: "unknown", initiator: null });
  }
  expect(events[0]).toMatchObject({ app: null, ok: false, activity: { reason: "invalid_input" } });
  expect(JSON.stringify(events)).not.toMatch(/sensitive-guess|fake-id/);
});

const RUNS = [
  "analysis.run",
  "app.workbook.refresh",
  "dbt.cleanup",
  "dbt.project.check",
  "dbt.project.publish",
  "load.history.adopt.apply",
  "load.history.adopt.preview",
  "load.history.start",
  "load.history.trim.apply",
  "load.history.trim.preview",
  "load.history.trim.rebuild",
  "load.start",
  "routine.run",
  "source.table.empty.apply",
  "source.table.empty.preview",
];

it("records a run a signed-in person starts as theirs, and one from anywhere else as unknown", async () => {
  const { context, store, usage } = await recording();
  const session: Context["surface"] = { name: "web", via: "session" };
  const surfaces: Context["surface"][] = [
    session,
    { name: "web", via: "token" },
    { name: "web", via: "picker" },
    { name: "cli", via: "signin", scope: "write" },
    { name: "mcp", profile: "developer", scope: "write" },
    { name: "chat" },
    { name: "schedule" },
  ];
  const calls = RUNS.flatMap((command) => surfaces.map((surface) => ({ command, surface })));
  for (const { command, surface } of calls) {
    await runCommand(command, {}, { ...context, surface });
  }
  await usage.settled();
  const events = store.events();
  // In the order they were called, since an event doesn't say how a web caller signed in.
  const seen = events.map(({ command, activity }, index) => ({
    command,
    surface: calls[index]?.surface,
    trigger: activity?.trigger,
    initiator: activity?.initiator,
    executor: activity?.executor,
    parentId: activity?.parentId,
  }));
  expect(seen).toEqual(
    calls.map(({ command, surface }) => ({
      command,
      surface,
      trigger: surface === session ? "human" : "unknown",
      initiator: surface === session ? "maya@acme.com" : null,
      executor: surface.name === "chat" ? "agent" : "caller",
      parentId: undefined,
    })),
  );
  expect(new Set(events.map((event) => event.activity?.rootId)).size).toBe(calls.length);
});

it("never makes a run human because of where it ran, once something else started it", async () => {
  const { context, store, usage } = await recording();
  const web: Context = { ...context, surface: { name: "web", via: "session" } };
  const custom = { command: "app.custom.action.run", input: {}, context: web };
  await recorded(custom, async (child: Context) => runCommand("analysis.run", {}, child));
  const activity = activityOrigin({ trigger: "schedule", executor: "scheduler", initiator: null });
  await runCommand("analysis.run", {}, { ...web, activity });
  await usage.settled();
  const [nested, , scheduled] = store.events().map((event) => event.activity);
  expect(nested).toMatchObject({ trigger: "unknown", initiator: null });
  expect(nested?.parentId).toBeString();
  expect(scheduled).toMatchObject({ trigger: "schedule", initiator: null });
});

it("keeps an origin it can't resolve unknown, even on a signed-in person's own surface", async () => {
  const { context, store, usage } = await recording();
  const origins = memoryOrigins();
  const expired = "11111111-1111-8111-8111-111111111111";
  const missing = "22222222-2222-8222-8222-222222222222";
  const human = activityOrigin({ trigger: "human", executor: "caller", initiator: "li@acme.com" });
  const longAgo = new Date(context.now().getTime() - 200 * 24 * 3_600_000);
  await origins.save(expired, human, longAgo);
  expect(await origins.get(expired, longAgo)).toEqual(human);
  const lost = activityOrigin({ trigger: "unknown", executor: "worker", initiator: null });
  const web: Context = { ...context, origins, surface: { name: "web", via: "session" } };
  for (const linkKey of [expired, missing]) {
    await runCommand("analysis.run", {}, { ...web, activity: { ...lost, linkKey } });
  }
  await usage.settled();
  expect(store.events()).toHaveLength(2);
  for (const { activity } of store.events()) {
    expect(activity).toMatchObject({ trigger: "unknown", initiator: null, executor: "worker" });
  }
});

it("only marks work from a private chat as eligible for personal suggestions", async () => {
  const { context, store, usage } = await recording();
  const chat: Context = { ...context, surface: { name: "chat" } };
  const activity = activityOrigin({
    trigger: "human",
    executor: "agent",
    initiator: chat.person.email,
  });
  for (const origin of [
    { conversation: "private" },
    { conversation: "shared", shared: true as const },
    { conversation: "routine", routine: "team-weekly" },
  ]) {
    await runCommand("event.list", {}, { ...chat, origin, activity });
  }
  await usage.settled();
  const [own, team, routine] = store.events();
  expect(own?.activity).toMatchObject({ privateChat: true, trigger: "human" });
  for (const event of [team, routine]) {
    expect(event?.activity).not.toHaveProperty("privateChat");
    expect(event?.activity?.trigger).toBe("human");
  }
  expect(JSON.stringify(store.events())).not.toContain("conversation");
});

it("still names the agent as what ran a call whose link to the message is missing", async () => {
  const { context, store, usage } = await recording();
  const chat: Context = { ...context, surface: { name: "chat" } };
  const activity = activityOrigin({
    trigger: "human",
    executor: "agent",
    initiator: "maya@acme.com",
  });
  await runCommand("analysis.run", {}, { ...chat, activity });
  await runCommand("analysis.run", {}, chat);
  await usage.settled();
  const [unparented, unlinked] = store.events().map((event) => event.activity);
  expect(unparented).toMatchObject({ trigger: "human", executor: "agent" });
  expect(unparented).not.toHaveProperty("parentId");
  expect(unlinked).toMatchObject({ trigger: "unknown", initiator: null, executor: "agent" });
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
  const title = "Kept small for a reason";
  const note = await runCommand("note.create", { title, text, subjects }, author);
  await usage.settled();
  const refs = store
    .events()
    .filter((event) => event.command === "subject.resolve")
    .map((event) => event.activity?.subject);
  expect(refs).toMatchObject([{ kind: "app" }, { kind: "workspace" }]);
  expect(note).toMatchObject({ ok: true, result: { subjects: refs } });
  expect(JSON.stringify(store.events())).not.toContain(text);
  expect(JSON.stringify(store.events())).not.toContain(title);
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
  await runCommand("event.list", {}, context);
  await usage.settled();
  expect(store.events()[0]?.activity?.attemptId).toBeString();
  await store.rollUp("2027-02-17");
  expect(store.events()).toEqual([]);
});
