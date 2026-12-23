import type { PromptContent } from "../runtime.ts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Workspace } from "./commands.ts";

const Prompt = Type.Object(
  {
    brand: Type.Optional(Type.String()),
    skills: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

async function remotePrompt(workspace: Workspace): Promise<Static<typeof Prompt>> {
  const reply = await workspace.post("__prompt", {});
  if (!Value.Check(Prompt, reply)) {
    throw new Error("Could not load the workspace context.");
  }
  return reply;
}

/** Share one workspace request per prompt render. */
export function workspacePrompt(workspace: Workspace): PromptContent {
  let pending: ReturnType<typeof remotePrompt> | undefined;
  const read = async () => {
    pending ??= remotePrompt(workspace);
    return pending;
  };
  return {
    brand: async () => (await read()).brand,
    skills: async () => (await read()).skills,
  };
}
