// The question before a CSV that goes past the usual limits (concept/commands.md#past-a-usual-limit).
import type { Meta, StoryObj } from "@storybook/react-vite";
import { OverLimitDialog } from "./exports.tsx";

const ignore = (): void => undefined;

const meta = {
  title: "Components/Export past a limit",
  component: OverLimitDialog,
  args: { returnFocusTo: { current: null } },
} satisfies Meta<typeof OverLimitDialog>;
export default meta;

type Story = StoryObj<typeof meta>;

export const TooManyRows: Story = {
  args: {
    overLimit: {
      reason:
        "The download has 3,012,345 rows, more than the usual 1,000,000. Narrow the filters and try again.",
      goOn: ignore,
      leave: ignore,
    },
  },
};
