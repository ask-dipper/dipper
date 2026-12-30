// A spreadsheet's tabs, with the menu that adds one open while there is no chat.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { AdminHelpProvider } from "../data/admin-help.ts";
import { SheetTabs } from "./tabs.tsx";

const ignore = (): void => undefined;

const meta = {
  title: "Workbook/Tabs",
  component: SheetTabs,
  parameters: { layout: "fullscreen" },
  args: {
    gridId: "grid",
    tabs: [{ id: "sheet1", name: "Sheet1", kind: "sheet" }],
    active: "sheet1",
    select: ignore,
    actions: { blank: ignore, available: 1000, upload: async () => Promise.resolve() },
  },
  render: (args) => (
    <div className="flex min-h-screen flex-col justify-end bg-background">
      <SheetTabs {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Add sheet" }));
  },
} satisfies Meta<typeof SheetTabs>;
export default meta;

type Story = StoryObj<typeof meta>;

/** The menu says why company data is off, and who can change that. */
export const NoChat: Story = {
  decorators: [
    (Story) => (
      <AdminHelpProvider value={{ admin: false, admins: ["maya@acme.com"], chatOff: "not_set_up" }}>
        {Story()}
      </AdminHelpProvider>
    ),
  ],
};

/** An admin gets the way to the settings. */
export const NoChatAsAdmin: Story = {
  decorators: [
    (Story) => (
      <AdminHelpProvider value={{ admin: true, admins: ["maya@acme.com"], chatOff: "off" }}>
        {Story()}
      </AdminHelpProvider>
    ),
  ],
};
