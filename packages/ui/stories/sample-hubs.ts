// Acme's made-up hubs for the Apps page's stories, over the apps in sample.ts.
import type { HubSummary } from "@dipper/core/browser";
import { hubSummary } from "../test/client/fake-api.ts";

/** Acme's hubs. Daily pulse is in two, and three apps are in none. */
export const SAMPLE_HUBS: HubSummary[] = [
  hubSummary("sales", "Sales", {
    description: "What sold, to whom, and what came back.",
    icon: "shopping-cart",
    color: "sky",
    apps: ["daily-pulse", "new-customers", "returns"],
  }),
  hubSummary("finance", "Finance", {
    description: "Margins and the accounts behind them.",
    icon: "banknote",
    color: "sage",
    apps: ["contribution-margin", "wholesale"],
  }),
  hubSummary("marketing", "Marketing", {
    icon: "megaphone",
    color: "plum",
    apps: ["ad-spend", "new-customers", "daily-pulse"],
  }),
];
