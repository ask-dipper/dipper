// What whoever hosts Dipper decided about the AI keys in the server's environment
// (concept/models-and-usage.md#caps). It comes from the server's settings alone: nothing in the
// client repo and no command can change it.
import type { Config } from "../config.ts";

/** What the host decided about their keys. */
export interface AiHost {
  /** US dollars a month, `none` for any amount, or undefined while the host hasn't decided. */
  readonly limit: number | "none" | undefined;
  /** Local development, where the person who hosts Dipper is the one using it. */
  readonly local: boolean;
  /** A developer's own login stands in for the server's keys, so nothing runs on one. */
  readonly login: boolean;
}

export function aiHostOf({
  aiHostLimit,
  aiLocal,
  piAuthFile,
}: Pick<Config, "aiHostLimit" | "aiLocal" | "piAuthFile">): AiHost {
  return { limit: aiHostLimit, local: aiLocal === true, login: piAuthFile !== undefined };
}

/** The host's limit in US dollars a month, or undefined where they set none. */
export function hostLimitUsd(aiHost: AiHost | undefined): number | undefined {
  return typeof aiHost?.limit === "number" ? aiHost.limit : undefined;
}
