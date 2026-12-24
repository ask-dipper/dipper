import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChatPanel } from "./ChatPanel";

const meta: Meta<typeof ChatPanel> = {
  title: "Chat/Panel",
  component: ChatPanel,
  decorators: [(Story) => <div className="flex h-screen justify-end bg-page">{<Story />}</div>],
  argTypes: { state: { control: "inline-radio", options: ["empty", "working", "answered"] } },
};
export default meta;
type Story = StoryObj<typeof ChatPanel>;

export const Empty: Story = { args: { state: "empty" } };
export const Working: Story = { args: { state: "working" } };
export const Answered: Story = { args: { state: "answered" } };
