// The G hint (go-hint.tsx): after G, after G then D, after G then S, after G then J, and after G for
// someone who may not open the Data page.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { GoHint } from "./go-hint.tsx";

const meta = {
  title: "Shell/G hint",
  component: GoHint,
  parameters: { layout: "centered" },
} satisfies Meta<typeof GoHint>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Someone who can reach everything: a developer and an admin, with the chat. */
const ALL = { data: true, chat: true, layers: true, admin: true };

export const AfterG: Story = { args: { waiting: "g", reach: ALL } };

export const AfterGThenD: Story = { args: { waiting: "gd", reach: ALL } };

export const AfterGThenS: Story = { args: { waiting: "gs", reach: ALL } };

export const WithoutData: Story = {
  args: { waiting: "g", reach: { data: false, chat: true, layers: false, admin: false } },
};

export const AfterGThenJ: Story = { args: { waiting: "gj", reach: ALL } };
