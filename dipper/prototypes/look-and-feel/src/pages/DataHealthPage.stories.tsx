import type { Meta, StoryObj } from "@storybook/react-vite";
import { DataHealthPage } from "./DataHealthPage";

/** Plain status for everyone: how current each source is, and who fixes a problem. */
const meta: Meta<typeof DataHealthPage> = {
  title: "Screens/Data health",
  component: DataHealthPage,
};
export default meta;
type Story = StoryObj<typeof DataHealthPage>;

export const Default: Story = {};
