// Who sees what at /settings/api (concept/settings.md#workspace): all of it for an admin, only the
// keys to other tools for a developer, and nothing for anyone else. What a page asks the server for
// counts too, so each test reads the calls it made.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";
import { sampleAi } from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../../stories/sample.ts";
import type { Api, Session } from "../../../api.ts";
import { SettingsPage } from "../settings.tsx";

afterEach(cleanup);

const KEY = "sk-made-up-0000-7777";
const DEVELOPER = sampleSession({ role: "developer" });
const AI_CARDS = ["Models", "AI providers", "Jev", "Spending limits"];

/** Opens the page and keeps the name of every call it makes. */
function open(session: Session, more: Partial<Api> = {}) {
  const calls: string[] = [];
  const api = new Proxy(sampleApi({ ...sampleAi(), ...more }), {
    get: (target, name, receiver) => {
      const call: unknown = Reflect.get(target, name, receiver);
      return typeof call === "function"
        ? (...input: unknown[]): unknown => {
            calls.push(String(name));
            return Reflect.apply(call, target, input);
          }
        : call;
    },
  });
  const { container } = render(<SettingsPage section="api" session={session} api={api} />);
  return { calls, page: container };
}

const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name }));
};
const type = async (label: string, value: string): Promise<void> => {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
};
const links = (): (string | null)[] =>
  within(screen.getByRole("navigation", { name: "Settings" }))
    .getAllByRole("link")
    .map(({ textContent }) => textContent);

it("shows an admin everything, under the page's own name", async () => {
  const { calls } = open(MAYA);
  await screen.findByRole("button", { name: "Replace key for Shopify" });
  for (const card of [...AI_CARDS, "Keys to your tools"]) {
    expect(await screen.findByRole("region", { name: card })).toBeTruthy();
  }
  expect(screen.getByRole("heading", { name: "AI and API keys" })).toBeTruthy();
  expect(links()).toContain("AI and API keys");
  expect(links()).not.toContain("Keys to your tools");
  expect(calls).toContain("getAiSettings");
});

it("shows an admin who is a developer the same page", async () => {
  open({ ...MAYA, role: "developer" });
  expect(await screen.findByRole("heading", { name: "AI and API keys" })).toBeTruthy();
  expect(links()).not.toContain("Keys to your tools");
});

it("shows a developer only the keys to other tools, and asks for nothing else", async () => {
  const { calls } = open(DEVELOPER);
  expect(await screen.findByRole("button", { name: "Replace key for Shopify" })).toBeTruthy();
  expect(await screen.findByRole("button", { name: /^More for .*\(reading\)$/u })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Keys to your tools" })).toBeTruthy();
  expect(links()).toContain("Keys to your tools");
  expect(links()).not.toContain("AI and API keys");
  for (const card of AI_CARDS) {
    expect(screen.queryByRole("region", { name: card })).toBeNull();
  }
  expect([...new Set(calls)].toSorted()).toEqual(["calendar", "listConnections", "listSourceKeys"]);
});

it("takes a developer from a new key to its first load, without an admin's data", async () => {
  const { calls, page } = open(DEVELOPER);
  await press("Add key for Klaviyo");
  await type("Shop", "acme");
  await type("Admin API access token", KEY);
  expect(page.innerHTML).not.toContain(KEY);
  await press("Save key");
  expect(await screen.findByText("What should Dipper load from Klaviyo?")).toBeTruthy();
  await press("Turn on and load");
  await waitFor(() => {
    expect(calls).toContain("turnOnSource");
  });
  expect(page.innerHTML).not.toContain(KEY);
  for (const call of ["getAiSettings", "getChatSharing", "listAiModels", "usageStatus"]) {
    expect(calls).not.toContain(call);
  }
});

it("lets a developer write the instructions for every app, read only once asked for", async () => {
  const saved: (string | null)[] = [];
  const { calls } = open(DEVELOPER, {
    getWorkspaceInstructions: async () => Promise.resolve({ text: undefined }),
    setWorkspaceInstructions: async (text) => {
      saved.push(text);
      return Promise.resolve();
    },
  });
  await screen.findByRole("button", { name: "Edit instructions…" });
  expect(calls).not.toContain("getWorkspaceInstructions");
  await press("Edit instructions…");
  const box = await screen.findByLabelText("Instructions");
  await waitFor(() => {
    expect(box.hasAttribute("disabled")).toBe(false);
  });
  await type("Instructions", "Use the brand’s colors.");
  await press("Save");
  await waitFor(() => {
    expect(saved).toEqual(["Use the brand’s colors."]);
  });
});

it("offers a developer a key for each use", async () => {
  open(DEVELOPER);
  await screen.findByRole("button", { name: "Replace key for Shopify" });
  await press("Add key");
  for (const use of [/^Loading data/u, /^Reading/u, /^Making changes/u]) {
    expect(await screen.findByRole("button", { name: use })).toBeTruthy();
  }
});

it("says once that a developer can't enter keys where nobody signs in", async () => {
  open({ ...DEVELOPER, signedIn: false, picked: true });
  expect(await screen.findAllByText(/^Keys can’t be entered here/u)).toHaveLength(1);
  await screen.findByRole("button", { name: "More for Shopify" });
  expect(screen.queryByRole("button", { name: "Replace key for Shopify" })).toBeNull();
});

it("isn't there for an editor or a viewer, and asks for nothing", async () => {
  for (const role of ["editor", "viewer"] as const) {
    const { calls } = open(sampleSession({ role }));
    await act(async () => Promise.resolve());
    expect(screen.getByRole("heading", { name: "This page isn’t available" })).toBeTruthy();
    expect(links()).not.toContain("AI and API keys");
    expect(links()).not.toContain("Keys to your tools");
    expect(calls).toEqual([]);
    cleanup();
  }
});
