// A custom component's card (concept/custom-components.md): what the page sends its frame, what it
// takes back, and the states it shows. The frame itself runs only in a real browser, so these
// tests speak for it.
import { afterEach, beforeEach, expect, it } from "bun:test";
import type { AppOp } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  app,
  asker,
  closePage,
  component,
  draw,
  frame,
  last,
  LOADED,
  openPage,
  result,
  setActive,
} from "../../../test/client/custom-card.tsx";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { ComponentForm } from "../components/edit/form.tsx";
import { LOADING } from "../data/load.ts";
import { PageProvider, type Page } from "../page.ts";
import { offerCsv, offerFilename } from "./offer.ts";

beforeEach(openPage);
afterEach(closePage);

it("sends the frame its data, settings, and only the inputs it may read, once it asks", async () => {
  const { drawn } = draw();
  const { element, sent, say } = await frame();
  expect(element.getAttribute("sandbox")).toBe("allow-scripts");
  expect(sent).toEqual([]);
  say({ type: "dipper:hello" });
  expect(last(sent, "dipper:theme")).toMatchObject({
    dark: false,
    vars: { "--chart-1": "#123456" },
  });
  expect(last(sent, "dipper:props")).toEqual({
    type: "dipper:props",
    seq: 1,
    data: {
      columns: result.columns,
      rows: result.current.rows,
      dates: null,
      truncated: false,
      comparison: null,
      asOf: null,
    },
    datasets: {},
    inputs: { region: null, channel: "Web" },
    defaults: { region: "East", channel: "Web" },
    loading: false,
    options: { target: 12 },
    colors: {},
  });
  expect(drawn).not.toContain(true);
  say({ type: "dipper:drawn", seq: 0, drawn: true });
  say({ type: "dipper:drawn", seq: 1, drawn: true }, window);
  expect(element.className).toContain("invisible");
  say({ type: "dipper:drawn", seq: 1, drawn: true });
  await waitFor(() => {
    expect(drawn).toContain(true);
  });
  expect(element.className).not.toContain("invisible");
});

it("changes a filter only when the card lists it, the value fits, and a person pressed", async () => {
  const { changes } = draw();
  const { element, sent, say } = await frame();
  say({ type: "dipper:hello" });
  const set = asker({ sent, say });
  element.tabIndex = 0;
  element.focus();
  expect(await set("channel", "Store")).toContain("only after the person clicks or types");
  setActive(true);
  expect(await set("region", "East")).toContain("doesn't list region under sets");
  expect(await set("channel", "Moon")).toContain("Moon isn't one of Web, Store.");
  expect(changes).toEqual([]);
  expect(await set("channel", "Store")).toBeUndefined();
  expect(changes).toEqual([["channel", "Store"]]);
  setActive(false);
  expect(await set("channel", "Web")).toContain("only after the person clicks or types");
});

async function menu(): Promise<string[]> {
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Order ring" }), {
    key: "Enter",
  });
  const opened = await screen.findByRole("menu");
  return [...opened.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
}

it("offers the rows the code worked out, and ends the menu with a quiet line", async () => {
  draw();
  const { say } = await frame();
  const offer = { name: "Ring", columns: ["share"], rows: [{ share: 0.4 }] };
  say({ type: "dipper:offer", offer: { ...offer, rows: [{ share: { nested: 1 } }] } });
  say({ type: "dipper:offer", offer });
  expect(await menu()).toContain("Export what’s shown");
  expect(screen.getByRole("menu").textContent).toEndWith("Custom component");
});

it("takes back the offered rows when the next offer can't be a file", async () => {
  draw();
  const { say } = await frame();
  const offer = { name: "Ring", columns: ["share"], rows: [{ share: 0.4 }] };
  say({ type: "dipper:offer", offer });
  say({ type: "dipper:offer", offer: { ...offer, rows: [{ share: { nested: 1 } }] } });
  expect(await menu()).not.toContain("Export what’s shown");
});

it("offers no rows while newer ones load, or once the data is refused", async () => {
  const { show } = draw();
  const { say } = await frame();
  say({
    type: "dipper:offer",
    offer: { name: "Ring", columns: ["share"], rows: [{ share: 0.4 }] },
  });
  show({ totals: LOADING });
  expect(await menu()).not.toContain("Export what’s shown");
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  show({ totals: { state: "failed", message: "No.", code: "restricted" } });
  expect(await menu()).not.toContain("Export what’s shown");
});

it("shows an error on the card, which an editor can send to Dipper", async () => {
  const { asked, drawn } = draw({ canEdit: true });
  const { element, say } = await frame();
  say({ type: "dipper:hello" });
  act(() => {
    say({ type: "dipper:error", message: "x is undefined" });
    say({ type: "dipper:error", message: "a later one" });
  });
  // It no longer runs, so it can't slow the page.
  expect(screen.queryByTitle("Order ring")).toBeNull();
  const failed = document.querySelector("[data-code-error]");
  expect(failed?.getAttribute("data-code-error")).toBe("x is undefined");
  expect(failed?.getAttribute("data-code-of")).toBe("ring");
  await waitFor(() => {
    expect(drawn).toContain(true);
  });
  fireEvent.click(screen.getByRole("button", { name: "Send to Dipper" }));
  expect(asked[0]).toContain("“Order ring” (ring) shows an error");
  expect(asked[0]).toContain("x is undefined");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(document.querySelector("[data-code-error]")).toBeNull();
  expect(await screen.findByTitle("Order ring")).not.toBe(element);
});

it("gives a viewer the error and a retry alone", async () => {
  draw();
  const { say } = await frame();
  say({ type: "dipper:error", message: "x is undefined" });
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Send to Dipper" })).toBeNull();
});

it("shows Restricted for data the person can't see, and sends the frame nothing", async () => {
  draw({ totals: { state: "failed", message: "No.", code: "restricted" } });
  const { sent, say } = await frame();
  say({ type: "dipper:hello" });
  expect(screen.getByText("Restricted")).toBeTruthy();
  expect(last(sent, "dipper:props")).toBeUndefined();
});

it("writes the offered rows as a CSV a spreadsheet can't run", () => {
  expect(offerFilename("../Ring: Q4 / é")).toBe("ring-q4-é.csv");
  expect(offerFilename("///")).toBe("shown.csv");
  expect(
    offerCsv({
      name: "Ring",
      columns: ["channel", { name: "share", title: "Share" }],
      rows: [{ channel: "=1+1", share: 0.4 }, { channel: "Web, retail" }],
    }),
  ).toBe('channel,Share\r\n\'=1+1,0.4\r\n"Web, retail",\r\n');
});

it("sets an option from the Edit menu, refuses one that doesn't fit, and puts back the default", async () => {
  const ops: AppOp[] = [];
  const page: Page = {
    app,
    inputs: {},
    api: fakeApi({
      bundleComponent: async () =>
        Promise.resolve({
          hash: "h1",
          frameUrl: "about:blank",
          options: {
            target: { type: "number", title: "Target", default: 10, max: 100 },
            shape: { type: "choice", title: "Shape", choices: ["ring", "bar"], default: "ring" },
            labels: { type: "on_off", title: "Labels", help: "Names on the ring." },
          },
        }),
    }),
    slotMap: {},
    datasets: new Map([["totals", LOADED]]),
    weekStart: "monday",
    timezone: "America/New_York",
  };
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
