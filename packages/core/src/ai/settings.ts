// The model and the on/off switch of chat, in the client repo's dipper.config.yaml, so git keeps
// who changed them (concept/models-and-usage.md#setting-up-chat).
import { parseDocument } from "yaml";
import { changeRepoFile } from "../change-repo.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";

const CONFIG_FILE = "dipper.config.yaml";

export interface ChatSettings {
  readonly enabled: boolean;
  /** Left out, the model stays. */
  readonly model?: string | undefined;
}

function messageOf({ enabled, model }: ChatSettings): string {
  if (!enabled) {
    return "Turn AI chat off";
  }
  return model === undefined ? "Turn AI chat on" : `Turn AI chat on with ${model}`;
}

export async function saveChatSettings(context: Context, settings: ChatSettings): Promise<void> {
  await changeRepoFile(context, CONFIG_FILE, (before) => {
    const doc = parseDocument(before ?? "{}");
    if (doc.errors.length > 0) {
      throw new CommandError("invalid_file", `Fix ${CONFIG_FILE} before changing AI chat.`);
    }
    if (settings.model !== undefined) {
      doc.setIn(["models", "primary"], settings.model);
    }
    doc.setIn(["models", "enabled"], settings.enabled);
    return { text: doc.toString(), message: messageOf(settings), result: undefined };
  });
}
