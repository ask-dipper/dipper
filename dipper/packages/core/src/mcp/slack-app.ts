// The Slack app that lets people sign in to Slack's MCP server, as the manifest Slack makes one from
// (https://docs.slack.dev/reference/app-manifest). Browser-safe.
import type { McpProviderApp } from "./schema.ts";

/** Reading public channels and who people are. Dipper asks for exactly what the app allows. */
export const SLACK_SCOPES = [
  "search:read.public",
  "search:read.users",
  "channels:history",
  "channels:read",
  "users:read",
];

/** The app for a workspace whose people come back to this address after signing in. */
export function slackApp(redirectUrl: string): McpProviderApp {
  const manifest = {
    display_information: {
      name: "Dipper",
      description: "Lets people use Slack from Dipper’s chat, each as themselves.",
    },
    oauth_config: { redirect_urls: [redirectUrl], scopes: { user: SLACK_SCOPES } },
    settings: { is_mcp_enabled: true },
  };
  // Spaces go as %20: a page that reads the address itself may leave a + as it is.
  const filled = encodeURIComponent(JSON.stringify(manifest));
  return {
    url: `https://api.slack.com/apps?new_app=1&manifest_json=${filled}`,
    manifest: JSON.stringify(manifest, null, 2),
  };
}
