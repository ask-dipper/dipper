import type { Meta, StoryObj } from "@storybook/react-vite";
import { DashboardPage } from "./DashboardPage";
import { HomePage } from "./HomePage";
import { bigHubApps } from "@/data/sample";

/** Whole screens at laptop size (1440 × 900). Use Mode and Accent in the toolbar for dark mode and the presets. */
const meta: Meta<typeof DashboardPage> = {
  title: "Screens/Dashboard",
  component: DashboardPage,
};
export default meta;
type Story = StoryObj<typeof DashboardPage>;

export const Default: Story = {};

export const ChatEmpty: Story = { name: "Chat: new conversation", args: { chat: "empty" } };

export const ChatWorking: Story = { name: "Chat: working", args: { chat: "working" } };

export const ChatAnswered: Story = { name: "Chat: answered", args: { chat: "answered" } };

export const SearchOpen: Story = { name: "Search open: typed", args: { search: "returns" } };

export const SearchEmpty: Story = { name: "Search open: empty", args: { search: "" } };

export const DateOpen: Story = { name: "Date filter open", args: { open: "date" } };

export const CompareOpen: Story = { name: "Compare menu open", args: { open: "compare" } };

export const SettingsOpen: Story = { name: "App and hub settings open", args: { open: "settings" } };

export const BadgeHover: Story = { name: "Change badge hover", args: { open: "badge" } };

export const BigHub: Story = { name: "Hub with 10 apps", args: { apps: bigHubApps } };

export const BigHubChat: Story = { name: "Hub with 10 apps: chat open", args: { apps: bigHubApps, chat: "answered" } };

export const Loading: Story = { args: { tiles: "loading" } };

export const MixedStates: Story = {
  name: "Tiles load and fail on their own",
  args: { odd: { 1: "error", 3: "loading", 11: "empty" } },
};

export const Home: StoryObj = { render: () => <HomePage /> };
