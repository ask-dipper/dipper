import type { App } from "@dipper/core/browser";
import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { DETAIL, fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";
import { AnswerPage } from "../chat/answer-page.tsx";
import { PLAIN_LOOK } from "../chat/answer-tools.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

import { use } from "react";
import { TableView } from "./kinds/table.tsx";
import { MarkdownView } from "./kinds/markdown.tsx";

const gate = Promise.withResolvers<boolean>();
const Table = TableView;
const Markdown = MarkdownView;
await vi.mock("./kinds/table.tsx", () => ({
  TableView(props: Parameters<typeof Table>[0]) {
    use(gate.promise);
    return <Table {...props} />;
  },
}));
await vi.mock("./kinds/markdown.tsx", () => ({
  MarkdownView(props: Parameters<typeof Markdown>[0]) {
    use(gate.promise);
    return <Markdown {...props} />;
  },
}));

it("waits to export an app and a saved answer until their renderers have drawn", async () => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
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
    getAnswer: async () => Promise.resolve(answer),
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

it("loads the driver tree renderer on its first tree and waits for it to draw", async () => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
  const field = "orders.count";
  const app: App = {
    id: "counts",
    title: "Orders",
    datasets: { counts: { measures: [field] } },
    layout: { fill: { id: "tree", type: "driver_tree", root: { dataset: "counts", field } } },
  };
  const api = fakeApi({
    runDataset: async () =>
      Promise.resolve({
        columns: [{ name: field, type: "number", title: "Orders" }],
        current: { rows: [{ [field]: 412 }], dates: null, truncated: false },
        comparison: null,
        note: null,
      }),
  });
  const { container } = render(<AppView app={app} {...PLAIN_LOOK} api={api} />);
  expect(container.querySelector('[data-component="tree"][aria-busy="true"]')).not.toBeNull();
  expect(container.querySelector("[data-ready]")).toBeNull();
  await waitFor(() => {
    expect(container.querySelector("[data-ready]")).not.toBeNull();
  });
  expect(container.querySelector('[data-slot="driver-node-card"]')?.textContent).toContain("412");
});
