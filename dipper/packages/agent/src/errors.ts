// The agent's refusals. Each is a CommandError, so the conversation.* commands answer with it as
// any command does. Keep them independent of Pi so importing the public API doesn't initialize the
// agent runtime.
import { CHAT_OFF, type ChatOffReason, CommandError } from "@dipper/core";
import type { ApprovalMode } from "./browser.ts";

/** Thrown for a conversation the person doesn't have. */
export class ConversationNotFound extends CommandError {
  constructor(id: string) {
    super("not_found", `There is no conversation ${id}.`);
    this.name = "ConversationNotFound";
  }
}

/** An approval mode the workspace doesn't offer: Auto, without a decision model. */
export class ApprovalRefused extends CommandError {
  constructor(mode: ApprovalMode, offered: readonly ApprovalMode[]) {
    super(
      "forbidden",
      `This workspace doesn't offer the ${mode} approval mode (it offers: ${offered.join(", ")}).`,
    );
    this.name = "ApprovalRefused";
  }
}

/** A file that is too large, isn't UTF-8 CSV text with a header and rows, or is one too many. */
export class FileRefused extends CommandError {
  constructor(message: string) {
    super("invalid_input", message);
    this.name = "FileRefused";
  }
}

/** The conversation's AI model can't read images. */
export class ImagesNotSupported extends CommandError {
  constructor() {
    super("invalid_input", "This AI model can't read images.");
    this.name = "ImagesNotSupported";
  }
}

/** An image that isn't what it claims, is too large, or is one too many. */
export class ImageRefused extends CommandError {
  constructor(message: string) {
    super("invalid_input", message);
    this.name = "ImageRefused";
  }
}

/** A new message was refused because the workspace or the person reached a spending limit. */
export class UsageCeilingReached extends CommandError {
  constructor(message: string) {
    super("forbidden", message);
    this.name = "UsageCeilingReached";
  }
}

const NEEDS_KEY =
  "Dipper's AI model can't answer yet: it needs a key, or another model. An admin can set both in Settings, under AI and API keys.";

/** No model can answer: chat is off, the regular one's provider has no key, or the model is gone. */
export class ModelNotReady extends CommandError {
  /** Why chat is off, when that is why. */
  readonly off: ChatOffReason | undefined;
  constructor(off?: ChatOffReason) {
    super("not_set_up", off === undefined ? NEEDS_KEY : CHAT_OFF[off]);
    this.name = "ModelNotReady";
    this.off = off;
  }
}
