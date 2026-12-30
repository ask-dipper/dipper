// A filter whose dimension has more values than its list holds.
import type { App, OptionsResult } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { CHANNEL } from "../../../stories/sample.ts";
import { storyTheme } from "../../../stories/theme.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { Api } from "../api.ts";
import { AppView } from "../app-view/app-view.tsx";

const APP: App = {
  id: "stock",
  title: "Stock",
  inputs: { sku: { type: "select", label: "SKU", options: { dimension: CHANNEL.name } } },
  layout: [],
};

function open(first: OptionsResult) {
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
      api={fakeApi({ options, listEvents: async () => Promise.resolve([]) })}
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

it("searches a whole list where it is", async () => {
  const options = open({ options: ["Cotton", "Denim"] });
  expect(await screen.findByText("Cotton")).toBeDefined();
  expect(screen.queryByText(/Showing the first/)).toBeNull();

  await search("den");
  expect(screen.queryByText("Cotton")).toBeNull();
  expect(screen.getByText("Denim")).toBeDefined();
  expect(options.mock.calls.every(([, , asked]) => asked?.search === undefined)).toBe(true);
});
