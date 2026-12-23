---
description: Write a dashboard card in code, with the app's data, filters, settings and downloads.
for: editors
commands: [app.edit, app.component.get, app.draft.get, app.check, view.screenshot, app.publish]
---

A custom component is one card on a dashboard, drawn by React code that lives in that app.
Dipper runs its datasets and hands the code the results, so filters, access and dates apply
as they do on every card. The card's title, menu, loading and error states are Dipper's.

Use one when no built-in type draws what the person wants. Try those first (`guide.get` with
name `choose-a-visualisation`). When the whole screen needs code, or it must save records,
build a custom app (`build-a-custom-app`).

## Workflow

1. **Settle what it shows.** One question, the dataset that answers it, what a click does, and
   what an editor will want to change later.
2. **Get the data right first.** Reuse a dataset in the app, or add one with `dataset.add`
   that groups by exactly what you draw. Do sums and joins in the dataset, not in the code.
3. **Write it in one edit.** Send `component.code` with the files, then `component.add` with
   the card, in one `app.edit` call. The person's page shows the draft at once.
4. **Look at the picture that comes back.** Fix clipped labels, overlaps, empty space and
   unreadable colors. `check` covers the data and whether the code compiles, not the drawing.
   For another size or filter value, call `view.screenshot` with `draft: true`.
5. **Publish when asked.** Dipper compiles the code and draws it once more, and refuses a
   component that fails.

## The files

```json
{
  "app": "weekly-sales",
  "ops": [
    {
      "op": "component.code",
      "name": "channel-bars",
      "files": { "index.tsx": "…", "options.json": "…" }
    },
    {
      "op": "component.add",
      "component": {
        "id": "channel_bars",
        "type": "custom",
        "title": "Share by channel",
        "source": "components/channel-bars/index.tsx",
        "dataset": "by_channel",
        "sets": ["channel"],
        "options": { "target": 40 }
      }
    }
  ]
}
```

- `name` is the code's folder. Files are `.tsx`, `.ts`, `.jsx`, `.js`, `.css` and `.json`.
  Split a long component into several.
- `files` writes whole files, and `null` deletes one. To change part of a file, send `patches`:
  `[{ "path": "index.tsx", "find": "…", "replace": "…" }]`, where `find` occurs once.
- Read the code with `app.component.get` before changing it. Someone may have edited it.
- `dataset` is the main one, whose rows are the card's CSV. Name others in `also`.
- Two cards may share one folder, each with its own dataset and options.
- An app holds at most 24 custom components.

## The code

The entry file's default export is a React component:

```tsx
import { useEffect } from "react";
import { offerDownload, setInput, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState } from "@dipper/kit";

type Options = { target: number };

export default function ChannelBars(props: ComponentProps<Options>) {
  const { data, inputs, options, format, seriesColor } = props;
  const rows = data?.rows ?? [];
  const revenue = data?.columns.find((column) => column.name === "sales.net_revenue");
  const total = rows.reduce((sum, row) => sum + Number(row["sales.net_revenue"] ?? 0), 0);

  useEffect(() => {
    offerDownload({
      name: "Channel share",
      columns: ["channel", { name: "share", title: "Share" }],
      rows: rows.map((row) => ({
        channel: row["sales.sales_channel"] ?? null,
        share: Number(row["sales.net_revenue"] ?? 0) / total,
      })),
    });
  }, [data]);

  if (rows.length === 0) return <EmptyState />;
  return (
    <div className="flex h-full flex-col justify-center gap-3">
      {rows.map((row) => {
        const channel = String(row["sales.sales_channel"]);
        const share = Number(row["sales.net_revenue"] ?? 0) / total;
        const chosen = inputs["channel"] === channel;
        return (
          <button
            key={channel}
            type="button"
            className="grid grid-cols-[6rem_1fr_5rem] items-center gap-3 text-left text-sm"
            onClick={() => void setInput("channel", chosen ? null : channel)}
          >
            <span className="text-fg-2">{channel}</span>
            <span
              className="h-3 rounded-sm"
              style={{
                width: `${share * 100}%`,
                background: seriesColor(channel, "sales.sales_channel"),
              }}
            />
            <span className="text-right tabular-nums">
              {format(row["sales.net_revenue"], revenue, { compact: true })}
            </span>
          </button>
        );
      })}
      <p className="text-xs text-fg-3">Target {options.target}%</p>
    </div>
  );
}
```

