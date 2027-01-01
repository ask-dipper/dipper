// Who sees what at /settings/api (concept/settings.md#workspace): all of it for an admin, only the
// keys to other tools for a developer, and nothing for anyone else. What a page asks the server for
// counts too, so each test reads the calls it made.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";
import { sampleAi } from "../../../../../stories/sample-ai.ts";
import { sampleApi, sampleSession } from "../../../../../stories/sample.ts";
import type { Api, Session } from "../../../api.ts";
import { SettingsPage } from "../settings.tsx";

afterEach(cleanup);

const KEY = "sk-made-up-0000-7777";
const DEVELOPER = sampleSession({ role: "developer" });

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
  for (const call of ["getAiSettings", "listAiModels", "usageStatus"]) {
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

it("says once that a developer can't enter keys where nobody signs in", async () => {
  open({ ...DEVELOPER, signedIn: false, picked: true });
  expect(await screen.findAllByText(/^Keys can’t be entered here/u)).toHaveLength(1);
  await screen.findByRole("button", { name: "More for Shopify" });
  expect(screen.queryByRole("button", { name: "Replace key for Shopify" })).toBeNull();
});
