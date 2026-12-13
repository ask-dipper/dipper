// A local Pi tool reaches only a subset of the developer MCP profile that also works in
// chat. The remote workspace runs runCommand with its own session, repo and current permissions.
import {
  commandsOn,
  failure,
  maskContacts,
  type Command,
  type Decider,
  type Envelope,
} from "@dipper/core";
import { CommandEnvelope } from "@dipper/core/browser";
import { Value } from "typebox/value";

export interface Workspace {
  /** Only the Mac can opt in to opening command discovery. Never used to approve writes. */
  readonly discovery?: Decider;
  /** Verify the signed-in browser is still on the expected support account. */
  readonly check: () => Promise<void>;
  readonly post: (name: string, input: object) => Promise<unknown>;
  readonly approveDraft: (name: string, json: string) => Promise<boolean>;
}

// New commands stay out until reviewed. No free-form SQL, tools with credentials,
// access, external calls, provider-backed work, or publishing through a web session.
const reads = new Set([
  "command.describe",
  "discover",
  "query.run",
  "metric.list",
  "cube.list",
  "cube.get",
  "cube.view.get",
  "mart.list",
  "mart.get",
  "lineage.get",
  "dbt.get",
  "term.list",
  "context.get",
  "skill.list",
  "skill.get",
  "skill.reference",
  "calendar.get",
  "freshness.list",
  "app.list",
  "app.get",
  "app.draft.get",
  "app.history",
  "hub.list",
  "hub.get",
  "draft.list",
  "draft.get",
  "draft.preview",
  "draft.check.get",
  "stack.get",
  "load.list",
  "load.history",
  "run.list",
  "run.get",
  "source.list",
  "source.tables",
  "source.declared",
  "dagster.job.list",
  "dagster.asset.list",
  "guide.list",
  "guide.get",
]);
const drafts = new Set([
  "app.create",
  "app.copy",
  "app.edit",
  "metric.draft",
  "segment.draft",
  "dimension.draft",
  "cube.draft",
  "cube.edit",
  "cube.view.draft",
  "cube.view.edit",
  "dbt.draft",
  "dbt.edit",
]);
const chat = new Set(commandsOn({ name: "chat" }));
export const supportCommands = commandsOn({
  name: "mcp",
  profile: "developer",
  scope: "write",
}).filter(
  (command) =>
    chat.has(command) &&
    (command.effects === "read"
      ? reads.has(command.name)
      : command.effects === "write" && command.draft === true && drafts.has(command.name)),
);
const byName = new Map(supportCommands.map((command) => [command.name, command]));

function refused(code: string, message: string): Envelope {
  switch (code) {
    case "invalid_input":
    case "forbidden":
    case "restricted":
    case "not_found":
    case "not_set_up":
    case "invalid_file":
    case "archived":
    case "conflict":
    case "unknown_command":
      return failure(code, message);
    default:
      return failure("upstream", message);
  }
}

/** The web surface can show contact details. Always mask before keeping a result here. */
function answer(value: unknown): Envelope {
  if (!Value.Check(CommandEnvelope, value)) {
    return failure("upstream", "The workspace returned an unreadable answer.");
  }
  if (!value.ok) {
    return refused(value.error.code, maskContacts(value.error.message));
  }
  const { result, asOf } = value;
  if (JSON.stringify(result).length > 100_000) {
    return failure(
      "invalid_input",
      "The result is too large. Ask for fewer rows or a narrower range.",
    );
  }
  return { ok: true, result: maskContacts(result), ...(asOf === undefined ? {} : { asOf }) };
}

function offered(name: string, input: object): Command | undefined {
  if (name === "command.describe") {
    const target = "name" in input ? input.name : undefined;
    if (typeof target !== "string" || !byName.has(target)) {
      return undefined;
    }
  }
  return byName.get(name);
}

export async function supportCommand(
  workspace: Workspace,
  name: string,
  input: unknown,
): Promise<Envelope> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return failure("invalid_input", "Expected a JSON object.");
  }
  const command = offered(name, input);
  if (!command) {
    return failure("forbidden", "This command is unavailable in developer chat.");
  }
  if (!Value.Check(command.input, input)) {
    return failure("invalid_input", "Check the input with command.describe.");
  }
  try {
    const copy = structuredClone(input);
    await workspace.check();
    if (command.effects === "write") {
      if (!(await workspace.approveDraft(name, JSON.stringify(copy)))) {
        return failure("forbidden", "The person declined this draft. Do not retry it.");
      }
      await workspace.check();
    }
    const result = await workspace.post(name, copy);
    await workspace.check();
    return answer(result);
  } catch {
    return failure(
      "upstream",
      "Could not verify the workspace response. Check the session and any drafts before retrying.",
    );
  }
}
