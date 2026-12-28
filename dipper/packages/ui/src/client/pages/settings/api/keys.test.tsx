// The keys on the AI and API keys page: what a form does once its person has moved on, where the
// focus goes when a row or its menu goes, and what each form refuses.
import type { AiSettings, SourceKeyList } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import {
  AI_NEW,
  AI_SETTINGS,
  ANTHROPIC,
  CONNECTIONS,
  FIREWORKS,
  GATEWAY,
  sampleAi,
  SOURCE_KEYS,
  USAGE,
  USAGE_HOST_USED,
} from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../../stories/sample.ts";
import { failing, never } from "../../../../../test/client/fake-api.ts";
import { ApiError, type Api, type Session } from "../../../api.ts";
import { PageChatProvider, type PageChat } from "../../../page-chat.ts";
import { ApiSettingsSection } from "./page.tsx";

const KEY = "sk-made-up-0000-7777";

function open(settings: AiSettings = AI_SETTINGS, more: Partial<Api> = {}): void {
  const api = sampleApi({ ...sampleAi(settings), ...more });
  render(<ApiSettingsSection api={api} session={MAYA} />);
}

/** Opens the connectors to pick from beside a chat, and keeps what the chat is asked. */
async function connectorsFor(role: Session["role"]): Promise<string[]> {
  const asked: string[] = [];
  const chat: PageChat = {
    conversations: undefined,
    ask: ({ text }) => {
      asked.push(text);
    },
    open: () => undefined,
  };
  render(
    <PageChatProvider value={chat}>
      <ApiSettingsSection api={sampleApi(sampleAi(AI_SETTINGS))} session={{ ...MAYA, role }} />
    </PageChatProvider>,
  );
  await press("Add key");
  await press(/^Loading data/u);
  await screen.findByText("Ready-made connectors");
  return asked;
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
const choose = async (menu: string, item: string | RegExp): Promise<void> => {
  fireEvent.keyDown(await button(menu), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};
const focused = async (name: string | RegExp): Promise<void> => {
  await waitFor(async () => {
    expect(document.activeElement).toBe(await button(name));
  });
};

/** A command that answers only when told to. */
function held(): { readonly wait: Promise<null>; readonly release: () => void } {
  const { promise, resolve } = Promise.withResolvers<null>();
  return {
    wait: promise,
    release: () => {
      resolve(null);
    },
  };
}

const refused = async (): Promise<never> =>
  Promise.reject(new ApiError("Anthropic refused this key.", { code: "invalid_input" }));

it("leaves another form open when a key saves late", async () => {
  const { wait, release } = held();
  const sample = sampleApi(sampleAi());
  open(AI_SETTINGS, {
    ...sample,
    setAiKey: async (input) => wait.then(async () => sample.setAiKey(input)),
  });
  await press("Replace key for Anthropic");
  await type("Anthropic key", KEY);
  await press("Save key");
  await press("Replace key for Shopify");
  const shop = await type("Shop", "acme");
  release();
  expect(await screen.findByText("Anthropic accepted the key.")).toBeTruthy();
  expect(shop.isConnected).toBe(true);
  expect(shop).toHaveProperty("value", "acme");
});

it("says that a key was refused after its form has gone", async () => {
  const { wait, release } = held();
  open(AI_SETTINGS, { setAiKey: async () => wait.then(refused) });
  await press("Replace key for Anthropic");
  await type("Anthropic key", KEY);
  await press("Save key");
  await press("Replace key for Shopify");
  release();
  expect(
    await screen.findByText("The Anthropic key wasn’t saved. Anthropic refused this key."),
  ).toBeTruthy();
});

it("says that a connection's key wasn't saved after its form has gone", async () => {
  const { wait, release } = held();
  open(AI_SETTINGS, {
    setSourceKey: async () => wait.then(failing("Dipper Connectors isn’t answering.")),
  });
  await press("Replace key for Shopify");
  await type("Shop", "acme");
  await type("Admin API access token", KEY);
  await press("Save key");
  await press("Replace key for Anthropic");
  release();
  expect(
    await screen.findByText("The Shopify key wasn’t saved. Dipper Connectors isn’t answering."),
  ).toBeTruthy();
  expect(screen.getByLabelText("Anthropic key")).toBeTruthy();
});

it("leads from the first key to turning chat on", async () => {
  open(AI_NEW);
  await press("Add Anthropic key");
  await type("Anthropic key", KEY);
  await press("Save key");
  expect(await screen.findByText("Anthropic accepted the key. Next, turn on chat.")).toBeTruthy();
  await focused("Turn on chat");
});

it("shows a saved key when the settings can't be read again", async () => {
  const sample = sampleApi(sampleAi());
  let saved = false;
  open(AI_SETTINGS, {
    getAiSettings: async () =>
      saved ? Promise.reject(new Error("Offline.")) : sample.getAiSettings(),
    setAiKey: async (input) => {
      const reply = await sample.setAiKey(input);
      saved = true;
      return reply;
    },
  });
  await press("Add key for TypeSafe");
  const link = await screen.findByRole("link", { name: /Get a key/u });
  expect(link.getAttribute("href")).toBe("https://console.typesafe.ai/keys");
  await type("TypeSafe key", KEY);
  await press("Save key");
  expect(await screen.findByText("TypeSafe accepted the key.")).toBeTruthy();
  expect(await button("Replace key for TypeSafe")).toBeTruthy();
});

it("names a refused key's problem on its field", async () => {
  open(AI_SETTINGS, { setAiKey: refused });
  await press("Replace key for Anthropic");
  const field = await type("Anthropic key", KEY);
  const about = (): string =>
    document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
  expect(about()).toMatch(/^It goes only to api\.anthropic\.com\./u);
  expect(field.getAttribute("aria-invalid")).not.toBe("true");
  await press("Save key");
  await screen.findByText("Anthropic refused this key.");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(about()).toContain("Anthropic refused this key.");
});

it("puts the focus on Add key once a removed key's menu goes", async () => {
  open({ ...AI_SETTINGS, typesafe: { source: "saved" } });
  await choose("More for TypeSafe", "Remove key…");
  await press("Remove key");
  await focused("Add key for TypeSafe");
  expect(screen.queryByRole("button", { name: "More for TypeSafe" })).toBeNull();
});

it("puts the focus on Add provider once a provider goes", async () => {
  open();
  await choose("More for Acme gateway", "Remove provider…");
  await press("Remove provider");
  await focused("Add provider");
  expect(screen.queryByText("Acme gateway")).toBeNull();
});

it("puts the focus on Add provider when a new provider's key form is left", async () => {
  open();
  await choose("Add provider", /^Groq/u);
  fireEvent.keyDown(await screen.findByLabelText("Groq key"), { key: "Escape" });
  await focused("Add provider");
  expect(screen.queryByText("Groq")).toBeNull();
});

it("says what a key's removal does, by whose key is left and what is left on it", async () => {
  const asks = async (settings: typeof AI_SETTINGS, used = false): Promise<string> => {
    const usage = used ? USAGE_HOST_USED : USAGE;
    open(settings, { usageStatus: async () => Promise.resolve(usage) });
    await screen.findByLabelText("Workspace limit, dollars a month");
    await choose("More for Anthropic", "Remove key…");
    const { textContent } = await screen.findByRole("dialog");
    cleanup();
    return textContent;
  };
  const back = "Dipper goes back to your host’s key";
  expect(await asks(AI_SETTINGS)).toContain(`${back}. This can’t`);
  const usedUp = `${back}, which is used up for this month, so Dipper`;
  expect(await asks(AI_SETTINGS, true)).toContain(`${usedUp} stops answering until next month.`);
  const spare = { ...AI_SETTINGS, providers: [{ ...ANTHROPIC, uses: [] }, FIREWORKS] };
  expect(await asks(spare, true)).toContain(`${usedUp} can’t use Anthropic’s models until next`);
});

it("won't remove the only key a provider in use has, with no host's behind it", async () => {
  const key = { source: "saved" } as const;
  open({ ...AI_SETTINGS, providers: [{ ...ANTHROPIC, key }, FIREWORKS] });
  fireEvent.keyDown(await button("More for Anthropic"), { key: "Enter" });
  const item = await screen.findByRole("menuitem", { name: /^Remove key/u });
  expect(item.getAttribute("aria-disabled")).toBe("true");
  expect(item.textContent).toContain("Choose another regular model first");
});

it("says before Jev's key is removed what is left", async () => {
  open({ ...AI_SETTINGS, typesafe: { source: "saved" } });
  await choose("More for TypeSafe", "Remove key…");
  const { textContent } = await screen.findByRole("dialog");
  expect(textContent).toContain("Every question goes to the regular model");
  expect(textContent).not.toContain("host");
});

it("won't remove the only key a custom provider in use can have", async () => {
  const of = async (more: Partial<typeof GATEWAY>): Promise<HTMLElement> => {
    const providers = [ANTHROPIC, FIREWORKS, { ...GATEWAY, ...more }];
    open({ ...AI_SETTINGS, providers });
    fireEvent.keyDown(await button("More for Acme gateway"), { key: "Enter" });
    return screen.findByRole("menuitem", { name: /^Remove key/u });
  };
  const used = await of({ uses: ["fallback", "primary"] });
  expect(used.getAttribute("aria-disabled")).toBe("true");
  expect(used.textContent).toContain("Choose another regular model first");
  cleanup();
  // Dipper removes the key of a backup model, and one it can no longer read.
  expect((await of({ uses: ["fallback"] })).getAttribute("aria-disabled")).not.toBe("true");
  cleanup();
  const unreadable = await of({ uses: ["primary"], key: { source: "unreadable" } });
  expect(unreadable.getAttribute("aria-disabled")).not.toBe("true");
});

it("names a host's key only for a provider that can have one", async () => {
  open({ ...AI_SETTINGS, providers: [{ ...ANTHROPIC, uses: [] }, FIREWORKS, GATEWAY] });
  const asks = async (name: string): Promise<string> => {
    await choose(`More for ${name}`, "Remove key…");
    const dialog = await screen.findByRole("dialog");
    const { textContent } = dialog;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    return textContent;
  };
  expect(await asks("Acme gateway")).not.toContain("host");
  expect(await asks("Anthropic")).toContain("goes back to your host’s key.");
});

it("puts the focus back in a connection's form once its key is refused", async () => {
  const { wait, release } = held();
  open(AI_SETTINGS, { setSourceKey: async () => wait.then(failing("Klaviyo refused this key.")) });
  await press("Add key for Klaviyo");
  const first = await type("Shop", "acme");
  await type("Admin API access token", "wrong");
  await press("Save key");
  // A browser takes the focus from a field that is turned off.
  first.blur();
  release();
  await screen.findByText("Klaviyo refused this key.");
  await waitFor(() => {
    expect(document.activeElement).toBe(first);
  });
});

it("leaves the focus where its person went while a connection's key was refused", async () => {
  const { wait, release } = held();
  open(AI_SETTINGS, { setSourceKey: async () => wait.then(failing("Klaviyo refused this key.")) });
  await press("Add key for Klaviyo");
  await type("Shop", "acme");
  await type("Admin API access token", "wrong");
  await press("Save key");
  const limit = await screen.findByLabelText("Workspace limit, dollars a month");
  limit.focus();
  release();
  await screen.findByText("Klaviyo refused this key.");
  expect(document.activeElement).toBe(limit);
});

it("puts the focus on what stays once a connection's row goes with its key", async () => {
  let readsOnly = false;
  const of = async (others: SourceKeyList["others"]): Promise<void> => {
    let connections = SOURCE_KEYS.connections;
    open(AI_SETTINGS, {
      listConnections: async () => Promise.resolve({ ...CONNECTIONS, canSave: !readsOnly }),
      listSourceKeys: async () => Promise.resolve({ ...SOURCE_KEYS, connections, others }),
      removeSourceKey: async () => {
        connections = connections.filter(({ label }) => label !== "BigQuery Vendor");
        return Promise.resolve();
      },
    });
    await choose("More for BigQuery Vendor", "Remove key…");
    await press("Remove key");
    await waitFor(() => {
      expect(screen.queryByText("BigQuery Vendor")).toBeNull();
    });
  };
  await of(SOURCE_KEYS.others);
  await focused("Add key");
  cleanup();
  readsOnly = true;
  await of([]);
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Keys to your tools" }));
  });
});

