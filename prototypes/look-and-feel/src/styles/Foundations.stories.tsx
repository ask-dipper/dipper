import type { Meta, StoryObj } from "@storybook/react-vite";

const meta: Meta = {
  title: "Foundations",
  decorators: [(Story) => <div className="bg-page p-8">{<Story />}</div>],
};
export default meta;

const groups: [string, string[]][] = [
  ["Surfaces", ["background", "card", "surface-hover", "surface-selected", "surface-sunken"]],
  ["Text", ["foreground", "foreground-2", "foreground-3"]],
  ["Borders", ["border-faint", "border", "border-strong"]],
  ["Accent (admins pick a preset)", ["brand", "brand-strong", "brand-tint"]],
  ["Good, bad, and status", ["good", "good-bg", "bad", "bad-bg", "warning", "warning-bg", "info", "info-bg"]],
  [
    "Chart series (never the accent)",
    ["series-1", "series-2", "series-3", "series-4", "series-5", "series-6", "series-7", "series-8", "series-other", "series-prior"],
  ],
];

function Swatch({ name }: { name: string }) {
  return (
    <div className="flex w-[118px] flex-col gap-1.5">
      <div className="h-14 rounded-lg border border-line" style={{ background: `var(--${name})` }} />
      <code className="text-[11.5px] text-fg-2">--{name}</code>
    </div>
  );
}

export const Colors: StoryObj = {
  render: () => (
    <div className="flex flex-col gap-6">
      {groups.map(([title, names]) => (
        <section key={title} className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold text-fg">{title}</h3>
          <div className="flex flex-wrap gap-3">
            {names.map((n) => (
              <Swatch key={n} name={n} />
            ))}
          </div>
        </section>
      ))}
    </div>
  ),
};

export const Type: StoryObj = {
  render: () => (
    <div className="flex max-w-[720px] flex-col gap-4 text-fg">
      <p className="text-[32px] font-bold tracking-tight">Good morning, Sam</p>
      <p className="text-[17px] font-bold tracking-tight">Ask dipper</p>
      <p className="text-[15px] font-semibold tracking-tight">Net revenue by week</p>
      <p className="text-[14px]">Body text: Net revenue was $41,200 last week, up 12% on the week before.</p>
      <p className="text-[12.5px] text-fg-3">Caption: As of 6:00 AM · vs previous period</p>
      <div className="flex gap-10 rounded-card bg-card p-5 shadow-card">
        <div className="flex flex-col text-[28px] font-bold tabular-nums">
          <span>$328,400</span>
          <span>$111,111</span>
          <span>$9,436</span>
        </div>
        <p className="max-w-[260px] text-[13px] text-fg-2">
          Plus Jakarta Sans with tabular figures: every digit has the same width, so numbers in a column line up.
        </p>
      </div>
    </div>
  ),
};
