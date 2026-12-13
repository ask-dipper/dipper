import { defineCommand } from "../command.ts";
import { CheckResult } from "../alerts/schema.ts";
import { ExampleView, ExamplePlan, DraftExample } from "../discover/example-schema.ts";
import { ItemKey, Launch, Versioned, Share } from "../discover/share-schema.ts";
import { createExample, getExample, shareExample, removeExample } from "../discover/examples.ts";
import { tryAlert, tryRoutine, examplePlan } from "../discover/example-plan.ts";

const base = { role: "viewer", mcp: false } as const;
export const examplesCommands = [
  defineCommand({
    ...base,
    name: "example.check",
    description:
      "Runs an alert example once on readable data. Saves no results, creates no alert and sends no notification.",
    effects: "read",
    input: Versioned,
    output: CheckResult,
    run: async (input, ctx) => tryAlert(ctx, input),
  }),
  defineCommand({
    ...base,
    name: "example.get",
    description:
      "Shows what a routine or alert example does, sample output, suggested schedule and current access. Nothing runs.",
    input: ItemKey,
    output: ExampleView,
    effects: "read",
    run: async (input, ctx) => ({ result: await getExample(ctx, input.id) }),
  }),
  defineCommand({
    ...base,
    name: "example.plan",
    description:
      "Prepares settings for the current reader without scheduling. Review the schedule and exact prompt or condition before proposing the returned command.",
    input: Versioned,
    output: ExamplePlan,
    effects: "read",
    run: async (input, ctx) => ({ result: await examplePlan(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "example.try",
    description:
      "Checks a routine example before trying the prompt once as the caller, read-only. Never schedule during a trial.",
    input: Versioned,
    output: Launch,
    effects: "read",
    run: async (input, ctx) => ({ result: await tryRoutine(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "example.create",
    description:
      "Saves a private routine or alert example. Include only invented sample text, an intended audience and a proposed schedule. Activates nothing.",
    input: DraftExample,
    output: ExampleView,
    effects: "write",
    run: async (input, ctx) => ({ result: await createExample(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "example.share",
    description:
      "Shares the reusable example only. Each recipient needs their own permissions and confirmation before activation.",
    input: Share,
    output: ExampleView,
    effects: "write",
    run: async (input, ctx) => ({ result: await shareExample(ctx, input) }),
  }),
  defineCommand({
    ...base,
    name: "example.remove",
    description: "Deletes your example. Existing routines and alerts continue unchanged.",
    input: Versioned,
    output: ItemKey,
    effects: "write",
    run: async (input, ctx) => Promise.resolve({ result: removeExample(ctx, input) }),
  }),
];
