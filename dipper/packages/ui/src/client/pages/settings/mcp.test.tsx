import type { McpServerView } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { MAYA, sampleSession } from "../../../../stories/sample.ts";
import { CALENDAR, failing, fakeApi } from "../../../../test/client/fake-api.ts";
import {
  GORGIAS,
  KLAVIYO,
  MANY_TOOLS,
  mcpApi,
  SERVERS,
  GMAIL,
  SHIPDESK,
} from "../../../../test/client/settings/mcp-sample.ts";
import type { Api, Session } from "../../api.ts";
import { idFrom } from "./mcp-server-form.tsx";
import { SettingsPage } from "./settings.tsx";

const SAM = sampleSession();

afterEach(() => {
  vi.restoreAllMocks();
});

function show(
  section: "mcp" | "mcp-servers",
  more: Partial<Api> = {},
  servers: readonly McpServerView[] = SERVERS,
  session: Session = section === "mcp" ? SAM : MAYA,
) {
  const commands = { calendar: async () => Promise.resolve(CALENDAR), ...mcpApi(servers), ...more };
  render(<SettingsPage section={section} session={session} api={fakeApi(commands)} />);
}

const press = async (name: string): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name }));
};
const type = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const control = async (name: string) => within(await screen.findByRole("group", { name }));
/** What a group or a tool is set to. */
const usedBy = async (name: string) =>
  (await control(name)).getByRole("button", { pressed: true }).textContent;
const set = async (name: string, use: string): Promise<void> => {
  fireEvent.click((await control(name)).getByRole("button", { name: use }));
};

it("offers MCP servers to admins and developers, and MCP sign-ins to everyone", async () => {
  const developer = sampleSession({ role: "developer" });
  for (const [session, offered] of [
    [SAM, false],
    [sampleSession({ role: "editor" }), false],
    [developer, true],
    [MAYA, true],
  ] as const) {
    const { unmount } = render(
      <SettingsPage section="mcp-servers" session={session} api={fakeApi(mcpApi())} />,
    );
    expect(screen.queryByRole("heading", { name: "MCP servers" }) !== null).toBe(offered);
    const nav = within(screen.getByRole("navigation", { name: "Settings" }));
    expect(nav.getByRole("link", { name: "MCP sign-ins" })).toBeDefined();
    await act(async () => Promise.resolve());
    unmount();
  }
});

it("changes a group's limit in place", async () => {
  const setMcpLimit = vi.fn(mcpApi().setMcpLimit);
  show("mcp-servers", { setMcpLimit });
  await press("Tools of Klaviyo");
  expect(await usedBy("Changes of Klaviyo")).toBe("Ask first");
  await set("Changes of Klaviyo", "Never allow");
  expect(await usedBy("Changes of Klaviyo")).toBe("Never allow");
  await waitFor(() => {
    expect(setMcpLimit.mock.calls).toEqual([["klaviyo", { changes: "never" }]]);
  });
});

it("puts a limit back, and says why, when it isn't saved", async () => {
  show("mcp-servers", { setMcpLimit: failing("mcp.yaml has a mistake. Fix it first.") });
  await press("Tools of Klaviyo");
  await set("Reads of Klaviyo", "Never allow");
  expect((await screen.findByRole("alert")).textContent).toContain("mcp.yaml has a mistake");
  expect(await usedBy("Reads of Klaviyo")).toBe("Always allow");
});

it("shows what the server says after a save, even when someone else changed it back", async () => {
  // Saved, and changed back before the list is read again, so the answer equals the first one.
  const setMcpLimit = vi.fn<Api["setMcpLimit"]>(async () => Promise.resolve());
  show("mcp-servers", { setMcpLimit });
  await press("Tools of Klaviyo");
  await set("Changes of Klaviyo", "Never allow");
  await waitFor(async () => {
    expect(setMcpLimit).toHaveBeenCalledTimes(1);
    expect(await usedBy("Changes of Klaviyo")).toBe("Ask first");
  });
});

