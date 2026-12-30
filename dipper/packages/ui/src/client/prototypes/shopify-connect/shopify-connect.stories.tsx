// PROTOTYPE. A guided setup for a merchant connecting their own Shopify store. Which layout suits
// someone going back and forth between Dipper and Shopify? Nothing here is saved or sent.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Checklist, InChat, OneAtATime } from "./layouts.tsx";
import { OUTCOMES } from "./setup.ts";

const meta = {
  title: "Prototypes/Connect Shopify",
  component: OneAtATime,
  parameters: { layout: "fullscreen" },
  args: { outcome: "connected" },
  argTypes: {
    outcome: {
      name: "Connection test finds",
      control: "radio",
      options: OUTCOMES,
    },
    start: { table: { disable: true } },
  },
} satisfies Meta<typeof OneAtATime>;
export default meta;

type Story = StoryObj<typeof meta>;

export const OptionAOneAtATime: Story = { name: "Option A: One step at a time" };

export const OptionBChecklist: Story = {
  name: "Option B: Checklist and form",
  render: (args) => <Checklist {...args} />,
};

export const OptionCInChat: Story = {
  name: "Option C: In the chat",
  render: (args) => <InChat {...args} />,
};

export const ProblemFound: Story = {
  name: "A: Test finds a problem",
  args: { outcome: "no customer data", start: "connect" },
};
