// Review and an app's heading with a draft, with made-up changes.
import type { CustomSavedChecks, DraftView } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { DRAFT_ACTIONS, draftView } from "../../../test/client/fake-api.ts";
import { WEEKLY_SALES } from "../../../stories/sample.ts";
import { AppHeading } from "../pages/app/app-heading.tsx";
import { PageHeading } from "./heading.tsx";
import { Review } from "./review.tsx";

const ignore = (): void => undefined;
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
    actions: DRAFT_ACTIONS,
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

/** The app is shared with people who can't see a metric the draft adds, so Publish waits. */
export const SharedTooWidely: Story = {
  args: {
    view: {
      ...DRAFT,
      problems: ["The app is shared with marketing, which can't see margins.gross_margin."],
    },
  },
};

const NEEDS_CUBE: DraftView = {
  ...DRAFT,
  draws: true,
  problems: ["Component rev_trend: orders.value isn't in the Cube model."],
  cubeDrafts: {
    drafts: [{ kind: "cube.edit", name: "orders", version: 2 }],
    warnings: [],
    needed: [{ kind: "cube.edit", name: "orders", version: 2 }],
  },
};

/** Only an unpublished cube change stands in the way, so it is published with the app. */
export const PublishedTogether: Story = { args: { view: NEEDS_CUBE } };

/** A published app's draft whose changes were all undone: there is nothing to publish. */
export const NoChanges: Story = { args: { view: { ...DRAFT, changes: [] } } };

/** Discard says what becomes of the records entered in the draft. */
export const DiscardingRecords: Story = {
  args: {
    view: {
      ...DRAFT,
      discard: {
        tables: [
          { table: "cards", count: 2 },
          { table: "notes", count: 1 },
        ],
        says: "This draft has 2 records in cards and 1 record in notes. Discarding keeps them for 30 days, so they can be restored.",
      },
    },
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole("button", { name: "Discard draft…" }));
  },
};

/** Cube was slow, so what a publish would refuse isn't known yet. */
export const Unchecked: Story = {
  args: {
    view: {
      ...DRAFT,
      unchecked:
        "Dipper couldn't finish checking this draft against your data. Publishing checks it again.",
    },
  },
};

const NO_CAPABILITY = { added: [], removed: [], unchanged: [] };
const customDraft = (saved: CustomSavedChecks, problems: string[] = []): DraftView => ({
  ...DRAFT,
  problems,
  customReview: {
    files: [{ path: "src/App.tsx", status: "modified", bytes: 420 }],
    capabilities: {
      datasets: NO_CAPABILITY,
      queries: NO_CAPABILITY,
      preferences: "unchanged",
      tables: NO_CAPABILITY,
      functions: NO_CAPABILITY,
      actions: NO_CAPABILITY,
      hasAdditions: false,
      hasChanges: false,
    },
    migrations: { ok: true, changes: [], problems: [] },
    checks: [{ name: "Table migrations", status: "pass", detail: "No schema changes." }],
    tables: [],
    saved,
  },
});
const MARGIN = "tests/margin.test.ts";
const PERIOD = "tests/period.interaction.json";

/** A custom app whose saved checks haven't run since its last change. */
export const ChecksNotRun: Story = {
  args: {
    view: customDraft(
      {
        checks: [
          { path: MARGIN, status: "not_run", live: false, problems: [] },
          { path: PERIOD, status: "not_run", live: false, problems: [] },
        ],
      },
      ["The saved checks haven't run on this version. Run them in Review or with app.custom.test."],
    ),
  },
};

/** A small test failed, which blocks publishing. */
export const CheckFailed: Story = {
  args: {
    view: customDraft(
      {
        ranAt: ago(3),
        by: "maya@acme.com",
        checks: [
          {
            path: MARGIN,
            status: "failed",
            live: false,
            problems: ["takes the discount off: Expected exactly 90, got 100."],
          },
          { path: PERIOD, status: "passed", live: true, problems: [] },
        ],
      },
      [`${MARGIN} failed. takes the discount off: Expected exactly 90, got 100.`],
    ),
  },
};

/** A check failed against live data, so the person must accept it before publishing. */
export const LiveCheckFailed: Story = {
  args: {
    view: customDraft({
      ranAt: ago(3),
      by: "maya@acme.com",
      checks: [
        { path: MARGIN, status: "passed", live: false, problems: [] },
        {
          path: PERIOD,
          status: "failed",
          live: true,
          problems: ["Step 2, click “Update”: query: Cube didn't answer."],
        },
      ],
    }),
  },
};

const HEADING = <AppHeading title="Weekly sales" look={{ icon: "globe", color: "sky" }} />;

/** The heading an editor sees on an app with a draft. */
export const Heading: Story = {
  render: (args) => <PageHeading {...args} heading={HEADING} />,
};

/** An app that was never published. */
export const HeadingNeverPublished: Story = {
  args: { view: { ...DRAFT, published: false } },
  render: (args) => <PageHeading {...args} heading={HEADING} />,
};
