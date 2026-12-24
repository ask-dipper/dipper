import type { Meta, StoryObj } from "@storybook/react-vite";
import { NOTES } from "../../../stories/sample.ts";
import { MarkdownText } from "./markdown.tsx";

const meta = {
  title: "Components/Markdown",
  component: MarkdownText,
  decorators: [
    (Story) => (
      <div className="h-64 max-w-md rounded-card bg-card p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MarkdownText>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Notes: Story = { args: { text: NOTES } };

export const Empty: Story = { args: { text: "" } };

/** Longer than its tile, so it scrolls. */
export const LongText: Story = {
  args: {
    text: [
      "# How Acme counts revenue",
      "## Sales",
      ...Array.from(
        { length: 6 },
        (_, index) =>
          `${String(index + 1)}. Net revenue counts each sale on the day of its order, and each return on the day it was processed, in New York time.`,
      ),
      "## Orders",
      "Orders count on the day they were placed, whatever happened to them later.",
    ].join("\n\n"),
  },
};

/** Raw HTML in the file is left out. */
export const RawHtml: Story = {
  args: { text: "Before the HTML.\n\n<marquee>Never drawn.</marquee>\n\nAfter the HTML." },
};
