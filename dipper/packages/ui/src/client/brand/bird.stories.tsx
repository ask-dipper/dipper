import type { Meta, StoryObj } from "@storybook/react-vite";
import { Dipping } from "../states/dipping.tsx";
import { Bird } from "./bird.tsx";
import { Pond } from "./pond.tsx";

const meta = { title: "Brand/Bird", component: Bird } satisfies Meta<typeof Bird>;
export default meta;

type Story = StoryObj<typeof meta>;

/** The size in the top bar. */
export const TopBar: Story = { args: { title: "Dipper" } };

/** The size of the chat avatar. */
export const ChatAvatar: Story = { args: { size: 48, title: "Dipper" } };

/** While the agent works: it glances up, dips, waits, and dips again, with a ripple at each dip. */
export const Working: Story = { args: { size: 48, title: "Dipper is working", working: true } };

/** Holding still in the chat: it blinks now and then. */
export const Blinking: Story = { args: { size: 88, blinks: true } };

/** Everything is done. */
export const Happy: Story = { args: { size: 88, happy: true } };

export const Sizes: Story = {
  render: () => (
    <div className="flex items-end gap-6">
      {[16, 24, 32, 48, 96].map((size) => (
        <Bird key={size} size={size} />
      ))}
    </div>
  ),
};

/** Beside the name, where the bird itself needs no name for screen readers. */
export const WithName: Story = {
  render: () => (
    <div className="flex items-center gap-2 text-title font-semibold">
      <Bird />
      Dipper
    </div>
  ),
};

/** An empty app's picture: the bird at the edge of its pond, with rings spreading on the water. */
export const AtThePond: Story = { render: () => <Pond /> };

/** An app's or hub's page while it opens. */
export const DippingForNumbers: Story = { render: () => <Dipping /> };
