import { decisionSettings, typesafeDecider, type Decider } from "@dipper/core";
import type { Manifest } from "./manifest.ts";
export { Discovery, suggest } from "@dipper/agent";

export function discoveryDecider(
  variants: Manifest["experiment"]["variants"],
): Decider | undefined {
  if (!variants.some((v) => v.discovery !== undefined && v.discovery !== "standard")) {
    return undefined;
  }
  const { decisions } = decisionSettings();
  if (!decisions) {
    throw new Error("Jev discovery needs DIPPER_TYPESAFE_API_KEY. No experiment started.");
  }
  return typesafeDecider({ key: decisions.key, model: "jev-1.14.0" }, { timeoutMs: 1000 });
}
