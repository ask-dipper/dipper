import { mcpServersSection } from "./mcp-servers.ts";
import type { PromptContent } from "./runtime.ts";
import {
  alwaysContextForModel,
  escapeClosingTag,
  fluencyOf,
  rememberedOf,
  skillsFor,
  type Context,
} from "@dipper/core";
import { COMPANY_CONTEXT } from "./content/command-names.ts";
import { skillsSection } from "./conversations/skill-run.ts";

/**
 * Every note the person always gets, whole, or undefined when there is none. A shared chat gets
 * only what everyone may read, since everyone in it sees the answers. A closing tag inside the text
 * can't end its section early.
 */
async function companyContext(owner: Context, shared: boolean): Promise<string | undefined> {
  const text = await alwaysContextForModel(owner, { shared });
  return text === undefined ? undefined : escapeClosingTag(text, COMPANY_CONTEXT);
}

export function promptContent(owner: Context): PromptContent {
  return {
    company: async (shared) => companyContext(owner, shared),
    skills: async () => skillsSection(await skillsFor(owner)),
    mcpServers: async () => mcpServersSection(owner),
    fluency: async () => fluencyOf(owner),
    remembered: async () => rememberedOf(owner),
  };
}
