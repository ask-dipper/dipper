import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bird } from "./Bird";

const meta: Meta<typeof Bird> = {
  title: "Brand/Bird",
  component: Bird,
  args: { size: 96, pose: "rest" },
  argTypes: { pose: { control: "inline-radio", options: ["rest", "dipping", "drinking"] } },
  decorators: [(Story) => <div className="p-10">{<Story />}</div>],
};
export default meta;
type Story = StoryObj<typeof Bird>;

export const Mark: Story = {};

export const Sizes: Story = {
  render: () => (
    <div className="flex items-end gap-8 text-fg-3 text-xs">
      {[16, 24, 32, 48, 96].map((s) => (
        <div key={s} className="flex flex-col items-center gap-2">
          <Bird size={s} />
          <span>{s} px</span>
        </div>
      ))}
    </div>
  ),
};

export const Poses: Story = {
  render: () => (
    <div className="flex items-center gap-12 text-fg-3 text-xs">
      {(["rest", "dipping", "drinking"] as const).map((pose) => (
        <div key={pose} className="flex flex-col items-center gap-3">
          <Bird size={96} pose={pose} />
          <span>{pose}</span>
        </div>
      ))}
    </div>
  ),
};

export const Lockups: Story = {
  render: () => (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-2">
        <Bird size={48} />
        <span className="text-[34px] font-bold tracking-tight text-fg">dipper</span>
      </div>
      <div className="flex h-[60px] w-[420px] items-center gap-3 border-b border-line bg-card px-4">
        <Bird size={32} title="Dipper home" />
        <span className="font-semibold text-fg">Sales</span>
        <span className="text-fg-3">/</span>
        <span className="font-semibold text-fg">Daily pulse</span>
      </div>
    </div>
  ),
};
