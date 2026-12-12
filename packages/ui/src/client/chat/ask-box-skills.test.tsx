// Typing / at the start of the ask box lists the skills the person can run, and picking a skill
// runs it (concept/skills.md#how-they-run).
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { AskBox } from "./ask-box.tsx";
import { typeAfter, typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";

const SKILLS = [
  {
    name: "weekly-review",
    kind: "client" as const,
    description: "Last week against the week before.",
  },
  { name: "why-did-this-change", kind: "built-in" as const, description: "Why a number moved." },
];

function show() {
  const onSend = vi.fn();
  render(
    <ChatCatalogProvider value={{ ...EMPTY_CATALOG, skills: SKILLS }}>
      <AskBox placeholder="Ask a question…" onSend={onSend} />
    </ChatCatalogProvider>,
  );
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  return { box, onSend };
}

const options = (): (string | null)[] =>
  within(screen.getByRole("listbox", { name: "Skills" }))
    .getAllByRole("option")
    .map((option) => option.textContent);

test("a / lists the skills by title with what each does, narrowed by what is typed", () => {
  const { box } = show();
  typeIn(box, "/");
  expect(options()).toEqual([
    "Weekly review/weekly-reviewLast week against the week before.",
    "Why did this change/why-did-this-changeWhy a number moved.",
  ]);
  const hint = screen.getByText("/why-did-this-change");
  expect(hint.className).not.toContain("truncate");
  expect(hint.className).toContain("wrap-anywhere");
  expect(hint.parentElement?.className).toContain("flex-wrap");
  typeIn(box, "/why");
  expect(options()).toEqual(["Why did this change/why-did-this-changeWhy a number moved."]);
});

test("Enter runs the skill the arrow keys are on", () => {
  const { box, onSend } = show();
  typeIn(box, "/");
  fireEvent.keyDown(box, { key: "ArrowDown" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith({ text: "/why-did-this-change" });
  expect(box.textContent).toBe("");
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("Tab puts the skill in the box as a chip, and what is typed after it is sent with it", async () => {
  const { box, onSend } = show();
  typeIn(box, "/");
  fireEvent.keyDown(box, { key: "ArrowDown" });
  fireEvent.keyDown(box, { key: "Tab" });
  expect(onSend).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).toBeNull();
  await waitFor(() => {
    expect(box.querySelector('[data-skill="why-did-this-change"]')?.textContent).toBe(
      "Why did this change",
    );
  });
  typeAfter(box, "returns last week");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith({
    typed: "returns last week",
    text: "/why-did-this-change returns last week",
  });
});

test("a skill's chip alone runs the skill", () => {
  const { box, onSend } = show();
  typeIn(box, "/wee");
  fireEvent.keyDown(box, { key: "Tab" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith({ text: "/weekly-review" });
});

test("a click runs the skill", () => {
  const { box, onSend } = show();
  typeIn(box, "/wee");
  fireEvent.click(screen.getByRole("option", { name: /Weekly review/ }));
  expect(onSend).toHaveBeenCalledWith({ text: "/weekly-review" });
});

test("leaves a / alone after other words, after a space, or when no skill matches", () => {
  const { box, onSend } = show();
  for (const text of ["revenue / orders", "/weekly-review last week", "/nothing"]) {
    typeIn(box, text);
    expect(screen.queryByRole("listbox")).toBeNull();
  }
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith({ typed: "/nothing", text: "/nothing" });
});

test("closes the list on Escape, and Enter then sends what was typed", () => {
  const { box, onSend } = show();
  typeIn(box, "/weekly");
  fireEvent.keyDown(box, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith({ typed: "/weekly", text: "/weekly" });
});

test("a / opens the list again after the one closed on Escape is gone", () => {
  const { box } = show();
  typeIn(box, "/");
  fireEvent.keyDown(box, { key: "Escape" });
  typeIn(box, "orders");
  typeIn(box, "/");
  expect(options()).toHaveLength(2);
});

test("the arrow keys bring the skill they are on into view", () => {
  const into = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
  const { box } = show();
  typeIn(box, "/");
  fireEvent.keyDown(box, { key: "ArrowDown" });
  expect(into.mock.contexts.at(-1)).toBe(
    screen.getByRole("option", { name: /Why did this change/ }),
  );
  expect(into).toHaveBeenLastCalledWith({ block: "nearest" });
  const list = screen.getByRole("listbox", { name: "Skills" });
  list.scrollTop = 40;
  fireEvent.keyDown(box, { key: "ArrowDown" });
  expect(list.scrollTop).toBe(0);
});
