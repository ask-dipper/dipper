import { noteTypes, type NoteType } from "../notes/schema.ts";
import { pathOf } from "../web/view.ts";
import { listing, type Listing } from "./schema.ts";

const purpose: Record<NoteType, string> = {
  Preference: "Describe how you want answers presented. Preferences stay in Personal.",
  Convention: "Explain how your team uses a name, date or business rule.",
  Observation: "Record what you noticed and where to check it.",
  Decision: "Record a choice, why it was made and when to revisit it.",
  Reference: "Point to a reliable source and explain when to use it.",
  Instruction: "Describe a process for the next person who does this work.",
  Checklist: "Write a list of steps. Collection progress stays in the collection.",
  Note: "Keep a Markdown note for yourself or readers of an item.",
};
export function noteTemplates(): Listing[] {
  return noteTypes.map((type) =>
    listing({
      id: `note-template:${type}`,
      title: type,
      description: purpose[type],
      category: "Context templates",
      audience: "Starts privately. Review the home and audience before saving.",
      path: `${pathOf({ page: "context" })}?note=new&type=${type}`,
      action: "Start blank note",
    }),
  );
}
