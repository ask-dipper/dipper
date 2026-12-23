// Stories for Document apps: Reader, Notebook, and Blank document inside AppView.
import type { App } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { sampleApi, WEEKLY_SALES } from "../../../stories/sample.ts";
import { storyTheme } from "../../../stories/theme.ts";
import { AppView } from "../app-view/app-view.tsx";
import { PageChatProvider, type PageChat } from "../page-chat.ts";
import { AppHeading } from "../pages/app/app-heading.tsx";

const keepInputs = (): void => undefined;
const noopEdit = async (): Promise<void> => Promise.resolve();
const noopBatch = async (): Promise<void> => Promise.resolve();
const storyChat: PageChat = {
  conversations: [],
  ask: () => undefined,
  open: () => undefined,
};

const REVIEW_DOC: App = {
  ...WEEKLY_SALES,
  id: "march-review",
  title: "March business review",
  icon: "file-text",
  color: "sky",
  document: {
    blocks: [
      {
        id: "intro",
        type: "text",
        text: "**Both channels grew in March**, bringing total net revenue to {{metric:totals:sales.net_revenue}} led by repeat wholesale orders.",
      },
      { id: "h_trend", type: "heading", text: "Revenue trend" },
      {
        id: "rev_block",
        type: "component",
        component: {
          id: "rev_trend",
          type: "line",
          title: "Net revenue",
          dataset: "revenue_weekly",
          y: ["sales.net_revenue"],
        },
        aside: "Growth accelerated in the last two weeks after restocking core SKUs.",
      },
      { id: "sep", type: "divider" },
      { id: "h_next", type: "heading", level: 2, text: "April focus" },
      {
        id: "b_one",
        type: "bullet",
        text: "Confirm wholesale reorder timing for **top accounts**.",
      },
      { id: "b_two", type: "bullet", text: "Keep weekly inventory checks in `sales.net_revenue`." },
      { id: "h_steps", type: "heading", level: 3, text: "Action items" },
      { id: "n_one", type: "numbered", text: "Lock Q2 wholesale allocation" },
      { id: "n_two", type: "numbered", text: "Review regional margin targets" },
    ],
  },
  layout: [],
};

const BLANK_DOC: App = {
  id: "blank-doc",
  title: "Untitled document",
  icon: "file-text",
  document: {
    blocks: [{ id: "b1", type: "text", text: "" }],
  },
  layout: [],
};

const meta = {
  title: "Pages/Document",
  component: AppView,
  parameters: { layout: "fullscreen" },
  args: {
    app: REVIEW_DOC,
    theme: storyTheme({}),
    weekStart: "monday",
    timezone: "America/New_York",
    api: sampleApi(),
    onInputsChange: keepInputs,
    heading: <AppHeading title={REVIEW_DOC.title} look={{ icon: "file-text", color: "sky" }} />,
  },
  render: (args, { globals }) => (
    <div className="flex min-h-screen flex-col">
      <AppView {...args} theme={storyTheme(globals)} />
    </div>
  ),
} satisfies Meta<typeof AppView>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Reader: Story = {};

export const Notebook: Story = {
  args: {
    edit: noopEdit,
    editBatch: noopBatch,
    canEdit: true,
  },
  render: (args, { globals }) => (
    <PageChatProvider value={storyChat}>
      <div className="flex min-h-screen flex-col">
        <AppView {...args} theme={storyTheme(globals)} />
      </div>
    </PageChatProvider>
  ),
};

export const Blank: Story = {
  args: {
    app: BLANK_DOC,
    heading: <AppHeading title={BLANK_DOC.title} look={{ icon: "file-text" }} />,
    edit: noopEdit,
    editBatch: noopBatch,
    canEdit: true,
  },
};
