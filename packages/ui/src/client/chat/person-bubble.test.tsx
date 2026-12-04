// @vitest-environment happy-dom
// A message that runs a skill shows the skill by its title, not its /name
// (concept/skills.md#how-they-run).
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { PersonBubble } from "./messages.tsx";

const SKILLS = [
  { name: "why-did-this-change", kind: "built-in" as const, description: "Why a number moved." },
];

function show(text: string) {
  const { container } = render(
    <ChatCatalogProvider value={{ ...EMPTY_CATALOG, skills: SKILLS }}>
      <PersonBubble>{text}</PersonBubble>
    </ChatCatalogProvider>,
  );
  return container.textContent;
}

test("shows a skill's title with the answers under it", () => {
  expect(show("/why-did-this-change\n\nWhat changed?\nsales are down")).toBe(
    "Why did this changeWhat changed?\nsales are down",
  );
  expect(screen.getByTitle("/why-did-this-change")).toBeTruthy();
});

test("shows a / that runs no skill as it was typed", () => {
  expect(show("/nothing here")).toBe("/nothing here");
});
