import { describe, expect, it } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { QuickWriter } from "../ai-calls/quick-writer.ts";
import { contextFor } from "../context.ts";
import { detectPatterns } from "../discovery/patterns.ts";
import { DEFAULT_DISCOVERY } from "../discovery/settings.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import type { UsageEvent } from "../usage/events.ts";

const AUTH = { secret: "s".repeat(32) };
const CLI = { name: "cli" as const, via: "process" as const, scope: "write" as const };
const SESSION = { name: "web" as const, via: "session" as const };
const fake = fakeCube();

interface EventOpts {
  readonly at: string;
  readonly person?: string;
  readonly principalId: string;
  readonly subjectId?: string;
  readonly subjectKind?: "analysis" | "app" | "member" | "event";
  readonly revision?: string;
  readonly rootId?: string;
  readonly surface?: UsageEvent["surface"];
  readonly trigger?: "human" | "schedule" | "unknown" | "system";
  readonly executor?: "caller" | "agent" | "worker" | "scheduler" | "sandbox" | "system";
  readonly variant?: "published" | "step" | "draft" | "draftStep";
  readonly parentId?: string;
  readonly command?: string;
  readonly app?: string | null;
  readonly ok?: boolean;
}

function buildActivity(opts: EventOpts): NonNullable<UsageEvent["activity"]> {
  const person = opts.person ?? "maya@acme.com";
  const subject =
    opts.subjectId === undefined
      ? {}
      : { subject: { kind: opts.subjectKind ?? ("analysis" as const), id: opts.subjectId } };
  return {
    rootId: opts.rootId ?? globalThis.crypto.randomUUID(),
    attemptId: globalThis.crypto.randomUUID(),
    trigger: opts.trigger ?? "human",
    executor: opts.executor ?? "caller",
    initiator: person,
    principalId: opts.principalId,
    variant: opts.variant ?? "published",
    ...subject,
    ...(opts.revision === undefined ? {} : { revision: opts.revision }),
    ...(opts.parentId === undefined ? {} : { parentId: opts.parentId }),
  };
}