it("saves quick changes one at a time, and shows them all", async () => {
  const waiting: (() => void)[] = [];
  const setMcpLimit = vi.fn(
    async () =>
      new Promise<void>((done) => {
        waiting.push(done);
      }),
  );
  show("mcp-servers", { setMcpLimit });
  await press("Tools of Klaviyo");
  await set("Reads of Klaviyo", "Ask first");
  await set("Changes of Klaviyo", "Never allow");
  await waitFor(() => {
    expect(setMcpLimit).toHaveBeenCalledTimes(1);
  });
  expect(await usedBy("Reads of Klaviyo")).toBe("Ask first");
  expect(await usedBy("Changes of Klaviyo")).toBe("Never allow");
  waiting[0]?.();
  await waitFor(() => {
    expect(setMcpLimit).toHaveBeenCalledTimes(2);
  });
});

it("gives one tool its own setting, and puts it back to its group's", async () => {
  const api = mcpApi();
  const setMcpLimit = vi.fn(api.setMcpLimit);
  show("mcp-servers", { ...api, setMcpLimit });
  await press("Tools of Gorgias");
  await press("Changes: 4 tools");
  expect(await usedBy("add_tag")).toBe("Ask first");
  expect(screen.queryByRole("button", { name: "Same as group for add_tag" })).toBeNull();
  await set("add_tag", "Always allow");
  expect(await usedBy("add_tag")).toBe("Always allow");
  await press("Same as group for add_tag");
  expect(await usedBy("add_tag")).toBe("Ask first");
  expect(document.activeElement?.textContent).toBe("Always allow");
  await waitFor(() => {
    expect(setMcpLimit.mock.calls).toEqual([
      ["gorgias", { tools: { add_tag: "allow" } }],
      ["gorgias", { tools: { add_tag: null } }],
    ]);
  });
});

it("shows the first of many tools, and finds any by its words", async () => {
  show("mcp-servers", mcpApi([GORGIAS], MANY_TOOLS), [GORGIAS]);
  await press("Tools of Gorgias");
  await press("Reads: 137 tools");
  expect(screen.getAllByRole("group")).toHaveLength(22);
  await press("Show all 137 tools in Reads");
  expect(screen.getAllByRole("group")).toHaveLength(139);
  type("Search 273 tools of Gorgias", "delete TICKET");
  expect(screen.getByRole("group", { name: "delete_ticket" })).toBeDefined();
  expect(screen.queryByRole("group", { name: "add_tag" })).toBeNull();
  expect(screen.getByText("1 of 136 tools match")).toBeDefined();
});

it("turns off what is freer than the workspace's limit on a person's page", async () => {
  const setMcpChoice = vi.fn<Api["setMcpChoice"]>(async () => Promise.resolve());
  show("mcp", { setMcpChoice });
  await press("Tools of Gorgias");
  await press("Changes: 4 tools");
  const changes = await control("Changes of Gorgias");
  const always = changes.getByRole("button", { name: "Always allow" });
  expect(always.getAttribute("aria-disabled")).toBe("true");
  expect(always.title).toBe("The workspace’s limit is Ask first.");
  fireEvent.click(always);
  expect(await usedBy("Changes of Gorgias")).toBe("Ask first");
  // The workspace never allows this one, whatever its group says.
  expect(await usedBy("send_reply")).toBe("Never allow");
  await set("send_reply", "Ask first");
  await set("Changes of Gorgias", "Never allow");
  await waitFor(() => {
    expect(setMcpChoice.mock.calls).toEqual([["gorgias", { changes: "never" }]]);
  });
});

it("filters by topic and keeps the search when returning from setup", async () => {
  show("mcp-servers");
  await press("Add server");
  const search = "Search servers or topics";
  type(search, "documents");
  expect(screen.queryByRole("button", { name: "Slack" })).toBeNull();
  await press("Notion");
  await press("All servers");
  expect(screen.getByLabelText<HTMLInputElement>(search).value).toBe("documents");
  type(search, "not-found");
  await press("Clear search");
  expect(screen.getByRole("button", { name: "Slack" })).toBeDefined();
});

it("adds a server Dipper knows by its ID alone", async () => {
  const addMcpServer = vi.fn(mcpApi().addMcpServer);
  show("mcp-servers", { addMcpServer });
  await press("Add server");
  await press("Notion");
  await press("Add Notion");
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(addMcpServer.mock.calls).toEqual([["notion", {}]]);
});

