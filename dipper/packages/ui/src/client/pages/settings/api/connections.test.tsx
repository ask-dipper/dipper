// The keys functions use on the AI and API keys page: what saving one sends, and that the key doesn't
// stay.
import type { ConnectionList } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import { CONNECTIONS, sampleAi, SOURCE_KEYS } from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../../stories/sample.ts";
import { failing } from "../../../../../test/client/fake-api.ts";
import type { NewConnection } from "../../../ai-api.ts";
import type { Api } from "../../../api.ts";
import { ApiSettingsSection } from "./page.tsx";

const KEY = "pk_made_up_0000";

function open(more: Partial<Api> = {}): NewConnection[] {
  const saved: NewConnection[] = [];
  const sample = sampleApi(sampleAi());
  const api = {
    ...sample,
    saveConnection: async (connection: NewConnection) => {
      saved.push(connection);
      return sample.saveConnection(connection);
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
/** Adds a key, and says what it is for. */
const add = async (use: RegExp): Promise<void> => {
  await press("Add key");
  await press(use);
};
const choose = async (menu: string, item: string | RegExp): Promise<void> => {
  fireEvent.keyDown(await screen.findByRole("button", { name: menu }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};
const list = (change: Partial<ConnectionList>): Partial<Api> => ({
  listConnections: async () => Promise.resolve({ ...CONNECTIONS, ...change }),
});

it("adds an API with a name of its own and the usual header", async () => {
  const saved = open();
  await add(/^Reading/u);
  expect(await screen.findByText(/Make a read-only key/u)).toBeTruthy();
  await type("Name", "Klaviyo");
  await type("Address", "https://api.klaviyo.example/v1 ");
  await type("Key", KEY);
  await type(/a POST only reads/u, "reports/search, /graphql");
  await type(/^Other headers/u, "revision: 2026-10-15\n\nX-Region: eu:1 ");
  // Shown before it is saved, so people know where the key goes and what a function calls it.
  expect(screen.getByText(/only to api\.klaviyo\.example\./u)).toBeTruthy();
  expect(screen.getByText("Dipper calls it klaviyo-2.")).toBeTruthy();
  fireEvent.submit(screen.getByLabelText("Key"));
  expect(await screen.findByText("Klaviyo saved.")).toBeTruthy();
  expect(saved).toEqual([
    {
      connection: "klaviyo-2",
      title: "Klaviyo",
      url: "https://api.klaviyo.example/v1",
      header: "Authorization: Bearer {key}",
      headers: { revision: "2026-10-15", "X-Region": "eu:1" },
      reads: ["/reports/search", "/graphql"],
      changes: false,
      key: KEY,
      replace: false,
    },
  ]);
});

it("adds one that makes changes, with a key of its own, and never switches it", async () => {
  const saved = open();
  await add(/^Making changes/u);
  expect(await screen.findByRole("dialog", { name: "Add a key for making changes" })).toBeTruthy();
  expect(screen.getByText(/a key in the tool that can do only this job/u)).toBeTruthy();
  await type("Name", "Google Ads");
  await type("Address", "https://ads.example/v1");
  await type("Key", KEY);
  fireEvent.submit(screen.getByLabelText("Key"));
  expect(await screen.findByText("Google Ads saved.")).toBeTruthy();
  expect(saved).toMatchObject([{ connection: "google-ads", changes: true }]);
  await choose("More for Meta Ads (changes)", "Edit or replace key…");
  expect(await screen.findByLabelText("Key")).toBeTruthy();
  expect(screen.getByText(/a key in the tool that can do only this job/u)).toBeTruthy();
});

it("says who may use one that makes changes", async () => {
  open();
  expect(await screen.findByText(/For developers, admins and 1 named by an admin/u)).toBeTruthy();
});

it("changes a saved one only with its key, and keeps the ID functions use", async () => {
  const saved = open();
  await choose("More for Klaviyo (reading)", "Edit or replace key…");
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
    await screen.findByText("a.klaviyo.com · Used by workspace.campaign_results"),
  ).toBeTruthy();
  expect(screen.getByText("No longer works. The server’s secret changed.")).toBeTruthy();
  await choose("More for Klaviyo (reading)", "Remove key…");
  expect(await screen.findByText(/The functions that use it stop working\./u)).toBeTruthy();
  await press("Remove key");
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "More for Klaviyo (reading)" })).toBeNull();
  });
});

it("offers no change to someone who can't save a key for functions", async () => {
  open(list({ canSave: false }));
  expect(await screen.findByText(/Used by workspace\.campaign_results/u)).toBeTruthy();
  await press("Add key");
  expect(
    await screen.findByRole("button", { name: /^Loading data.*Keeps your copy/u }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Reading/u })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Making changes/u })).toBeNull();
  expect(screen.queryByRole("button", { name: "More for Klaviyo (reading)" })).toBeNull();
});

it("lists every tool's key once, each with what it is for", async () => {
  open();
  const keys = within(await screen.findByRole("region", { name: "Keys to your tools" }));
  await keys.findByText(/Used by workspace\.campaign_results/u);
  await keys.findByText("Shopify");
  const rows = keys.getAllByRole("listitem").map(({ textContent }) => textContent);
  const klaviyo = rows.filter((text) => text.startsWith("Klaviyo"));
  expect(klaviyo).toHaveLength(2);
  expect(klaviyo[0]).toContain("Loads data");
  expect(klaviyo[1]).toContain("Reads");
  expect(rows.find((text) => text.startsWith("Meta Ads"))).toContain("Makes changes");
});

it("still lists functions' keys, and adds one, while the sources can't be read", async () => {
  open({ listSourceKeys: failing("Dipper Connectors isn’t answering.") });
  expect(await screen.findByText("Dipper Connectors isn’t answering.")).toBeTruthy();
  expect(await screen.findByText(/Used by workspace\.campaign_results/u)).toBeTruthy();
  await press("Add key");
  expect(await screen.findByRole("button", { name: /^Reading/u })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Loading data/u })).toBeNull();
});

it("finds a key by its name or address across what keys are for", async () => {
  const connections = [1, 2].flatMap((round) =>
    SOURCE_KEYS.connections.map((each) => ({
      ...each,
      label: `${each.label} ${String(round)}`,
      file: `${String(round)}_${each.file}`,
    })),
  );
  open({ listSourceKeys: async () => Promise.resolve({ ...SOURCE_KEYS, connections }) });
  const field = await screen.findByLabelText("Find a key");
  const names = (): number =>
    within(screen.getByRole("region", { name: "Keys to your tools" })).queryAllByRole("listitem")
      .length;
  fireEvent.change(field, { target: { value: "klaviyo" } });
  expect(names()).toBe(3);
  fireEvent.change(field, { target: { value: "nothing like it" } });
  expect(names()).toBe(0);
  expect(screen.getByText("No key by that name.")).toBeTruthy();
});
