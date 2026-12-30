// discovery.consent.get, discovery.consent.set, discovery.suggestions, and discovery.dismiss
// (#1155, #1154): independent opt-in switches and the person's own repeated work. suggestions.ts
// finds it, and the Inbox delivers it.
import Type from "typebox";
import { personKey } from "../access/person.ts";
import { workspaceActor } from "../access/subjects.ts";
import { defineCommand, type Context } from "../command.ts";
import { ConsentState, Suggestions } from "../discovery/store.ts";
import { CommandError, required } from "../errors.ts";
import { suggestionThread } from "../inbox/suggestion.ts";
import { NOTHING, strict } from "../strict.ts";
import { answerable, findSuggestions } from "../inbox/repeated-work.ts";

async function viewerIds(context: Context) {
  const store = required(context.discovery, "Discovery store is not available.");
  return { store, ...(await workspaceActor(context, "using discovery")) };
}

export const discoveryConsentGet = defineCommand({
  name: "discovery.consent.get",
  description:
    "Returns your private choices for personal memory, which starts on, and pattern suggestions, which start off. They are independent.",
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
    "Turns personal memory or pattern suggestions on or off independently for your account. Neither turns on the other. Turning suggestions off also removes those in your Inbox.",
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
    const { store, workspace, person, email } = await viewerIds(context);
    const patch = {
      ...(memory === undefined ? {} : { memory }),
      ...(routineSuggestions === undefined ? {} : { routineSuggestions }),
    };
    const kept = routineSuggestions === false ? await store.suggestions(workspace, person) : [];
    const result = await store.setConsent(workspace, person, patch, context.now().toISOString());
    const items = kept.map(({ patternKey }) => suggestionThread(person, patternKey));
    if (items.length > 0) {
      await context.inbox?.withdraw(personKey(email), items);
    }
    return { result };
  },
});

export const discoverySuggestions = defineCommand({
  name: "discovery.suggestions",
  description:
    "Privately checks for repeated work after opting in, with how often, on which days and what was run. Read it when the person asks to set up work they repeat. Suggests skills for ad-hoc repetition and routines when a regular cadence emerges. Rechecks current access and existing routines. Never creates a skill or schedule automatically.",
  input: NOTHING,
  output: Suggestions,
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async (_input, context) => ({ result: { suggestions: await findSuggestions(context) } }),
});

export const discoveryDismiss = defineCommand({
  name: "discovery.dismiss",
  description: "Dismisses a private skill or routine suggestion by its pattern key.",
  input: Type.Object(
    {
      patternKey: Type.String({ minLength: 1 }),
      taken: Type.Optional(
        Type.Boolean({
          description:
            "True when the person took the offer, so Dipper still reads its commands, dates, and schedule without offering it again.",
        }),
      ),
    },
    strict,
  ),
  output: Type.Object({ dismissed: Type.Literal(true) }, strict),
  effects: "write",
  unasked: true,
  mcp: false,
  role: "viewer",
  run: async ({ patternKey, taken }, context) => {
    const { store, workspace, person, email } = await viewerIds(context);
    if (taken === true && !(await answerable(context, patternKey))) {
      throw new CommandError("conflict", "This suggestion is no longer available.");
    }
    const decision = { at: context.now().toISOString(), taken: taken === true };
    const decided = await store.decide(workspace, person, patternKey, decision);
    if (!decided && taken === true) {
      throw new CommandError("conflict", "You already answered this suggestion.");
    }
    const id = suggestionThread(person, patternKey);
    await context.inbox?.mark(personKey(email), { id, done: true });
    return { result: { dismissed: true as const } };
  },
});