What the code receives:

- `data`: the main dataset's `columns`, `rows`, `dates`, `comparison` (its rows and dates, or
  `null`), `truncated` and `asOf`. Rows are keyed by full member names, such as
  `row["orders.count"]`. A cell may be `null`: show `—`, never 0.
- `datasets`: the results of those in `also`, by name.
- `inputs`: the values of the filters its datasets read and those in `sets`.
- `options`: this card's settings.
- `size`: the body's `width` and `height` in pixels, which change as the page does. Fill it,
  and don't fix a height.
- `format(value, column, { compact })`: writes a number or date as the rest of the app does.
  `format.number(0.42, { style: "percent" })` writes one the code worked out.
- `seriesColor(value, dimension)`: the color that value has on every other card.

What the code may call, from `@dipper/component-sdk`:

- `setInput(name, value)` changes a filter for the whole app, and `null` clears it, which for
  dates means all dates. To undo a click, keep `inputs[name]` from before it and set that. The card
  must list it in `sets`, and Dipper accepts it only just after the person clicks or presses a
  key in the card. It returns a promise that rejects with the reason.
- `offerDownload({ name, columns, rows })` adds "Export what's shown" to the card's menu, for
  rows the code worked out. Pass `null` to take it away. The dataset's own CSV is always there.
- `holdReady()` returns a function to call once something slow, such as map shapes or a canvas,
  has drawn. Exports and pictures wait for it.

The code runs in a sandbox with no network, cookies or storage. It can't fetch, open links or
load outside images and fonts.

## Settings

`options.json` declares what an editor can change in the card's Edit menu, without code:

```json
{
  "target": { "type": "number", "title": "Target share", "default": 40, "min": 0, "max": 100 },
  "labels": { "type": "on_off", "title": "Show labels", "default": true },
  "shape": { "type": "choice", "title": "Shape", "choices": ["Bars", "Dots"], "default": "Bars" },
  "note": { "type": "text", "title": "Note", "help": "Shown under the chart." },
  "size_by": { "type": "field", "title": "Size by" }
}
```

A `field` option names a member of the main dataset. Declare the few things people will really
change, such as a target, a field or a label.

## Look

Match Dipper unless the person asks for something else. They may choose their own look.

- Tailwind classes work, with Dipper's tokens: `text-foreground`, `text-fg-2`, `text-fg-3`,
  `bg-sunken`, `border-line-faint`, `text-good`, `text-bad`, `rounded-control`. In CSS and SVG
  use `var(--theme-text)`, `var(--theme-text-2)`, `var(--theme-border-faint)`,
  `var(--theme-good)`, `var(--theme-card)` for the card's own background, and the others. They
  follow light and dark mode. The check names any token that doesn't exist.
- `@dipper/kit` has `LineChart`, `BarChart`, `Tooltip`, `Legend`, `ChangeNumber`, `EmptyState`,
  `resolveColor` and `useDarkMode`. A canvas or WebGL library can't read a CSS variable: give it
  `resolveColor("var(--theme-text)")`, and again when `useDarkMode()` changes.
- Don't repeat the card's title, or draw a card inside the card.
- Give buttons names, and let a keyboard reach what a pointer can.

## Packages

Import any package Dipper supplies, by name: charts (`recharts`, `@visx/*`, `echarts`,
`@observablehq/plot`, `d3-*`), maps, tables, motion, 3D, dates, numbers and icons. Nothing is
installed. Read the list with `docs.get` and `{ "name": "custom-code-packages" }`, and choose
one package for a job. An import that isn't on the list fails with the closest one that is.

## When it fails

- "This component didn't build" gives the compiler's message with the file and line.
- "This component ran into a problem" gives the error the code threw. Usually a member name is
  wrong, or `data` had no rows.
- "It didn't finish drawing" means the code loops, or never released `holdReady()`.
- A failing card leaves the rest of the dashboard working, and can't be published.
