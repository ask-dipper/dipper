// Replay named checks or try the same bounded actions while diagnosing a custom app.
import { AppId, CustomInteractionPath, CustomSavedCheck } from "@dipper/contracts";
import Type from "typebox";
import { pageTarget } from "../apps/capture-target.ts";
import { interact } from "../apps/custom/interact.ts";
import { readVersion, runSavedChecks, verifyVersion } from "../apps/custom/run-checks.ts";
import { InteractionReport } from "../apps/custom/interaction-result.ts";
import { InteractionSteps, parseInteraction } from "../apps/custom/interaction.ts";
import { FromDraft } from "../apps/drafts/draft.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { scratchTarget } from "./app-custom-scratch.ts";

const Version = Type.Optional(
  Type.Integer({ minimum: 1, description: "Refuse a different draft version." }),
);

function savedSteps(test: string, files: Readonly<Record<string, string>>) {
  const source = files[test];
  if (source === undefined) {
    throw new CommandError("not_found", `No check named ${test} in this app.`);
  }
  const check = parseInteraction(test, source);
  if ("problem" in check) {
    throw new CommandError("invalid_input", check.problem);
  }
  return check.steps;
}

export const appCustomInteract = defineCommand({
  name: "app.custom.interact",
  summary:
    "Tests a custom app's controls in a browser that keeps nothing, and traces what happened.",
  description:
    "Try a published custom app or draft (draft: true) in a fresh browser as the caller. Omit steps and test to inspect the screen, give steps to click, fill, select and drag, or pass test to replay a tests/<name>.interaction.json file containing {steps} with at least one expectation. Reports visible text, reads, errors and named controls. Stops on failure. Only passed verifies expectations; observed is not proof. On a draft, table records and preferences save to a throwaway copy of its preview data, deleted after the run, so a later step can check what was saved. A published app can't save. No Python, navigation or approvals. Needs Dipper's web server.",
  example: {
    app: "count-lab",
    draft: true,
    steps: [{ click: "Count", expect: { text: "Results" } }],
  },
  input: Type.Object(
    {
      app: AppId,
      draft: FromDraft,
      version: Version,
      steps: Type.Optional(InteractionSteps),
      test: Type.Optional(CustomInteractionPath),
    },
    strict,
  ),
  output: Type.Object(
    {
      app: AppId,
      draft: Type.Boolean(),
      version: Version,
      packageHash: Type.String({
        description: "Fingerprint of the app definition, files and saved checks that were tested.",
      }),
      test: Type.Optional(CustomInteractionPath),
      ...InteractionReport.properties,
    },
    strict,
  ),
  effects: "read",
  role: "editor",
  orAppEdit: true,
  mcp: "developer",
  run: async ({ app, draft = false, version: expected, steps, test }, context) => {
    if (steps !== undefined && test !== undefined) {
      throw new CommandError(
        "invalid_input",
        "Give steps to try or a saved test to replay, not both.",
      );
    }
    const { pkg, version, packageHash } = await readVersion(context, app, draft, expected);
    const actions = test === undefined ? (steps ?? []) : savedSteps(test, pkg.files);
    const target = pageTarget(
      pkg.app,
      new URLSearchParams({ customCapture: draft ? "draft" : "published" }),
      context,
      "Interaction checks need Dipper's web server (DIPPER_WEB_URL).",
    );
    const report = await interact(draft ? scratchTarget(target, context, app) : target, actions);
    await verifyVersion(context, app, version, packageHash);
    return {
      result: {
        app,
        draft,
        packageHash,
        ...(version === undefined ? {} : { version }),
        ...(test === undefined ? {} : { test }),
        ...report,
      },
    };
  },
});

export const appCustomTest = defineCommand({
  name: "app.custom.test",
  summary: "Runs every check saved with a custom app's draft, which publishing needs.",
  example: { app: "count-lab", version: 3 },
  description:
    "Runs all checks saved under tests/ in a custom app's draft, as the caller, and keeps the result for that exact version. Small tests (*.test.ts) run in an isolated browser page with no data or network. Interaction files (*.interaction.json) replay in the app's read-only sandbox. Any later change to the app needs a new run. A failed check blocks draft.publish. One that failed while the app read live data (live: true), or that couldn't run (unavailable), needs the person's acknowledgement instead. Needs Dipper's web server.",
  input: Type.Object({ app: AppId, version: Version }, strict),
  output: Type.Object(
    {
      app: AppId,
      version: Type.Integer({ description: "The draft version that was tested." }),
      packageHash: Type.String(),
      ranAt: Type.String(),
      by: Type.String({ description: "The email of who the checks ran as." }),
      checks: Type.Array(CustomSavedCheck),
    },
    strict,
  ),
  effects: "write",
  draft: true,
  role: "editor",
  orAppEdit: true,
  mcp: "developer",
  run: async ({ app, version }, context) => ({
    result: { app, ...(await runSavedChecks(context, scratchTarget, app, version)) },
  }),
});
