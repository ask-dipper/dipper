# Apps and hubs

An app is an `app.yaml` file in the client repo. It declares [datasets and inputs](datasets.md) and lays out components that bind to them.

A [spreadsheet app](spreadsheets.md), [custom app](custom-apps.md) or [notebook](notebooks.md) uses the app shell. A spreadsheet's workbook fills the page below the header; a custom app renders isolated custom code, shared operational tables, and on-demand Python; a notebook lists its datasets as steps. The layout and components below describe grid apps.

## App file

The agent and UI edit through ops, and YAML is the serialization. The `yaml` package's Document API preserves comments and ordering across round-trips.

```yaml
# clients/acme/apps/weekly-sales/app.yaml
id: weekly-sales
title: Weekly sales
icon: shopping-cart      # optional: the icon on the Apps page
color: sky               # optional: the icon's color
folder: Weekly reports   # optional: the folder it is in on the Apps page
owner: sam@acme.com
locked: true             # optional: only the owner and admins edit and publish
inputs:
  range:
    type: date_range
    default: { operator: in_last, count: 8, unit: week, completed: true, compare: previous_period }
datasets:
  totals:
    measures: [sales.net_revenue]
    timeDimension: { dimension: sales.happened_at, dateRange: $range }
    compare: true              # also fetches the period in the input's compare
  order_totals:
    measures: [orders.count, orders.average_order_value]
    timeDimension: { dimension: orders.ordered_at, dateRange: $range }
    compare: true
  revenue_weekly:
    measures: [sales.net_revenue]
    timeDimension: { dimension: sales.happened_at, granularity: week, dateRange: $range }
layout:
  - { id: rev, type: kpi, at: { x: 0, y: 0, w: 4, h: 8 }, dataset: totals, field: sales.net_revenue }
  - { id: ord, type: kpi, at: { x: 4, y: 0, w: 4, h: 8 }, dataset: order_totals, field: orders.count }
  - { id: aov, type: kpi, at: { x: 8, y: 0, w: 4, h: 8 }, dataset: order_totals, field: orders.average_order_value }
  - { id: rev_trend, type: line, at: { x: 0, y: 8, w: 8, h: 22 }, dataset: revenue_weekly, y: [sales.net_revenue] }
  - { id: vs_budget, type: kpi, at: { x: 8, y: 8, w: 4, h: 8 }, dataset: totals, field: sales.net_revenue, compare: { value: 250000, label: budget }, requires: [budget] }
  - { id: notes, type: markdown, at: { x: 8, y: 16, w: 4, h: 14 }, text: "Net revenue counts each sale on the day of its order." }
```

