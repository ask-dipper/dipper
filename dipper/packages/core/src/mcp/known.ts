// Servers whose address and sign-in Dipper knows, so adding one is a click (concept/mcp-servers.md).
// Any other server is added by its address. Browser-safe.
import { SLACK_SCOPES, slackApp } from "./slack-app.ts";
import type { KnownMcpServer, McpProviderApp, McpSignIn } from "./schema.ts";

const GOOGLE = "https://www.googleapis.com/auth";
/** One Google client serves every Google server, but never people's sign-in to Dipper as well. */
const GOOGLE_CLIENT =
  "In Google Cloud, use the project that people’s Google sign-in to Dipper is in, or any other. Turn on the product’s API and its MCP API there. Then create a new Web application OAuth client for an AI-powered agent. Google doesn’t let an agent share the client people sign in to Dipper with.";

export const KNOWN_MCP_SERVERS: readonly KnownMcpServer[] = [
  {
    id: "shopify",
    title: "Shopify",
    url: "https://setup.shopify.com/mcp",
    site: "https://www.shopify.com",
    signIn: "person",
    note: "Shopify opens this server to apps on request, so it may refuse sign-ins until it has approved Dipper. Dipper needs a public https address.",
  },
  {
    id: "gorgias",
    title: "Gorgias",
    url: "https://mcp.gorgias.com/mcp",
    site: "https://www.gorgias.com",
    signIn: "person",
  },
  {
    // The address for clients that can't show Google's own approval form. It drafts but never sends.
    id: "gmail",
    title: "Gmail",
    url: "https://gmailmcp.googleapis.com/mcp/v1self",
    site: "https://mail.google.com",
    signIn: "person",
    needsClient: true,
    scopes: [`${GOOGLE}/gmail.readonly`, `${GOOGLE}/gmail.compose`],
    provider: "google",
    clientNote: GOOGLE_CLIENT,
    note: "This server writes drafts and doesn’t send mail.",
  },
  {
    id: "google-drive",
    title: "Google Drive",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    site: "https://drive.google.com",
    signIn: "person",
    needsClient: true,
    scopes: [`${GOOGLE}/drive.readonly`],
    provider: "google",
    clientNote: GOOGLE_CLIENT,
  },
  {
    id: "google-sheets",
    title: "Google Sheets",
    url: "https://sheetsmcp.googleapis.com/mcp/v1",
    site: "https://sheets.google.com",
    signIn: "person",
    needsClient: true,
    scopes: [`${GOOGLE}/spreadsheets.readonly`],
    provider: "google",
    clientNote: GOOGLE_CLIENT,
  },
  {
    id: "google-slides",
    title: "Google Slides",
    url: "https://slidesmcp.googleapis.com/mcp/v1",
    site: "https://slides.google.com",
    signIn: "person",
    needsClient: true,
    scopes: [`${GOOGLE}/presentations.readonly`],
    provider: "google",
    clientNote: GOOGLE_CLIENT,
  },
  {
    id: "google-calendar",
    title: "Google Calendar",
    url: "https://calendarmcp.googleapis.com/mcp/v1",
    icon: "https://ssl.gstatic.com/images/branding/productlogos/calendar_2026/v2/ico/calendar_2026_32dp.ico",
    signIn: "person",
    needsClient: true,
    scopes: [
      `${GOOGLE}/calendar.calendarlist.readonly`,
      `${GOOGLE}/calendar.events.readonly`,
      `${GOOGLE}/calendar.events.freebusy`,
    ],
    provider: "google",
    clientNote: GOOGLE_CLIENT,
  },
  {
    id: "klaviyo",
    title: "Klaviyo",
    url: "https://mcp.klaviyo.com/mcp",
    site: "https://www.klaviyo.com",
    signIn: "person",
    note: "A Klaviyo admin approves Dipper the first time.",
  },
  {
    id: "slack",
    title: "Slack",
    url: "https://mcp.slack.com/mcp",
    site: "https://slack.com",
    signIn: "person",
    needsClient: true,
    scopes: SLACK_SCOPES,
    clientNote:
      "Slack lets Dipper in through an app in your own Slack workspace. Dipper fills it in for you. A Slack admin may have to approve it.",
    note: "People can search and read public channels, and look up who’s who. Private channels, direct messages and posting stay off.",
  },
  {
    id: "notion",
    title: "Notion",
    url: "https://mcp.notion.com/mcp",
    site: "https://www.notion.com",
    signIn: "person",
  },
  {
    id: "linear",
    title: "Linear",
    url: "https://mcp.linear.app/mcp",
    site: "https://linear.app",
    signIn: "person",
  },
  {
    id: "hubspot",
    title: "HubSpot",
    url: "https://mcp.hubspot.com",
    site: "https://www.hubspot.com",
    signIn: "person",
    needsClient: true,
    clientNote: "Create an MCP connector in HubSpot’s Development settings first.",
  },
  {
    id: "stripe",
    title: "Stripe",
    url: "https://mcp.stripe.com",
    site: "https://stripe.com",
    signIn: "person",
  },
  {
    id: "read-ai",
    title: "Read.ai",
    url: "https://api.read.ai/mcp",
    site: "https://www.read.ai",
    signIn: "person",
    note: "For workspaces with EU or Canadian data residency, add a custom server using Read AI’s regional address instead.",
  },
  {
    id: "northbeam",
    title: "Northbeam",
    url: "https://mcp.northbeam.io",
    site: "https://www.northbeam.io",
    signIn: "person",
    scopes: ["access:mcp"],
  },
  {
    id: "outersignal",
    title: "OuterSignal",
    url: "https://app.outersignal.com/api/mcp",
    site: "https://www.outersignal.com",
    signIn: "person",
  },
  {
    id: "brand24",
    title: "Brand24",
    url: "https://mcp.brand24.com/v1/mcp",
    site: "https://brand24.com",
    signIn: "person",
    scopes: ["projects:read"],
  },
  {
    id: "meta-ads",
    title: "Meta Ads",
    url: "https://mcp.facebook.com/ads",
    site: "https://www.facebook.com",
    signIn: "person",
  },
  {
    id: "loop-returns",
    title: "Loop Returns",
    url: "https://api.loopreturns.com/mcp",
    site: "https://www.loopreturns.com",
    signIn: "person",
  },
  {
    id: "motion",
    title: "Motion Creative Analytics",
    url: "https://projects.motionapp.com/mcp",
    site: "https://motionapp.com",
    signIn: "person",
  },
  {
    id: "postscript",
    title: "Postscript",
    url: "https://mcp.postscript.io/mcp",
    site: "https://postscript.io",
    signIn: "person",
    scopes: ["mcp:analytics.read"],
  },
  {
    id: "quickbooks",
    title: "QuickBooks Online",
    url: "https://mcp.quickbooks.intuit.com/mcp",
    site: "https://quickbooks.intuit.com",
    signIn: "person",
    needsClient: true,
    clientNote:
      "Register an AI app with Intuit and get approval for MCP access. Use the production client ID and secret. This connects to live company data.",
  },
  {
    id: "rivo",
    title: "Rivo",
    url: "https://developer-api.rivo.io/merchant-mcp/mcp",
    site: "https://www.rivo.io",
    signIn: "key",
    note: "In Rivo, go to Settings → Developer Toolkit and generate an MCP API key. Everyone in the workspace uses the same key.",
  },
  {
    id: "tiktok-business",
    title: "TikTok for Business",
    url: "https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat",
    site: "https://ads.tiktok.com",
    signIn: "person",
  },
];

/** The app to register for a server, where its provider takes one ready-made. */
export const providerApp = (
  { id }: Pick<KnownMcpServer, "id">,
  redirectUrl: string,
): McpProviderApp | undefined => (id === "slack" ? slackApp(redirectUrl) : undefined);

/** What decides which provider's client a server uses. */
interface ClientUser {
  readonly url: string;
  readonly signIn: McpSignIn;
  readonly clientId?: string | undefined;
}

/**
 * The provider whose servers can all use one client and its secret, for a server at one of the
 * exact addresses above. Any other address is anyone's, so it never gets another server's secret.
 */
export const sharedProvider = ({ url, signIn }: ClientUser): KnownMcpServer["provider"] =>
  signIn === "person" ? KNOWN_MCP_SERVERS.find((known) => known.url === url)?.provider : undefined;

/** The servers that already use a client of the same provider, in their order. */
export function withClientOf<T extends ClientUser>(
  server: ClientUser,
  servers: readonly T[],
): (T & { readonly clientId: string })[] {
  const provider = sharedProvider(server);
  return servers.flatMap((each) =>
    provider !== undefined && each.clientId !== undefined && sharedProvider(each) === provider
      ? [{ ...each, clientId: each.clientId }]
      : [],
  );
}
