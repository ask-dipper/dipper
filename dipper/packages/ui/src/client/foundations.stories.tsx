// The tokens every component draws with (styles.css): colors, type, corners, and shadows. Switch
// the mode in the toolbar to see each color's dark value.
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

const meta = { title: "Foundations" } satisfies Meta;
export default meta;

type Story = StoryObj<typeof meta>;

/** Token names without their `--theme-` prefix, in the groups styles.css lists them in. */
const COLORS: readonly (readonly [string, readonly string[]])[] = [
  ["Surfaces", ["page", "card", "popover", "hover", "selected", "sunken"]],
  ["Text", ["text", "text-2", "text-3"]],
  ["Borders", ["border-faint", "border", "border-strong"]],
  ["Accent", ["accent", "accent-foreground", "accent-strong", "accent-tint"]],
  ["Actions", ["primary", "primary-foreground", "destructive", "destructive-foreground"]],
  [
    "Good, bad, and status",
    ["good", "good-bg", "bad", "bad-bg", "neutral", "neutral-bg", "warning", "warning-bg"],
  ],
  ["Information and water", ["info", "info-bg", "water"]],
  [
    "Series, until the client's theme sets its own",
    [1, 2, 3, 4, 5, 6, 7, 8, "other"].map((slot) => `series-${String(slot)}`),
  ],
  ["Charts", ["prior", "chart-grid"]],
];

function Swatch({ name, value }: { name: string; value: string }): ReactNode {
  return (
    <div className="flex w-32 flex-col gap-1.5">
      <div className="h-14 rounded-chip border" style={{ background: value }} />
      <code className="text-caption text-fg-2">{name}</code>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body font-semibold">{title}</h3>
      <div className="flex flex-wrap gap-3">{children}</div>
    </section>
  );
}

export const Colors: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      {COLORS.map(([title, names]) => (
        <Group key={title} title={title}>
          {names.map((name) => (
            <Swatch key={name} name={`--theme-${name}`} value={`var(--theme-${name})`} />
          ))}
        </Group>
      ))}
    </div>
  ),
};

/** The series colors theme.get sends, which change with the toolbar's theme. */
export const SeriesColors: Story = {
  render: () => (
    <Group title="The theme's series">
      {[1, 2, 3, 4, 5, 6, 7, 8, "other"].map((slot) => (
        <Swatch
          key={slot}
          name={`--chart-${String(slot)}`}
          value={`var(--chart-${String(slot)})`}
        />
      ))}
    </Group>
  ),
};

export const Type: Story = {
  render: () => (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="text-display font-semibold">Good morning, Sam</p>
      <p className="text-headline font-semibold">Weekly sales</p>
      <p className="text-body font-medium text-fg-2">Net revenue by week</p>
      <p className="text-body">
        Body text: Net revenue was $41,200 last week, up 12% on the week before.
      </p>
      <p className="text-caption text-fg-3">Caption: As of 6:00 AM · vs. previous period</p>
      <div className="flex gap-10 rounded-card bg-card p-5 shadow-card">
        <div className="flex flex-col text-display font-semibold tabular-nums">
          <span>$328,400</span>
          <span>$111,111</span>
          <span>$9,436</span>
        </div>
        <p className="max-w-64 text-body text-fg-2">
          Plus Jakarta Sans with tabular figures: every digit has the same width, so numbers in a
          column line up.
        </p>
      </div>
    </div>
  ),
};

export const CornersAndShadows: Story = {
  render: () => (
    <div className="flex flex-wrap gap-6">
      {[
        ["rounded-card shadow-card", "Card"],
        ["rounded-control shadow-pop", "Control, as a popover lifts it"],
        ["rounded-chip shadow-panel", "Chip, as a panel lifts it"],
      ].map(([classes, label]) => (
        <div
          key={label}
          className={`flex size-40 items-end bg-card p-4 text-caption ${classes ?? ""}`}
        >
          {label}
        </div>
      ))}
    </div>
  ),
};
