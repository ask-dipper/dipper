import type { Suggestion } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { MetricsProvider, metricsByName } from "../components/metric-card.tsx";
import { proposalApi, ReviewSuggestion } from "./suggestions.tsx";

const note: Suggestion = {
  id: "suggestion:example",
  at: "2026-11-20T00:00:00Z",
  audience: "Workspace",
  homeTitle: "Standalone",
  reason: "A return from an earlier order can make a launch day look worse than it was.",
  source: "Your guidance in this chat and the definitions of Net revenue and Returns.",
  conflict: false,
  proposed: {
    home: "standalone",
    type: "Convention",
    title: "Which date to use for revenue",
    body: "**Marketing and Product:** Report [net revenue](metric:sales.net_revenue) by order date. Later refunds reduce the original day’s revenue.\n\n**Finance:** Count [returns](metric:sales.returns) on the day they’re processed, even if the order was placed earlier.",
    inclusion: "Always include",
    days: 180,
    onChange: false,
  },
};

const meta = {
  title: "Chat/Suggested note",
  component: ReviewSuggestion,
  args: { item: note },
  beforeEach: () => {
    const { approve, dismiss } = proposalApi;
    proposalApi.approve = async () => Promise.resolve();
    proposalApi.dismiss = async () => Promise.resolve();
    return () => {
      proposalApi.approve = approve;
      proposalApi.dismiss = dismiss;
    };
  },
  decorators: [
    (Story) => (
      <MetricsProvider value={metricsByName(ACME_METRICS.metrics)}>
        <Story />
      </MetricsProvider>
    ),
  ],
} satisfies Meta<typeof ReviewSuggestion>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Workspace: Story = {};

const revision: Suggestion = {
  ...note,
  homeTitle: "Weekly sales",
  audience: "People who can open the app",
  proposed: { ...note.proposed, home: "app:weekly-sales", onChange: true },
  current: {
    ...note.proposed,
    home: "app:weekly-sales",
    title: "Launch reports",
    body: "Use the order date when comparing launches.",
    inclusion: "Reference",
    days: 90,
  },
};

export const Revision: Story = { args: { item: revision } };
export const ChangedSinceReview: Story = { args: { item: { ...revision, conflict: true } } };