it("asks for a client ID where the provider needs one, then for its secret", async () => {
  show("mcp-servers");
  await press("Add server");
  await press("Slack");
  // Slack's page opens with the app filled in, and the same manifest is there to paste.
  const link = screen.getByRole<HTMLAnchorElement>("link", { name: /Create the app in Slack/u });
  const filledIn = new URL(link.href).searchParams.get("manifest_json") ?? "";
  expect(filledIn).toContain("https://dipper.acme.com/connect/mcp");
  const pasted = screen.getByText(/"redirect_urls"/u).textContent;
  expect(JSON.parse(pasted)).toEqual(JSON.parse(filledIn));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add Slack" }).disabled).toBe(true);
  type("Client ID", " 123.456 ");
  await press("Add Slack");
  expect(
    await screen.findByRole("dialog", { name: "Save the client secret for Slack" }),
  ).toBeDefined();
});

it("reuses the client the workspace's other Google servers have, whose secret is saved", async () => {
  const shared = "1234-acme.apps.googleusercontent.com";
  const secret = { by: "maya@acme.com", at: "2026-10-28T15:00:00.000Z" };
  const api = mcpApi([{ ...GMAIL, setup: { scopes: [], clientId: shared, secret } }]);
  const addMcpServer = vi.fn(api.addMcpServer);
  show("mcp-servers", { ...api, addMcpServer });
  await press("Add server");
  await press("Google Drive");
  expect(screen.getByLabelText<HTMLInputElement>("Client ID").value).toBe(shared);
  expect(screen.getByText("https://www.googleapis.com/auth/drive.readonly")).toBeDefined();
  expect(screen.queryByText("https://dipper.acme.com/connect/mcp")).toBeNull();
  // Another client has to be registered, so how to do that shows.
  type("Client ID", "5678-acme.apps.googleusercontent.com");
  expect(screen.getByText("https://dipper.acme.com/connect/mcp")).toBeDefined();
  type("Client ID", shared);
  await press("Add Google Drive");
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(addMcpServer.mock.calls).toEqual([["google-drive", { clientId: shared }]]);
});

