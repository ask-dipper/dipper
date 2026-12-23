// Thinking levels the in-app agent supports across AI models.
import Type, { type Static } from "typebox";

/** Ordered from no thinking to maximum thinking. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export const ThinkingLevel = Type.Union([
  Type.Literal("off"),
  Type.Literal("minimal"),
  Type.Literal("low"),
  Type.Literal("medium"),
  Type.Literal("high"),
  Type.Literal("xhigh"),
  Type.Literal("max"),
]);
export type ThinkingLevel = Static<typeof ThinkingLevel>;

/** Default thinking level when neither dipper.config.yaml nor the host names one. */
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = "high";
