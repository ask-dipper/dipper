// The ask box with Acme's made-up metrics. Type "orders" to see a word tagged, and "revenue",
// which names two metrics here, to see "Did you mean". Type @ to name a component of the open app,
// an app, a hub, a metric, or a page, and / at the start to run a skill.
import { ChatCatalogProvider, EMPTY_CATALOG } from "./chat-catalog.ts";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { ACME_SKILLS } from "../../../stories/sample-skills.ts";
import { AskBox } from "./ask-box.tsx";
import type { Places } from "./chat-catalog.ts";
import { MentionablesProvider } from "./mentions.ts";
import type { Mentionable } from "../page-chat.ts";
import { MetricsProvider, metricsByName } from "../components/metric-card.tsx";

/** Acme's metrics, with "revenue" as a word for gross revenue too. */
const METRICS = metricsByName(
  ACME_METRICS.metrics.map((metric) =>
    metric.name === "sales.gross_revenue"
      ? { ...metric, aliases: [...metric.aliases, "revenue"] }
      : metric,
  ),
);

const COMPONENTS: readonly Mentionable[] = [
  { id: "net_revenue", title: "Net revenue" },
  { id: "by_week", title: "Revenue by week" },
  { id: "top_products", title: "Top products" },
];

const PLACES: Places = {
  apps: [
    { id: "weekly-sales", title: "Weekly sales", look: { icon: "truck", color: "sky" } },
    { id: "daily-pulse", title: "Daily pulse", look: { color: "sage" } },
  ],
  hubs: [{ id: "sales", title: "Sales", look: { color: "honey" } }],
};

const meta = {
  title: "Chat/Ask box",
  component: AskBox,
  args: { placeholder: "Ask a question…", onSend: () => undefined },
  decorators: [
    (Story) => (
      <MetricsProvider value={METRICS}>
        <ChatCatalogProvider value={{ ...EMPTY_CATALOG, skills: ACME_SKILLS, places: PLACES }}>
          <MentionablesProvider value={COMPONENTS}>
            <div className="flex h-80 max-w-md flex-col justify-end bg-background p-6">
              <Story />
            </div>
          </MentionablesProvider>
        </ChatCatalogProvider>
      </MetricsProvider>
    ),
  ],
} satisfies Meta<typeof AskBox>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

/** "revenue" was chosen earlier in the conversation, so it is tagged without asking. */
export const ChoiceHeld: Story = {
  args: { said: ["How was [revenue](metric:sales.net_revenue) last week?"] },
};

/** "Ask about this" was chosen on a component, which the box holds as a chip. */
export const AboutAComponent: Story = {
  args: {
    about: { component: { id: "by_week", title: "Revenue by week" }, taken: () => undefined },
  },
};