it("lets a developer name a connection, and take the name away", async () => {
  const api = sampleApi(sampleAi(AI_SETTINGS));
  render(<ApiSettingsSection api={api} session={{ ...MAYA, role: "developer" }} />);
  await choose("More for BigQuery Vendor", "Rename connection…");
  await type("Name", " Parts supplier ");
  await press("Save name");
  await screen.findByText("BigQuery · Parts supplier");
  await focused("More for BigQuery · Parts supplier");
  await choose("More for BigQuery · Parts supplier", "Rename connection…");
  expect((await type("Name", "")).getAttribute("placeholder")).toBe("vendor");
  await press("Save name");
  await screen.findByText("BigQuery Vendor");
});

it("offers no new name to someone who isn't a developer", async () => {
  const api = sampleApi(sampleAi(AI_SETTINGS));
  render(<ApiSettingsSection api={api} session={{ ...MAYA, role: "viewer" }} />);
  fireEvent.keyDown(await button("More for BigQuery Vendor"), { key: "Enter" });
  await screen.findByRole("menuitem", { name: /^Remove key/u });
  expect(screen.queryByRole("menuitem", { name: "Rename connection…" })).toBeNull();
});

it("says where a backup model is named, after the roles the page can change", async () => {
  const of = async (uses: typeof GATEWAY.uses, says: RegExp): Promise<void> => {
    const providers = [ANTHROPIC, FIREWORKS, { ...GATEWAY, uses }];
    const { unmount } = render(
      <ApiSettingsSection
        api={sampleApi(sampleAi({ ...AI_SETTINGS, providers }))}
        session={MAYA}
      />,
    );
    fireEvent.keyDown(await button("More for Acme gateway"), { key: "Enter" });
    const item = await screen.findByRole("menuitem", { name: /^Remove provider/u });
    expect(item.textContent).toMatch(says);
    unmount();
  };
  await of(["fallback"], /dipper\.config\.yaml names it for the backup model/u);
  await of(["fallback", "fast"], /Choose another fast model first/u);
});

