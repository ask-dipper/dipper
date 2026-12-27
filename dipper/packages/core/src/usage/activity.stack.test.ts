import { expect, it, onTestFinished } from "bun:test";
import { rejects } from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { contextFor } from "../context.ts";
import { childOf, over } from "../kernel/moves.ts";
import { start } from "../kernel/runs.ts";
import { runCommand } from "../registry.ts";
import { callerOf, openWork } from "../tasks/open.ts";
import { clientRepo, commitAll, logOf } from "../test/client-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { taskFor } from "../test/kernel-tasks.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { postgresStores } from "../stores.ts";
import { SubjectRef } from "../repo/subject.ts";
import { rowsOf } from "../db/sql.ts";
import { CHANGES } from "../tables/changes.ts";
import { updateSchema } from "../tables/update.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { activityOrigin } from "./activity.ts";
import { sqlAudit } from "./audit-sql.ts";
import type { AuditMetadata, AuditStore } from "./audit.ts";

const db = "usage_activity";
const recent = "usage_recent";
const permissions = "usage_permissions";
const interrupted = "usage_interrupted";
const decisions = "usage_decisions";
const settlement = "usage_settlement";
const upgrade = "usage_audit_upgrade";
const databases = testDatabases(
  upgrade,
  db,
  recent,
  permissions,
  interrupted,
  decisions,
  settlement,
);
const cube = fakeCube();
const at = "2026-11-18T12:00:00.000Z";
const person = "sam@acme.com";

it("follows a group rename across Git and Postgres, then hides both history and recorded opens on revocation", async () => {
  const repoDir = await clientRepo(true);
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  await commitAll(repoDir, "Set timezone");
  const stores = await postgresStores(databases.urlOf(permissions), fail, { makeTables: true });
  onTestFinished(stores.close);
  const as = async (email: string) =>
    contextFor(
      { repoDir, cube: cube.cube },
      email,
      { name: "cli", via: "process", scope: "write" },
      { stores },
    );
  const admin = "maya@acme.com";
  expect(await runCommand("subject.initialize", {}, await as(admin))).toMatchObject({ ok: true });
  const viewer = await as(person);
  const target = { app: "sales" };
  expect(await runCommand("app.get", target, viewer)).toMatchObject({ ok: true });
  await stores.settled();
  const [open] = await stores.usage.opened(
    person,
    "2000-01-01T00:00:00.000Z",
    "app.get",
    viewer.principalId ?? undefined,
  );
  if (!open?.subject) {
    throw new Error("Expected a stable reference in Postgres");
  }
  const rename = { op: "group.rename", group: "finance", to: "money" };
  const change = async (op: object) => runCommand("access.edit", { ops: [op] }, await as(admin));
  expect(await change(rename)).toMatchObject({ ok: true });
  const current = await as(person);
  expect(await runCommand("app.recent", {}, current)).toMatchObject({ result: [{ id: "sales" }] });
  expect(await runCommand("subject.resolve", open.subject, current)).toMatchObject({
    result: { name: "sales" },
  });
  expect(
    await change({ op: "group.remove_people", group: "money", people: [person] }),
  ).toMatchObject({ ok: true });
  const hidden = { ok: false, error: { code: "not_found" } };
  expect(await runCommand("subject.resolve", open.subject, current)).toMatchObject(hidden);
  expect(await runCommand("app.history", target, current)).toMatchObject(hidden);
  expect(await runCommand("app.recent", {}, current)).toMatchObject({ result: [] });
  const audit = await runCommand("usage.audit", {}, await as(admin));
  expect(audit).toMatchObject({
    result: {
      actions: [
        { command: "access.edit" },
        { command: "access.edit" },
        { command: "subject.initialize" },
      ],
    },
  });
  // The details hold what each edit changed. Nothing else names whoever it changed, or what they read.
  const actions = (await stores.audit?.list({})) ?? [];
  const details: unknown[] = actions.map(({ metadata }) => metadata);
  const removal = { op: "group.remove_people", group: "money", people: [person] };
  expect(details).toContainEqual({ grant: "account", changes: [rename] });
  expect(details).toContainEqual({ grant: "account", changes: [removal] });
  expect(details.filter((each) => each !== undefined)).toHaveLength(2);
  expect(audit).toMatchObject({ result: { actions } });
  expect(JSON.stringify(actions.map(({ metadata: _, ...rest }) => rest))).not.toContain(person);
  expect(JSON.stringify(audit).split(person)).toHaveLength(2);
  for (const read of ["app.get", "app.recent", "app.history", open.subject.id]) {
    expect(JSON.stringify(audit)).not.toContain(read);
  }
  expect(await runCommand("usage.audit", {}, await as(person))).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
});

