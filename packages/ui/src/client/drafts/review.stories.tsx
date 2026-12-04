// Review and an app's heading with a draft, with made-up changes.
import type { DraftView } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { draftView } from "../../../test/client/fake-api.ts";
import { WEEKLY_SALES } from "../../../stories/sample.ts";
import { AppHeading } from "../pages/app/app-heading.tsx";
import { DraftHeading } from "./heading.tsx";
import { Review } from "./review.tsx";
import type { DraftActions } from "./use-draft.ts";

const ignore = (): void => undefined;
const actions: DraftActions = {
  busy: false,
  problem: undefined,
  undo: ignore,
  undoLast: ignore,
  edit: async () => Promise.resolve(),
  publish: ignore,
  discard: ignore,
};

const now = Date.now();
const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString();

const DRAFT: DraftView = draftView(WEEKLY_SALES, {
  version: 4,
  updatedAt: ago(12),
  changes: [
    { id: "c1", by: "li@acme.com", at: ago(190), summary: "add input channel" },
    { id: "c2", by: "maya@acme.com", at: ago(12), summary: "resize Revenue trend" },
  ],
});

const DRIFTED: DraftView = { ...DRAFT, drift: true };

const meta = {
  title: "Drafts/Review",
  component: Review,
  args: {
    view: DRAFT,
    title: "Weekly sales",
    timezone: "America/New_York",
    actions,
    onClose: ignore,
  },
} satisfies Meta<typeof Review>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Each change with who made it, ready to publish. */
export const Changes: Story = {};

/** The published app changed outside the draft, which publishing replaces. */
export const Drifted: Story = { args: { view: DRIFTED } };

/** The draft doesn't check, so Publish waits. */
export const Problems: Story = {
  args: {
    view: {
      ...DRAFT,
      app: null,
      problems: ["Component rev_trend reads dataset weekly, which doesn't exist."],
    },
  },
};

const HEADING = <AppHeading title="Weekly sales" look={{ icon: "globe", color: "sky" }} />;

/** The heading an editor sees on an app with a draft. */
export const Heading: Story = {
  render: (args) => <DraftHeading {...args} heading={HEADING} />,
};

/** An app that was never published. */
export const HeadingNeverPublished: Story = {
  args: { view: { ...DRAFT, published: false } },
  render: (args) => <DraftHeading {...args} heading={HEADING} />,
};
