import type { Meta, StoryObj } from "@storybook/react-vite";
import template from "./maintenance.html?raw";
import { maintenancePage } from "./maintenance.ts";

const meta = {
  title: "States/Maintenance",
  parameters: { layout: "fullscreen" },
  render: ({ updating, elapsedMs }: { updating: boolean; elapsedMs: number }) => (
    <iframe
      className="block h-dvh w-full border-0"
      title="Dipper maintenance"
      sandbox="allow-scripts"
      srcDoc={maintenancePage(template, updating, elapsedMs)}
    />
  ),
} satisfies Meta<{ updating: boolean; elapsedMs: number }>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Updating: Story = { args: { updating: true, elapsedMs: 0 } };
export const Restarting: Story = { args: { updating: false, elapsedMs: 0 } };
export const TakingLonger: Story = { args: { updating: true, elapsedMs: 600_000 } };