it("never resolves a recorded metric by a stale Home name after the Postgres rewrite rolls back", async () => {
  const repo = await repoWithModel();
  const stores = await postgresStores(databases.urlOf(interrupted), fail, { makeTables: true });
  onTestFinished(stores.close);
  const sql = databases.connect(interrupted);
  resetCube(cube);
  cube.cubeMeta.set("orders", { date: "placed" });
  cube.members.get("everyone")?.push({ name: "orders.placed", kind: "dimension", type: "time" });
  const admin = { ...cube.as("maya@acme.com", repo), ...stores };
  expect(await runCommand("subject.initialize", {}, admin)).toMatchObject({ ok: true });
  const editor = { ...authorIn(cube, "omar@acme.com", repo), ...stores };
  const old = "orders.cogs";
  const next = "orders.cost";
  const resolve = async (lookup: unknown) => runCommand("subject.resolve", lookup, editor);
  expect(await resolve({ kind: "member", name: old })).toMatchObject({ ok: true });
  await stores.settled();
  const result = await sql.query(
    "SELECT activity->'subject'->>'kind' AS kind, activity->'subject'->>'id' AS id FROM usage_event WHERE command='subject.resolve'",
  );
  const [ref] = rowsOf(SubjectRef, result.rows);
  expect(ref).toBeDefined();
  expect(await runCommand("home.set", { metrics: [old] }, editor)).toMatchObject({ ok: true });
  // Fail the actual UPDATE, after the model's Git commit has succeeded.
  await sql.query("ALTER TABLE home_desk ADD CONSTRAINT frozen_home CHECK (version = 1)");
  cube.draftMembers.set("everyone", [{ name: next, kind: "measure" }]);
  cube.replies.push(cubeReply([{ [next]: 5 }]));
  const rename = { kind: "metric", name: old, to: "cost" };
  await rejects(runCommand("model.rename", rename, editor), /frozen_home/);
  expect((await logOf(repo))[0]).toContain(`Rename metric ${old} to ${next}`);
  expect((await stores.homeDesks.metrics.get(editor.person.email))?.metrics).toEqual([old]);
  expect(await resolve(ref)).toMatchObject({ ok: false, error: { code: "not_found" } });
  cube.members.set("finance", [{ name: next, kind: "measure" }]);
  expect(await resolve(ref)).toMatchObject({ result: { ...ref, name: next } });
  const actions = await stores.audit?.list({});
  expect(actions?.find(({ command }) => command === "model.rename")).toMatchObject({
    outcome: "unknown",
  });
});

