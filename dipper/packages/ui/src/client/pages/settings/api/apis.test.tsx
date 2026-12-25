// The outside APIs on the AI and API keys page: what saving one sends, and that the key doesn't stay.
import type { ConnectionList } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { APIS, sampleAi } from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../../stories/sample.ts";
import type { NewConnection } from "../../../ai-api.ts";
import type { Api } from "../../../api.ts";
import { ApiSettingsSection } from "./page.tsx";

const KEY = "pk_made_up_0000";

function open(more: Partial<Api> = {}): NewConnection[] {
  const saved: NewConnection[] = [];
  const sample = sampleApi(sampleAi());
  const api = {
    ...sample,
    saveApi: async (connection: NewConnection) => {
      saved.push(connection);
      return sample.saveApi(connection);
    },
    ...more,
  };
  render(<ApiSettingsSection api={api} session={MAYA} />);
  return saved;
}

const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name }));
};
const type = async (label: string | RegExp, value: string): Promise<void> => {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
};
const choose = async (menu: string, item: string | RegExp): Promise<void> => {
  fireEvent.keyDown(await screen.findByRole("button", { name: menu }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};
const list = (change: Partial<ConnectionList>): Partial<Api> => ({
  listApis: async () => Promise.resolve({ ...APIS, ...change }),
});

it("adds an API with a name of its own and the usual header", async () => {
  const saved = open();
  await press("Add API");
  await type("Name", "Klaviyo");
  await type("Address", "https://api.klaviyo.example/v1 ");
  await type("Key", KEY);
  await type(/a POST only reads/u, "reports/search, /graphql");
  // Shown before it is saved, so people know where the key goes and what a function calls it.
  expect(screen.getByText(/only to api\.klaviyo\.example\./u)).toBeTruthy();
  expect(screen.getByText("A function calls it klaviyo-2.")).toBeTruthy();
  fireEvent.submit(screen.getByLabelText("Key"));
  expect(await screen.findByText("Klaviyo saved.")).toBeTruthy();
  expect(saved).toEqual([
    {
      connection: "klaviyo-2",
      title: "Klaviyo",
      url: "https://api.klaviyo.example/v1",
      header: "Authorization: Bearer {key}",
      reads: ["/reports/search", "/graphql"],
      changes: false,
      key: KEY,
      replace: false,
    },
  ]);
});

it("adds one that makes changes, with a key of its own, and never switches it", async () => {
  const saved = open();
  await press("Add API");
  expect(screen.getByText(/Make a read-only key/u)).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/Making changes/u));
  expect(screen.getByText(/a key in the tool that can do only this job/u)).toBeTruthy();
  await type("Name", "Google Ads");
  await type("Address", "https://ads.example/v1");
  await type("Key", KEY);
  fireEvent.submit(screen.getByLabelText("Key"));
  expect(await screen.findByText("Google Ads saved.")).toBeTruthy();
  expect(saved).toMatchObject([{ connection: "google-ads", changes: true }]);
  await choose("More for Meta Ads", "Edit or replace key…");
  expect(await screen.findByLabelText("Key")).toBeTruthy();
  expect(screen.queryByText("What the key is for")).toBeNull();
});

it("says who may use one that makes changes", async () => {
  open();
  expect(
    await screen.findByText(/Makes changes, for developers, admins and 1 named by an admin/u),
  ).toBeTruthy();
});

it("changes a saved one only with its key, and keeps the ID functions use", async () => {
  const saved = open();
  await choose("More for Klaviyo", "Edit or replace key…");
  await type("Name", "Klaviyo US");
  expect(await screen.findByLabelText("Key")).toHaveProperty("required", true);
  await type("Key", KEY);
  fireEvent.submit(screen.getByLabelText("Key"));
  expect(await screen.findByText("Klaviyo US saved.")).toBeTruthy();
  expect(saved).toMatchObject([
    { connection: "klaviyo", header: "Authorization: Klaviyo-API-Key {key}", replace: true },
  ]);
});

it("says which functions a removed key stops, and which one no longer opens", async () => {
  open();
  expect(
    await screen.findByText("a.klaviyo.com · Reads · Used by workspace.campaign_results"),
  ).toBeTruthy();
  expect(screen.getByText("No longer works. The server’s secret changed.")).toBeTruthy();
  await choose("More for Klaviyo", "Remove key…");
  expect(await screen.findByText(/The functions that use it stop working\./u)).toBeTruthy();
  await press("Remove key");
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "More for Klaviyo" })).toBeNull();
  });
});

it("offers no change to someone who can't save a key", async () => {
  open(list({ canSave: false }));
  expect(await screen.findByText(/Used by workspace\.campaign_results/u)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Add API" })).toBeNull();
  expect(screen.queryByRole("button", { name: "More for Klaviyo" })).toBeNull();
});
