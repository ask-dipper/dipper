// A custom component's settings in the Edit menu
// (concept/custom-components.md#taking-part-in-the-app): what each change saves, and what it refuses.
import { expect, it } from "bun:test";
import type { PlainOp, ComponentOption, CustomComponent } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { app, component, LOADED, result } from "../../../../test/client/custom-card.tsx";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { PageProvider, type Page } from "../../page.ts";
import { ComponentSettings } from "./custom-settings.tsx";
import { ComponentForm } from "./form.tsx";

/** The card's page, where its code declares these options. */
const pageWith = (options: Readonly<Record<string, ComponentOption>>): Page => ({
  app,
  inputs: {},
  api: fakeApi({
    bundleComponent: async () => Promise.resolve({ hash: "h1", frameUrl: "about:blank", options }),
  }),
  slotMap: {},
  datasets: new Map([["totals", LOADED]]),
  weekStart: "monday",
  timezone: "America/New_York",
});
const PAGE = pageWith({
  target: { type: "number", title: "Target", default: 10 },
  size: { type: "field", title: "Size by" },
});

it("sets an option from the Edit menu, refuses one that doesn't fit, and puts back the default", async () => {
  const ops: PlainOp[] = [];
  const page = pageWith({
    target: { type: "number", title: "Target", default: 10, max: 100 },
    shape: { type: "choice", title: "Shape", choices: ["ring", "bar"], default: "ring" },
    labels: { type: "on_off", title: "Labels", help: "Names on the ring." },
  });
  render(
    <PageProvider value={page}>
      <ComponentForm
        component={component}
        shown="Order ring"
        edit={async (op) => {
          ops.push(op);
          return Promise.resolve();
        }}
      />
    </PageProvider>,
  );
  const target = await screen.findByLabelText<HTMLInputElement>("Target");
  expect(target.value).toBe("12");
  fireEvent.change(target, { target: { value: "500" } });
  // Said before the box is left, so the press that leaves it still lands on the control it was for.
  expect(screen.getByRole("alert").textContent).toBe("Target needs a number of 100 or less.");
  fireEvent.blur(target);
  expect(target.value).toBe("500");
  expect(screen.getByRole("alert").textContent).toBe("Target needs a number of 100 or less.");
  expect(ops).toEqual([]);
  fireEvent.click(screen.getByLabelText("Labels"));
  await waitFor(() => {
    expect(ops).toEqual([
      { op: "component.update", id: "ring", set: { options: { target: 12, labels: true } } },
    ]);
  });
  fireEvent.change(target, { target: { value: "" } });
  fireEvent.blur(target);
  await waitFor(() => {
    // The page still holds what the card had, since nothing here saves the first change.
    expect(ops[1]).toEqual({ op: "component.update", id: "ring", set: { options: null } });
  });
});

async function settings(options: NonNullable<CustomComponent["options"]>) {
  const ops: PlainOp[] = [];
  render(
    <PageProvider value={PAGE}>
      <ComponentSettings
        component={{ ...component, options }}
        result={result}
        edit={async (op) => {
          ops.push(op);
          return Promise.resolve();
        }}
      />
    </PageProvider>,
  );
  const target = await screen.findByLabelText<HTMLInputElement>("Target");
  const type = (text: string): void => {
    fireEvent.change(target, { target: { value: text } });
    fireEvent.blur(target);
  };
  return { ops, type };
}
const saved = (options: NonNullable<CustomComponent["options"]>): PlainOp[] => [
  { op: "component.update", id: "ring", set: { options } },
];

it("drops settings the code no longer declares at the next save", async () => {
  const { ops, type } = await settings({ target: 12, dropped: true });
  type("20");
  expect(ops).toEqual(saved({ target: 20 }));
});

it("reads commas only where they group thousands", async () => {
  const { ops, type } = await settings({ target: 12 });
  for (const text of ["1,5", "1,50,000", "12,"]) {
    type(text);
    expect(screen.getByRole("alert").textContent).toBe("Target needs a number.");
  }
  expect(ops).toEqual([]);
  type("-1,250,000.5");
  expect(ops).toEqual(saved({ target: -1_250_000.5 }));
});

it("clears a chosen field", async () => {
  const { ops } = await settings({ target: 12, size: "orders.count" });
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Size by" }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("option", { name: "None" }), { key: "Enter" });
  expect(ops).toEqual(saved({ target: 12 }));
});
