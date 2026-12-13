// The hosted agent and a developer's signed-in workspace supply the same brand and skill
// sections. The server can read them without starting Pi.
import { escapeClosingTag, readBrandContextForModel, skillsFor, type Context } from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { skillsSection } from "../conversations/skill-run.ts";
import type { Workspace } from "./commands.ts";
import type { AgentContext } from "./context.ts";

/** How much of context.md the agent reads (concept/business-context.md#brand-context). */
const BRAND_WORDS = 1000;

/**
 * The brand's context.md, cut at BRAND_WORDS, or undefined when the repo has none. A closing tag
 * inside the file can't end its section early.
 */
async function brandContext({ repoDir, person }: Context): Promise<string | undefined> {
  const file = await readBrandContextForModel(repoDir, person);
  if (file === undefined) {
    return undefined;
  }
  const text = escapeClosingTag(file, "brand-context");
  const words = text.trim().split(/\s+/);
  if (words.length <= BRAND_WORDS) {
    return text.trim();
  }
  return `${words.slice(0, BRAND_WORDS).join(" ")}\n(context.md is cut here, at ${String(BRAND_WORDS)} words.)`;
}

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

interface PromptContent {
  readonly brand: () => Promise<string | undefined>;
  readonly skills: () => Promise<string | undefined>;
}

/** One reader per prompt render. Keep local reads independent and share one workspace request. */
export function promptContent(owner: AgentContext): PromptContent {
  if (!("workspace" in owner)) {
    return {
      brand: async () => brandContext(owner),
      skills: async () => skillsSection(await skillsFor(owner)),
    };
  }
  let pending: ReturnType<typeof remotePrompt> | undefined;
  const read = async () => {
    pending ??= remotePrompt(owner.workspace);
    return pending;
  };
  return {
    brand: async () => (await read()).brand,
    skills: async () => (await read()).skills,
  };
}
