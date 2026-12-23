import { expect, it } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import type { BarSelection } from "@dipper/agent/browser";
import { AskBox } from "./ask-box.tsx";
import type { Message } from "../page-chat.ts";

const bar: BarSelection = {
  label: "New York, NY · Orders · 10",
  app: "reach",
  component: "map",
  dataset: "markets",
  metric: "orders.count",
  categories: [{ member: "geo.metro_code", value: "35620" }],
  dates: null,
  inputs: {},
  metro: { name: "New York, NY", value: 10, markets: 2, average: 20 },
};
it("refreshes an untouched suggestion when switching metros and removes it for a bar", async () => {
  const box = (selected: BarSelection) => (
    <AskBox
      placeholder="Ask"
      onSend={() => undefined}
      about={{ bar: selected, taken: () => undefined }}
    />
  );
  const { rerender } = render(box(bar));
  const input = await screen.findByRole("textbox");
  rerender(box({ ...bar, metro: { name: "Los Angeles, CA", value: 30, average: 20, markets: 2 } }));
  expect(input.textContent).toContain("above the mapped average");
  const { metro: _metro, ...category } = bar;
  rerender(box(category));
  expect(input.textContent).toBe("");
});
it("drafts a question beside a removable metro, preserves existing words, and waits for Send", async () => {
  const sent: Message[] = [];
  const box = (selected: BarSelection) => (
    <AskBox
      placeholder="Ask"
      onSend={(m) => sent.push(m)}
      about={{ bar: selected, taken: () => undefined }}
    />
  );
  const { rerender } = render(box(bar));
  const input = await screen.findByRole("textbox");
  expect(input.textContent).toContain("below the mapped average");
  expect(sent).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Remove metro selection" }));
  expect(screen.queryByText(bar.label)).toBeNull();
  expect(input.textContent).toBe("");
  input.textContent = "How did repeat orders compare?";
  fireEvent.input(input);
  await new Promise((resolve) => setTimeout(resolve, 0));
  rerender(box(bar));
  expect(input.textContent).toBe("How did repeat orders compare?");
  fireEvent.click(screen.getByRole("button", { name: "Remove metro selection" }));
  expect(input.textContent).toBe("How did repeat orders compare?");
  rerender(box(bar));
  fireEvent.keyDown(input, { key: "Enter" });
  expect(sent).toMatchObject([{ bar, text: "How did repeat orders compare?" }]);
});
it("drafts the question picked on a chart, replaces it with the next one, and never sends it", async () => {
  const sent: Message[] = [];
  const { metro: _metro, ...point } = bar;
  const box = (question: string | undefined, selected: BarSelection = point) => (
    <AskBox
      placeholder="Ask"
      onSend={(m) => sent.push(m)}
      about={{ bar: selected, question, taken: () => undefined }}
    />
  );
  const { rerender } = render(box("What explains this value?"));
  const input = await screen.findByRole("textbox");
  expect(input.textContent).toBe("What explains this value?");
  rerender(box("Break this value down.", { ...point, label: "Another day" }));
  expect(input.textContent).toBe("Break this value down.");
  expect(screen.getByText("Another day")).toBeTruthy();
  rerender(box(undefined));
  expect(input.textContent).toBe("");
  expect(sent).toHaveLength(0);
});
