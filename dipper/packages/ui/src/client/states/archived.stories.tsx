// The page a link to an archived app opens.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ArchivedPage } from "./archived.tsx";

const meta = {
  title: "States/Archived",
  component: ArchivedPage,
  parameters: { layout: "fullscreen" },
  args: {
    clock: { now: new Date("2026-11-10T12:00:00Z"), timezone: "America/New_York" },
    by: "maya@acme.com",
    at: "2026-11-03T15:04:05Z",
    canRestore: true,
    onRestore: () => undefined,
  },
  render: (args) => (
    <div className="flex min-h-screen flex-col bg-background">
      <ArchivedPage {...args} />
    </div>
  ),
} satisfies Meta<typeof ArchivedPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** An editor gets Restore. */
export const Editor: Story = {};

/** A viewer only goes back to Apps. */
export const Viewer: Story = { args: { canRestore: false } };

/** Restore failed, and says why. */
export const RestoreFailed: Story = {
  args: { problem: "Sign in to Dipper to change anything." },
};
