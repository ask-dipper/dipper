import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  createSlideFromLayout,
  SLIDE_LAYOUTS,
  type SlideCommentThread,
} from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { SlidesPage, type SlidesPageProps } from "./slides-page.tsx";
import type { DeckComments } from "./deck-comments.ts";
import { SlideCanvas } from "./slide-canvas.tsx";
import {
  ACME_REVIEW_DECK,
  QA_ISSUES_DECK,
  SAMPLE_ASSETS,
  SAMPLE_COMMENTS,
  SAMPLE_DATASETS,
  SAMPLE_DATASETS_BY_PERIOD,
} from "../../../stories/sample-deck.ts";

const meta: Meta<typeof SlidesPage> = {
  title: "Slides/Deck",
  component: SlidesPage,
  parameters: { layout: "fullscreen" },
};

export default meta;
type Story = StoryObj<typeof SlidesPage>;

/** Comments kept on the page, all written by Maya. */
function useStoryComments(initial: readonly SlideCommentThread[]): DeckComments {
  const [threads, setThreads] = useState(initial);
  const at = "2026-10-31T17:00:00Z";
  const message = (id: string, text: string) =>
    ({ id, author: "maya.chen@acme.com", role: "person", text, at }) as const;
  const save = async (next: readonly SlideCommentThread[]) => {
    setThreads(next);
    return Promise.resolve(next);
  };
  const change = async (
    id: string,
    patch: (thread: SlideCommentThread) => Partial<SlideCommentThread>,
  ) => save(threads.map((each) => (each.id === id ? { ...each, ...patch(each) } : each)));
  return {
    threads,
    add: async (anchor, text, aimedAtDipper) => {
      const id = `new_${String(threads.length)}`;
      return save([
        {
          id,
          appId: "story",
          anchor,
          status: "open",
          aimedAtDipper,
          createdAt: at,
          messages: [message(`${id}_m`, text)],
        },
        ...threads,
      ]);
    },
    reply: async (id, text) =>
      change(id, ({ messages }) => ({
        messages: [...messages, message(`${id}_${String(messages.length)}`, text)],
      })),
    resolve: async (id, resolved) => change(id, () => ({ status: resolved ? "resolved" : "open" })),
  };
}

function StoryDeck({
  threads = [],
  ...props
}: Omit<SlidesPageProps, "comments"> & {
  readonly threads?: readonly SlideCommentThread[];
}): ReactNode {
  const comments = useStoryComments(threads);
  return <SlidesPage {...props} comments={comments} onSendToDipper={() => undefined} />;
}

export const MonthlyBusinessReview: Story = {
  name: "Monthly business review (Editor)",
  render: () => (
    <div className="h-screen">
      <StoryDeck
        appId="october-review"
        title="October business review"
        deck={ACME_REVIEW_DECK}
        datasets={SAMPLE_DATASETS}
        datasetsByPeriod={SAMPLE_DATASETS_BY_PERIOD}
        initialPeriod="Oct 2026"
        assets={SAMPLE_ASSETS}
        threads={SAMPLE_COMMENTS}
        editable
      />
    </div>
  ),
};

export const SpatialCommentsReview: Story = {
  name: "Spatial comments & Dipper review",
  render: () => (
    <div className="h-screen">
      <StoryDeck
        appId="october-review"
        title="October business review"
        deck={ACME_REVIEW_DECK}
        datasets={SAMPLE_DATASETS}
        datasetsByPeriod={SAMPLE_DATASETS_BY_PERIOD}
        initialPeriod="Oct 2026"
        initialSlideId="s3"
        assets={SAMPLE_ASSETS}
        threads={SAMPLE_COMMENTS}
        initialCommentsOpen
        editable
      />
    </div>
  ),
};

export const BrandThemesAndLayouts: Story = {
  name: "Workspace brand themes & company layouts",
  render: () => (
    <div className="h-screen">
      <StoryDeck
        appId="october-review"
        title="October business review"
        deck={ACME_REVIEW_DECK}
        datasets={SAMPLE_DATASETS}
        datasetsByPeriod={SAMPLE_DATASETS_BY_PERIOD}
        initialPeriod="Oct 2026"
        assets={SAMPLE_ASSETS}
        initialBrandOpen
        editable
      />
    </div>
  ),
};

export const FrozenBoardDeck: Story = {
  name: "Frozen board deck (Approved snapshot)",
  render: () => (
    <div className="h-screen">
      <StoryDeck
        appId="q3-board-deck"
        title="Q3 Board Deck"
        deck={{
          ...ACME_REVIEW_DECK,
          frozen: {
            at: "2026-10-31",
            by: "maya@acme.com",
            label: "Approved Oct 31",
            datasets: Object.fromEntries(
              Object.entries(SAMPLE_DATASETS).map(([k, v]) => [
                k,
                { columns: [...v.columns], rows: v.rows.map((r) => ({ ...r })) },
              ]),
            ),
          },
        }}
        datasets={SAMPLE_DATASETS}
        datasetsByPeriod={SAMPLE_DATASETS_BY_PERIOD}
        initialPeriod="Sep 2026"
        assets={SAMPLE_ASSETS}
        editable={false}
      />
    </div>
  ),
};

export const ViewerPresentMode: Story = {
  name: "Viewer & present mode",
  render: () => (
    <div className="h-screen">
      <StoryDeck
        appId="october-review"
        title="October business review"
        deck={ACME_REVIEW_DECK}
        datasets={SAMPLE_DATASETS}
        assets={SAMPLE_ASSETS}
        editable={false}
      />
    </div>
  ),
};

export const VisualQaIssues: Story = {
  name: "Visual QA diagnostics",
  render: () => (
    <div className="h-screen">
      <StoryDeck
        appId="qa-demo"
        title="Visual QA check demo"
        deck={QA_ISSUES_DECK}
        datasets={SAMPLE_DATASETS}
        assets={SAMPLE_ASSETS}
        editable
        initialShowQa
      />
    </div>
  ),
};

export const LayoutPresets: Story = {
  name: "Built-in layout presets",
  render: () => (
    <div className="grid grid-cols-1 gap-6 bg-background p-6 md:grid-cols-2">
      {SLIDE_LAYOUTS.map((layout, index) => (
        <div
          key={layout.name}
          className="flex flex-col gap-2 rounded-card border border-border bg-card p-3"
        >
          <div className="flex items-baseline justify-between">
            <span className="text-label font-semibold text-foreground">{layout.label}</span>
            <span className="text-caption text-muted-foreground">{layout.description}</span>
          </div>
          <SlideCanvas
            slide={createSlideFromLayout(`preset_${String(index)}`, layout.name)}
            slideIndex={index}
            slideCount={SLIDE_LAYOUTS.length}
            context={{ datasets: SAMPLE_DATASETS, assets: SAMPLE_ASSETS }}
          />
        </div>
      ))}
    </div>
  ),
};