it("takes only an http or https address", async () => {
  open();
  await choose("Add provider", /^Another provider/u);
  await type("Name", "Office computer");
  const add = within(await screen.findByRole("dialog")).getByRole("button", {
    name: "Add provider",
  });
  const address = await screen.findByLabelText("Base URL");
  for (const value of ["localhost:8000/v1", "ai.acme.com:8443/v1", "ftp://ai.acme.com"]) {
    fireEvent.change(address, { target: { value } });
    expect(add.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/^Start with https:\/\//u)).toBeTruthy();
  }
});

it("warns that any change of address deletes the saved key", async () => {
  open();
  await choose("More for Acme gateway", "Edit…");
  const warning = /^Changing the address deletes the saved key/u;
  await type("Base URL", "https://ai.acme.com/v1/");
  expect(screen.queryByText(warning)).toBeNull();
  await type("Base URL", "https://ai.acme.com/v2");
  expect(screen.getByText(warning).textContent).toContain("enter the key for ai.acme.com next");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByText(warning).textContent).not.toContain("enter the key");
});

it("won't name a new connection after one there is", async () => {
  const asked: string[] = [];
  open(AI_SETTINGS, {
    getSourceKeyForm: async (source, name) => {
      asked.push(`${source} ${name ?? ""}`);
      return never();
    },
  });
  await choose("More for BigQuery Vendor", "Add another connection…");
  const name = await screen.findByLabelText("Name this connection");
  await waitFor(() => {
    expect(document.activeElement).toBe(name);
  });
  expect(screen.getByText(/^You can connect BigQuery more than once\./u)).toBeTruthy();
  fireEvent.change(name, { target: { value: "Vendor" } });
  expect(screen.getByText(/^BigQuery already has a connection called vendor\./u)).toBeTruthy();
  expect((await button("Continue")).hasAttribute("disabled")).toBe(true);
  fireEvent.submit(name);
  expect(asked).toEqual([]);
  fireEvent.change(name, { target: { value: "Second store" } });
  fireEvent.submit(name);
  await waitFor(() => {
    expect(asked).toEqual(["bigquery second_store"]);
  });
});

