// The server recognizes these refusals even when chat is off. Keep them independent of
// Pi so importing the public API doesn't initialize the agent runtime.
import { CHAT_OFF, type ChatOffReason, type ThinkingLevel } from "@dipper/core";
import type { ApprovalMode, Speed } from "./browser.ts";

/** Thrown for a conversation the person doesn't have. */
export class ConversationNotFound extends Error {
  constructor(id: string) {
    super(`There is no conversation ${id}.`);
    this.name = "ConversationNotFound";
  }
}

export class SpeedRefused extends Error {
  constructor(speed: Speed, offered: readonly Speed[]) {
    super(
      offered.length === 0
        ? "Only Developers can choose a faster speed, and only for local Codex chats."
        : `This AI model doesn't offer the ${speed} speed (it offers: ${offered.join(", ")}).`,
    );
    this.name = "SpeedRefused";
  }
}

/** An approval mode the workspace doesn't offer: Auto, without a decision model. */
export class ApprovalRefused extends Error {
  constructor(mode: ApprovalMode, offered: readonly ApprovalMode[]) {
    super(
      `This workspace doesn't offer the ${mode} approval mode (it offers: ${offered.join(", ")}).`,
    );
    this.name = "ApprovalRefused";
  }
}

export class ThinkingLevelRefused extends Error {
  constructor(level: ThinkingLevel, supported: readonly ThinkingLevel[]) {
    super(
      `Thinking level "${level}" isn't supported by this model (supported: ${supported.join(", ")}).`,
    );
    this.name = "ThinkingLevelRefused";
  }
}

/** A file that is too large, isn't UTF-8 CSV text with a header and rows, or is one too many. */
export class FileRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileRefused";
  }
}

/** The conversation's AI model can't read images. */
export class ImagesNotSupported extends Error {
  constructor() {
    super("This AI model can't read images.");
    this.name = "ImagesNotSupported";
  }
}

/** An image that isn't what it claims, is too large, or is one too many. */
export class ImageRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageRefused";
  }
}

/** A new message was refused because the workspace or the person reached a spending limit. */
export class UsageCeilingReached extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageCeilingReached";
  }
}

const NEEDS_KEY =
  "Dipper's AI model can't answer yet: it needs a key, or another model. An admin can set both in Settings, under AI and API keys.";

/** No model can answer: chat is off, the regular one's provider has no key, or the model is gone. */
export class ModelNotReady extends Error {
  /** Why chat is off, when that is why. */
  readonly off: ChatOffReason | undefined;
  constructor(off?: ChatOffReason) {
    super(off === undefined ? NEEDS_KEY : CHAT_OFF[off]);
    this.name = "ModelNotReady";
    this.off = off;
  }
}
