import type { NoteInput } from "../notes/schema.ts";

export function decision(home = "app:sales", title = "Refund date"): NoteInput {
  return {
    title,
    home,
    body: "Use the day a refund was processed.",
    days: 30,
    onChange: false,
    inclusion: "Always include",
    type: "Decision",
  };
}