it("lets a new connection be left when its form can't be read", async () => {
  open(AI_SETTINGS, { getSourceKeyForm: failing("Dipper Connectors isn’t answering.") });
  const stripe = async (): Promise<void> => {
    await press("Add key");
    await press(/^Loading data/u);
    fireEvent.click(await screen.findByRole("option", { name: "Stripe" }));
    await screen.findByText("Dipper Connectors isn’t answering.");
  };
  await stripe();
  const panel = within(screen.getByRole("group", { name: "New Stripe key" }));
  fireEvent.click(panel.getByRole("button", { name: "Cancel" }));
  await focused("Add key");
  expect(screen.queryByText("Dipper Connectors isn’t answering.")).toBeNull();
  await stripe();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByText("Dipper Connectors isn’t answering.")).toBeNull();
  });
});

it("asks the chat for a custom connector, by name when no ready-made one matches", async () => {
  const asked = await connectorsFor("developer");
  await press(/^Add a custom connector Dipper builds/u);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toStartWith("Build a custom connector. Ask me which tool");
  await waitFor(() => {
    expect(screen.queryByText("Ready-made connectors")).toBeNull();
  });
  await press("Add key");
  await press(/^Loading data/u);
  fireEvent.change(await screen.findByPlaceholderText("Search connectors"), {
    target: { value: "Recharge" },
  });
  await press(/^Build one for Recharge/u);
  expect(asked[1]).toStartWith("Build a custom connector for Recharge. Ask me what data");
});