it("projects a work decision once, without the question, input or reply, even if retried", async () => {
  const stores = await postgresStores(databases.urlOf(decisions), fail, { makeTables: true });
  onTestFinished(stores.close);
  const repo = await clientRepo(false);
  const viewer = { ...cube.as(person, repo), ...stores };
  const task = taskFor("command:send", async () => Promise.resolve({ result: 1 }));
  const kernel = openWork(viewer, [task]);
  const run = await start(kernel, callerOf(viewer), {
    task: task.name,
    input: { text: "private input" },
    shown: { words: "private question", target: "private target" },
  });
  const seen = (await stores.work.read(run))?.question?.seen;
  const reply = { run, seen, yes: false, note: "private reply" };
  expect(await runCommand("run.answer", reply, viewer)).toMatchObject({ ok: true });
  expect(await runCommand("run.answer", reply, viewer)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  const admin = { ...cube.as("nia@acme.com", repo), ...stores };
  const audit = await runCommand("usage.audit", {}, admin);
  expect(audit).toMatchObject({
    result: { actions: [{ command: "run.answer", outcome: "succeeded", surface: "work", person }] },
  });
  expect(JSON.stringify(audit)).not.toContain("private");
  expect((await databases.connect(decisions).query("SELECT * FROM audit_action")).rows).toEqual([]);
});

it("projects the person's settlement, not the parent woken by the same decision", async () => {
  const stores = await postgresStores(databases.urlOf(settlement), fail, { makeTables: true });
  onTestFinished(stores.close);
  const viewer = { ...cube.as(person, await clientRepo(false)), ...stores };
  const task = taskFor("command:check", async () => Promise.resolve({ result: 1 }));
  const kernel = openWork(viewer, [task]);
  const by = callerOf(viewer);
  const id = await start(kernel, by, { task: task.name, input: {} });
  const run = await stores.work.read(id);
  if (!run) {
    throw new Error("Expected work");
  }
  const child = childOf(run, { step: "one", task: task.name, input: {} }, at);
  await stores.work.change([id], () => ({
    put: [over(run, "failed", at)],
    add: [over(child, "unknown", at)],
    lines: [],
  }));
  expect(await runCommand("run.settle", { run: child.id, happened: true }, viewer)).toMatchObject({
    ok: true,
  });
  expect((await stores.work.lines(id)).map(({ what }) => what)).toContain("settled");
  expect(await stores.audit?.list({})).toMatchObject([{ command: "run.settle", person }]);
});

it("keeps two app identities distinct under the same slug and isolates a reused address", async () => {
  const stores = await postgresStores(databases.urlOf(recent), fail, { makeTables: true });
  onTestFinished(stores.close);
  const principalId = randomUUID();
  const subject: SubjectRef = { kind: "app", id: randomUUID() };
  const other = { ...subject, id: randomUUID() };
  for (const target of [subject, other]) {
    const origin = activityOrigin({ trigger: "unknown", executor: "caller", initiator: null });
    stores.usage.record({
      at,
      person,
      ms: 1,
      command: "app.get",
      surface: "web",
      app: "sales",
      ok: true,
      activity: { ...origin, attemptId: randomUUID(), principalId, subject: target },
    });
  }
  await stores.settled();
  const opened = async (id: string) => stores.usage.opened(person, at, "app.get", id);
  expect(await opened(randomUUID())).toEqual([]);
  expect(new Set((await opened(principalId)).map((row) => row.subject?.id))).toEqual(
    new Set([subject.id, other.id]),
  );
});

it("upgrades existing usage without inventing triggers or request counts", async () => {
  const sql = databases.connect(db);
  await updateSchema(sql, CHANGES.slice(0, -1));
  await sql.query(
    `INSERT INTO usage_event (at,command,person,surface,app,ms,ok)
    VALUES ($1,'whoami',$2,'web',null,5,true)`,
    [at, person],
  );
  await updateSchema(sql);
  expect((await sql.query("SELECT activity FROM usage_event")).rows).toEqual([{ activity: null }]);
});

it("keeps one event per attempt, counts requests separately, then forgets every link and keeps audit", async () => {
  const stores = await postgresStores(databases.urlOf(db), fail);
  onTestFinished(stores.close);
  const sql = databases.connect(db);
  const audit = sqlAudit(sql);
  const operation = randomUUID();
  const action: Parameters<AuditStore["authorize"]>[0] = {
    operation,
    person,
    at,
    command: "export.dataset",
    surface: "web",
  };
  const claims = await Promise.all([
    audit.authorize(action),
    sqlAudit(databases.connect(db)).authorize(action),
  ]);
  expect(claims.filter((claim) => claim)).toHaveLength(1);
  expect(await audit.list({})).toEqual([{ ...action, finished: null, outcome: "authorized" }]);
  await audit.finish(operation, "succeeded", at);
  const human = activityOrigin({ trigger: "human", initiator: person, executor: "agent" });
  const schedule = activityOrigin({ trigger: "schedule", initiator: null, executor: "worker" });
  const key = randomUUID();
  await stores.origins.save(key, human, new Date(at));
  expect(await stores.origins.get(key, new Date(at))).toEqual(human);
  const attempts = [human, human, schedule].map((origin) => ({
    ...origin,
    attemptId: randomUUID(),
  }));
  for (const activity of attempts) {
    stores.usage.record({
      at,
      person,
      command: "query.run",
      surface: "chat",
      ms: 4,
      app: null,
      ok: true,
      activity,
    });
  }
  await stores.settled();
  const events = async () =>
    (await sql.query("SELECT activity FROM usage_event WHERE command='query.run' ORDER BY id"))
      .rows;
  expect(await events()).toEqual(attempts.map((activity) => ({ activity })));
  await stores.rollUp("2027-02-16");
  expect(await events()).toHaveLength(3);
  const totals = async () => stores.usage.totals("2026-11-18", "2026-11-19");
  const summary = await totals();
  expect(summary).toMatchObject([
    { command: "query.run", calls: 3, people: 1, requests: 2 },
    { command: "whoami", calls: 1, people: 1, requests: null },
  ]);
  await stores.rollUp("2027-02-17");
  expect(await totals()).toEqual(summary);
  expect(await events()).toEqual([]);
  expect((await sql.query("SELECT * FROM usage_origin")).rows).toEqual([]);
  expect(await audit.list({})).toEqual([{ ...action, outcome: "succeeded", finished: at }]);
  expect(await audit.authorize(action)).toBe(false);
});

it("replaces reserved details with the outcome's, and reads a JSON string as damage", async () => {
  const sql = databases.connect(db);
  const audit = sqlAudit(sql);
  const base = {
    person: "grants@acme.com",
    surface: "web",
    at: "2026-11-18T14:00:00.000Z",
  } as const;
  const reserved = { grant: "token", scopes: ["read"] } satisfies AuditMetadata;
  const learned = { ...reserved, id: "abc" };
  const [replaced, kept, damaged] = [randomUUID(), randomUUID(), randomUUID()];
  for (const operation of [replaced, kept, damaged]) {
    await audit.authorize({ ...base, operation, command: "token.create", metadata: reserved });
  }
  await audit.finish(replaced, "succeeded", base.at, learned);
  await audit.finish(kept, "succeeded", base.at);
  await sql.query("UPDATE audit_action SET metadata=to_jsonb($1::text) WHERE operation=$2", [
    JSON.stringify(reserved),
    damaged,
  ]);
  const rows = new Map((await audit.list({})).map((row) => [row.operation, row.metadata]));
  expect(rows.get(replaced)).toEqual(learned);
  expect(rows.get(kept)).toEqual(reserved);
  expect(rows.get(damaged)).toBe("unreadable");
});

it("upgrades existing audit rows without inventing metadata and reads new and old actions together", async () => {
  const sql = databases.connect(upgrade);
  const before = CHANGES.findIndex((steps) =>
    steps.some(
      (step) =>
        typeof step === "string" && step.includes("audit_action ADD COLUMN IF NOT EXISTS metadata"),
    ),
  );
  expect(before).toBeGreaterThan(0);
  await updateSchema(sql, CHANGES.slice(0, before));
  await sql.query(
    `INSERT INTO audit_action (operation,command,person,surface,at) VALUES ('legacy','export.dataset',$1,'web',$2)`,
    [person, at],
  );
  await updateSchema(sql);
  const audit = sqlAudit(sql);
  const metadata = {
    format: "csv",
    part: "answer",
    verifiedSession: true,
    reportedRows: 2,
    conversation: "1",
    call: "answer",
  } as const;
  const details = { person, surface: "web", at } as const;
  const action = { ...details, operation: "new", command: "export.browser", metadata };
  await audit.authorize(action);
  await audit.finish("new", "succeeded", at);
  expect(await audit.list({})).toEqual([
    { ...action, outcome: "succeeded", finished: at },
    {
      ...details,
      operation: "legacy",
      command: "export.dataset",
      outcome: "authorized",
      finished: null,
    },
  ]);
});
