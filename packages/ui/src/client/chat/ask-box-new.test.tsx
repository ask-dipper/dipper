// Typing /new in the ask box starts a new conversation instead of sending a message.
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { AskBox } from "./ask-box.tsx";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";

const SKILLS = [
  { name: "new-products", kind: "client" as const, description: "How the newest products sell." },
  {
    name: "weekly-review",
    kind: "client" as const,
    description: "Last week against the week before.",
  },
];

function show(startsNew = true) {
  const onSend = vi.fn();
  const onNew = vi.fn();
  render(
    <ChatCatalogProvider value={{ ...EMPTY_CATALOG, skills: SKILLS }}>
      <AskBox placeholder="Ask a question…" onSend={onSend} {...(startsNew ? { onNew } : {})} />
    </ChatCatalogProvider>,
  );
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  return { box, onSend, onNew };
}

const options = (): (string | null)[] =>
  within(screen.getByRole("listbox", { name: "Commands and skills" }))
    .getAllByRole("option")
    .map((option) => option.textContent);

test("a / lists /new before the skills, narrowed by what is typed", () => {
  const { box } = show();
  typeIn(box, "/");
  expect(options()).toEqual([
    "New chat/newStart a new chat.",
    "New products/new-productsHow the newest products sell.",
    "Weekly review/weekly-reviewLast week against the week before.",
  ]);
  typeIn(box, "/ne");
  expect(options()).toEqual([
    "New chat/newStart a new chat.",
    "New products/new-productsHow the newest products sell.",
  ]);
  typeIn(box, "/week");
  expect(screen.getByRole("listbox", { name: "Skills" })).toBeTruthy();
});

test("/new and Enter starts a new chat and sends nothing", () => {
  const { box, onSend, onNew } = show();
  typeIn(box, "/new");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onNew).toHaveBeenCalledTimes(1);
  expect(onSend).not.toHaveBeenCalled();
  expect(box.textContent).toBe("");
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("a click on /new starts a new chat", () => {
  const { box, onSend, onNew } = show();
  typeIn(box, "/");
  fireEvent.click(screen.getByRole("option", { name: /Start a new chat/ }));
  expect(onNew).toHaveBeenCalledTimes(1);
  expect(onSend).not.toHaveBeenCalled();
});

test("/new starts a new chat with the list closed, from Enter or Send", () => {
  const { box, onSend, onNew } = show();
  typeIn(box, "/new");
  fireEvent.keyDown(box, { key: "Escape" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onNew).toHaveBeenCalledTimes(1);
  typeIn(box, "/new ");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(onNew).toHaveBeenCalledTimes(2);
  expect(onSend).not.toHaveBeenCalled();
  expect(box.textContent).toBe("");
});

test("words after /new are sent as a message", () => {
  const { box, onSend, onNew } = show();
  typeIn(box, "/new customers last week");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith({
    typed: "/new customers last week",
    text: "/new customers last week",
  });
  expect(onNew).not.toHaveBeenCalled();
});

test("a box that can't start a new chat doesn't list /new, and sends it", () => {
  const { box, onSend } = show(false);
  typeIn(box, "/new");
  expect(
    within(screen.getByRole("listbox", { name: "Skills" }))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["New products/new-productsHow the newest products sell."]);
  fireEvent.keyDown(box, { key: "Escape" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith({ typed: "/new", text: "/new" });
});
