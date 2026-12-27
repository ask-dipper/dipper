// discovery.consent.get, discovery.consent.set, discovery.suggestions, and discovery.dismiss
// (#1155, #1154): independent opt-in switches and private Monday-morning analysis refresh discovery.
import Type, { type Static } from "typebox";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { defineCommand, type Context } from "../command.ts";
import { detectMondayRefreshes } from "../discovery/patterns.ts";
import { ConsentState } from "../discovery/store.ts";
import { required } from "../errors.ts";
import { SubjectId } from "../repo/subject.ts";
import { NOTHING, strict } from "../strict.ts";
import { subjectResolver } from "./subjects.ts";

async function viewerIds(context: Context) {
  const store = required(context.discovery, "Discovery store is not available.");
  const { person, principalId } = await currentViewer(context);
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  return {
    store,
    workspace: required(workspaceId, "Run subject.initialize before using discovery."),
    person: required(principalId, "Run subject.initialize before using discovery."),
    email: person.email.toLowerCase(),
  };
}

export const discoveryConsentGet = defineCommand({
  name: "discovery.consent.get",
  description:
    "Returns your private opt-in choices for personal memory and routine suggestions. Both start off and are independent.",
  input: NOTHING,
  output: ConsentState,
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async (_input, context) => {
    const { store, workspace, person } = await viewerIds(context);
    return { result: await store.consent(workspace, person) };
  },
});

export const discoveryConsentSet = defineCommand({
  name: "discovery.consent.set",
  description:
    "Turns personal memory or routine suggestions on or off independently for your account. Neither turns on the other.",
  input: Type.Object(
    {
      memory: Type.Optional(Type.Boolean()),
      routineSuggestions: Type.Optional(Type.Boolean()),
    },
    strict,
  ),
  output: ConsentState,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ memory, routineSuggestions }, context) => {
    const { store, workspace, person } = await viewerIds(context);
    const patch = {
      ...(memory === undefined ? {} : { memory }),
      ...(routineSuggestions === undefined ? {} : { routineSuggestions }),
    };
    return {
      result: await store.setConsent(workspace, person, patch, context.now().toISOString()),
    };
  },
});

const SuggestionView = Type.Object(
  {
    subjectId: SubjectId,
    analysis: Type.String(),
    revision: Type.String(),
    dates: Type.Array(Type.String()),
    schedule: Type.String(),
  },
  strict,
);

async function filterSuggestions(
  candidates: ReturnType<typeof detectMondayRefreshes>,
  context: Context,
  dismissed: ReadonlySet<string>,
  scheduledNames: ReadonlySet<string>,
): Promise<Static<typeof SuggestionView>[]> {
  const resolve = await subjectResolver(context);
  const suggestions: Static<typeof SuggestionView>[] = [];
  for (const candidate of candidates) {
    if (dismissed.has(`${candidate.subjectId}:${candidate.revision}`)) {
      continue;
    }
    const resolved = await resolve({ kind: "analysis", id: candidate.subjectId });
    if (
      resolved === undefined ||
      resolved.revision !== candidate.revision ||
      scheduledNames.has(resolved.name.toLowerCase())
    ) {
      continue;
    }
    suggestions.push({
      subjectId: candidate.subjectId,
      analysis: resolved.name,
      revision: candidate.revision,
      dates: [...candidate.dates],
      schedule: "Every Monday morning",
    });
  }
  return suggestions;
}

export const discoverySuggestions = defineCommand({
  name: "discovery.suggestions",
  description:
    "Privately checks for saved analyses you refreshed on five consecutive local Monday mornings after opting in. Rechecks current access and existing routines. Never creates a schedule automatically.",
  input: NOTHING,
  output: Type.Object({ suggestions: Type.Array(SuggestionView) }, strict),
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async (_input, context) => {
    const { store, workspace, person, email } = await viewerIds(context);
    const consent = await store.consent(workspace, person);
    if (!consent.routineSuggestionsEnabled || consent.routineSuggestionsDecidedAt === null) {
      return { result: { suggestions: [] } };
    }
    const [events, stored, routines] = await Promise.all([
      context.usage?.recentRefreshes?.(email, consent.routineSuggestionsDecidedAt, person) ??
        Promise.resolve([]),
      store.suggestions(workspace, person),
      context.routines?.list({ owner: email }) ?? Promise.resolve([]),
    ]);
    const candidates = detectMondayRefreshes(events, {
      consentedAt: consent.routineSuggestionsDecidedAt,
      principalId: person,
      timezone: context.timezone,
    });
    const dismissed = new Set(
      stored.filter((s) => s.dismissedAt !== null).map((s) => `${s.subjectId}:${s.revision}`),
    );
    const scheduledNames = new Set(
      routines.filter((r) => r.state === "active").map((r) => r.name.toLowerCase()),
    );
    return {
      result: {
        suggestions: await filterSuggestions(candidates, context, dismissed, scheduledNames),
      },
    };
  },
});

export const discoveryDismiss = defineCommand({
  name: "discovery.dismiss",
  description: "Dismisses a private routine suggestion for an analysis revision.",
  input: Type.Object({ subjectId: SubjectId, revision: Type.String({ minLength: 1 }) }, strict),
  output: Type.Object({ dismissed: Type.Literal(true) }, strict),
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ subjectId, revision }, context) => {
    const { store, workspace, person } = await viewerIds(context);
    await store.dismiss(workspace, person, subjectId, revision, context.now().toISOString());
    return { result: { dismissed: true as const } };
  },
});
