// Replay named checks or try the same bounded actions while diagnosing a custom app.
import { AppId, CustomInteractionPath } from "@dipper/contracts";
import Type from "typebox";
import { pageTarget } from "../apps/capture-target.ts";
import { readCustomPackage } from "../apps/custom/draft.ts";
import { customFilesHash } from "../apps/custom/files.ts";
import { interact } from "../apps/custom/interact.ts";
import type { CustomPackageView } from "../apps/custom/schema.ts";
import { InteractionReport } from "../apps/custom/interaction-result.ts";
import { InteractionSteps, parseInteraction } from "../apps/custom/interaction.ts";
import { FromDraft } from "../apps/drafts/draft.ts";
import { defineCommand, type Context } from "../command.ts";
import { storeOf } from "../drafts/store.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";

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

function packageHashOf({ app, files }: CustomPackageView): string {
  return customFilesHash({ ...files, "app.yaml": JSON.stringify(app) });
}

async function readVersion(context: Context, app: string, draft: boolean, expected?: number) {
  if (!draft && expected !== undefined) {
    throw new CommandError("invalid_input", "A version needs draft: true.");
  }
  const version = draft ? (await storeOf(context.drafts).get(app)).version : undefined;
  const pkg = await readCustomPackage(context, app, draft);
  if (expected !== undefined && version !== expected) {
    throw new CommandError(
      "conflict",
      "The draft changed. Read app.draft.get and test the new version.",
    );
  }
  return { pkg, version, packageHash: packageHashOf(pkg) };
}

async function verifyVersion(
  context: Context,
  app: string,
  version: number | undefined,
  packageHash: string,
) {
  const current = await readCustomPackage(context, app, version !== undefined);
  if (
    packageHashOf(current) !== packageHash ||
    (version !== undefined && (await storeOf(context.drafts).get(app)).version !== version)
  ) {
    throw new CommandError(
      "conflict",
      "The app changed during the test. Run it again against the new version.",
    );
  }
}

export const appCustomInteract = defineCommand({
  name: "app.custom.interact",
  summary: "Tests a custom app's controls in a read-only browser and traces what happened.",
  description:
    "Try a published custom app or draft (draft: true) in a fresh browser as the caller. Omit steps and test to inspect the screen, give steps to exercise controls, or pass test to replay a tests/<name>.interaction.json file containing {steps} with at least one expectation. Reports visible text, reads, errors and named controls. Stops on failure. Only passed verifies expectations; observed is not proof. No writes, Python, navigation or approvals. Needs Dipper's web server.",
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
    const report = await interact(
      { ...target, ...(context.signal === undefined ? {} : { signal: context.signal }) },
      actions,
    );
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
