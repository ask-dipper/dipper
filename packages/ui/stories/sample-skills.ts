// Skills every group at Acme can run, as skill.list gives them: Acme's own (fixtures/client/skills)
// and one built into Dipper.
import type { SkillSummary } from "@dipper/core/browser";

export const ACME_SKILLS: readonly SkillSummary[] = [
  {
    name: "returns-check",
    kind: "client",
    description:
      "Check return rates by product and reason against the trailing 90 days. Use when someone asks about returns, refunds, or which products come back most.",
  },
  {
    name: "weekly-review",
    kind: "client",
    description:
      "Review last week's business against the week before and the same week last year, with the biggest movers and the events in range. Use when someone asks how last week went or for a weekly review.",
  },
  {
    name: "why-did-this-change",
    kind: "built-in",
    description:
      "Look into why a metric moved. Checks whether the change is unusual, looks for events in range, and splits it by the dimensions the model offers. Use when someone asks why a number went up or down.",
    inputs: [
      {
        name: "change",
        prompt: "What changed that you would like to understand?",
        required: true,
      },
    ],
  },
];
