import type { NoteInput } from "../notes/schema.ts";
import type { LibraryFixture } from "./library.ts";
import { NOW } from "../commands/client-repo.ts";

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
export async function addRoutine(fixture: LibraryFixture, owner = "li"): Promise<string> {
  const id = "mondays";
  const ctx = fixture.as(owner);
  await ctx.routines?.create({
    id,
    owner: ctx.person.email,
    name: "Monday briefing",
    kind: "recurring",
    schedule: "0 8 * * 1",
    runAt: null,
    prompt: "Check last week.",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation: null,
    grants: [],
    state: "active",
    pausedReason: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
  return `routine:${id}`;
}
