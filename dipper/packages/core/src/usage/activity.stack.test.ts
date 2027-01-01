import { expect, it, onTestFinished } from "bun:test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, commitAll } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { postgresStores } from "../stores.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { activityOrigin } from "./activity.ts";
import { sqlAudit } from "./audit-sql.ts";
import type { AuditStore } from "./audit.ts";

const db = "usage_activity";
const recent = "usage_recent";
const permissions = "usage_permissions";
const interrupted = "usage_interrupted";
const decisions = "usage_decisions";
const databases = testDatabases(db, recent, permissions, interrupted, decisions);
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

it("still shows the decisions people made about work before jobs, without their words", async () => {
  const stores = await postgresStores(databases.urlOf(decisions), fail, { makeTables: true });
  onTestFinished(stores.close);
  await databases.connect(decisions).query(
    `INSERT INTO action_log (run, task, person, at, what, by, via, shown, because, outcome)
     VALUES ('r_1', 'command:send', $1, $2, 'declined', $1, 'person', 'private', 'private', NULL),
       ('r_2', 'command:send', $1, $2, 'settled', $1, 'person', 'private', 'private', 'It happened.')`,
    [person, at],
  );
  const actions = await stores.audit?.list({});
  expect(new Set(actions?.map(({ command }) => command))).toEqual(
    new Set(["run.answer", "run.settle"]),
  );
  expect(JSON.stringify(actions)).not.toContain("private");
});

it("keeps one event per attempt, counts requests separately, then forgets every link and keeps audit", async () => {
  const stores = await postgresStores(databases.urlOf(db), fail, { makeTables: true });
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
  expect(await audit.list({})).toEqual([{ ...action, finished: null, outcome: null }]);
  await audit.finish(operation, "done", at);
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
  expect(await audit.list({})).toEqual([{ ...action, outcome: "done", finished: at }]);
  expect(await audit.authorize(action)).toBe(false);
});
