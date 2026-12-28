// Acme's made-up MCP servers for stories and tests, and an Api that keeps the changes made to them.
import {
  changedUses,
  slackApp,
  stricterOf,
  useIn,
  type KnownMcpServer,
  type McpServerView,
  type McpToolView,
  type McpUses,
} from "@dipper/core/browser";
import type { McpCommands, McpServerFields } from "../../../src/client/stack-api.ts";

const limits = (more: Partial<McpUses> = {}): McpUses => ({
  reads: "allow",
  changes: "ask",
  tools: {},
  ...more,
});
const OWN: McpUses = { reads: "allow", changes: "allow", tools: {} };

function server(id: string, title: string, more: Partial<McpServerView> = {}): McpServerView {
  return {
    id,
    title,
    url: `https://mcp.${id}.com/mcp`,
    signIn: "person",
    limits: limits(),
    mine: OWN,
    status: { state: "sign_in" },
    setup: { scopes: [] },
    ...more,
  };
}

export const GORGIAS = server("gorgias", "Gorgias", {
  status: { state: "ready", since: "2026-11-03T15:00:00.000Z" },
  limits: limits({ tools: { delete_ticket: "never", send_reply: "never", list_tags: "ask" } }),
});
export const KLAVIYO = server("klaviyo", "Klaviyo");
export const SHIPDESK = server("shipdesk", "Shipdesk", {
  signIn: "key",
  status: { state: "needs_key" },
});
export const GMAIL = server("gmail", "Gmail", {
  url: "https://gmailmcp.googleapis.com/mcp/v1self",
  status: { state: "needs_client" },
  setup: { scopes: [], clientId: "1234-acme.apps.googleusercontent.com" },
});
const WEATHER = server("weather", "Weather", {
  url: "https://weather.example.com/mcp",
  signIn: "none",
  status: { state: "ready" },
});
const PARCELS = server("parcels", "Parcels", {
  signIn: "key",
  status: { state: "ready" },
  setup: { scopes: [], secret: { by: "maya@acme.com", at: "2026-10-28T15:00:00.000Z" } },
});

export const SERVERS: readonly McpServerView[] = [
  GORGIAS,
  KLAVIYO,
  SHIPDESK,
  GMAIL,
  PARCELS,
  WEATHER,
];

const REDIRECT_URL = "https://dipper.acme.com/connect/mcp";

const KNOWN: readonly KnownMcpServer[] = [
  {
    id: "shopify",
    title: "Shopify",
    url: "https://setup.shopify.com/mcp",
    signIn: "person",
    note: "Shopify opens this server to apps on request, so it may refuse sign-ins until it has approved Dipper.",
  },
  {
    id: "google-drive",
    title: "Google Drive",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    signIn: "person",
    needsClient: true,
    provider: "google",
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    clientNote:
      "In Google Cloud, turn on the product’s API and its MCP API. Then create a new Web application OAuth client for an AI-powered agent.",
  },
  {
    id: "google-calendar",
    title: "Google Calendar",
    url: "https://calendarmcp.googleapis.com/mcp/v1",
    signIn: "person",
    needsClient: true,
    provider: "google",
  },
  {
    id: "slack",
    title: "Slack",
    url: "https://mcp.slack.com/mcp",
    signIn: "person",
    needsClient: true,
    note: "People can search and read public channels, and look up who’s who. Private channels, direct messages and posting stay off.",
    clientNote:
      "Slack lets Dipper in through an app in your own Slack workspace. Dipper fills it in for you. A Slack admin may have to approve it.",
    app: slackApp(REDIRECT_URL),
  },
  { id: "notion", title: "Notion", url: "https://mcp.notion.com/mcp", signIn: "person" },
  { id: "linear", title: "Linear", url: "https://mcp.linear.app/mcp", signIn: "person" },
  { id: "stripe", title: "Stripe", url: "https://mcp.stripe.com", signIn: "person" },
];

type Tool = Pick<McpToolView, "name" | "kind" | "description"> & { readonly title?: string };

const TOOLS: readonly Tool[] = [
  {
    name: "search_tickets",
    kind: "reads",
    description: "Finds tickets by words, tag, or customer.",
  },
  {
    name: "get_ticket",
    title: "Get a ticket",
    kind: "reads",
    description: "Reads one ticket with its messages, in the order they were sent.",
  },
  { name: "list_tags", kind: "reads", description: "Lists the tags tickets can have." },
  { name: "get_customer", kind: "reads", description: "Reads a customer and their open tickets." },
  {
    name: "send_reply",
    title: "Send a reply",
    kind: "changes",
    description:
      "Sends a reply to the customer on the ticket’s own channel. The customer gets it straight away, and it can’t be taken back. Attach files by their address, at most ten for each message.",
  },
  { name: "add_tag", kind: "changes", description: "Puts a tag on a ticket." },
  { name: "close_ticket", kind: "changes", description: "Closes a ticket." },
  { name: "delete_ticket", kind: "changes", description: "Deletes a ticket and its messages." },
];

