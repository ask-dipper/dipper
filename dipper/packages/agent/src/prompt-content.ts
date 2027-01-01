import { mcpServersSection } from "./mcp-servers.ts";
import type { PromptContent } from "./runtime.ts";
import { fluencyOf, skillsFor, type Context } from "@dipper/core";
import { skillsSection } from "./conversations/skill-run.ts";

export function promptContent(owner: Context): PromptContent {
  return {
    skills: async () => skillsSection(await skillsFor(owner)),
    mcpServers: async () => mcpServersSection(owner),
    fluency: async () => fluencyOf(owner),
  };
}
