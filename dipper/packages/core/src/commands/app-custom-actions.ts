// Host-gated action commands for custom apps (concept/custom-apps.md):
// preview validates and describes the exact Dipper command for Dipper's confirmation dialog;
// run executes it only after the person confirms outside the iframe.
import { AppId } from "@dipper/contracts";
import Type from "typebox";
import {
  previewCustomAction,
  runCustomAction,
  type ActionCommands,
} from "../apps/custom/actions.ts";
import { CustomActionPreview, CustomActionRunResult } from "../apps/custom/schema.ts";
import { FromDraft } from "../apps/drafts/draft.ts";
import { defineCommand, type Command } from "../command.ts";
import { strict } from "../strict.ts";

const ActionCommandName = Type.String({
  minLength: 1,
  maxLength: 80,
  description: "Allowlisted Dipper command name declared in capabilities.actions.",
});

const ActionInput = Type.Record(Type.String(), Type.Unknown(), {
  description: "Command arguments validated against the target command's schema.",
});

/** Builds app.custom.action.preview and app.custom.action.run wired to the command registry. */
export function customActionCommands(commands: ActionCommands): readonly Command[] {
  const preview = defineCommand({
    name: "app.custom.action.preview",
    summary:
      "Validates an action that an app's own code asks for, and returns a host confirmation preview.",
    description:
      "Checks that a published custom app, or a card of a published dashboard, declared the requested allowlisted Dipper command, validates its inputs, and reports whether the signed-in person has permission to approve it in Dipper's confirmation dialog.",
    input: Type.Object(
      {
        app: AppId,
        command: ActionCommandName,
        input: ActionInput,
        draft: FromDraft,
      },
      strict,
    ),
    output: CustomActionPreview,
    effects: "read",
    mcp: false,
    agent: false,
    role: "viewer",
    run: async (input, context) => ({
      result: await previewCustomAction(commands, context, input),
    }),
  });

  const run = defineCommand({
    name: "app.custom.action.run",
    summary:
      "Runs a host-confirmed allowlisted Dipper command that a published app's own code asked for.",
    description:
      "Re-checks the platform allowlist, the published app's declared capabilities.actions, and the signed-in person's role before running the confirmed command through Dipper's registry.",
    input: Type.Object(
      {
        app: AppId,
        command: ActionCommandName,
        input: ActionInput,
        confirmed: Type.Literal(true, {
          description: "Must be true — set only by Dipper's host confirmation dialog.",
        }),
      },
      strict,
    ),
    output: CustomActionRunResult,
    effects: "write",
    mcp: false,
    agent: false,
    role: "viewer",
    run: async (input, context) => ({
      result: await runCustomAction(commands, context, input),
    }),
  });

  return [preview, run];
}