/** As many tools as Gorgias really has. */
export const MANY_TOOLS: readonly Tool[] = [
  ...TOOLS,
  ...Array.from({ length: 265 }, (_each, index): Tool => {
    const about = ["macro", "rule", "view", "widget", "survey"][index % 5] ?? "macro";
    const number = String(index + 1).padStart(3, "0");
    return index % 2 === 0
      ? { name: `list_${about}_${number}`, kind: "reads", description: `Lists each ${about}.` }
      : { name: `update_${about}_${number}`, kind: "changes", description: `Changes a ${about}.` };
  }),
];

type Status = McpServerView["status"]["state"];

/** What is missing once a server that signs in this way has no secret, or has one. */
const lacking = ({ signIn, setup }: McpServerView): Status =>
  signIn === "key" ? "needs_key" : setup?.clientId === undefined ? "sign_in" : "needs_client";
const filled = ({ signIn }: McpServerView): Status => (signIn === "key" ? "ready" : "sign_in");

const UNKNOWN: KnownMcpServer = { id: "", title: "", url: "", signIn: "person" };

function added(id: string, fields: McpServerFields): McpServerView {
  const known = KNOWN.find((each) => each.id === id) ?? UNKNOWN;
  const { title = known.title, url = known.url, signIn = known.signIn, clientId } = fields;
  const setup = { scopes: [], ...(typeof clientId === "string" ? { clientId } : {}) };
  const made = server(id, title, { url, signIn, setup });
  return { ...made, status: { state: lacking(made) } };
}

const SAVED = { by: "maya@acme.com", at: "2026-11-06T15:00:00.000Z" };

/** The mcp.* commands over these servers. What they change shows the next time the list is read. */
export function mcpApi(
  first: readonly McpServerView[] = SERVERS,
  tools: readonly Tool[] = TOOLS,
): Omit<McpCommands, "startMcpSignIn" | "finishMcpSignIn"> {
  let servers = [...first];
  const change = async (id: string, edit: (one: McpServerView) => McpServerView): Promise<void> => {
    servers = servers.map((each) => (each.id === id ? edit(each) : each));
    return Promise.resolve();
  };
  const known = () => {
    const clientId = servers.find(({ id }) => id === "gmail")?.setup?.clientId;
    return KNOWN.filter(({ id }) => !servers.some((each) => each.id === id)).map((each) =>
      each.provider === undefined || clientId === undefined ? each : { ...each, clientId },
    );
  };
  return {
    listMcpServers: async () =>
      Promise.resolve({ servers: [...servers], known: known(), redirectUrl: REDIRECT_URL }),
    listMcpTools: async (id) => {
      const { limits: limit, mine } = servers.find((each) => each.id === id) ?? GORGIAS;
      const views = tools.map((tool) => ({
        ...tool,
        limit: useIn(limit, tool),
        use: stricterOf(useIn(limit, tool), useIn(mine, tool)),
      }));
      return Promise.resolve({ server: id, tools: views });
    },
    addMcpServer: async (id, fields) => {
      servers = [...servers, added(id, fields)];
      return Promise.resolve();
    },
    editMcpServer: async (id, { title }) =>
      change(id, (one) => ({ ...one, title: title ?? one.title })),
    removeMcpServer: async (id) => {
      servers = servers.filter((each) => each.id !== id);
      return Promise.resolve();
    },
    setMcpLimit: async (id, uses) =>
      change(id, (one) => ({ ...one, limits: changedUses(one.limits, uses) })),
    setMcpChoice: async (id, uses) =>
      change(id, (one) => ({ ...one, mine: changedUses(one.mine, uses) })),
    signOutOfMcp: async (id) => change(id, (one) => ({ ...one, status: { state: "sign_in" } })),
    findMcpProvider: async () => Promise.resolve("oauth2.googleapis.com"),
    saveMcpSecret: async (id) =>
      change(id, (one) => ({
        ...one,
        status: { state: filled(one) },
        setup: { scopes: [], ...one.setup, secret: SAVED },
      })),
    removeMcpSecret: async (id) =>
      change(id, (one) => {
        const { secret: _secret, ...setup } = one.setup ?? { scopes: [] };
        return { ...one, status: { state: lacking(one) }, setup };
      }),
  };
}
