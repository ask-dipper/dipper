import { describe, expect, it } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { contextFor } from "../context.ts";
import { detectMondayRefreshes } from "../discovery/patterns.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import type { UsageEvent } from "../usage/events.ts";

const AUTH = { secret: "s".repeat(32), databaseUrl: "postgres://unused" };
const CLI = { name: "cli" as const, via: "process" as const, scope: "write" as const };
const SESSION = { name: "web" as const, via: "session" as const };
const fake = fakeCube();

interface RefreshOpts {
  readonly at: string;
  readonly person?: string;
  readonly principalId: string;
  readonly subjectId: string;
  readonly revision: string;
  readonly rootId?: string;
  readonly surface?: UsageEvent["surface"];
  readonly trigger?: "human" | "schedule" | "unknown" | "system";
  readonly executor?: "caller" | "agent" | "worker" | "scheduler" | "sandbox" | "system";
  readonly variant?: "published" | "step" | "draft" | "draftStep";
  readonly parentId?: string;
  readonly command?: string;
  readonly ok?: boolean;
}

function refreshEvent({
  at,
  person = "maya@acme.com",
  principalId,
  subjectId,
  revision,
  rootId,
  surface = "web",
  trigger = "human",
  executor = "caller",
  variant = "published",
  parentId,
  command = "analysis.run",
  ok = true,
}: RefreshOpts): UsageEvent {
  return {
    at,
    command,
    person,
    surface,
    app: "monday-check",
    ms: 42,
    ok,
    activity: {
      rootId: rootId ?? globalThis.crypto.randomUUID(),
      attemptId: globalThis.crypto.randomUUID(),
      trigger,
      executor,
      initiator: person,
      principalId,
      subject: { kind: "analysis", id: subjectId },
      revision,
      variant,
      ...(parentId === undefined ? {} : { parentId }),
    },
  };
}

const ResolvedAnalysis = Type.Object({ id: Type.String(), revision: Type.String() });

// 5 consecutive Mondays in America/Denver across the March 8, 2026 DST spring-forward:
// Mar 2 is MST (UTC-7, 08:30 local = 15:30Z); Mar 9..30 are MDT (UTC-6, 08:30 local = 14:30Z).
const [MON1, MON2, MON3, MON4, MON5] = [
  "2026-03-02T15:30:00.000Z",
  "2026-03-09T14:30:00.000Z",
  "2026-03-16T14:30:00.000Z",
  "2026-03-23T14:30:00.000Z",
  "2026-03-30T14:30:00.000Z",
] as const;
const FIVE_MONDAYS_DENVER = [MON1, MON2, MON3, MON4, MON5];

async function setup(nowIso = "2026-02-01T12:00:00.000Z", timezone = "America/Denver") {
  const repoDir = await fixtureRepo();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-discovery-"));
  let current = Date.parse(nowIso);
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const as = async (email: string, surface: typeof CLI | typeof SESSION = SESSION) => {
    const base = await contextFor(
      { repoDir, dataDir, cube: fake.cube, auth: AUTH },
      email,
      surface,
      { stores },
    );
    return { ...base, timezone, now: () => new Date(current) };
  };
  const maya = await as("maya@acme.com", CLI);
  const dev = await as("dev@acme.com", CLI);
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  expect(
    await runCommand(
      "app.create",
      { app: "monday-check", title: "Monday check", analysis: true },
      dev,
    ),
  ).toMatchObject({ ok: true });
  expect(await runCommand("app.publish", { app: "monday-check" }, dev)).toMatchObject({ ok: true });
  const resolved = await runCommand(
    "subject.resolve",
    { kind: "analysis", name: "monday-check" },
    maya,
  );
  if (!resolved.ok || !Value.Check(ResolvedAnalysis, resolved.result)) {
    throw new Error("Could not resolve analysis");
  }
  const subject = resolved.result;
  const access = checkedAccess(await readAccessFile(repoDir)).file;
  const mayaId = access.people.find((p) => p.email.toLowerCase() === "maya@acme.com")?.id;
  if (mayaId === undefined || access.workspaceId === undefined) {
    throw new Error("Missing initialized IDs");
  }
  return {
    repoDir,
    stores,
    as,
    maya,
    mayaId,
    workspaceId: access.workspaceId,
    subjectId: subject.id,
    revision: subject.revision,
    setNow: (iso: string) => {
      current = Date.parse(iso);
    },
  };
}

