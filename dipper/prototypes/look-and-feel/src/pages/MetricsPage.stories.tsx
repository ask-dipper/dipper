import type { Meta, StoryObj } from "@storybook/react-vite";
import { MetricsPage } from "./MetricsPage";

/** Definitions only: title, meaning, other names, what it splits by, and where it's used. */
const meta: Meta<typeof MetricsPage> = {
  title: "Screens/Metrics",
  component: MetricsPage,
};
export default meta;
type Story = StoryObj<typeof MetricsPage>;

export const Default: Story = { name: "Net revenue picked (admin)" };

export const Viewer: Story = { name: "Return rate picked (not an admin)", args: { admin: false, metric: "return_rate" } };
