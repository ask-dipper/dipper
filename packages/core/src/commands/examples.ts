import { itemCommands, readItem } from "../library/command.ts";
import { defineCommand } from "../command.ts";
import { CheckResult } from "../alerts/schema.ts";
import { ExampleView, ExamplePlan, DraftExample } from "../discover/example-schema.ts";
import { Launch, Versioned } from "../discover/share-schema.ts";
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
  ...itemCommands("example", DraftExample, ExampleView, {
    inspect: [
      "Shows what a routine or alert example does, sample output, suggested schedule and current access. Nothing runs.",
      getExample,
    ],
    create: [
      "Saves a private routine or alert example. Include only invented sample text, an intended audience and a proposed schedule. Activates nothing.",
      createExample,
    ],
    share: [
      "Shares the reusable example only. Each recipient needs their own permissions and confirmation before activation.",
      shareExample,
    ],
    remove: [
      "Deletes your example. Existing routines and alerts continue unchanged.",
      removeExample,
    ],
  }),
  readItem(
    "example.plan",
    "Prepares settings for the current reader without scheduling. Review the schedule and exact prompt or condition before proposing the returned command.",
    Versioned,
    ExamplePlan,
    examplePlan,
  ),
  readItem(
    "example.try",
    "Checks a routine example before trying the prompt once as the caller, read-only. Never schedule during a trial.",
    Versioned,
    Launch,
    tryRoutine,
  ),
];
