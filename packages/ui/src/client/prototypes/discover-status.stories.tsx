import { connectorKeyLabels, type Listing } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ConnectorGroups } from "../pages/discover/connector-groups.tsx";

function tool(
  name: string,
  title: string,
  key: keyof typeof connectorKeyLabels = "Missing",
  active = 0,
  total = 1,
): Listing {
  return {
    id: `connector:${name}`,
    title,
    category: "Connectors",
    description: "",
    author: "Dipper",
    audience: "Workspace",
    action: "Review sources",
    ready: true,
    library: [],
    saved: false,
    requirements: [],
    connector: { active, total, key },
    status: connectorKeyLabels[key],
  };
}
const items = [
  tool("bigquery", "BigQuery", "Set"),
  tool("extensiv", "Extensiv"),
  tool("fairing", "Fairing"),
  tool("ga4", "GA4"),
  tool("google_ads", "Google Ads", "Set"),
  tool("google_search_console", "Google Search Console"),
  tool("google_sheets", "Google Sheets", "Set", 1),
  tool("gorgias", "Gorgias"),
  tool("impact_radius", "Impact Radius", "Set"),
  tool("klaviyo", "Klaviyo", "Set"),
  tool("loop_returns", "Loop Returns", "Set", 1),
  tool("meta_ads", "Meta Ads", "Set", 4, 4),
  tool("northbeam", "Northbeam"),
  tool("okendo", "Okendo"),
  tool("postscript", "Postscript"),
  tool("rivo", "Rivo"),
  tool("roster", "Roster", "Set"),
  tool("shopify", "Shopify", "Set", 7, 13),
  tool("snowflake", "Snowflake"),
  tool("tiktok_ads", "TikTok Ads"),
  tool("veracore", "VeraCore"),
];
const meta = {
  title: "Prototypes/Discover status",
  component: ConnectorGroups,
  args: { items, preview: false },
  decorators: [
    (Story) => (
      <main className="mx-auto max-w-6xl p-4">
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Connectors</h2>
        <Story />
      </main>
    ),
  ],
} satisfies Meta<typeof ConnectorGroups>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ByStatus: Story = {};
export const Explore: Story = { args: { preview: true } };
export const MixedKeys: Story = {
  args: {
    items: [
      tool("shopify", "Shopify", "Partial", 7, 13),
      tool("ga4", "GA4", "Unknown"),
      tool("other", "Custom integration", "Partial"),
    ],
  },
};
