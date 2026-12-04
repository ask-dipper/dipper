// @vitest-environment happy-dom
import type { App } from "@dipper/core/browser";
import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DETAIL, fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";
import { AnswerPage } from "../chat/answer-page.tsx";
import { PLAIN_LOOK } from "../chat/answer-tools.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

const gate = vi.hoisted(() => Promise.withResolvers<boolean>());
vi.mock(import("./kinds/table.tsx"), async (original) => {
  await gate.promise;
  return original();
});
vi.mock(import("./kinds/markdown.tsx"), async (original) => {
  await gate.promise;
  return original();
});

it("waits to export an app and a saved answer until their renderers have drawn", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const app: App = {
    id: "notes",
    title: "Notes",
    layout: { fill: { id: "note", type: "markdown", text: "# Exported note" } },
  };
  const answer: ShownAnswer = {
    app: {
      id: "answer",
      title: "Orders",
      datasets: { answer: { dimensions: ["orders.city"] } },
      layout: { fill: { id: "answer", type: "table", dataset: "answer" } },
    },
    line: "Orders by city",
    asOf: null,
    result: {
      columns: [{ name: "orders.city", type: "string", title: "City" }],
      current: { rows: [{ "orders.city": "Portland" }], dates: null, truncated: false },
      note: null,
      comparison: null,
    },
  };
  const api = fakeChatApi({
    get: async () =>
      Promise.resolve({
        ...DETAIL,
        history: [{ type: "tool_result", callId: "a", ok: true, answer }],
      }),
  });
  const note = render(<AppView app={app} {...PLAIN_LOOK} api={fakeApi({})} />);
  const saved = render(<AnswerPage api={api} conversation={DETAIL.id} callId="a" />);
  await screen.findByRole("region", { name: answer.line });
  for (const page of [note, saved]) {
    expect(page.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(page.container.querySelector("[data-ready]")).toBeNull();
  }
  gate.resolve(true);
  await waitFor(() => {
    for (const page of [note, saved]) {
      expect(page.container.querySelector("[data-ready]")).not.toBeNull();
    }
    expect(screen.getByRole("heading", { name: "Exported note" })).toBeDefined();
    expect(screen.getByRole("table").textContent).toContain("Portland");
  });
});
