import type { ThinkingLevel } from "@dipper/agent/browser";

const LABELS: Readonly<Record<ThinkingLevel, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** Human-readable name for a thinking level. */
export const thinkingLabel = (level: ThinkingLevel): string => LABELS[level];
