// Long-running interactive runs: structured state, markdown log notes, discovery, visibility, and
// retention scrubbing (concept/work.md#long-running-work).
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { newRun, over, waiting } from "../kernel/moves.ts";
import { MAX_NOTE_BYTES } from "../kernel/schema.ts";
import { memoryWork } from "../kernel/store.ts";
import { runCommand } from "../registry.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { testContext } from "../test/context.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { WorkList, WorkRun } from "./schema.ts";

const MAYA = "maya@acme.com";
const SAM = "sam@acme.com";
const cube = fakeCube();
let repoDir: string;

beforeEach(async () => {
  repoDir = await fixtureRepo();
});

afterEach(async () => {
  await rm(repoDir, { recursive: true, force: true });
});

function contextFor(
  email: string,
  work: ReturnType<typeof memoryWork>,
  clock: { now: Date },
  admin = false,
) {
  return testContext({
    person: {
      email,
      role: "editor",
      admin,
      support: false,
      groups: ["everyone"],
      scopes: [],
    },
    cube: cube.cube,
    repoDir,
    work,
    now: () => clock.now,
  });
}

describe("long-running runs", () => {
  it("opens, updates, notes, lists, auto-completes, and reopens a run", async () => {
    const work = memoryWork();
    const clock = { now: new Date("2026-12-28T10:00:00.000Z") };
    const maya = contextFor(MAYA, work, clock);

    const started = await runCommand(
      "run.start",
      {
        title: "Rebuild Motion",
        task: "skill:rebuild-a-tool",
        origin: "chat:c_1",
        summary: "Audited screenshots; waiting on Meta Ads load.",
        steps: [
          { title: "Dissect screenshots", status: "done" },
          { title: "Load Meta Ads creative data", status: "running", run: "dag_1" },
          { title: "Build custom app", status: "pending" },
        ],
        artifacts: [{ kind: "conversation", id: "c_1", label: "Kickoff chat" }],
        note: "## Decisions\n- Use metadata cards instead of video thumbnails.",
      },
      maya,
    );
    expect(started.ok).toBe(true);
    const created = Value.Parse(WorkRun, started.ok ? started.result : undefined);
    expect(created.id.startsWith("r_")).toBe(true);
    expect(created.state).toBe("waiting");
    expect(created.title).toBe("Rebuild Motion");
    expect(created.steps).toHaveLength(3);
    expect(created.notes).toHaveLength(1);

    clock.now = new Date("2026-12-28T11:00:00.000Z");
    const noted = await runCommand(
      "run.note",
      { run: created.id, body: "Loaded 42,100 creative rows; ready for v1 app." },
      maya,
    );
    expect(noted.ok).toBe(true);
    const withNote = Value.Parse(WorkRun, noted.ok ? noted.result : undefined);
    expect(withNote.notes).toHaveLength(2);
    expect(withNote.updatedAt).toBe("2026-12-28T11:00:00.000Z");

    const listed = await runCommand(
      "run.list",
      { kind: "work", state: "active", query: "motion" },
      maya,
    );
    expect(listed.ok).toBe(true);
    const list = Value.Parse(WorkList, listed.ok ? listed.result : undefined);
    expect(list.work).toHaveLength(1);
    expect(list.work[0]?.stepsDone).toBe(1);
    expect(list.work[0]?.stepsTotal).toBe(3);

    clock.now = new Date("2026-12-28T12:00:00.000Z");
    const completed = await runCommand(
      "run.update",
      {
        run: created.id,
        steps: [
          { title: "Dissect screenshots", status: "done" },
          { title: "Load Meta Ads creative data", status: "done", run: "dag_1" },
          { title: "Build custom app", status: "done" },
        ],
        artifacts: [
          { kind: "conversation", id: "c_1", label: "Kickoff chat" },
          { kind: "app_draft", id: "motion-creative", label: "Motion v1" },
        ],
        outcome: "Rebuilt Motion v1 custom app.",
      },
      maya,
    );
    expect(completed.ok).toBe(true);
    const done = Value.Parse(WorkRun, completed.ok ? completed.result : undefined);
    expect(done.state).toBe("done");
    expect(done.endedAt).toBe("2026-12-28T12:00:00.000Z");
    expect(done.outcome).toBe("Rebuilt Motion v1 custom app.");

    clock.now = new Date("2026-12-28T13:00:00.000Z");
    const reopened = await runCommand(
      "run.update",
      { run: created.id, state: "waiting", summary: "Adding cohort filter in v2." },
      maya,
    );
    expect(reopened.ok).toBe(true);
    const again = Value.Parse(WorkRun, reopened.ok ? reopened.result : undefined);
    expect(again.state).toBe("waiting");
    expect(again.endedAt).toBeNull();
  });

  it("leaves work that only its person may answer or settle as it was", async () => {
    const work = memoryWork();
    const clock = { now: new Date("2026-12-28T10:00:00.000Z") };
    const maya = contextFor(MAYA, work, clock);
    const at = clock.now.toISOString();
    const by = { person: MAYA, askedBy: SAM, via: "person" } as const;
    const publish = (id: string) =>
      newRun({ id, task: "command:app.publish", input: {}, ...by }, at);
    const question = { words: "Publish the app?", target: "v1", seen: "s1" };
    const cutOff = over(publish("r_cut"), "unknown", at, { error: "It was cut off." });
    const asking = waiting(publish("r_asks"), { question });
    await work.add(cutOff, []);
    await work.add(asking, []);

    const patches = [
      { state: "done" },
      { state: "stopped" },
      { state: "waiting" },
      { steps: [{ title: "Publish", status: "done" }] },
    ];
    for (const run of [cutOff, asking]) {
      for (const patch of patches) {
        const reply = await runCommand("run.update", { run: run.id, ...patch }, maya);
        expect(reply).toMatchObject({ ok: false, error: { code: "conflict" } });
      }
      expect(await work.read(run.id)).toEqual(run);
    }
  });

  it("enforces the 8 KB markdown note limit and rejects empty notes", async () => {
    const work = memoryWork();
    const clock = { now: new Date("2026-12-28T10:00:00.000Z") };
    const maya = contextFor(MAYA, work, clock);

    const started = await runCommand("run.start", { title: "Backfill" }, maya);
    const created = Value.Parse(WorkRun, started.ok ? started.result : undefined);

    const blank = await runCommand("run.note", { run: created.id, body: "   \n  " }, maya);
    expect(blank.ok).toBe(false);

    const huge = await runCommand(
      "run.note",
      { run: created.id, body: "é".repeat(MAX_NOTE_BYTES / 2 + 1) },
      maya,
    );
    expect(huge.ok).toBe(false);
  });

  it("hides structured state and note bodies from admins and scrubs them on retention", async () => {
    const work = memoryWork();
    const clock = { now: new Date("2026-12-28T10:00:00.000Z") };
    const maya = contextFor(MAYA, work, clock, false);
    const admin = contextFor(SAM, work, clock, true);

    const started = await runCommand(
      "run.start",
      {
        title: "Secret revenue audit",
        origin: "chat:c_secret",
        summary: "Found $41,200 discrepancy in Q4.",
        steps: [{ title: "Reconcile", status: "done" }],
        note: "Customer SKU-999 had duplicate refund.",
      },
      maya,
    );
    const created = Value.Parse(WorkRun, started.ok ? started.result : undefined);

    const adminView = await runCommand("run.get", { run: created.id }, admin);
    expect(adminView.ok).toBe(true);
    const seen = Value.Parse(WorkRun, adminView.ok ? adminView.result : undefined);
    expect(seen.title).toBeUndefined();
    expect(seen.summary).toBeUndefined();
    expect(seen.steps).toBeUndefined();
    expect(seen.notes).toBeUndefined();

    const adminProbe = await runCommand("run.list", { kind: "work", query: "discrepancy" }, admin);
    expect(adminProbe.ok).toBe(true);
    const probed = Value.Parse(WorkList, adminProbe.ok ? adminProbe.result : undefined);
    expect(probed.work).toHaveLength(0);

    await work.forget("2028-01-01T00:00:00.000Z");
    const lines = await work.lines(created.id);
    const noteLine = lines.find(({ what }) => what === "noted");
    expect(noteLine).toBeDefined();
    expect(noteLine?.body).toBeNull();
  });

  it("defaults run.note to context.partOf and allows it from a function sandbox", async () => {
    const work = memoryWork();
    const clock = { now: new Date("2026-12-28T10:00:00.000Z") };
    const maya = contextFor(MAYA, work, clock);

    const started = await runCommand("run.start", { title: "Daily sync" }, maya);
    const created = Value.Parse(WorkRun, started.ok ? started.result : undefined);

    const missingRun = await runCommand("run.note", { body: "Orphan note" }, maya);
    expect(missingRun.ok).toBe(false);

    const fromFunction = await runCommand(
      "run.note",
      { body: "Synced 14,200 rows; 3 SKUs missing cost." },
      {
        ...maya,
        partOf: created.id,
        surface: { name: "sandbox", within: { name: "schedule" }, readOnly: true },
      },
    );
    expect(fromFunction.ok).toBe(true);
    const updated = Value.Parse(WorkRun, fromFunction.ok ? fromFunction.result : undefined);
    expect(updated.notes).toHaveLength(1);
    expect(updated.notes?.[0]?.body).toBe("Synced 14,200 rows; 3 SKUs missing cost.");

    const fromReadOnlyMcp = await runCommand(
      "run.note",
      { run: created.id, body: "Should be refused" },
      {
        ...maya,
        surface: {
          name: "sandbox",
          within: { name: "mcp", scope: "read", profile: "analyst" },
          readOnly: true,
        },
      },
    );
    expect(fromReadOnlyMcp.ok).toBe(false);
  });
});
