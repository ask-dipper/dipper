// A filter whose dimension has more values than its list holds.
import type { App, Input, OptionsResult } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { CHANNEL } from "../../../stories/sample.ts";
import { storyTheme } from "../../../stories/theme.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { Api } from "../api.ts";
import { AppView } from "../app-view/app-view.tsx";
import { PageProvider } from "../page.ts";
import { ApiError } from "../response.ts";
import { InputControl } from "./input-bar.tsx";

const SKU = {
  type: "select" as const,
  label: "SKU",
  options: { dimension: CHANNEL.name },
};
const APP: App = {
  id: "stock",
  title: "Stock",
  inputs: { sku: SKU },
  layout: [],
};

function open(first: OptionsResult | Promise<OptionsResult>) {
  const options = vi.fn<Api["options"]>(async (_app, _input, { search } = {}) =>
    Promise.resolve(search === undefined ? first : { options: [`Linen ${search}`] }),
  );
  render(
    <AppView
      app={APP}
      theme={storyTheme({})}
      weekStart="monday"
      timezone="America/New_York"
      onInputsChange={() => undefined}
      api={fakeApi({ options })}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /SKU/ }));
  return options;
}

const search = async (text: string) => {
  fireEvent.change(await screen.findByRole("searchbox", { name: "Search values" }), {
    target: { value: text },
  });
};

it("says when values are missing, and searches all of them", async () => {
  const options = open({ options: ["Cotton", "Denim"], truncated: true });
  expect(
    await screen.findByText("Showing the first 2 values. Search to find others."),
  ).toBeDefined();

  await search("throw");
  expect(await screen.findByText("Linen throw")).toBeDefined();
  expect(options).toHaveBeenLastCalledWith("stock", "sku", { search: "throw" });
});

it("doesn't say a list is empty before it has loaded", async () => {
  const { promise, resolve } = Promise.withResolvers<OptionsResult>();
  open(promise);
  expect(await screen.findByText("Loading…")).toBeDefined();
  expect(screen.queryByText("No matching values")).toBeNull();
  resolve({ options: [] });
  expect(await screen.findByText("No matching values")).toBeDefined();
});

it.each<[string, Input]>([
  ["one value", SKU],
  ["several values", { type: "select", label: "SKU", options: SKU.options, multiple: true }],
])("says why a hub's filter for %s has no list", async (_takes, input) => {
  const options = async () => Promise.reject(new ApiError("Cube didn't answer."));
  render(
    <PageProvider
      value={{
        app: APP,
        inputs: {},
        api: fakeApi({ options }),
        slotMap: {},
        datasets: new Map(),
        weekStart: "monday",
        timezone: "America/New_York",
      }}
    >
      <InputControl name="sku" input={input} value={null} onChange={vi.fn()} />
    </PageProvider>,
  );
  await screen.findByRole("button", { name: "SKU, All" });
  // The filter's own read is a second try at the list.
  fireEvent.click(await screen.findByRole("button", { name: "SKU, All" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Cube didn't answer.");
  expect(screen.queryByText("No matching values")).toBeNull();
});