it("says which servers lose a secret they share", async () => {
  const setup = {
    scopes: [],
    clientId: "1234",
    secret: { by: "maya@acme.com", at: "2026-10-28T15:00:00.000Z" },
    sharedWith: ["Google Drive"],
  };
  const gmail = { ...GMAIL, status: { state: "sign_in" as const }, setup };
  show("mcp-servers", mcpApi([gmail]), [gmail]);
  expect(await screen.findByText(/Same client as Google Drive/u)).toBeDefined();
  fireEvent.keyDown(screen.getByRole("button", { name: "More for Gmail" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Remove client secret…" }));
  expect(await screen.findByText(/Gmail and Google Drive share it/u)).toBeDefined();
  await press("Cancel");
  fireEvent.keyDown(screen.getByRole("button", { name: "More for Gmail" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Remove server…" }));
  expect(await screen.findByText(/Its client secret stays, for Google Drive/u)).toBeDefined();
});

it("asks for another client where a server has the one for signing in to Dipper", async () => {
  const setup = { scopes: [], clientId: "1234", usesSignInClient: true as const };
  const gmail = { ...GMAIL, status: { state: "needs_client" as const }, setup };
  show("mcp-servers", mcpApi([gmail]), [gmail]);
  await press("Change client ID for Gmail");
  expect(await screen.findByRole("dialog", { name: "Edit Gmail" })).toBeDefined();
});

it("adds another server from its name, address, and way of signing in", async () => {
  const api = mcpApi();
  const addMcpServer = vi.fn(api.addMcpServer);
  show("mcp-servers", { ...api, addMcpServer });
  await press("Add server");
  await press("Custom server");
  type("Name", "Acme Returns Desk");
  type("Address", "http://returns.acme.com/mcp");
  expect(screen.getByText("Use a full address that starts with https://.")).toBeDefined();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add server" }).disabled).toBe(true);
  type("Address", "https://returns.acme.com/mcp");
  fireEvent.click(screen.getByRole("radio", { name: /One shared key/u }));
  type("Header for the key (optional)", "X-Api-Key");
  await press("Add server");
  expect(
    await screen.findByRole("dialog", { name: "Save the key for Acme Returns Desk" }),
  ).toBeDefined();
  expect(addMcpServer.mock.calls).toEqual([
    [
      "acme-returns-desk",
      {
        title: "Acme Returns Desk",
        url: "https://returns.acme.com/mcp",
        signIn: "key",
        keyHeader: "X-Api-Key",
      },
    ],
  ]);
});

it("makes an ID mcp.yaml takes from any name", () => {
  expect(idFrom("Café 24/7", [])).toBe("cafe-24-7");
  expect(idFrom("3PL Central", [])).toBe("pl-central");
  expect(idFrom("倉庫", ["server"])).toBe("server-2");
  expect(idFrom("Gorgias", ["gorgias", "gorgias-2"])).toBe("gorgias-3");
  expect(idFrom("x".repeat(60), [])).toHaveLength(36);
});

it("saves a key for the address it showed, and keeps it nowhere", async () => {
  let saved: () => void = () => undefined;
  const saveMcpSecret = vi.fn<Api["saveMcpSecret"]>(
    async () =>
      new Promise<void>((done) => {
        saved = done;
      }),
  );
  show("mcp-servers", { saveMcpSecret });
  await press("Save key for Shipdesk");
  const field = screen.getByLabelText<HTMLInputElement>("Key");
  expect([field.type, field.autocomplete, field.name]).toEqual(["password", "off", ""]);
  fireEvent.change(field, { target: { value: "made-up-key" } });
  await press("Save key");
  expect(saveMcpSecret.mock.calls).toEqual([
    ["shipdesk", { secret: "made-up-key", url: SHIPDESK.url, signIn: "key" }],
  ]);
  expect(document.documentElement.outerHTML).not.toContain("made-up-key");
  saved();
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(field.value).toBe("");
});

it("saves a client secret only once it can say which host gets it", async () => {
  const hosts = [
    failing("Gmail doesn't answer."),
    async () => Promise.resolve("oauth2.googleapis.com"),
  ];
  const findMcpProvider = vi.fn<Api["findMcpProvider"]>(async () => hosts.shift()?.() ?? "");
  const saveMcpSecret = vi.fn<Api["saveMcpSecret"]>(async () => Promise.resolve());
  show("mcp-servers", { findMcpProvider, saveMcpSecret });
  await press("Save client secret for Gmail");
  expect((await screen.findByRole("alert")).textContent).toContain("doesn't answer");
  const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save client secret" });
  expect(save().disabled).toBe(true);
  await press("Cancel");
  await press("Save client secret for Gmail");
  expect(await screen.findByText(/only to oauth2\.googleapis\.com/u)).toBeDefined();
  type("Client secret", "made-up-secret");
  await press("Save client secret");
  await waitFor(() => {
    expect(saveMcpSecret.mock.calls).toEqual([
      [
        "gmail",
        {
          secret: "made-up-secret",
          url: GMAIL.url,
          signIn: "person",
          clientId: GMAIL.setup?.clientId ?? "",
          provider: "oauth2.googleapis.com",
        },
      ],
    ]);
  });
});

it("puts a person's own group setting back to the workspace's", async () => {
  // A refresh after the first save must still offer the reset button for the second click.
  const api = mcpApi();
  const setMcpChoice = vi.fn(api.setMcpChoice);
  show("mcp", { ...api, setMcpChoice });
  await press("Tools of Gorgias");
  const back = { name: "Same as workspace for Reads of Gorgias" };
  expect(screen.queryByRole("button", back)).toBeNull();
  await set("Reads of Gorgias", "Ask first");
  expect(await usedBy("Reads of Gorgias")).toBe("Ask first");
  await press(back.name);
  expect(await usedBy("Reads of Gorgias")).toBe("Always allow");
  expect(screen.queryByRole("button", back)).toBeNull();
  await waitFor(() => {
    expect(setMcpChoice.mock.calls).toEqual([
      ["gorgias", { reads: "ask" }],
      ["gorgias", { reads: null }],
    ]);
  });
});

it("keeps the setting a person picks for themselves, even the one that already shows", async () => {
  const setMcpChoice = vi.fn<Api["setMcpChoice"]>(async () => Promise.resolve());
  show("mcp", { setMcpChoice });
  await press("Tools of Klaviyo");
  expect(await usedBy("Changes of Klaviyo")).toBe("Ask first");
  await set("Changes of Klaviyo", "Ask first");
  await waitFor(() => {
    expect(setMcpChoice.mock.calls).toEqual([["klaviyo", { changes: "ask" }]]);
  });
});

it("keeps a tool's own setting where only the workspace's limit gave the same", async () => {
  const setMcpChoice = vi.fn<Api["setMcpChoice"]>(async () => Promise.resolve());
  show("mcp", { setMcpChoice });
  await press("Tools of Gorgias");
  await press("Reads: 4 tools");
  expect(await usedBy("list_tags")).toBe("Ask first");
  await set("list_tags", "Ask first");
  await waitFor(() => {
    expect(setMcpChoice.mock.calls).toEqual([["gorgias", { tools: { list_tags: "ask" } }]]);
  });
});

it("shows a server's picture once it loads, and a plain tile where it has none", async () => {
  show("mcp-servers", {}, [GORGIAS]);
  const row = await screen.findByRole("listitem", { name: "Gorgias" });
  const picture = row.querySelector("img");
  expect(picture?.getAttribute("src")).toStartWith("/api/mcp/icons/gorgias?of=https");
  expect(row.querySelector("svg.lucide-plug")).not.toBeNull();
  fireEvent.load(picture ?? row);
  expect(row.querySelector("svg.lucide-plug")).toBeNull();
  fireEvent.error(picture ?? row);
  expect(row.querySelector("img")).toBeNull();
  expect(row.querySelector("svg.lucide-plug")).not.toBeNull();
});

it("reads the servers again after a save that failed, since a limit may have changed", async () => {
  const [first] = [KLAVIYO];
  const listMcpServers = vi.fn(mcpApi([first]).listMcpServers);
  show("mcp-servers", { listMcpServers, setMcpLimit: failing("Somebody was faster.") }, [first]);
  await press("Tools of Klaviyo");
  const before = listMcpServers.mock.calls.length;
  await set("Reads of Klaviyo", "Never allow");
  expect((await screen.findByRole("alert")).textContent).toContain("Somebody was faster.");
  await waitFor(() => {
    expect(listMcpServers.mock.calls.length).toBeGreaterThan(before);
  });
  expect(screen.getByRole("alert").textContent).toContain("Somebody was faster.");
});

it("sends only what an edit changed", async () => {
  const editMcpServer = vi.fn<Api["editMcpServer"]>(async () => Promise.resolve());
  show("mcp-servers", { editMcpServer });
  fireEvent.keyDown(await screen.findByRole("button", { name: "More for Gmail" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Edit…" }));
  type("Name", "Google Mail");
  type("Client ID (optional)", "");
  await press("Save");
  await waitFor(() => {
    expect(editMcpServer.mock.calls).toEqual([["gmail", { title: "Google Mail", clientId: null }]]);
  });
});

it("opens a provider's sign-in page only over https", async () => {
  const assign = vi.spyOn(window.location, "assign").mockImplementation(() => undefined);
  const pages = ["javascript:alert(1)", "http://accounts.acme.com/", "https://accounts.acme.com/"];
  const startMcpSignIn = vi.fn<Api["startMcpSignIn"]>(async () =>
    Promise.resolve(pages.shift() ?? ""),
  );
  show("mcp", { startMcpSignIn }, [KLAVIYO]);
  for (const count of [1, 2]) {
    await press("Sign in to Klaviyo");
    expect((await screen.findByRole("alert")).textContent).toContain("isn’t at an https address");
    expect(startMcpSignIn).toHaveBeenCalledTimes(count);
  }
  expect(assign).not.toHaveBeenCalled();
  await press("Sign in to Klaviyo");
  await waitFor(() => {
    expect(assign.mock.calls).toEqual([["https://accounts.acme.com/"]]);
  });
  expect(startMcpSignIn.mock.calls).toContainEqual(["klaviyo", "mcp"]);
});

it("signs out, and asks for a sign-in to see the tools", async () => {
  show("mcp");
  await press("Sign out of Gorgias");
  expect(await screen.findByRole("button", { name: "Sign in to Gorgias" })).toBeDefined();
  await press("Tools of Gorgias");
  expect(screen.getByText(/Sign in to see this server’s tools/u)).toBeDefined();
  expect(await usedBy("Reads of Gorgias")).toBe("Always allow");
});

it("says so when there are no servers, and when none can be reached", async () => {
  show("mcp", {}, []);
  expect(await screen.findByText(/No outside services are connected yet/u)).toBeDefined();
  show("mcp-servers", {}, [{ ...GORGIAS, status: { state: "unavailable" } }]);
  expect(await screen.findByText(/can’t reach outside services/u)).toBeDefined();
});
