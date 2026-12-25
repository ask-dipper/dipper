// Why a command that needs Dipper's own AI can't have it now (concept/models-and-usage.md#turning-chat-off).
import type { Context } from "../command.ts";
import { readClientConfig } from "../client-config/file.ts";
import type { ChatOffReason } from "../ai/schemas.ts";
import { chatOffReason } from "../ai/settings-file.ts";

/** Why there is no chat, if there is none, from the settings as they are now. */
export async function chatOffNow({
  repoDir,
  aiCatalog,
}: Pick<Context, "repoDir" | "aiCatalog">): Promise<ChatOffReason | undefined> {
  const { models } = await readClientConfig(repoDir);
  return chatOffReason(models, aiCatalog?.pinnedModel);
}
