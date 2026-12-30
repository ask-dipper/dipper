// The New app page, for an editor, someone who makes notebooks, and a server with no chat.
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { templatesApi } from "../../../../stories/templates.ts";
import { AdminHelpProvider, type AdminHelp } from "../../data/admin-help.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { NewAppPage } from "./new-app.tsx";
import { TemplatePage } from "./template-page.tsx";

const created = async () => Promise.resolve({ path: "/apps/new" });
const chat = { conversations: [], ask: () => undefined, open: () => undefined };

const meta = {
  title: "Pages/New app",
  component: NewAppPage,
  parameters: { layout: "fullscreen" },
  args: {
    api: { createWorkbook: created, createAnalysis: created, ...templatesApi },
    makesAnalyses: true,
  },
  decorators: [(Story) => <PageChatProvider value={chat}>{Story()}</PageChatProvider>],
} satisfies Meta<typeof NewAppPage>;
export default meta;

type Story = StoryObj<typeof meta>;

export const EveryKind: Story = {};

/** An editor who can't read the warehouse makes no notebooks. */
export const Editor: Story = { args: { makesAnalyses: false } };

const withoutChat =
  (help: AdminHelp): Decorator =>
  (Story) => (
    <PageChatProvider value={undefined}>
      <AdminHelpProvider value={help}>{Story()}</AdminHelpProvider>
    </PageChatProvider>
  );

/** Only what needs no chat, and who can set chat up. */
export const NoChat: Story = {
  args: { makesAnalyses: false },
  decorators: [withoutChat({ admin: false, admins: ["maya@acme.com"], chatOff: "not_set_up" })],
};

/** An admin gets the way to the settings. */
export const NoChatAsAdmin: Story = {
  decorators: [withoutChat({ admin: true, admins: ["maya@acme.com"], chatOff: "off" })],
};

/** One template, before someone uses it. */
export const Template: Story = {
  render: () => <TemplatePage api={templatesApi} id="weekly-numbers" />,
};