function usageEvent(opts: EventOpts): UsageEvent {
  return {
    at: opts.at,
    command: opts.command ?? "analysis.run",
    person: opts.person ?? "maya@acme.com",
    surface: opts.surface ?? (opts.executor === "agent" ? "chat" : "web"),
    app: opts.app === undefined ? "monday-check" : opts.app,
    ms: 42,
    ok: opts.ok ?? true,
    activity: {
      ...buildActivity(opts),
      ...(opts.executor === "agent" && { privateChat: true as const }),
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

// 5 irregular ad-hoc times across different weekdays and hours (within 30 days of 2026-03-31).
const FIVE_ADHOC = [
  "2026-03-04T16:10:00.000Z", // Wed morning
  "2026-03-07T22:45:00.000Z", // Sat afternoon
  "2026-03-12T03:15:00.000Z", // Wed evening
  "2026-03-19T19:00:00.000Z", // Thu afternoon
  "2026-03-27T14:20:00.000Z", // Fri morning
] as const;

// 5 Friday afternoons in America/Denver (MDT = UTC-6, 14:00 local = 20:00Z).
const FIVE_FRIDAYS_DENVER = [
  "2026-03-13T20:00:00.000Z",
  "2026-03-20T20:15:00.000Z",
  "2026-03-27T19:45:00.000Z",
  "2026-04-03T20:30:00.000Z",
  "2026-04-10T20:00:00.000Z",
] as const;

const ZERO_USAGE = {
  costUsd: 0,
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

async function setup(nowIso = "2026-03-31T12:00:00.000Z", timezone = "America/Denver") {
  const repoDir = await fixtureRepo();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-discovery-"));
  let current = Date.parse(nowIso);
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const as = async (
    email: string,
    surface: typeof CLI | typeof SESSION = SESSION,
    extra: { readonly quickWriter?: QuickWriter } = {},
  ) => {
    const base = await contextFor(
      { repoDir, dataDir, cube: fake.cube, auth: AUTH },
      email,
      surface,
      { stores },
    );
    return { ...base, ...extra, timezone, now: () => new Date(current) };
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

describe("configurable repetition-first pattern discovery", () => {
  it("keeps consent independent and suggests a routine when a regular cadence emerges", async () => {
    const { as, stores, mayaId, subjectId, revision, setNow } = await setup(
      "2026-02-01T12:00:00.000Z",
    );
    const maya = await as("maya@acme.com");

    expect(await runCommand("discovery.consent.get", {}, maya)).toMatchObject({
      ok: true,
      result: {
        memoryEnabled: true,
        memoryDecidedAt: null,
        routineSuggestionsEnabled: false,
        routineSuggestionsDecidedAt: null,
      },
    });

    for (const at of FIVE_MONDAYS_DENVER) {
      stores.usage.record(usageEvent({ at, principalId: mayaId, subjectId, revision }));
    }
    await stores.settled();
    setNow("2026-03-31T12:00:00.000Z");

    // Off before opt-in.
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // Memory ON alone does not turn on pattern suggestions.
    expect(await runCommand("discovery.consent.set", { memory: true }, maya)).toMatchObject({
      ok: true,
      result: { memoryEnabled: true, routineSuggestionsEnabled: false },
    });
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // Opt in before the runs (backdate clock for consent, then advance to March 31).
    setNow("2026-02-01T12:00:00.000Z");
    expect(
      await runCommand("discovery.consent.set", { memory: false, routineSuggestions: true }, maya),
    ).toMatchObject({
      ok: true,
      result: { memoryEnabled: false, routineSuggestionsEnabled: true },
    });
    setNow("2026-03-31T12:00:00.000Z");

    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: {
        suggestions: [
          {
            patternKey: `analysis:${subjectId}:${revision}`,
            kind: "routine",
            source: "analysis",
            title: "monday-check",
            analysis: "monday-check",
            subjectId,
            revision,
            count: 5,
            dates: ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30"],
            schedule: "Every Monday morning",
          },
        ],
      },
    });
  });

  it("suggests a skill for irregular ad-hoc repetition and discovers non-Monday cadences", () => {
    const base = {
      principalId: "01960000-0000-7000-8000-000000000001",
      subjectId: "01960000-0000-7000-8000-000000000002",
      revision: "rev1",
    };

    // Irregular ad-hoc repetition -> skill (no hardcoded time gate).
    const adhocEvents = FIVE_ADHOC.map((at) => usageEvent({ ...base, at }));
    const adhoc = detectPatterns(adhocEvents, {
      consentedAt: "2026-03-01T00:00:00.000Z",
      principalId: base.principalId,
      timezone: "America/Denver",
      now: "2026-03-31T12:00:00.000Z",
      config: DEFAULT_DISCOVERY,
    });
    expect(adhoc.candidates).toHaveLength(1);
    expect(adhoc.candidates[0]).toMatchObject({
      kind: "skill",
      source: "analysis",
      count: 5,
    });
    expect(adhoc.candidates[0]?.schedule).toBeUndefined();

    // Friday afternoon cadence -> routine with discovered schedule (not hardcoded to Monday).
    const fridayEvents = FIVE_FRIDAYS_DENVER.map((at) => usageEvent({ ...base, at }));
    const fridays = detectPatterns(fridayEvents, {
      consentedAt: "2026-03-01T00:00:00.000Z",
      principalId: base.principalId,
      timezone: "America/Denver",
      now: "2026-04-11T12:00:00.000Z",
      config: { ...DEFAULT_DISCOVERY, windowDays: 45 },
    });
    expect(fridays.candidates).toHaveLength(1);
    expect(fridays.candidates[0]).toMatchObject({
      kind: "routine",
      schedule: "Every Friday afternoon",
    });

    // Repeated multi-command workflow fingerprint -> skill.
    const workflowEvents = FIVE_ADHOC.flatMap((at, index) => {
      const rootId = `wf-${String(index)}`;
      return [
        // Reading the prompt isn't a step the person asked Dipper to repeat.
        usageEvent({
          at,
          principalId: base.principalId,
          rootId,
          command: "context.always",
          executor: "agent",
          app: null,
        }),
        usageEvent({
          at,
          principalId: base.principalId,
          rootId,
          command: "query.run",
          executor: "agent",
          app: null,
        }),
        usageEvent({
          at,
          principalId: base.principalId,
          rootId,
          command: "event.list",
          executor: "agent",
          app: null,
        }),
      ];
    });
    const wf = detectPatterns(workflowEvents, {
      consentedAt: "2026-03-01T00:00:00.000Z",
      principalId: base.principalId,
      timezone: "America/Denver",
      now: "2026-03-31T12:00:00.000Z",
      config: DEFAULT_DISCOVERY,
    });
    expect(wf.candidates).toHaveLength(1);
    expect(wf.candidates[0]).toMatchObject({
      kind: "skill",
      source: "workflow",
      count: 5,
      commands: ["event.list", "query.run"],
    });
  });

  it("is wholly configurable via workspace settings (min_count, require_cadence, kinds, enabled)", async () => {
    const { as, stores, mayaId, subjectId, revision, setNow } = await setup(
      "2026-03-01T00:00:00.000Z",
    );
    const admin = await as("maya@acme.com", CLI);
    await runCommand("discovery.consent.set", { routineSuggestions: true }, admin);

    // Record only 3 irregular ad-hoc runs (below default min_count = 5).
    for (const at of FIVE_ADHOC.slice(0, 3)) {
      stores.usage.record(usageEvent({ at, principalId: mayaId, subjectId, revision }));
    }
    await stores.settled();
    setNow("2026-03-31T12:00:00.000Z");

    expect(await runCommand("discovery.suggestions", {}, admin)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // Lower discovery.min_count to 3 via settings.set -> skill suggestion appears.
    expect(
      await runCommand("settings.set", { settings: { "discovery.min_count": 3 } }, admin),
    ).toMatchObject({ ok: true });
    expect(await runCommand("discovery.suggestions", {}, admin)).toMatchObject({
      ok: true,
      result: {
        suggestions: [{ kind: "skill", source: "analysis", count: 3, analysis: "monday-check" }],
      },
    });

    // Turning require_cadence on hides ad-hoc suggestions.
    expect(
      await runCommand("settings.set", { settings: { "discovery.require_cadence": true } }, admin),
    ).toMatchObject({ ok: true });
    expect(await runCommand("discovery.suggestions", {}, admin)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // Turning require_cadence off and disabling discovery workspace-wide hides suggestions.
    expect(
      await runCommand(
        "settings.set",
        { settings: { "discovery.require_cadence": false, "discovery.enabled": false } },
        admin,
      ),
    ).toMatchObject({ ok: true });
    expect(await runCommand("discovery.suggestions", {}, admin)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });
  });

  it("supports opt-in AI clustering over varied unclustered workflows", async () => {
    const { as, stores, mayaId, setNow } = await setup("2026-03-01T00:00:00.000Z");
    const fakeWriter: QuickWriter = {
      model: "fast-test",
      ask: async () =>
        Promise.resolve({
          value: {
            clusters: [
              {
                title: "Weekly channel revenue check",
                summary: "Querying channel revenue alongside recent promotion events.",
                indices: [0, 1, 2],
              },
            ],
          },
          usage: ZERO_USAGE,
          hostKey: false,
        }),
    };
    const admin = await as("maya@acme.com", CLI, { quickWriter: fakeWriter });
    await runCommand("discovery.consent.set", { routineSuggestions: true }, admin);
    expect(
      await runCommand(
        "settings.set",
        { settings: { "discovery.min_count": 3, "discovery.ai_clustering": true } },
        admin,
      ),
    ).toMatchObject({ ok: true });

    // 3 distinct command combinations (so deterministic fingerprinting won't group them).
    const varied: readonly (readonly [string, readonly string[]])[] = [
      ["2026-03-04T16:00:00.000Z", ["query.run", "event.list"]],
      ["2026-03-10T18:00:00.000Z", ["query.run", "note.list"]],
      ["2026-03-18T15:00:00.000Z", ["query.run", "context.search"]],
    ];
    for (const [index, [at, commands]] of varied.entries()) {
      const rootId = `varied-${String(index)}`;
      for (const command of commands) {
        stores.usage.record(
          usageEvent({
            at,
            principalId: mayaId,
            rootId,
            command,
            executor: "agent",
            app: null,
          }),
        );
      }
    }
    await stores.settled();
    setNow("2026-03-31T12:00:00.000Z");

    const reply = await runCommand("discovery.suggestions", {}, admin);
    expect(reply).toMatchObject({
      ok: true,
      result: {
        suggestions: [
          {
            kind: "skill",
            source: "ai_cluster",
            title: "Weekly channel revenue check",
            count: 3,
          },
        ],
      },
    });
  });

  it("excludes pre-consent runs, retries, schedules, drafts, steps, renders, and changed revisions", () => {
    const base = {
      principalId: "01960000-0000-7000-8000-000000000001",
      subjectId: "01960000-0000-7000-8000-000000000002",
      revision: "rev1",
    };
    const opts = {
      consentedAt: "2026-03-01T00:00:00.000Z",
      principalId: base.principalId,
      timezone: "America/Denver",
      now: "2026-03-31T12:00:00.000Z",
      config: DEFAULT_DISCOVERY,
    };

    // 5 retries with the same rootId count as 1 occurrence, not 5.
    const retries = FIVE_MONDAYS_DENVER.map((at) =>
      usageEvent({ ...base, at, rootId: "same-root" }),
    );
    expect(detectPatterns(retries, opts).candidates).toEqual([]);

    // 4 human + 1 scheduled run do not reach 5.
    const withSchedule = [
      ...FIVE_MONDAYS_DENVER.slice(0, 4).map((at) => usageEvent({ ...base, at })),
      usageEvent({ ...base, at: MON5, trigger: "schedule", surface: "schedule" }),
    ];
    expect(detectPatterns(withSchedule, opts).candidates).toEqual([]);

    // Pre-consent run excluded (consent after first Monday -> only 4 eligible).
    const allFive = FIVE_MONDAYS_DENVER.map((at) => usageEvent({ ...base, at }));
    expect(
      detectPatterns(allFive, { ...opts, consentedAt: "2026-03-03T00:00:00.000Z" }).candidates,
    ).toEqual([]);

    // Someone else's request, even with Maya's access, cannot earn her a suggestion.
    const delegated = allFive.map((event) => ({
      ...event,
      activity: { ...buildActivity({ ...base, at: event.at }), initiator: "sam@acme.com" },
    }));
    const chat = allFive.map((event) => ({
      ...event,
      surface: "chat" as const,
      activity: buildActivity({ ...base, at: event.at, executor: "agent" }),
    }));
    for (const ineligible of [delegated, chat]) {
      expect(detectPatterns(ineligible, opts)).toEqual({ candidates: [], unclustered: [] });
    }
    const personal = chat.map((event) => ({
      ...event,
      activity: { ...event.activity, privateChat: true as const },
    }));
    expect(detectPatterns(personal, opts).candidates).toHaveLength(1);

    // Drafts, single steps, renders (app.get), unknown trigger excluded.
    const excluded = [
      usageEvent({ ...base, at: MON1, variant: "draft" }),
      usageEvent({ ...base, at: MON2, variant: "step" }),
      usageEvent({ ...base, at: MON3, command: "app.get" }),
      usageEvent({ ...base, at: MON4, trigger: "unknown" }),
    ];
    expect(detectPatterns(excluded, opts).candidates).toEqual([]);

    // Changed revision splits analysis runs.
    const splitRevision = [
      ...FIVE_MONDAYS_DENVER.slice(0, 3).map((at) => usageEvent({ ...base, at })),
      ...FIVE_MONDAYS_DENVER.slice(3).map((at) => usageEvent({ ...base, at, revision: "rev2" })),
    ];
    expect(detectPatterns(splitRevision, opts).candidates).toEqual([]);
  });

  it("suppresses suggestions on dismissal, access loss, and expires after 90 days", async () => {
    const { repoDir, as, stores, mayaId, workspaceId, subjectId, revision, setNow } = await setup(
      "2026-02-01T12:00:00.000Z",
    );
    const maya = await as("maya@acme.com");
    await runCommand("discovery.consent.set", { routineSuggestions: true }, maya);
    for (const at of FIVE_MONDAYS_DENVER) {
      stores.usage.record(usageEvent({ at, principalId: mayaId, subjectId, revision }));
    }
    await stores.settled();
    setNow("2026-03-31T12:00:00.000Z");

    // Never automatically creates a routine.
    expect(await stores.routines.list({ owner: "maya@acme.com" })).toEqual([]);

    const patternKey = `analysis:${subjectId}:${revision}`;
    // Taking the offer marks it taken while keeping its commands, dates, and schedule readable.
    expect(await runCommand("discovery.dismiss", { patternKey, taken: true }, maya)).toMatchObject({
      ok: true,
      result: { dismissed: true },
    });
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: {
        suggestions: [
          {
            patternKey,
            taken: true,
            commands: ["analysis.run"],
            dates: ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30"],
            schedule: "Every Monday morning",
          },
        ],
      },
    });

    // Declining it hides it from discovery.suggestions too.
    expect(await runCommand("discovery.dismiss", { patternKey }, maya)).toMatchObject({
      ok: true,
      result: { dismissed: true },
    });
    expect(await runCommand("discovery.suggestions", {}, maya)).toMatchObject({
      ok: true,
      result: { suggestions: [] },
    });

    // 90-day rollup deletes old stored discovery rows.
    expect(await stores.discovery?.suggestions(workspaceId, mayaId)).toHaveLength(1);
    await stores.rollUp("2026-08-01");
    expect(await stores.discovery?.suggestions(workspaceId, mayaId)).toHaveLength(0);

    // Restricting the notebook to a group Sam doesn't have hides the suggestion on re-check.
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
