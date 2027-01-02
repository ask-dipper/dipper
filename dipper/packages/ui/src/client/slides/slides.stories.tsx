import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  createSlideFromWorkspaceLayout,
  SLIDE_LAYOUTS,
  type DeckVisitor,
  type SlideCommentThread,
  type Slides,
  type ThemeResult,
} from "@dipper/core/browser";
import { useMemo, useState, type ReactNode } from "react";
import { SlidesPage, type SlidesPageProps } from "./slides-page.tsx";
import type { DeckComments } from "./deck-comments.ts";
import { SlideCanvas } from "./slide-canvas.tsx";
import {
  ACME_REVIEW_DECK,
  QA_ISSUES_DECK,
  SAMPLE_COMMENTS,
  SAMPLE_DATASETS,
  SAMPLE_IMAGES,
  sampleDeckApp,
} from "../../../stories/sample-deck.ts";
import { ACME_BRAND, BRAND_IMAGES, BRANDED_DECK } from "../../../stories/sample-brand.ts";
import { SamplePage } from "../../../stories/sample-page.tsx";
import { storyTheme } from "../../../stories/theme.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError, type AppApi } from "../api.ts";
import { useInputs } from "../data/use-inputs.ts";

const meta: Meta<typeof SlidesPage> = {
  title: "Slides/Deck",
  component: SlidesPage,
  parameters: { layout: "fullscreen" },
};

export default meta;
type Story = StoryObj<typeof SlidesPage>;

const at = "2026-10-31T17:00:00Z";
const MAYA_SAYS = { author: "maya.chen@acme.com", role: "person", at } as const;

/** Comments kept on the page, all written by Maya. */
function useStoryComments(initial: readonly SlideCommentThread[]): DeckComments {
  const [threads, setThreads] = useState(initial);
  const [unread, setUnread] = useState<readonly string[]>(["c3"]);
  const mine = threads.flatMap(({ messages }) =>
    messages.filter(({ author }) => author === "maya.chen@acme.com").map(({ id }) => id),
  );
  const message = (id: string, text: string) => ({ ...MAYA_SAYS, id, text });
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
    unread,
    editable: mine,
    deletable: mine,
    canComment: true,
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
    edit: async (id, edited, text) =>
      change(id, ({ messages }) => ({
        messages: messages.map((each) =>
          each.id === edited ? { ...each, text, editedAt: at } : each,
        ),
      })),
    remove: async (id, removed) =>
      save(
        threads.flatMap((each) => {
          const messages = each.messages.filter((said) => said.id !== removed);
          return each.id === id && messages.length === 0 ? [] : [{ ...each, messages }];
        }),
      ),
    see: (id) => {
      setUnread((now) => now.filter((each) => each !== id));
    },
    people: async () => Promise.resolve(["maya.chen@acme.com", "sam.rivera@acme.com"]),
  };
}

/** Returns the sample's rows, as the server would for these datasets. */
const STORY_API: AppApi = fakeApi({
  runDataset: async (_app, dataset) => {
    const result = SAMPLE_DATASETS[dataset];
    return result === undefined
      ? Promise.reject(new ApiError(`The deck has no dataset ${dataset}.`))
      : Promise.resolve(result);
  },
  options: async () => Promise.resolve({ options: [] }),
});

interface StoryDeckProps extends Pick<
  SlidesPageProps,
  | "editable"
  | "initialSlideId"
  | "initialCommentsOpen"
  | "initialBrandOpen"
  | "initialShowQa"
  | "initialBrandLibrary"
  | "onAddBrandFile"
> {
  readonly deck: Slides;
  readonly title: string;
  readonly look: ThemeResult;
  readonly threads?: readonly SlideCommentThread[];
  readonly visitors?: readonly DeckVisitor[];
  readonly images?: SlidesPageProps["images"];
}

function StoryDeck({
  deck,
  title,
  look,
  threads = [],
  visitors,
  images = SAMPLE_IMAGES,
  ...props
}: StoryDeckProps): ReactNode {
  const comments = useStoryComments(threads);
  const app = useMemo(() => sampleDeckApp("october-review", title, deck), [deck, title]);
  const { inputs, change } = useInputs(app, "monday", {});
  return (
    <div className="h-screen">
      <SlidesPage
        {...props}
        app={app}
        title={title}
        api={STORY_API}
        inputs={inputs}
        onChangeInput={change}
        images={images}
        theme={look}
        weekStart="monday"
        timezone="America/New_York"
        comments={comments}
        visitors={visitors}
        onSendToDipper={() => undefined}
      />
    </div>
  );
}

const TITLE = "October business review";

export const MonthlyBusinessReview: Story = {
  name: "Monthly business review (Editor)",
  render: (_args, { globals }) => (
    <StoryDeck
      title={TITLE}
      deck={ACME_REVIEW_DECK}
      look={storyTheme(globals)}
      threads={SAMPLE_COMMENTS}
      editable
    />
  ),
};

export const SpatialCommentsReview: Story = {
  name: "Spatial comments & Dipper review",
  render: (_args, { globals }) => (
    <StoryDeck
      title={TITLE}
      deck={ACME_REVIEW_DECK}
      look={storyTheme(globals)}
      threads={SAMPLE_COMMENTS}
      visitors={[
        { email: "sam.rivera@acme.com", slide: "s3", element: "s3_chart" },
        { email: "priya.nair@acme.com", slide: "s1" },
      ]}
      initialSlideId="s3"
      initialCommentsOpen
      editable
    />
  ),
};

export const BrandThemesAndLayouts: Story = {
  name: "Workspace brand themes & company layouts",
  render: (_args, { globals }) => (
    <StoryDeck
      title={TITLE}
      deck={BRANDED_DECK}
      images={BRAND_IMAGES}
      initialBrandLibrary={ACME_BRAND}
      onAddBrandFile={async (file) => Promise.resolve({ ...file, id: "brand-logo" })}
      look={storyTheme(globals)}
      initialBrandOpen
      editable
    />
  ),
};

const FROZEN_DECK: Slides = {
  ...ACME_REVIEW_DECK,
  frozen: {
    snapshot: "0b2f6c1e-5d57-4c1f-9a55-3f1f7f0f2a10",
    at: "2026-10-31T17:00:00.000Z",
    by: "maya.chen@acme.com",
    label: "Approved",
  },
};

export const FrozenBoardDeck: Story = {
  name: "Frozen board deck (Approved snapshot)",
  render: (_args, { globals }) => (
    <StoryDeck title="Q3 board deck" deck={FROZEN_DECK} look={storyTheme(globals)} />
  ),
};

export const ViewerPresentMode: Story = {
  name: "Viewer & present mode",
  render: (_args, { globals }) => (
    <StoryDeck title={TITLE} deck={ACME_REVIEW_DECK} look={storyTheme(globals)} />
  ),
};

export const VisualQaIssues: Story = {
  name: "Visual QA diagnostics",
  render: (_args, { globals }) => (
    <StoryDeck
      title="Visual QA check demo"
      deck={QA_ISSUES_DECK}
      look={storyTheme(globals)}
      editable
      initialShowQa
    />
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
          <SamplePage>
            <SlideCanvas
              slide={createSlideFromWorkspaceLayout(`preset_${String(index)}`, layout.name)}
              slideIndex={index}
              slideCount={SLIDE_LAYOUTS.length}
              context={{ images: SAMPLE_IMAGES }}
            />
          </SamplePage>
        </div>
      ))}
    </div>
  ),
};
