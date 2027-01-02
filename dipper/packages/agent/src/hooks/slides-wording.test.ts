// What the chat asks before it replies on a deck, or shares an app with someone.
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const SHOWN = { title: "Live deck", summary: undefined };

it("shows the words of a reply on a deck, and who reads them", () => {
  const input = { app: "deck", thread: "aca5bde5-9a28-443a-8c28-c5df80d8d7ed", text: "Done." };
  const { question, effect } = writeQuestion("app.slides.comments.reply", input, SHOWN);
  expect(question).toBe("Reply to this comment on the deck?");
  expect(effect).toContain("Everyone who can open the deck sees it straight away: “Done.”");
});

it("says that sharing with a person can let them edit", () => {
  const input = { app: "deck", people: [{ email: "sam@acme.com", can: "edit" }] };
  expect(writeQuestion("app.set", input, SHOWN).question).toBe(
    "Change who can see, comment on or edit Live deck?",
  );
});
