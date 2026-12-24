import type { Meta, StoryObj } from "@storybook/react-vite";
import { AppsPage } from "./AppsPage";

/** The Apps page at laptop size: find and open any app or hub. Click the rail and filters to try it. */
const meta: Meta<typeof AppsPage> = {
  title: "Screens/Apps",
  component: AppsPage,
};
export default meta;
type Story = StoryObj<typeof AppsPage>;

export const Default: Story = { name: "All apps (editor)" };

export const Viewer: Story = { name: "All apps (viewer)", args: { editor: false } };

export const Hub: Story = { name: "Hub picked", args: { scope: { hub: "sales" } } };

export const Recent: Story = { name: "Recently opened", args: { filter: "recent" } };

export const Drafts: Story = { args: { filter: "drafts" } };

export const NoMatch: Story = { name: "Search with no match", args: { query: "cohorts" } };

export const Archived: Story = { args: { scope: "archived" } };

export const NewApp: Story = { name: "New app: chat open", args: { chat: "app" } };

export const NewHub: Story = { name: "New hub: chat open", args: { chat: "hub" } };

export const AccountMenu: Story = { name: "Avatar menu open", args: { accountOpen: true } };