it("offers a custom connector only to people who can build one", async () => {
  await connectorsFor("editor");
  expect(screen.queryByRole("button", { name: /custom connector/u })).toBeNull();
  fireEvent.change(await screen.findByPlaceholderText("Search connectors"), {
    target: { value: "Recharge" },
  });
  expect(await screen.findByText(/A developer can build one in chat\./u)).toBeTruthy();
});

it("takes a failed limit's error away once the limit is put back or changed", async () => {
  open(AI_SETTINGS, { setUsageLimits: failing("The config changed. Try again.") });
  const field = await type("Workspace limit, dollars a month", "90");
  expect(field.id).toBe("workspace-limit");
  fireEvent.submit(field);
  expect(await screen.findByText("The config changed. Try again.")).toBeTruthy();
  fireEvent.keyDown(field, { key: "Escape" });
  expect(screen.queryByText("The config changed. Try again.")).toBeNull();
  fireEvent.change(field, { target: { value: "95" } });
  expect(screen.queryByText("The config changed. Try again.")).toBeNull();
});

it("warns how many people a limit for each person stops, but not those with their own", async () => {
  const label = "Each person limit, dollars a month";
  const [sam, maya, jo, priya] = USAGE.people ?? [];
  if (sam === undefined || maya === undefined || jo === undefined || priya === undefined) {
    throw new Error("Expected four people.");
  }
  const people = [sam, maya, jo, { ...priya, costUsd: 3.5 }];
  open(AI_SETTINGS, sampleAi(AI_SETTINGS, { ...USAGE, people }));
  await type(label, "3.50");
  expect(
    screen.getByText("2 people have already spent that, so Dipper won’t answer them this month."),
  ).toBeTruthy();
  await type(label, "4");
  expect(
    screen.getByText("1 person has already spent that, so Dipper won’t answer them this month."),
  ).toBeTruthy();
  await type(label, "20.06");
  expect(screen.queryByText(/already spent that/u)).toBeNull();
  await type(label, "0");
  expect(screen.getByText("With $0 they can’t use AI at all.")).toBeTruthy();
});