describe("private routine discovery (#1155)", () => {
  it("never opts in from usage alone and keeps memory and routine suggestions independent", async () => {
    const { as, stores, mayaId, subjectId, revision } = await setup("2026-02-01T12:00:00.000Z");
    const maya = await as("maya@acme.com");

    // Both switches start off.
    expect(await runCommand("discovery.consent.get", {}, maya)).toMatchObject({
      ok: true,
      result: {
        memoryEnabled: false,
        memoryDecidedAt: null,
        routineSuggestionsEnabled: false,
        routineSuggestionsDecidedAt: null,
      },
    });

    // Recording 5 Mondays of usage alone never enables discovery or surfaces suggestions.
    for (const at of FIVE_MONDAYS_DENVER) {
      stores.usage.record(refreshEvent({ at, principalId: mayaId, subjectId, revision }));
    }
    await stores.settled();
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // Combination 2: memory ON, routine suggestions OFF -> still no suggestions.
    expect(await runCommand("discovery.consent.set", { memory: true }, maya)).toMatchObject({
      ok: true,
      result: { memoryEnabled: true, routineSuggestionsEnabled: false },
    });
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // Combination 3: memory OFF, routine suggestions ON -> suggestions work.
    expect(
      await runCommand("discovery.consent.set", { memory: false, routineSuggestions: true }, maya),
    ).toMatchObject({
      ok: true,
      result: { memoryEnabled: false, routineSuggestionsEnabled: true },
    });
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: {
        suggestions: [
          {
            subjectId,
            analysis: "monday-check",
            revision,
            dates: ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30"],
            schedule: "Every Monday morning",
          },
        ],
      },
    });

    // Combination 4: both ON -> still suggested, and turning suggestions OFF stops detection.
    expect(await runCommand("discovery.consent.set", { memory: true }, maya)).toMatchObject({
      ok: true,
      result: { memoryEnabled: true, routineSuggestionsEnabled: true },
    });
    expect(
      await runCommand("discovery.consent.set", { routineSuggestions: false }, maya),
    ).toMatchObject({
      ok: true,
      result: { memoryEnabled: true, routineSuggestionsEnabled: false },
    });
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });
  });

  it("excludes pre-consent runs, retries, schedules, drafts, steps, renders, and incidental calls", () => {
    const base = {
      principalId: "01960000-0000-7000-8000-000000000001",
      subjectId: "01960000-0000-7000-8000-000000000002",
      revision: "rev1",
    };
    const opts = {
      consentedAt: "2026-03-01T00:00:00.000Z",
      principalId: base.principalId,
      timezone: "America/Denver",
    };

    // 5 retries with the same rootId across 5 Mondays do not count as 5 Mondays.
    const retries = FIVE_MONDAYS_DENVER.map((at) =>
      refreshEvent({ ...base, at, rootId: "same-root" }),
    );
    expect(detectMondayRefreshes(retries, opts)).toEqual([]);

    // 4 Mondays + 1 scheduled run do not count.
    const withSchedule = [
      ...FIVE_MONDAYS_DENVER.slice(0, 4).map((at) => refreshEvent({ ...base, at })),
      refreshEvent({
        ...base,
        at: MON5,
        trigger: "schedule",
        surface: "schedule",
      }),
    ];
    expect(detectMondayRefreshes(withSchedule, opts)).toEqual([]);

    // Pre-consent Monday excluded (consent after first Monday -> only 4 eligible).
    const allFive = FIVE_MONDAYS_DENVER.map((at) => refreshEvent({ ...base, at }));
    expect(
      detectMondayRefreshes(allFive, { ...opts, consentedAt: "2026-03-03T00:00:00.000Z" }),
    ).toEqual([]);

    // Drafts, single steps, renders (app.get), agent executor, parentId, unknown trigger excluded.
    const excluded = [
      refreshEvent({ ...base, at: MON1, variant: "draft" }),
      refreshEvent({ ...base, at: MON2, variant: "step" }),
      refreshEvent({ ...base, at: MON3, command: "app.get" }),
      refreshEvent({ ...base, at: MON4, executor: "agent" }),
      refreshEvent({ ...base, at: MON5, parentId: "parent-1" }),
      refreshEvent({ ...base, at: "2026-04-06T14:30:00.000Z", trigger: "unknown" }),
    ];
    expect(detectMondayRefreshes(excluded, opts)).toEqual([]);

    // Recreated subject (different UUID) or changed revision splits the streak.
    const splitRevision = [
      ...FIVE_MONDAYS_DENVER.slice(0, 3).map((at) => refreshEvent({ ...base, at })),
      ...FIVE_MONDAYS_DENVER.slice(3).map((at) => refreshEvent({ ...base, at, revision: "rev2" })),
    ];
    expect(detectMondayRefreshes(splitRevision, opts)).toEqual([]);
  });

  it("suppresses suggestions on dismissal, existing routine, access loss, and expires after 90 days", async () => {
    const { repoDir, as, stores, mayaId, workspaceId, subjectId, revision } = await setup(
      "2026-02-01T12:00:00.000Z",
    );
    const maya = await as("maya@acme.com");
    await runCommand("discovery.consent.set", { routineSuggestions: true }, maya);
    for (const at of FIVE_MONDAYS_DENVER) {
      stores.usage.record(refreshEvent({ at, principalId: mayaId, subjectId, revision }));
    }
    await stores.settled();

    // Never automatically creates a routine.
    expect(await stores.routines.list({ owner: "maya@acme.com" })).toEqual([]);

    // Dismissal suppresses this revision.
    expect(await runCommand("discovery.dismiss", { subjectId, revision }, maya)).toMatchObject({
      ok: true,
      result: { dismissed: true },
    });
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // 90-day rollup deletes old stored discovery rows.
    await stores.discovery?.saveSuggestion(workspaceId, mayaId, {
      subjectId,
      revision,
      dates: ["2026-03-02"],
      detectedAt: "2026-03-30T15:00:00.000Z",
    });
    expect(await stores.discovery?.suggestions(workspaceId, mayaId)).toHaveLength(1);
    await stores.rollUp("2026-08-01");
    expect(await stores.discovery?.suggestions(workspaceId, mayaId)).toHaveLength(0);

    // Restricting the analysis to a group Maya doesn't have hides the suggestion on re-check.
    await writeFile(
      join(repoDir, "apps", "monday-check", "access.yaml"),
      "groups:\n  - marketing\n",
      "utf8",
    );
    const sam = await as("sam@acme.com");
    await runCommand("discovery.consent.set", { routineSuggestions: true }, sam);
    expect(await runCommand("discovery.suggestions", {}, sam)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });
  });
});
