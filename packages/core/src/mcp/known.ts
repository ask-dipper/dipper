// Servers whose address and sign-in Dipper knows, so adding one is a click (concept/mcp-servers.md).
// Any other server is added by its address. Browser-safe.
import type { KnownMcpServer } from "./schema.ts";

const GOOGLE = "https://www.googleapis.com/auth";
const GOOGLE_NOTE =
  "In Google Cloud, turn on the product’s API and its MCP API, then create a Web application OAuth client for an AI-powered agent.";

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
    note: `${GOOGLE_NOTE} This server writes drafts and doesn’t send mail.`,
  },
  {
    id: "google-drive",
    title: "Google Drive",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    site: "https://drive.google.com",
    signIn: "person",
    needsClient: true,
    scopes: [`${GOOGLE}/drive.readonly`],
    note: GOOGLE_NOTE,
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
    note: GOOGLE_NOTE,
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
    note: "Create an internal Slack app for your workspace first.",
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
    note: "Create an MCP connector in HubSpot’s Development settings first.",
  },
  {
    id: "stripe",
    title: "Stripe",
    url: "https://mcp.stripe.com",
    site: "https://stripe.com",
    signIn: "person",
  },
];
