import type { AiModelsInput, AiSettings, UsageLimitsInput } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import {
  AI_NEW,
  AI_SETTINGS,
  ANTHROPIC,
  FIREWORKS,
  sampleAi,
  SOURCE_KEYS,
  USAGE,
} from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../../stories/sample.ts";
import type { Api } from "../../../api.ts";
import { ApiSettingsSection } from "./page.tsx";

const KEY = "sk-made-up-0000-7777";

function open(settings: AiSettings = AI_SETTINGS, more: Partial<Api> = {}): HTMLElement {
  const api = sampleApi({ ...sampleAi(settings), ...more });
  return render(<ApiSettingsSection api={api} session={MAYA} />).container;
}

const button = async (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole("button", { name });
const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await button(name));
};
const type = async (label: string, value: string): Promise<HTMLElement> => {
  const field = await screen.findByLabelText(label);
  fireEvent.change(field, { target: { value } });
  return field;
};
/** Opens a menu and picks one of its items. */
const choose = async (menu: string, item: string | RegExp): Promise<void> => {
  fireEvent.keyDown(await button(menu), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};
const card = async (name: string) => within(await screen.findByRole("region", { name }));

it("leads a new workspace from a key to a chat that answers", async () => {
  const changes: AiModelsInput[] = [];
  const first = sampleAi(AI_NEW);
  open(AI_NEW, {
    ...first,
    setAiModels: async (change) => {
      changes.push(change);
      return first.setAiModels?.(change) ?? Promise.reject(new Error("No sample."));
    },
  });
  expect(await screen.findByText(/^Chat isn’t set up yet\. Add Anthropic’s key/u)).toBeTruthy();
  await press("Add Anthropic key");
  await type("Anthropic key", KEY);
  await press("Save key");
  expect(
    await screen.findByText(/^Chat isn’t set up yet\. Turn it on with Claude Large/u),
  ).toBeTruthy();
  await press("Turn on chat");
  await waitFor(() => {
    expect(screen.queryByText(/^Chat isn’t set up/u)).toBeNull();
  });
  expect(changes).toEqual([{ regular: { model: AI_NEW.regular.model } }]);
});

it("keeps a key out of the page, names where it goes, and puts the focus back", async () => {
  const page = open();
  await press("Replace key for Anthropic");
  const field = await type("Anthropic key", KEY);
  expect(field.getAttribute("type")).toBe("password");
  expect(page.innerHTML).not.toContain(KEY);
  expect(screen.getByText(/^It goes only to api\.anthropic\.com\./u)).toBeTruthy();
  await press("Save key");
  await waitFor(() => {
    expect(screen.queryByLabelText("Anthropic key")).toBeNull();
  });
  expect(screen.getByText(/ends in 7777$/u)).toBeTruthy();
  expect(document.activeElement).toBe(await button("Replace key for Anthropic"));
});

it("says beside the field that a key was refused, and keeps the form open", async () => {
  open();
  await press("Replace key for Anthropic");
  const field = await type("Anthropic key", "wrong");
  await press("Save key");
  expect(await screen.findByText(/^Anthropic refused this key\./u)).toBeTruthy();
  await waitFor(() => {
    expect(document.activeElement).toBe(field);
  });
});

it("says when a key was saved without being checked", async () => {
  open();
  await press("Replace key for Acme gateway");
  await type("Acme gateway key", KEY);
  await press("Save key");
  expect(await screen.findByText(/^Saved, but Dipper couldn’t check it\./u)).toBeTruthy();
});

it("chooses a listed model at once", async () => {
  open();
  await press("Regular model: Claude Large");
  fireEvent.click(await screen.findByRole("option", { name: /^Claude Medium/u }));
  expect(await button("Regular model: Claude Medium")).toBeTruthy();
});

it("asks what an unknown model costs before it is chosen", async () => {
  const changes: AiModelsInput[] = [];
  open(AI_SETTINGS, {
    setAiModels: async (change) => {
      changes.push(change);
      return Promise.resolve(AI_SETTINGS);
    },
  });
  await press(/^Regular model:/u);
  fireEvent.click(await screen.findByRole("option", { name: /acme-large/u }));
  await press("Use this model");
  expect(changes).toEqual([]);
  const [input, output] = screen.getAllByPlaceholderText("0.00");
  if (input === undefined || output === undefined) {
    throw new Error("Expected a field for each price.");
  }
  fireEvent.change(input, { target: { value: "2" } });
  fireEvent.change(output, { target: { value: "8.50" } });
  await press("Use this model");
  await waitFor(() => {
    expect(changes).toEqual([
      {
        regular: {
          model: "acme-gateway/acme-large",
          details: {
            name: "acme-large",
            price: { input: 2, output: 8.5 },
            images: false,
            reasoning: false,
          },
        },
      },
    ]);
  });
});

it("opens a provider's key form from the list of models", async () => {
  open({ ...AI_SETTINGS, providers: [ANTHROPIC, { ...FIREWORKS, key: { source: "none" } }] });
  await press(/^Regular model:/u);
  fireEvent.click(await screen.findByRole("option", { name: /Fireworks.*Add key/u }));
  const field = await screen.findByLabelText("Fireworks key");
  await waitFor(() => {
    expect(document.activeElement).toBe(field);
  });
});

it("leads from routing to Jev's key, and turns routing on once it has one", async () => {
  open();
  await press("Add the TypeSafe key");
  await type("TypeSafe key", KEY);
  await press("Save key");
  const routing = await screen.findByRole("switch", {
    name: "Send simple questions to the fast model",
  });
  await waitFor(() => {
    expect(screen.queryByText(/^It needs a TypeSafe key/u)).toBeNull();
  });
  fireEvent.click(routing);
  await waitFor(() => {
    expect(routing.getAttribute("aria-checked")).toBe("true");
  });
});

it("says how long a tried model took and what it cost", async () => {
  open();
  await press("Try Claude Large");
  expect(await screen.findByText("Answered in 1.2 seconds for $0.00042")).toBeTruthy();
});

it("adds another provider, then asks for its key", async () => {
  open();
  await choose("Add provider", /^Another provider/u);
  const add = within(await screen.findByRole("dialog")).getByRole("button", {
    name: "Add provider",
  });
  await type("Name", "Office computer");
  await type("Base URL", "models.acme.com");
  expect(add.hasAttribute("disabled")).toBe(true);
  await type("Base URL", "https://models.acme.com/v1");
  fireEvent.click(add);
  expect(await screen.findByLabelText("Office computer key")).toBeTruthy();
});

it("says before saving that a new address needs its key", async () => {
  open();
  await choose("More for Anthropic", /^Change address/u);
  await type("Base URL", "https://eu.anthropic.example.com");
  expect(screen.getByText(/^Changing the address deletes the saved key/u)).toBeTruthy();
});

it("won't remove a provider while a model of its is chosen", async () => {
  open();
  fireEvent.keyDown(await button("More for Anthropic"), { key: "Enter" });
  const remove = screen.queryByRole("menuitem", { name: /^Remove provider/u });
  expect(remove === null || remove.getAttribute("aria-disabled") === "true").toBe(true);
});

it("offers no key form where a key can't be kept, and says why once", async () => {
  open({ ...AI_NEW, canSaveKeys: false });
  expect(await screen.findAllByText(/^Keys can’t be entered here/u)).toHaveLength(1);
  const providers = await card("AI providers");
  expect(providers.queryByRole("button", { name: /^Add key/u })).toBeNull();
});

it("saves a limit, takes blank as none, and warns before one that stops Dipper", async () => {
  const saved: UsageLimitsInput[] = [];
  open(AI_SETTINGS, {
    setUsageLimits: async (change) => {
      saved.push(change);
      return Promise.resolve({ ...USAGE, ceilingUsd: null, host: null });
    },
  });
  const label = "Workspace limit, dollars a month";
  await type(label, "60");
  expect(screen.getByText("$62.50 is already spent, so this stops Dipper now.")).toBeTruthy();
  const save = async (): Promise<void> => {
    fireEvent.submit((await screen.findByLabelText(label)).closest("form") ?? document.body);
  };
  await type(label, "lots");
  await save();
  expect(await screen.findByText(/^Enter an amount in dollars/u)).toBeTruthy();
  await type(label, "");
  await save();
  expect(await screen.findByText(/^Dipper keeps answering/u)).toBeTruthy();
  expect(saved).toEqual([{ workspaceUsd: null }]);
});

it("puts a limit back on Escape", async () => {
  open();
  const field = await type("Each person limit, dollars a month", "35");
  fireEvent.keyDown(field, { key: "Escape" });
  expect(field).toHaveProperty("value", "20");
});

it("saves a connection's key with its own fields, and says who turns it on", async () => {
  const page = open();
  await press("Add key for Klaviyo");
  await type("Shop", "acme");
  await type("Admin API access token", KEY);
  expect(page.innerHTML).not.toContain(KEY);
  await press("Save key");
  expect(await screen.findByText("Next, a developer turns Klaviyo on.")).toBeTruthy();
  expect(await button("Replace key for Klaviyo")).toBeTruthy();
});

it("asks a developer what to load as soon as the key is saved", async () => {
  const api = sampleApi(sampleAi());
  render(<ApiSettingsSection api={api} session={{ ...MAYA, role: "developer" }} />);
  await press("Add key for Klaviyo");
  await type("Shop", "acme");
  await type("Admin API access token", KEY);
  await press("Save key");
  expect(await screen.findByText("What should Dipper load from Klaviyo?")).toBeTruthy();
  await press("Not now");
  expect(await button("Turn on for Klaviyo")).toBeTruthy();
});

it("removes a connection's key only once its source is off", async () => {
  open();
  fireEvent.keyDown(await button("More for Shopify"), { key: "Enter" });
  const shopify = await screen.findByRole("menuitem", { name: /Turn the source off first/u });
  expect(shopify.getAttribute("aria-disabled")).toBe("true");
  fireEvent.keyDown(shopify, { key: "Escape" });
  await choose("More for BigQuery Vendor", "Remove key…");
  await press("Remove key");
  expect(await button("Add key for BigQuery Vendor")).toBeTruthy();
});

it("says when data sources aren't set up", async () => {
  open(
    AI_SETTINGS,
    sampleAi(AI_SETTINGS, USAGE, { ...SOURCE_KEYS, set_up: false, connections: [] }),
  );
  const data = await card("Keys to your tools");
  expect(
    await data.findByText(/ask whoever hosts this workspace to set up Dipper Connectors/iu),
  ).toBeTruthy();
});