`owner` is the email of the person who created the app. Dipper sets it on create, from the page, the agent, or external MCP, and the owner can always see the app ([access](access.md#what-groups-and-scopes-control)). Admins change it from the app's settings menu (`app.set` with `owner`), for example when the owner leaves.

`locked` limits editing and publishing to the owner and admins ([edit lifecycle](edit-lifecycle.md#who-can-edit-and-publish)). The owner or an admin sets it from the app's settings menu.

### Icon and color

An app or a hub can wear an icon and a color, so a long list is easy to scan. It wears them wherever it is listed: the Apps page, Home, and search.

- `icon` is one of about 60 Lucide icon names Dipper lists, such as `shopping-cart` or `percent`. Without it, an app wears the plain app icon and a hub the plain hub icon.
- `color` is one of eight names for the interface's series colors: `sky`, `honey`, `sage`, `lavender`, `teal`, `plum`, `slate`, and `olive`. Without it, the icon is gray. The file never holds a color value.
- Editors pick an app's from its settings menu, or ask the agent (`app.set` with `icon` and `color`, or `hub.save` for a hub). Like a rename, the change commits to the client repo.

### Folders

A folder keeps apps that belong together in one place on the Apps page, such as a monthly business review with a copy for each month.

- **Only a name.** `folder` on the app is all there is. Apps with the same name, in any case, are in one folder. An app is in one folder or none, folders don't nest, and hubs aren't in them. Naming a new folder makes it, and a folder with no apps left is gone.
- **Everyone has the same folders.** They aren't personal.
- **No permissions.** A folder never changes who can see an app. A person sees the folder with the apps in it that they can see, and its count covers only those. With none, they don't see the folder.
- **Moving an app.** Any editor who can edit the app picks its folder in its settings menu, or asks the agent (`app.set` with `folder`). Like a rename, the change commits to the client repo.
- **Renaming a folder.** Any editor who sees the folder renames it in one step, from its menu on the Apps page or by asking the agent (`app.folder.rename`). Every app in it moves to the new name in one commit: archived ones, never-published ones, locked ones, and ones the editor can't see too, so a rename never splits a folder. The answer names only the apps the editor sees. A name another folder they see has is refused.
- **A copy stays in the folder** of the app it was copied from. Restoring an earlier version of an app leaves its folder as it is.

## Card filters

In edit mode, open a filter to choose the cards it affects. Choose a field on each source of a card, including calculations, comparison values, trends and driver trees. A tree counts as one card. A partial connection says which sources change. All compatible keeps existing choices and adds only unambiguous fields. None disconnects editable sources. Neither changes protected conditions: SQL parameters, nested or mixed restrictions, chart grouping and dates required for comparisons.

Done returns to the filter; Cancel discards the pending mappings. Apply saves settings and mappings together as one undoable draft change. When two cards need different answers, Dipper saves distinct datasets for the changed paths. Derived datasets can redirect their SQL table names through `sources` to those earlier datasets. The SQL, fixed restrictions and original card stay unchanged. Refreshes and downloads use the saved dataset names.

## Instructions

People can write down how an app must be changed, such as "Keep this dashboard to six cards". Dipper gives the words to its agent before the agent first changes the app, so following them never rests on the agent remembering to look.

- **On the app.** `instructions` in the app file is optional Markdown, up to 4,000 characters. It is part of the app: an editor changes it in the draft, and it is reviewed, published, restored, and copied with everything else ([edit lifecycle](edit-lifecycle.md#app-drafts)). A [spreadsheet](spreadsheets.md) saves it at once, as it does its cells. Whoever may edit the app may change it, and everyone who can open the app can read it.
- **For the workspace.** `instructions` in the [settings](settings.md#every-setting-is-a-command) holds one more text, of the same length, for every app, notebook, spreadsheet, slide deck, and custom app. Admins and developers change it.
- **When.** The agent gets the workspace's text, then the app's, each labeled, before its first change to the app in a conversation. They come once, and again after someone edits them or a compaction removes them. A new app has only the workspace's. What counts is the published text, or the draft's for an app that was never published.
- **The app's win** where the two disagree.
- **They are only words.** They never change what a person may do, skip a question Dipper asks, or override Dipper's own rules.
- **Checked when saved.** Text that is too long or blank is refused then. Nothing is measured or paused later.

## Layout

A flat list of components on a grid of 12 columns and 20-pixel rows. Each component's `at` gives its column `x` (0 to 11) and row `y` from the top left, its width `w` in columns, and its height `h` in rows.

- The gutter is 16 pixels, and a component's card is `20 × h − 16` pixels tall, so components with the same `h` line up.
- Components never overlap, none reaches past the 12th column, and there is never empty space above one: each floats up until it meets a component above it in its columns, or the top. Room beside a component stays. The file lists components in reading order, top to bottom and then left to right. A file that breaks the first two rules fails at parse.
- Each kind of component has a smallest size it can be drawn at: a KPI is 2 columns by 8 rows, a chart or a table 3 by 12, Markdown 2 by 4, a driver tree 6 by 16, a dynamic summary 3 by 6, and a section exactly 12 by 3. Older sections draw at this same height and the rows below shift by the difference. The next grid placement writes those positions. A change that would leave a component smaller is refused, for a gesture and for the agent alike, and a draft that holds one can't be published. An app that was already too small somewhere still opens and can be made larger. A new component with no size gets its kind's usual one: a KPI 4 by 8, or 4 by 11 with a `sparkline`, a driver tree 12 by 24, a section 12 by 3, a dynamic summary 12 by 10, anything else 12 by 22.
- Moving or resizing a component places it where it was put, moves every component it lands on below it, and then floats everything up. So a move never fails for lack of room, and only the components below the change shift. A new component with no place goes to the first free spot in the last component's row or below it, so components added one after another fill a row and then start the next.
- Every gesture emits the same op the agent calls: `layout.move` with the component's id and its new `x` and `y`, and `layout.resize` with its id and its new `w` or `h`.
- An app opens for reading. An editor turns editing on with the Edit button and off again with Done, and an app that has a draft opens with it on. Editing goes off when the draft is published or discarded. While it is on, each component is dragged by its title bar or its grip. All but sections have handles on the right edge, bottom edge and corner to resize. The first gesture starts the draft. Downloads, Alert me and Ask about this are hidden while editing. A component's content, buttons and menus don't start a drag. The same mode makes [hand edits](#hand-edits). Viewers have no button, and see neither. The agent's edits don't need it.
- A dragged component follows the pointer, and the others move at once to where the drop would leave them, so the page shows the result before the drop. An outline marks the grid place the component will take. A component in the way is swapped past once, when the drag crosses its middle. Releasing keeps the move, and Escape puts everything back. Near the window's top or bottom edge, a drag scrolls the page.
- A resize follows the pointer the same way. Width snaps to columns and height to steps of two rows, and the handle stops at the component's smallest size. While it is held, a badge in the component's corner names the size the resize would leave, such as "6 of 12 columns, 220px tall", or "Full width" across all 12.
- The grip and the right and bottom handles take the keyboard's focus. Arrow keys on the grip move the component: a column sideways, up past the component above, or down past the next one below. Arrow keys on a handle resize by a column or by two rows. Shift takes a larger step. Each says what it did for a screen reader.
- A double-click on the bottom handle of a table or a note sets its height to just show its content, up to about a screen.
- Dipper handles the pointer itself and places components with its own code. It uses no drag-and-drop or grid library.
- Cmd/Ctrl+Z, and Undo in the app's heading beside Review, undo the person's own most recent change. Review still undoes any one change ([edit lifecycle](edit-lifecycle.md)).
- When the grid is narrow, the components stack in one column, in the file's order, at their own heights.
- A move or a resize always applies on top of someone else's edit, since placing can't fail, so edits made at the same time compose, and undo works through the op log.
- Ops and draft versions already handle edits made at the same time, so there is no shared-editing library such as Yjs or Automerge.
- An app can instead fill the page with one component, which has no `at`. It has nothing to drag or resize, but editing turns on all the same for its [hand edits](#hand-edits).

## Hand edits

While editing is on, an editor can change how a component reads by hand, without asking the agent: its title, the names of its measures or columns, its number formats, its series' colors and dashes, its axis `Min`/`Max` bounds, its reference lines, a table's column widths and wrapping, and a note's text. A hand edit keeps the underlying dataset. Measures, filters, time grain, and sorting stay with the agent.

- **Titles.** A component's title is a text box on its card, as a section's heading is. Enter or leaving the box keeps the new title, and Escape puts the old one back. Clearing a chart's title brings back the title its measure names give it.
- **The Edit menu.** Every component but a section has an Edit button on its top edge, which opens a menu with everything the component takes by hand. The button and the dashed outline that marks a title as editable show on the card under the pointer or holding focus, and while its menu is open, so a page of cards stays calm; a screen with no hover shows them on every card. A chart or a table lists its measures, axes, or columns once each, under the name it shows them by, with a mark for the kind of value and a short summary of what each sets, such as "$ · 0 dp", "One line", or "240 px". Clicking one opens its settings in place, one at a time: its name (`labels`), with the model's name beside it, and as it takes them, its format (`formats`), whether its text wraps, and its width (`cells`). A chart's menu also has its [series styles](#series-styles) and its reference lines. A KPI's also lets an editor show dates, turn an automatic sparkline on or off when its dataset supports one, choose whether a higher or lower number is better, and set a fixed target or return to the dashboard comparison. A calculated comparison stays with the agent. A note opens with focus in its text, an optional title, and expandable Markdown help.
- **Insert and duplicate.** In edit mode, the plus between grid rows, before or after them, or on an empty grid adds a Markdown note or a section. The new note opens for writing. Duplicate in a grid card's Edit menu puts a copy below it with the same datasets and a new ID. Each uses one `component.add` change.
- **Reset formatting.** A card with custom formatting can return to the default number formats, series styles, column widths and wrapping, and axis bounds without losing labels, shared scales or reference lines.
- **Delete.** In a grid, Delete at the bottom of a card’s Edit menu removes that card. The trash button beside a section title appears on hover or focus, or always on touchscreens. It removes only the heading. Both send `component.remove` to the shared draft without confirmation, keep the datasets, and let the editor Undo. A component that fills the page has no Delete action.
- **Where the menu opens.** Beside the card, on whichever side has room, so the component stays in view as it changes. When neither side has room, as for a card that spans the page or in a narrow window, the menu floats over the page's right edge, or along the bottom of a narrow window, and the component scrolls into view. The page keeps its layout under it. Escape, a click outside it, or the Edit button again closes it.
- **A format** is picked as $, #, or % (`style`), a number of decimals, and K/M/B (`compact`), with a sample of the measure's value written in it. On a chart or a table it sets only that measure's or column's `formats`, which starts from the `format` the whole component sets. "The model's format", or the card's when it sets one, removes it.
- **Series.** The menu lists each series the chart draws, with the theme's eight series colors to pick from and, for a series drawn as a line, solid, dashed, or dotted ([series styles](#series-styles)). "Automatic color" gives a series back the color it takes on its own.
- **Reference lines.** The menu changes each line's kind (target, average, or median), value, label, and color, removes a line, and adds one, within the rules of [reference lines](#reference-lines). A chart that takes none shows none in its menu. A scatter plot's menu lists the lines of each axis apart, then a box to name each [section](#sections) they make, laid out as on the plot, with a tint for the one picked. Removing a line removes the names of sections that no longer exist. For now a scatter plot's trendline isn't in its menu: the agent sets it.
- **Axis bounds.** Single-axis charts (`line`, `bar`, `stacked_bar`, `area`, `stacked_area` without `percent: true`) edit `Min` and `Max` on `y_axis`, and dual-axis charts (`combo`, and `line` with `right`) edit `Left axis` (`y_axis`) and `Right axis` (`right_axis`). On a percent-formatted axis, values read and enter as whole percents (such as `25` or `25%` for `0.25`). A chart on a shared `scale` keeps its `scale` name while editing `Min` and `Max`, shows ends set by sibling charts as placeholders, and refuses conflicting ends. Reset clears the bounds (keeping `scale` when set).
- **A scatter plot's axes** are each linear or logarithmic (`x_scale`, `y_scale`).
- **Every field change shows at once** and is the same `component.update` op the agent sends, so the first one starts the draft, and Review, Undo, and Publish treat it as any other change ([edit lifecycle](edit-lifecycle.md)). A change the app refuses says why and isn't kept.
- `labels` and `formats` are set whole, so two editors who rename different measures of one chart at the same moment can lose the first name. That is rare enough to leave for now.

## Components

A Sankey shows observed transitions between two to six named stages in a fixed order. Bind source stage and label, target stage and label, and the count to dataset fields. Name the counting unit. Each band connects neighbors; a middle node can receive and send different totals. To ask about an entire journey, filter the underlying records before aggregating. Partial results are not drawn. Use bars for stage totals without observed connections.

- Governed set to start: KPI, line, bar, stacked bar, area, stacked area, combo, scatter, Sankey, driver tree, table, markdown, section, dynamic summary. Charts are built on first-party chart primitives and themed through tokens.
- A stacked bar (`type: stacked_bar`) stacks one measure's split values, or several measures with no split, as segments of each bar. Positive values stack up from zero and negative ones down. Model measures must be sums or counts, since the parts of an average, a rate, or a distinct count don't add up: those draw as bars side by side, with a note saying why. Derived SQL columns carry no aggregation metadata and are allowed to stack, leaving the SQL author responsible for additivity. With `percent: true`, each bucket is normalized to 100% on a fixed 0%–100% value axis (so `y_axis` and `reference_lines` are refused); buckets whose total is 0 draw at 0, and if any value is negative it falls back to a regular stack with a note saying why. A comparison period isn't drawn. The tooltip shows each bar's total and the comparison period's total; on a `percent: true` chart, each segment shows its share and raw value (such as `42.3% (1,240)`), and `Total` (and the comparison `Total`) shows the full bucket's raw total.
- A line chart's `right` names the measures of its `y` drawn against a second axis on the right, for lines on different scales such as revenue with a return rate. The rest of `y` keeps the left axis, so at least one measure stays there. The two axes are a combo chart's: round steps on one shared grid. `y_axis` fixes the left axis's `min` and `max` (without a shared `scale`), and `right_axis` fixes the right axis's `min` and `max`. Only a line chart takes `right`, and a chart with it draws no reference lines yet.
- An area (`type: area`) is a line chart with the region between each line and zero filled in a pale shade of the line's series color. Its y axis always includes zero. Several series overlap and don't stack, each filled half as strongly as one alone, so their colors stay apart. Everything else is as on a line chart, including the comparison period, which is drawn as a line with no fill.
- A stacked area (`type: stacked_area`) stacks one measure's split values, or several measures with no split, as bands over the x axis, by the stacked bar's rules (including derived SQL columns and `percent: true`). Positive values stack up from zero and negative ones down, and a bucket a series has no value in counts as zero. Non-additive model measures or multi-measure splits draw as plain lines, with a note saying why. A comparison period isn't drawn. The tooltip shows each bucket's total and the comparison period's total (or each segment's share and raw value plus the full bucket's raw totals when `percent: true`).
- A line, bar, stacked bar, area, or stacked area names each measure in its legend and tooltip by the measure's name in the model, or by a derived dataset's column name. `labels` sets another name for one measure, such as `labels: { total_units: Total net units }`, without renaming the column or changing the metric. A field it names must be one of the chart's `y`. A chart with no `title` is titled by the same names.
- A line, bar, stacked bar, area, or stacked area chart's `y_axis` fixes its value axis, so charts side by side can be read against one another. `min` and `max` set its ends, such as `y_axis: { min: 0, max: 1 }` for a rate, in place of the ends fitted to its values. `scale` is a name charts share to draw on one range: each chart in it fits the lowest and highest values of all of them, rounded as one chart's would be, so a chart with values ten times another's draws ten times as tall: `y_axis: { scale: sales }` on two charts. A `min` or `max` set on any chart in a scale sets that end for the whole scale, so two charts in one scale can't set the same end differently. Values past a fixed end are cut off at the plot's edge. On a line chart with `right`, `y_axis` takes `min` and `max` for the left axis (no `scale`), and `right_axis` takes `min` and `max` for the right axis. A chart with `percent: true` takes no `y_axis`, and a chart in a chat answer takes none. On horizontal bars it fixes the value axis along the bottom.
- A combo chart (`type: combo`) draws the measures in `bars` as bars on a left axis and the measures in `lines` as lines on a right axis, such as net revenue as bars with return rate as a line. It needs at least one of each, and a measure is in one or the other. Several bars draw side by side. Its dataset groups by `x` alone, with no dimension splitting the measures. A comparison period isn't drawn. Both axes take round steps with the same number above and below zero, so one grid serves both and every label on the right sits level with one on the left; `y_axis` (`min`, `max`) fixes the left axis and `right_axis` (`min`, `max`) fixes the right axis (no shared `scale`), clipping values past a fixed end at the plot's edge. Over time a line curves through its points. Between categories it runs straight from dot to dot, since nothing lies between them. Its legend and tooltip name every measure, a bar beside a square and a line beside a short line, `labels` and `formats` can name any of them.
- A bar or stacked bar with `horizontal: true` puts its categories down the left side with bars running right, for a ranking such as top products, whose names are too long to sit under bars: `{ id: top, type: bar, dataset: products, x: products.title, y: [sales.net_revenue], horizontal: true }`. The categories read top to bottom in the dataset's row order, so a dataset ordered by revenue, largest first, has the largest at the top. The value axis runs along the bottom from zero in the same format, and a negative value runs left of zero. A name too long for its space ends in an ellipsis and shows in full on hover, and when there are more categories than fit one above the other, every few are named. Everything else is as on the upright chart. It is for categories only: a line, or an x that is a time dimension, can't be horizontal.
- A scatter plot draws one point per row of its dataset at two number fields, `x` and `y`, which can each be a measure or a number dimension, colored by an optional `group` dimension ([its limits](themes.md)). Hovering a point names it by its row's other fields and writes its x and y, and points carry no other labels. `tooltip` lists more of the dataset's fields to write under them, measures or dimensions, in its order, such as `tooltip: [products.name, orders.count]`: up to 8, none of them x or y, and a field written there leaves the point's name. `tooltip_title` picks the fields that name the point instead, up to 4 dimensions or measures joined in its order, whatever `group` colors by: `group: products.category` with `tooltip_title: [products.name]` colors by category and names each point by its product. A field in the title isn't written again under it, and any other dimension shows only when `tooltip` lists it. `labels` names either axis's field, or one its tooltip adds, in place of the dataset's, as a line chart's names a measure, in its axis title, legend, tooltip, and automatic title, which matters most for a derived dataset's columns, otherwise labeled like [table columns](#column-labels). Neither axis is forced to start at zero. It shows the current period only. An axis that isn't a number shows an error in place of the plot. It can draw [reference lines](#reference-lines) on either axis and a [trendline](#trendlines).
- A scatter plot's `x_scale: log` makes its x axis logarithmic: each power of ten takes the same width, so a few points with very large values don't crowd the rest into one edge, as a few best sellers do on a plot of every product: `{ id: by_units, type: scatter, dataset: products, x: sales.units, y: sales.net_revenue, x_scale: log }`. `y_scale: log` does the same for its y axis, and a plot can set either or both. A logarithmic axis labels powers of ten, with 2 and 5 times each where they fit, and its title says "(log scale)". A logarithmic x runs from its smallest point to its largest, and a logarithmic y between the powers of ten that hold its points. The labels and the tooltip write the actual values in the field's format. Left out, or `linear`, equal steps take equal room. A logarithmic axis has no place for zero or less: when a point's value on it is zero or below, that axis stays linear and a note under the plot says why, and a preset reference line at zero or below on it is refused. A trendline is still fitted to the actual values, so a straight one draws as a curve, and the part of it at or below zero on a logarithmic y isn't drawn. For now only a scatter plot in an app takes them.
- A chart's legend filters what it draws, for the person looking and until the page reloads. Pointing at a name fades the chart's other series. A click leaves that series out of the chart, and the next click puts it back. A double-click shows it alone, and a double-click on the one shown alone brings every series back. The last series shown stays. A name left out stays in its place in the legend, struck through. When a chart's data changes in place, each choice follows its series by name (split value and measure, or scatter group) rather than position, and if every remaining series was left out or fewer than two remain, the chart shows them all so it never draws nothing. No axis changes as series come and go: the value axis, and both of a scatter plot's axes, stay fitted to every series, so what is left reads on the scale it had. A stack's other segments settle onto zero, and the tooltip writes only the series drawn, so a stack's total is the height of what shows (on a `percent: true` chart, shares stay relative to the full bucket total and `Total` keeps the full bucket's raw total). A comparison period is a name of its own, left out apart from its series. Reference lines and a trendline keep to all of the chart's data. Nothing is saved to the app: leaving a series out for everyone is a filter on its dataset.
- Markdown is titled once, in its card's title bar: by its `title`, or with none set, by its text's first heading, which is then not drawn again in the text. A first heading that repeats the `title` is left out of the text too; one that says something else stays under the title. A note with no `title` and no first heading has no title bar: its text starts at the top of its card, with no space kept for a title, and its actions show over the card's top right corner on hover. The text stays in place while editing. Drag the note by its grip and add a title from the note's Edit menu.
- A section heads the components below it: its `title` as a heading over a line across the page, with no card. It reads no dataset. While editing is on the heading is a text box, and a new title is a `component.update` op like any other change. Editors can insert one directly in the grid.
- The table component is shadcn's Data Table (TanStack Table) with TanStack Virtual, so 50,000 rows scroll smoothly. "View as table" in the chat uses the same component.
- A table sizes each column to its widest value across every row it has, not only the rows in view, so the columns keep their widths while it sorts and scrolls. A table wider than its card scrolls sideways. Text past 48 characters wraps onto more lines and its row grows to fit, so one long value can't widen its column without limit. Numbers and dates never wrap. A column can set its own width, or cut its text instead ([column widths and wrapping](#column-widths-and-wrapping)).
- A page shows at most the first 10,000 rows of each dataset ([row limits](datasets.md#row-limits)). When rows are left out, each component that uses the dataset says so, and points to the CSV where that has all of them. A calculated dataset's CSV holds only the same rows, so its components say to narrow it instead.
- A KPI shows its value and how it changed against the comparison. The previous value and its dates show on hover, focus, or tap, so a PNG or PDF of the app shows the change without them. The card doesn't name its own dates, which the date filter already shows, unless the component sets `dates: true`. Nor does it name the comparison on an app, since the date filter does; Home's tiles and the chat's KPI, which have no date filter, do. The change always takes its own row beneath the value, so tiles in a row line up. That changes only what the card shows: the dates filter its number either way. The change is colored good or bad by the metric's direction in the model ([themes](themes.md)). A KPI can set `better: higher` or `better: lower` itself, which wins over the model's: a derived dataset's column with a new name has no direction in the model, so its change is gray until the KPI sets one.
- A KPI can compare its number with any other value, not only an earlier period. `compare` names the value and gives it a `label` in plain words, and the card shows the change against it as it does against a period: the same pill, colored the same way, with the value on hover, focus, or tap. Under the pill the card always says what the number is compared with, such as "vs. usual by this hour", since no date filter names it. The value comes from one of four places:
  - **Another column** of the KPI's row: `compare: { field: budget, label: budget }`, such as actual against budget, or today so far against the usual amount by this hour.
  - **Another row** of its dataset: `compare: { row: 2, label: the week before }`. The KPI's number is row 1 in the dataset's order, so `row: 2` is the next row, such as the week before in a dataset ordered newest first, or the next category down.
  - **Another dataset's number:** `compare: { dataset: goals, field: goal, label: goal }`, with a `field` or a `row` when they differ from the KPI's own field and row 1.
  - **A fixed number:** `compare: { value: 250000, label: target }`.

  A KPI with `compare` uses it in place of the date filter's comparison, even when its dataset fetches one, and its sparkline still dashes the earlier period. This is how a card compares days that include today: the date filter's comparison stops at yesterday, or with `includeToday` holds part of today against a whole day ([comparisons](datasets.md)), so a derived dataset works out today so far and the value to hold it against, and the KPI compares the two columns. When the value is 0, the card writes it in the line with no pill, and when its row has no number, the card says there is no data for it. A `compare` with nothing to read, with a fixed number beside a field, dataset, or row, with a dataset the app doesn't declare, or that reads the KPI's own number fails the check.
- A KPI can show one value that isn't a number: a date, a time, or text from the first row of its dataset, such as the latest order's time or the top product's name. `field` names the column, and the dataset's `order` decides which row is first. The card shows the value large as it is, with no change, sparkline, or number format. A date and time shows with its clock, such as "Nov 22, 2026, 10:29 AM", on the client's clock, and a day alone as the day. With `ago: true` a time also says how long ago it was beneath, such as "12 minutes ago", which keeps itself current while the page is open. Long text wraps to two lines and then cuts off, with the whole value on hover. The value comes from the dataset like any other, so the model's [access rules](access.md) decide whether the person sees it: a member their groups can't see fails the dataset, and the card says so.
- A KPI with `sparkline` draws a small line of its metric under the number, over the dates the number covers, as Home's number tiles do ([interface](interface.md#home)). The line is solid for the current period and dashed beneath for the comparison, when its dataset fetches one. It has no axes, labels, or tooltip, and it follows the card's date filter and other inputs, since it reads the same ones. The number never comes from the line's points: it is the metric over the whole period as the model defines it, so a rate or an average weighs every row, not each point alike. `sparkline: true` splits the KPI's own dataset by date: by day for a month or less, by week for up to half a year, and by month for anything longer or open-ended. That needs a Cube dataset with a `timeDimension` and no other grouping. A derived dataset's SQL can't be split by date, so a KPI on one names a dataset for its line instead, such as `sparkline: revenue_daily`, which has the KPI's field in rows by date. A Cube dataset named this way needs a `granularity` and the same `dateRange` as the KPI's own. A new KPI with a sparkline is 11 rows high so the line fits, and a change that gives an existing KPI one grows it to 11 when it is shorter, and in a shorter card the line shrinks to the space left.
- Every component has a stable `id` and declares the feeds it `requires`.
- A note (`type: markdown`) shows its `text` as Markdown. The text sits in `app.yaml`, so the agent and a [hand edit](#hand-edits) change it with `component.update`, and a draft stays one file. It draws no images: an image shows as its alt text, as in a chat reply, since the agent writes notes into drafts and an image's address could carry data out as soon as the draft draws ([untrusted content](agent-runtime.md#untrusted-content)).
- A component writes each number in its column's format from the model, unless it sets its own ([number formats](#number-formats)).
- Metric names on governed components (KPI labels, chart axes and legends, table headers) show the same definition card as metric names in the [chat](chat.md#metric-definitions).
- A [custom component](custom-components.md) (`type: custom`) draws its card with code: the app's own, or a component [everyone here shares](custom-components.md#sharing-one).
- Governed components render directly in the page with no iframe. That makes them faster and lighter, and lets them share hover, cross-component highlights, drag and resize, and theming.

## Number formats

A component writes a number in the format its metric has in the model, such as currency. An amount of $100 or more is written in whole dollars, such as $41,280, and a smaller one with cents, such as $12.50, unless the component sets `decimals`. Plain numbers use up to two decimal places below 1,000 and whole units from 1,000, by absolute value after rounding to hundredths. A KPI, chart, or table can set `format` to write its numbers another way. The page formats them in the browser, so the dataset, its query, and its CSV keep the full values, and sorting and changes against a comparison use them too.

```yaml
- { id: rev, type: kpi, dataset: totals, field: sales.net_revenue, format: { decimals: 0 } }            # $41,204
- { id: rev_trend, type: line, dataset: revenue_weekly, y: [sales.net_revenue], format: { compact: true, decimals: 1 } }   # $41.2K
- id: by_channel
  type: table
  dataset: channels
  format: { decimals: 0 }
  formats:
    share: { style: percent, decimals: 1 }      # a derived dataset's column, which has no format in the model
```

- **`style`** is `number`, `currency`, or `percent`, and takes the place of the model's. A percent is a fraction, so 0.25 reads 25%. Currency is dollars.
- **`decimals`** is how many digits follow the decimal point, from 0 to 6. The number is rounded to them, and always shows that many.
- **`compact`** shortens thousands, millions, and billions to K, M, and B. With it, `decimals` counts the digits of the shortened number.
- **Where it applies.** `format` covers every number the component shows: a KPI's value and its previous value, a chart's axis and hover values, and a table's number columns. On a chart or a table, `formats` sets a format for one field, over the component's `format`. A field it names must be one the component shows.
- **Axes.** A chart's axis takes the format of its first measure. A combo chart's left axis takes the format of its first bar, and its right axis that of its first line, as a line chart's right axis takes its first right measure's. Each axis of a scatter plot takes its own field's. It is compact unless `compact` is false, and uses `decimals` only when `compact` is set, since digits chosen for whole values don't suit shortened ones.
- **Not covered.** A KPI's change against its comparison stays a percent, or points for a percent metric. Numbers in the chat keep the model's format.
- The agent sets a format with the same `component.update` op as any other field, and the [check](agent-runtime.md#checking-an-edit) after its edit shows the numbers as the page now writes them.

## Series styles

A line, bar, stacked bar, area, stacked area, combo, or scatter chart can set the color of single series, and a chart that draws lines can draw some of them dashed or dotted, such as a forecast beside the actual.

```yaml
- id: rev_trend
  type: line
  dataset: revenue_weekly
  y: [sales.net_revenue, sales.forecast]
  colors: { sales.forecast: 3 }
  strokes: { sales.forecast: dashed }
- id: by_channel
  type: stacked_bar
  dataset: revenue_by_channel
  y: [sales.net_revenue]
  colors: { Email: 5, Paid social: 2 }     # a dimension splits it, so its series are the values
```

- **A series' name** is its measure's field. On a chart a dimension splits into series, it is the dimension's value, such as `Email`, and the color is that value's for every measure. A scatter plot's series are its `group`'s values, or with no group its `y` field, named in its legend by `series_label` when set, such as `series_label: Products`, while its y axis and tooltip keep y's name. A plot with a group takes no `series_label`.
- **`colors`** gives a series one of the theme's eight series colors, by palette slot from 1 to 8, as `colors.yaml` does ([themes](themes.md)). The file never holds a color value, so the chart follows a retheme and light and dark mode. On that chart it wins over `colors.yaml`. The series it doesn't name take the slots left, in order, so no two share a color unless the chart gives them the same one.
- **`strokes`** draws a series' line `dashed` or `dotted`. Left out, the line is solid. It is for a line or an area chart, and for the `lines` of a combo chart. A bar, a stacked bar, and a stacked area are refused it.
- The legend, the tooltip, and an average or median [reference line](#reference-lines) follow the series' color, and the legend shows a dashed or dotted line as one.
- The comparison period keeps its own look: its series' color, faded, and dashed on a line or an area.
- A name must be a series the chart draws. On a chart split by a dimension, or a scatter plot with a group, any name is taken, since values come and go with the data, and one that matches nothing does nothing.
- For now only charts in apps take `colors` and `strokes`. A chart in a chat answer draws in the theme's order with solid lines.

## Reference lines

`reference_lines` draws horizontal lines across a line, bar, stacked bar, area, or stacked area chart, to read its values against. A scatter plot draws them on either axis.

```yaml
- id: rev_trend
  type: line
  dataset: revenue_weekly
  x: sales.happened_at
  y: [sales.net_revenue]
  reference_lines:
    - { value: 50000, label: Target, color: good }   # a preset value
    - { how: median }                                # the chart's own median
```

- **A preset value** is a level someone sets, such as a target, typed or [read from data](#numbers-from-data). `color` is one of the theme's: `good`, `bad`, `warning`, `neutral`, or `accent`. Left out, it is `neutral`.
- **An average or a median** (`how: average` or `how: median`) is worked out from the values the chart draws for the current period, skipping buckets with no value. The comparison period has no line. It draws in its series' color.
- **`of`** names the measure, one of the chart's `y`. A chart that draws one measure needn't name it.
- **Several series.** A chart split into several series draws one average or median for each, in its color. A stacked bar or a stacked area draws one, of its buckets' totals, since a segment's own level sits nowhere on the axis.
- **`label`** is written at the line's right end before its value, such as "Target $50,000". Left out, a preset value shows only its value, and an average or a median says which it is. When one entry draws several lines, each shows only its value. A text that would sit on another's is left out.
- Each line is dashed, drawn over the series, and its value is written in its measure's [number format](#number-formats), or the first measure's for a preset value.
- The y axis grows to keep every reference line in view.
- When rows are missing past the 10,000-row limit, no average or median is drawn, instead of one from part of the data. A preset value still draws.
- A chart takes at most 4 entries.
- **A scatter plot** sets its lines for each axis on its own, under `x` and `y`: `reference_lines: { x: [{ how: median }], y: [{ value: 50, label: Target }] }`. A `y` line runs across the plot and an `x` line up it, with its text at its top. Either axis can be left out, and each takes at most 4 entries. An average or a median is of every point's value on that axis, whatever its group, drawn in `neutral`, and takes no `of`, since an axis draws one field. Each line's value is written in its axis's number format, and both axes grow to keep their lines in view.
- For now only charts in apps take `reference_lines`. A chart in a chat answer and a combo chart draw none, and a bar chart with `horizontal: true` is refused them.

### Sections

A scatter plot's reference lines cut it into sections, and `sections` names any of them. One line on each axis makes a 2x2. Two on each make nine, and lines on one axis alone make bands.

```yaml
reference_lines: { x: [{ how: median }], y: [{ how: median }] }
sections:
  - { x: 1, y: 2, label: Fast starters }
  - { x: 2, y: 2, label: Steady sellers }
  - { x: 2, y: 1, label: Slow movers, color: warning }
```

- **`x` and `y`** say which section: `x` counts columns from the left and `y` counts rows from the bottom, each from 1. Left out, each is 1. They follow where the lines sit on the axis, not the order the file lists them in.
- **`label`** is written in the section's corner nearest the plot's edges, with how many of the plot's points it holds. It keeps clear of the lines' own texts. Where it doesn't fit it loses its count, then its end, and is left out when even that has no room.
- **`color`** is one of the theme's, and tints the section and its name. Left out, there is no tint.
- A point on a line belongs to the section right of it, or above it. The count is of every point, whatever the legend leaves out. When rows are missing past the 10,000-row limit there is no count.
- A plot with a line that isn't drawn, such as one whose number has no value yet, names no sections, since the ones beside it would be wrong.
- `app.check` refuses a section the lines don't make and one named twice, and with `detail` gives each section's count.
- Any section can go unnamed. For now only a scatter plot in an app takes them.

## Numbers from data

A preset reference line, either end of an axis, a heatmap's or a bar's `min`, `max`, and `center`, and a highlight's `value` each take a typed number or one read from data, so a target moves when the target does.

```yaml
reference_lines:
  - { value: { dataset: goals, field: goals.target }, label: Target }
highlight:
  - { when: { field: stock.units, op: lt, value: { dataset: goals, field: reorder_point } }, color: bad }
```

- **It names one cell** the way a KPI's [`compare`](#components) does: a `field`, a `dataset` (the component's own when left out), and a `row` from 1 (the first when left out). It reads the current period's rows, and follows the page's filters as its dataset does.
- **A missing value draws nothing in its place.** The line or highlight is left out, or the axis or scale fits its values, and the card says which has no value and why. `app.check` says the same in `note`.
- A target that changes along the chart, such as one for each week, is a measure in the chart's own dataset, not a reference line.
- **By hand,** the Edit menu says where such a number comes from. Typing a number takes its place, and reading one from data stays with the agent.

## Chart layers

`layers` draws a line, a shaded range, or marked dates over a line, bar, stacked bar, area, or stacked area chart from any dataset in the app. A forecast, a stretch of unusual weeks, stockouts and app releases are all layers, so none needs an option of its own.

```yaml
- id: rev_trend
  type: line
  dataset: revenue_weekly
  y: [sales.net_revenue]
  layers:
    - { dataset: forecast, label: Forecast, line: revenue, band: { low: low, high: high } }
    - { dataset: stockouts, label: Stockouts, markers: product }
```

- **What it draws.** `line` names a number column, drawn dashed. `band` names two, shaded between. `markers` names a column whose text says what happened on each row's date, marked above the chart with a flag. Pointing at a flag opens the chart's tooltip for that bucket with its dates listed, and the tooltip lists dates close by under **Nearby**. When several fall in one bucket, the flag shows their count and fans them out on hover. With a keyboard the flags are one tab stop, with arrow keys between them. A layer has at least one of them. `label` is required, and `color` is one of the theme's: left out, a layer takes the chart's one series' color, or `neutral` over several.
- **Lining up.** `x` names the column that matches the chart's x. Left out, it is the one with the same name, or else the first date column (the first column that isn't a number, over categories). A line or a band has one row for each x, in the chart's own buckets.
- **Past the end.** A line or a band can hold dates after the chart's last, as a forecast does, and the chart grows to show them. It never adds dates before the chart's first, so the chart keeps the dates its page asks for.
- **Governed or not.** A layer a [Python function](functions.md) worked any of out says Custom calculation after its name, in the legend and the tooltip.
- **Left out.** A layer that can't be drawn, or has rows the chart has no place for, says so in a note under the chart, and the chart draws without it. `app.check` lists each layer it draws and gives the same note.
- The legend leaves a layer's line and band out of the chart and puts them back, as it does a series. The value axis grows to keep them in view.
- A chart takes at most 4 layers. A horizontal chart, one with `percent`, and one with `right` take none, and for now neither does a combo chart, a scatter plot or a chart in a chat answer. Its Edit menu doesn't change them: the agent does.
- The built-in [trendlines](#trendlines) stay as they are, a quick option that runs no Python.

## Trendlines

`trendline` draws one line through a scatter plot's points, to show how `y` moves with `x`.

```yaml
- id: order_size
  type: scatter
  dataset: orders_daily
  x: orders.count
  y: orders.average_order_value
  trendline: { how: linear }
```

- **`how`** is `linear`, `logarithmic`, `exponential`, or `moving_average`.
- **Linear** is the straight line that fits the points best, by least squares.
- **Logarithmic** is a curve that flattens as `x` grows, fitted the same way to the logarithm of `x`. Every `x` must be above zero.
- **Exponential** is a curve that steepens as `x` grows, fitted to the logarithm of `y`. Every `y` must be above zero.
- **A moving average** takes the points in `x` order and averages each run of `window` of them, drawn at the run's average `x`. `window` is from 2 to 100 and, left out, 5. Only a moving average takes one.
- The line is of all the points, whatever their group, and runs from the smallest `x` to the largest. It is solid, in a neutral color, drawn over the points, and cut off at the plot's edges.
- When the points have no such line, such as an exponential one through a value at or below zero, or fewer points than the window, none is drawn and a note under the plot says why.
- When rows are missing past the 10,000-row limit, no trendline is drawn, instead of one from part of the data.
- For now a plot draws one trendline, with no equation or R² shown, and only a scatter plot in an app takes one.

## Driver trees

- A driver tree (`type: driver_tree`) decomposes a root metric into child drivers up to 6 levels deep (and at most 80 nodes total). Its `root` node—and each nested node in `children`—names a `dataset`, a measure `field`, and optional `id`, `label`, `subtitle`, `format`, `direction` (`up_is_good`, `down_is_good`, or `neutral`), `relation` (`sum`, `signed_sum`, `product`, `quotient`, `formula`, or `directional`), `formula` (under `formula`), `sign` (`add` or `subtract`, allowed under `signed_sum`), `collapsed`, and `sparkline: true`.
- Leaf nodes cannot declare `relation`, while branch nodes default to `sum` when omitted; `product` and `quotient` require two children (`A × B` and `A / B`). `formula` takes the parent's arithmetic over its children's ids, with numbers, `+ - * /`, and parentheses, such as `gross_per_unit * (1 - discount_rate - refund_rate)`: up to 8 children, each with an `id` and each named in the formula. Every node `id` must be unique within the tree, and each node's `dataset` and `field` must exist in the app's `datasets`.
- Visual grammar puts each node's contribution on its own card, so amounts can be compared across the tree: under the headline figure, a card shows the contribution delta (auto-compacted to K/M/B from 1K up) beside a bar whose length is the node's share of the root's change, or of its siblings' when amounts are in each parent's units, with sentiment paired with color. A card whose contribution is under 2% steps back until it is hovered or selected. Connectors carry only the relation: an operator badge where a parent's children meet (`+`, `-`, `×`, `÷`, `ƒ`, `~`), colored for a child that drives the change, and dashed under `directional`. Node cards show the title on up to two lines, or on one above a quiet `subtitle` on filtered cuts, the headline figure (auto-compacted to K/M/B from 10K up unless `compact: false`, with exact values in the hover card), root delta at rest beneath the root value, and a `+N` branch toggle on parent nodes.
- A full-page tree with a comparison draws a waterfall across its top, in the root's units: one bar for each leaf driver now showing, from the largest increase to the largest decrease, ending on the net change. Past 8 drivers the smallest share one bar, and what the drivers leave unexplained, each level's `Other` included, is one `Not attributed` bar, so the bars always land on the net change. It is arithmetic over the tree, so it follows every input and every branch opened or closed. Clicking a driver's bar selects its node. A tree on a grid shows the waterfall in its full view.
- Reconciliation is honest: a contribution amount is shown only where it adds up. Under every exact relation (`sum`, `signed_sum`, `product`, `quotient`, `formula`), what the relation makes of the children is checked against the parent in both periods: when a small residual remains, a synthetic `Other (unattributed)` leaf holds it, so the children's contributions still add to the parent's change; a larger mismatch reports an unreconciled state rather than inventing attribution. `product` and `quotient` compute midpoint variance attribution, and `formula` gives each child its Shapley value: the average effect of moving it from its prior value to its current one, over every order the children could move in. These add to the formula's change exactly, and for a product of two they are the midpoint attribution. Under `directional` (`~`), children are related drivers with no arithmetic to the parent, so a connector carries no contribution amount, only the `~` badge on a dashed line, and nothing below it is carried to the root; each card still shows its own change. `app.check` notes a node whose children don't add up to it, and names the exact relation a directional node's children fit when there is one. When the app's comparison window is off, edges show share of parent instead of variance.
- Collapsed branches (`collapsed: true`) do not run their datasets until expanded, and node hover lazily loads a `sparkline: true` series when the node's dataset can bucket by time. Failures or access restrictions isolate to the affected node card with an inline Retry action while sibling branches stay live.
- The canvas supports pan and zoom (`25%`–`200%`), `Fit`, `Expand all` / `Collapse all`, primary-driver path highlighting on hover, and zoom-preserving branch toggles. It opens with the whole tree in view and keeps it so as late branches arrive, until the person pans, zooms, or opens a branch; `Expand all` and its reverse fit the whole tree again. Placed on a grid, a driver tree renders inside a recessed well with an Expand full-view action; placed with `layout.fill`, it owns the page body. Headless export hides canvas chrome and renders the nodes at rest.
- **Split by dimension.** Any ready node backed by a scalar Cube dataset offers a **Split by dimension** action on hover or selection. Opening it lazily discovers eligible dimensions on the dataset's cube and reachable joined cubes (excluding time, personal, unlisted, already-pinned, and multi-fact unreachable dimensions) and splits the node live without editing the app. Additive metrics keep the top 6 slices and roll a tail of more than 7 slices into a synthetic `Other (N more)` leaf under `sum` reconciliation (7 slices render directly); non-additive ratios and averages render under `directional` connectors with no synthetic `Other` and no contribution amounts. Real slices can be split recursively—accumulating ancestor slice filters and hiding already-used dimensions—and inherit sliced hover sparklines. An active split marks the parent card with a removable `Split: <Dimension>` badge that restores the node's authored children while preserving canvas zoom and anchor position, and live splits re-query automatically when page inputs change.

## Tables

A table shows its dataset's rows in the columns it names, or all of them. Beyond [number formats](#number-formats), it can rename its columns, add a totals row, draw a column's cells as bars or a heatmap, highlight rows or cells that meet a condition, show a column of addresses as images or links, and set a column's width or wrap its text.

### Column labels

A column is headed by its title from the model. For a raw SQL name made of lowercase words separated by underscores, tables and charts show `period_name` as “Period name” and `customer_id` as “Customer ID”. The field name itself stays the same. `labels` heads single columns another way, by field name like `formats`. A field it names must be one the table shows.

```yaml
- id: by_product
  type: table
  dataset: product_pages
  labels: { image: Picture, share: Share of revenue }
```

- The label is the column's name wherever the table writes it: its header, the title the table takes from its measures when it sets none, and the [check](agent-runtime.md#checking-an-edit).
- It changes the table only. The dataset, its CSV, and other components keep the column's own name, and a measure's header still opens its metric's card.

### Totals

`totals` adds one row under the others. It stays in view while the rows scroll, stays last when the table is sorted, and isn't in the CSV.

```yaml
- { id: by_channel, type: table, dataset: channels, totals: true }
- id: daily
  type: table
  dataset: revenue_daily
  totals:
    sales.net_revenue: average       # the average day, in place of the total
    share: sum                       # a derived dataset's column
    sales.refund_rate: none
```

- **`totals: true`** totals every measure the table shows. Dipper asks Cube for the same dataset without its grouping, so each total is the metric itself: average order value over all orders, not a sum or an average of the rows' values, and a distinct count that counts each customer once.
- **All rows.** The total covers every row the dataset's segments, filters, and dates admit, also those a `limit` or the 10,000-row limit leaves out. The row is then labelled "Total, all rows", so a top 100 isn't read as adding up to it.
- **Arithmetic over the rows.** `totals` can instead name columns, each with `sum`, `average`, `min`, or `max`, worked out from the rows the table has, or `none` to leave the column empty. Measures it doesn't name keep their total from Cube. An average, a minimum, or a maximum says so in a small, quiet note at the left of its cell, such as "avg", with the number in its usual place. Empty cells are skipped, and a column that isn't a number has no total. When rows are missing past the 10,000-row limit, the cell is empty instead of showing a number from part of the data.
- **Derived datasets** have no metric to ask Cube for, so their table names each column to total. `totals: true` on one is refused.
- **Refused.** A Cube dataset that filters on one of its own measures, such as channels with over 100 orders, has no total from Cube: without the grouping the filter would test the total instead of each row. Its table names columns instead.
- The totals row is of the current period. It writes numbers in the column's format, and the [check](agent-runtime.md#checking-an-edit) after an edit shows it.

### Bars and heatmaps

`cells` sets how single columns draw their cells, by field name like `formats`, so a table that names no `columns` still shows them all. A field it names must be one the table shows.

```yaml
- id: by_product
  type: table
  dataset: products
  cells:
    sales.net_revenue: { show: bar }
    sales.refund_rate: { heat: diverging, center: 0.08 }
    week_1: { heat: sequential, scale: retention }      # a cohort table: one scale
    week_2: { heat: sequential, scale: retention }      # across its columns
```

- **`show: bar`** draws a bar behind the number, from zero, as long as the value is large among the column's, in the theme's first series color, as a bar chart draws a measure. Negative values run the other way from the same zero, in the bad color, or the good color for a measure that is `better: lower`.
- **`heat: sequential`** shades the cell more strongly the larger its value, from the column's smallest to its largest, in the theme's first series color, which says nothing of good or bad.
- **`heat: diverging`** shades away from a `center`, 0 unless set, in the theme's good color on the better side and its bad color on the other. Higher is better unless the measure says `better: lower` in the model ([themes](themes.md)). Both sides use one scale, so equal distances from the center shade equally.
- **The scale** is worked out from every row the table has, not the ones in view, and not the totals row. `min` and `max` fix an end instead, such as `max: 1` for a share, and values past them shade as the end does. Columns that name the same `scale` share one, for a cohort table or months side by side.
- The number stays on top in its format, and sorting, the CSV, and the [check](agent-runtime.md#checking-an-edit) read the value. Colors come from the theme, so they follow light and dark mode. Empty cells and columns that aren't numbers draw as usual.
### Images and links

`cells` also shows a column that holds web addresses as pictures or links, such as each product's photo beside its numbers. The address comes from the dataset: a dimension in the model, or a column a derived dataset's SQL builds.

```yaml
- id: top_products
  type: table
  dataset: products
  columns: [products.image_url, products.title, sales.net_revenue]
  cells:
    products.image_url: { show: image }
    products.title: { show: link, href: products.page_url }
```

- **`show: image`** draws the address in the cell as a small picture, and the table's rows grow to fit it. Only `https` addresses draw. A cell that is empty, holds anything else, or whose picture fails to load stays blank. Clicking a picture opens it larger in a popup, titled with the row's first text. A click on the picture, beside it or outside the popup closes it, as Escape does. `href` names the dataset column that holds the address of a larger version for the popup, which the table needn't show. Left out, the popup shows the cell's own picture, so a small one looks soft there.
- **`show: link`** makes the cell's text a link that opens in a new tab. `href` names the dataset column that holds the address, which the table needn't show. Left out, the cell's own value is the address. Only `http` and `https` addresses become links, and other cells stay plain text.
- **Outside hosts.** The viewer's browser loads each picture from the host in the address, such as the store's CDN, which sees the request but not the page it came from, since no referring page is sent. The headless browser never loads pictures from outside hosts, so a PDF or PNG shows those cells blank. That keeps an address in the data from reaching hosts inside Dipper's network.
- Sorting, the CSV, and the [check](agent-runtime.md#checking-an-edit) read the address as text.

### Column widths and wrapping

`cells` also sets a column's width and whether its text wraps. Text wraps unless the column says not to, so long text such as a review or a product's description reads in full.

```yaml
- id: reviews
  type: table
  dataset: reviews
  cells:
    reviews.body: { width: 360 }                 # wraps at 360 pixels
    products.title: { width: 200, wrap: false }  # one line, cut at 200 pixels
```

- **`width`** fixes the column's width in pixels, from 48 to 960, in place of the width its widest value gives it. Text too long for it wraps there. Columns without one still size themselves. When the table is narrower than its card, the columns without a width take the spare room, and when every column has one, they share it.
- **Wrapping** breaks a text column's long values onto more lines, and the row grows to fit. A column without a width wraps at 48 characters, or at its widest value when that is shorter. Numbers and dates never wrap.
- **`wrap: false`** keeps each value on one line instead: text too long for the column is cut with an ellipsis and shows in full on hover, so every row stays one line tall.
- **By hand.** Dragging the right edge of a column's header resizes the column, down to 48 pixels, and the arrow keys on the edge resize it 16 pixels at a time. While editing is on, letting go sets the column's `width` with a `component.update` op, so it starts the draft like any other [hand edit](#hand-edits), and a double-click on the edge removes it, so the column sizes itself again. The Edit menu turns wrapping on and off for each text column, and turning it off sets `wrap: false`.
- **Without editing.** With editing off, and in a chat answer, a column can still be resized by hand. That lasts until the page reloads and changes nothing saved, and a double-click puts the column back.

### Highlights

`highlight` colors the rows, or single cells, that meet a condition.

```yaml
- id: stock
  type: table
  dataset: inventory
  highlight:
    - { when: { field: inventory.days_left, op: lt, value: 14 }, color: bad }                          # the row
    - { when: { field: is_new, op: equals, value: true }, cell: products.title, color: accent }       # one cell
```

- **`when`** compares one field of the row with a value: `equals`, `notEquals`, `gt`, `gte`, `lt`, or `lte`. Numbers compare as numbers, and text and dates in order, so `gte` with `2026-11-01` is a date on or after it. An empty cell meets no condition. The field must be in the dataset, and needn't be a column the table shows.
- **A condition with more to it** is a true-or-false column in the dataset's SQL, tested with `op: equals` and `value: true`, so the logic stays in one place and the CSV has it.
- **`cell`** names the column to color. Left out, the whole row is colored.
- **`color`** is one of the theme's: `good`, `bad`, `warning`, `neutral`, or `accent`, in the pale shade the theme pairs with it, so text stays readable in light and dark mode.
- **Order.** When several rules match, the last one wins. A cell's color shows over its row's, and over a heatmap's shade. A bar draws on top.
- A table takes at most 20 rules. The totals row is never highlighted.
- For now only tables in apps take `labels`, `totals`, `cells`, and `highlight`. A table in a chat answer draws plain, though its columns can be resized by hand.

## Dynamic summaries

A dynamic summary is a component whose text an AI model writes from the app's other components. The app file keeps the instructions, never the text.

```yaml
- id: week_in_brief
  type: dynamic_summary
  at: { x: 0, y: 0, w: 12, h: 10 }
  prompt: Compare revenue and orders with the previous period and flag one change to investigate.
  context: [revenue_trend, orders_by_channel]
  fixed: { channel: Online }
  refresh: { kind: weekly, weekday: 1, time: "08:00" }
```

- **What it reads.** `context` is `app` (the default), `section`, or a list of component ids. It reads data components only, never Markdown or another summary. Dipper sends the `prompt`, a sample of those components' rows and their comparisons to the client's fast AI model ([AI models](models-and-usage.md#ai-models)), which answers in Markdown. A card tinted in the accent color, with a sparkle by its title, marks the text as written by AI.
- **Screenshots.** `screenshots: true` adds up to three pictures of those components. Dipper sends data alone when it can't take them, when the model reads only text, or when the viewer lacks the `pii` scope.
- **Inputs.** A summary follows the app's inputs. `fixed` sets an input's value for this summary alone, and null clears one that is optional and unlocked. A fixed value is checked as any input value is.
- **When it updates.** `refresh` is `freshness` (the default), `manual`, `interval` (every so many hours, or days at a time), `daily` at a time, or `weekly` on a weekday at a time. Times are in the client's time zone. `freshness` follows the publish times Cube reports for the data. Without them, Dipper reads the figures again when the summary is next asked for, at most once every five minutes. `manual` writes the first answer, then waits for Refresh.
- **Who it runs as.** The published app's default view updates in the background as the app's owner. Any other view, such as different input values, a draft, or a person with different access, is written when someone opens it, as that person. Dipper keeps each result apart by access, settings, draft and input values, and reuses it for the same view. A summary reads only data its viewer may see. For a viewer without the `pii` scope, Dipper masks what it recognizes as an email address or a phone number in the prompt and in the answer. Drafts, archived apps and `manual` summaries never update in the background.
- **Cost and failure.** Each answer counts toward the client's monthly AI amount ([caps](models-and-usage.md#caps)). Dipper checks access and the limits, the workspace's and that of the person it runs as, before it asks the model, runs overlapping requests for one view once, and keeps the last result when a request fails. After a failure the background tries again in 5 minutes, then waits twice as long after each further one, up to a day, and starts over once one works. Opening the app tries again after 5 minutes whatever the background is waiting for, and Refresh tries at once. An export reads the saved result and never asks the model.
- **Commands.** `app.summary` shows a summary, asking the model when it is missing or due, or at once with `refresh: true`. `app.summary.get` reads the saved result without asking the model. The in-app agent has both, so chat can quote a summary and a [routine](routines.md#a-routine-without-ai) can send one on its schedule or on [new data](alerts.md#new-data). An external connection can only read the saved one. Either way it is the summary for the person asking, from data they may see. Writing an answer needs the web server. Without it, the CLI only reads a saved one.
- **The prompt isn't private.** Anyone who can open the app can read the component's settings.

## Hubs

A hub is an optional window over apps, shown as tabs. An app can be in several hubs. A hub decides only which apps it holds, in what order, and which filters it shares across its tabs, with a name, a description, an icon, and a color of its own.

```yaml
# hubs/sales.yaml
id: sales
title: Sales
description: Weekly sales and margins, over one date range.
icon: shopping-cart
color: sky
apps:
  - weekly-sales
  - { app: margins, inputs: { range: period } }   # hub filter -> app input with another name
filters:
  range: { type: date_range, default: { operator: in_last, count: 8, unit: week, completed: true } }
  channel: { type: select, options: { dimension: orders.sales_channel }, default: all }
```

- A hub filter replaces the app input with the same name, or the input named in the app's `inputs` mapping. The validator checks that the types match.
- Hub filters bind to app inputs, not directly to Cube dimensions. The app's author already decided which datasets each input touches. Injecting a channel filter into every dataset would silently compare one channel's revenue against the whole company's budget.
- Inside a hub, the app's own control for an overridden input moves to the hub's filter bar. If an app has no matching input, the filter doesn't apply, and the tab says so. The agent can offer to add the input to that app.
- Hub filter values live in the URL and carry across tabs.
- **Who sees a hub.** A hub has no visibility of its own. It shows to anyone who can open at least one of its apps, with a tab for each app they can open.
- **Changing a hub.** An editor asks the agent, which calls `hub.save` with the whole hub. Dipper checks it as `dipper validate` does and commits it as the person. `hub.remove` deletes the file, and the agent can bring a removed hub back from git history. A hub has no draft, owner, lock, or archive.
- **An editor who sees part of a hub.** `hub.get` gives them only the apps they can open, and `hub.save` saves only those: it keeps the others where they were, and the filters' names, types, and order as they are. It refuses to save over a hub the editor can't see at all.

## Archive

Archiving hides an app from everyone without deleting it, so a mistake is easy to undo.

- **Who.** Editors archive and restore, from the app's settings menu or by asking the agent (`app.set` with `archived`). Viewers can't.
- **How it's stored.** Archiving sets `archived: { by, at }` in the file and commits it, like a publish ([edit lifecycle](edit-lifecycle.md)). Restoring removes the field. The file and its history stay.
- **Where it shows.** Archived apps leave the Apps page (the list of every app and hub), search, the home page, and hub tabs. Editors see them under Archived on the Apps page, with Restore.
- **Links.** A link to an archived app opens a page that says "This app was archived," with who archived it and when. Editors also get Restore there.
- **Pins.** Pins to an archived app are kept but hidden. Restoring brings them back.
- **Hubs.** An archived app drops out of every hub's tabs, and comes back in the same place when restored.
- **Drafts.** An open draft of an archived app is kept. Publishing it asks the editor to restore the app first.

## Headless rendering

A headless browser (Chromium, run with Playwright) loads Dipper pages on the server and takes screenshots. It's built from the start, but it runs only when a job needs it.

- **Exports.** People can download an app as a PDF (Playwright's `page.pdf`), an app or component as a PNG, and any dataset as a CSV, through `export.app` and `export.dataset`. CSVs come straight from the dataset's query, with no browser, and hold every row it produces, up to 1,000,000. A file can't scroll, so its tables and notes grow to show what they hold. The tables in a file show 200 rows between them, and at least 20 each. A table with more rows, or with columns past its card's edge, says so. An app over 20,000 pixels tall downloads as a PDF only, since Chromium leaves the end of a taller PNG blank. Exports use the person's access, so masked values stay masked.
- **The agent's screenshots.** `view.screenshot` draws an app or a component the same way, as a JPEG the in-app agent looks at and the chat shows ([chat](chat.md#screenshots)).
- It takes the screenshot when the renderer reports that every dataset has loaded and every component has drawn, not after a fixed delay.
