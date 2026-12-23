import type { Meta, StoryObj } from "@storybook/react-vite";
import { AutomationsPage } from "./AutomationsPage";

/** Every automation someone can see, with its trigger, destination, and last run. */
const meta: Meta<typeof AutomationsPage> = {
  title: "Screens/Automations",
  component: AutomationsPage,
};
export default meta;
type Story = StoryObj<typeof AutomationsPage>;

export const Default: Story = {};

export const Paused: Story = { args: { filter: "paused" } };

export const New: Story = { name: "New automation: chat open", args: { chat: true } };
