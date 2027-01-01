// Server-side gate for Dipper actions requested by custom apps (concept/custom-apps.md):
// grants only the intersection of platform allowlist, app.yaml capabilities.actions, and the
// caller's role & permissions. Never runs actions from unpublished drafts.
import { CUSTOM_APP_ALLOWED_ACTIONS } from "@dipper/contracts";
import { Value } from "typebox/value";
import { hasRole } from "../../access/access.ts";
import type { Command, Context } from "../../command.ts";
import { resultOf, type Envelope } from "../../calls/command.ts";
import { CommandError } from "../../errors.ts";
import { describeErrors } from "../../schema/describe.ts";
import { readPackage } from "../package.ts";
import { exactCall } from "../../calls/exact-call.ts";
import type { CustomActionPreview, CustomActionRunResult } from "./schema.ts";

/** Registry callbacks injected from registry.ts to avoid import cycles. */
export interface ActionCommands {
  readonly find: (name: string) => Command | undefined;
  readonly run: (name: string, input: unknown, context: Context) => Promise<Envelope>;
}

const PLATFORM_ALLOWED = new Set<string>(CUSTOM_APP_ALLOWED_ACTIONS);

function assertAllowlisted(commandName: string, declared: readonly string[], title: string): void {
  if (!PLATFORM_ALLOWED.has(commandName)) {
    throw new CommandError(
      "forbidden",
      `Command ${commandName} isn't on Dipper's allowlist for custom app actions.`,
    );
  }
  if (!declared.includes(commandName)) {
    throw new CommandError(
      "forbidden",
      `Action ${commandName} isn't declared in ${title}'s capabilities.actions.`,
    );
  }
}

/** Validates an action request and builds Dipper's host-trusted confirmation preview. */
export async function previewCustomAction(
  commands: ActionCommands,
  context: Context,
  input: {
    readonly app: string;
    readonly command: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly draft?: boolean | undefined;
  },
): Promise<CustomActionPreview> {
  if (input.draft === true) {
    throw new CommandError("forbidden", "Publish this app before running Dipper actions from it.");
  }
  const { app, capabilities } = await readPackage(context, input.app);
  assertAllowlisted(input.command, capabilities.actions ?? [], app.title);
  // The dialog can't show what another app's code would do.
  if (input.command === "app.create" && input.input["kind"] === "custom") {
    throw new CommandError("forbidden", "An app's own code can't start another custom app.");
  }
  const target = commands.find(input.command);
  if (target === undefined) {
    throw new CommandError("not_found", `Unknown Dipper command ${input.command}.`);
  }
  if (!Value.Check(target.input, input.input)) {
    const details = describeErrors(target.input, input.input);
    throw new CommandError("invalid_input", `Invalid inputs for ${input.command}: ${details}`);
  }
  const allowed = hasRole(context.person, target.role);
  return {
    app: app.id,
    appTitle: app.title,
    command: target.name,
    summary: target.summary ?? target.description.split(".")[0] ?? target.name,
    description: target.description,
    role: target.role,
    input: { ...input.input },
    details: exactCall(target.name, input.input),
    canApprove: allowed,
    ...(allowed
      ? {}
      : {
          reason: `This action requires the ${target.role} role; you are signed in as a ${context.person.role}.`,
        }),
  };
}

/** Re-verifies every gate and runs a host-confirmed Dipper command from a published custom app. */
export async function runCustomAction(
  commands: ActionCommands,
  context: Context,
  input: {
    readonly app: string;
    readonly command: string;
    readonly input: Readonly<Record<string, unknown>>;
  },
): Promise<CustomActionRunResult> {
  const preview = await previewCustomAction(commands, context, { ...input, draft: false });
  if (!preview.canApprove) {
    throw new CommandError(
      "forbidden",
      preview.reason ?? `You don't have permission to run ${input.command}.`,
    );
  }
  const envelope = await commands.run(input.command, input.input, context);
  return { command: input.command, result: resultOf(envelope) };
}
