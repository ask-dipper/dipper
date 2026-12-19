// A message that runs a skill shows the skill by its title, not its /name
// (concept/skills.md#how-they-run).
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import { render, screen } from "@testing-library/react";
import { expect, test } from "bun:test";
import { PersonBubble } from "./messages.tsx";

const SKILLS = [
  { name: "change-brief", kind: "client" as const, description: "Why a number moved." },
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
  expect(show("/change-brief\n\nWhat changed?\nsales are down")).toBe(
    "Change briefWhat changed?\nsales are down",
  );
  expect(screen.getByTitle("/change-brief")).toBeTruthy();
});

test("shows a / that runs no skill as it was typed", () => {
  expect(show("/nothing here")).toBe("/nothing here");
});
