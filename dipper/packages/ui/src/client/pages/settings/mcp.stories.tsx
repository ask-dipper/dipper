// MCP servers and MCP sign-ins in Settings, over made-up servers (test/client/settings/mcp-sample.ts).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import {
  GMAIL,
  GORGIAS,
  MANY_TOOLS,
  mcpApi,
  SERVERS,
} from "../../../../test/client/settings/mcp-sample.ts";
import type { Api } from "../../api.ts";
import { SettingsPage } from "./settings.tsx";

/** Each story gets its own servers, so a change in one never shows in another. */
const apiFor = (...given: Parameters<typeof mcpApi>): Api => sampleApi(mcpApi(...given));

const meta = {
  title: "Pages/Settings/MCP",
  component: SettingsPage,
  parameters: { layout: "fullscreen" },
  args: { section: "mcp-servers", session: MAYA, api: apiFor() },
} satisfies Meta<typeof SettingsPage>;
export default meta;

type Story = StoryObj<typeof meta>;
type Play = NonNullable<Story["play"]>;

const press =
  (...names: readonly string[]): Play =>
  async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    for (const name of names) {
      await userEvent.click(await page.findByRole("button", { name }));
    }
  };

const UNREACHABLE = SERVERS.slice(0, 3).map((server) => ({
  ...server,
  status: { state: "unavailable" as const },
}));

/** Signed in, not signed in, needing a key, and needing a client secret. */
export const Servers: Story = {};

/** The tools of one server, with some that differ from their group. */
export const ServerTools: Story = {
  args: { api: apiFor() },
  play: press("Tools of Gorgias", "Reads: 4 tools", "Changes: 4 tools"),
};

/** A server with 273 tools shows the first few of a group, and a search. */
export const ServerManyTools: Story = {
  args: { api: apiFor([GORGIAS], MANY_TOOLS) },
  play: press("Tools of Gorgias", "Changes: 136 tools"),
};

/** The groups can be set before anyone signs in. */
export const ServerToolsSignedOut: Story = {
  args: { api: apiFor() },
  play: press("Tools of Klaviyo"),
};

export const NoServers: Story = { args: { api: apiFor([]) } };

/** A stack with no outbound proxy. */
export const ServersUnavailable: Story = { args: { api: apiFor(UNREACHABLE) } };

export const AddingAServer: Story = {
  args: { api: apiFor([]) },
  play: press("Add server"),
};

/** A provider that has an admin register Dipper first. */
export const AddingAServerWithAClient: Story = {
  args: { api: apiFor([]) },
  play: async (context) => {
    await press("Add server")(context);
    const page = within(context.canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole("radio", { name: "Google Drive" }));
  },
};

/** A provider that takes a ready-made app, which its page opens with. */
export const AddingSlack: Story = {
  args: { api: apiFor([]) },
  play: async (context) => {
    await press("Add server")(context);
    const page = within(context.canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole("radio", { name: "Slack" }));
  },
};

/** Another Google server, once one has a client. */
export const AddingAServerThatSharesAClient: Story = {
  args: { api: apiFor([GMAIL]) },
  play: AddingAServerWithAClient.play ?? press(),
};

export const AddingAnotherServer: Story = {
  args: { api: apiFor([]) },
  play: async (context) => {
    await press("Add server")(context);
    const page = within(context.canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole("radio", { name: "Another server" }));
  },
};

export const SavingAKey: Story = {
  args: { api: apiFor() },
  play: press("Save key for Shipdesk"),
};

export const SavingAClientSecret: Story = {
  args: { api: apiFor([GMAIL]) },
  play: press("Save client secret for Gmail"),
};

/** Everyone's own page, for a viewer. */
export const SignIns: Story = {
  args: { section: "mcp", session: sampleSession(), api: apiFor() },
};

/** A person's own settings, where anything freer than the workspace's limit is off. */
export const SignInsTools: Story = {
  args: {
    section: "mcp",
    session: sampleSession(),
    api: apiFor([
      { ...GORGIAS, mine: { reads: "allow", changes: "ask", tools: { add_tag: "never" } } },
      ...SERVERS.slice(1),
    ]),
  },
  play: press("Tools of Gorgias", "Changes: 4 tools"),
};

export const SignInsNone: Story = {
  args: { section: "mcp", session: sampleSession(), api: apiFor([]) },
};

export const SignInsUnavailable: Story = {
  args: { section: "mcp", session: sampleSession(), api: apiFor(UNREACHABLE) },
};
