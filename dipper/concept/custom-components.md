# Custom components

A custom component is a card in a [grid app](apps.md) whose body is code, written for that app or [shared by everyone here](#sharing-one), usually by asking Dipper in chat: a bubble chart with quadrants, a progress ring against a goal, a small what-if slider, a styled callout. It sits beside the governed components, follows the app's filters, and downloads like them.

Use a governed component when one fits. Use a custom component when one part of a dashboard needs its own drawing or interaction. Use a [custom app](custom-apps.md) when the whole page does. Either can save records, run Python, and ask for Dipper actions: a custom app says so once, and a dashboard [says it on the card](#what-a-card-may-do).

## The card and the code

**Dipper owns the card, and the code owns what is inside it.** The app runs the component's datasets as it does for every other card and passes the results in. The code never fetches data itself, so filters, permissions, caching, comparisons, and freshness work without the author doing anything.

```yaml
- id: channel_bubbles
  type: custom
  title: Channel efficiency
  source: components/channel-bubbles/index.tsx   # or a shared one: workspace.channel_bubbles
  dataset: channels          # optional: the main dataset
  also: [goals]              # optional: other datasets it reads
  sets: [channel]            # optional: the inputs it may change
  options: { target: 3.5 }   # optional: its settings on this card
  capabilities:              # optional: what it may do besides draw
    tables: [notes]
```

| Part | Who does it |
|---|---|
| Position, size, title, and the "⋯" and Edit menus | Dipper |
| Loading, error, and restricted states | Dipper, for each dataset the component names |
| Filters, date range, comparison, and the card's own [filter settings](apps.md#card-filters) | Dipper runs the datasets again and passes in the new results |
| "Ask about this", and alerts on the main dataset | Dipper |
| CSV of the main dataset, and PNG and PDF | Dipper |
| Empty results, and what to draw at each size | The code |
| Changing a filter, settings, and a download of computed rows | The code, when its author opts in |

A component with no `dataset` is allowed, such as a callout or a calculator. It has no CSV and no alerts.

## What the code receives

The entry file's default export is a React component. Its props come from `@dipper/component-sdk`, a module Dipper supplies when it compiles the code:

- **`data`:** the main dataset's result: its columns with their titles and formats, the current rows, the comparison's rows when it has one, the dates each covers, how fresh the data is, and whether rows were left out. It holds the rows the page holds, up to the page's [row limit](datasets.md#row-limits).
- **`datasets`:** the same for each dataset in `also`, by name.
- **`inputs`:** the current values of the inputs those datasets read and those in `sets`, and no others.
- **`options`:** the card's settings, checked against the types the code declares.
- **`size`:** the body's width and height, which change as the card is resized. The body never grows the card; content that doesn't fit scrolls inside it.
- **`format`** and **`seriesColor`:** numbers and dates written as the rest of the app writes them, and the [theme's color](themes.md) for a series, so Email has the same color in this card as in the next.

When a filter changes, the new results arrive as new props. The frame doesn't reload, so what the person was doing inside it stays.

## Taking part in the app

Everything here is optional, and a component that does none of it still works.

- **Changing a filter.** `setInput(name, value)` changes an input listed in `sets`, as if the person had used the filter bar, so every card that reads it follows. Dipper checks the value against the input's type and options, and keeps to its [locked and required rules](datasets.md#inputs). It takes a change only just after the person has clicked or typed in the component, so opening an app never moves its filters.
- **Downloading what is shown.** The main dataset's CSV holds the query's rows, not what the code worked out from them. A component that computes its own rows can offer them with `offerDownload({ name, columns, rows })`. The "⋯" menu then has a second item, "Export what's shown", and Dipper writes the file. It holds at most 10,000 rows. The code can't start a download itself.
- **Settings.** An `options.json` beside the code declares its options, each with a name, a type (text, number, on/off, a choice, or a field of the main dataset), and a default. A field option can be required, and then a card that doesn't name a column for it can't be published. Editors change them in the card's Edit menu, so one piece of code can serve several cards.
- **Exports and screenshots.** The card counts as drawn once its first render with loaded data has painted. A component that draws later calls `holdReady()` and then the function it returns. One that hasn't finished after 20 seconds counts as failed, and the card says so, instead of holding up the app's PDF.

## What a card may do

A card only draws unless its `capabilities` say more. They are the ones a [custom app](custom-apps.md#runtime-and-security-boundary) declares, less its data, which a card names as `dataset` and `also`:

| Capability | What the code may do |
|---|---|
| `preferences: true` | Keep settings for each person |
| `tables: [notes]` | Read and save records in the app's `tables/notes.yaml` |
| `functions: [forecast]` | Run the app's `functions/forecast.py` |
| `actions: [routine.create]` | Ask for one of the four commands custom apps may ask for, which Dipper confirms with the person first |

The code calls them through `dipper` from `@dipper/component-sdk`, with the same methods as a custom app's. A card with any of them may also ask who is looking.

- **The rules are a custom app's.** Records and functions are checked, kept, and tried in a draft as [its own are](custom-apps.md#persistence-privacy-and-safe-upgrades). What a card saves in a draft is deleted when the draft is published or discarded. A table can gain columns and never lose live records. A picture of the page only reads.
- **Tables and functions belong to the app.** Two cards can name the same one. The page answers a card's code only for what that card names. The commands behind it allow what any card of the app names, since each runs as the person looking.
- **Review shows what a publish adds.** An editor sees the new tables, functions and actions before anyone's data is touched, as for a custom app.
- **Only the app's own code.** A component [everyone here shares](#sharing-one) can't have capabilities, since a change to it would reach apps whose editors never reviewed it. Neither can one in a notebook or a chat answer.

Hover shared between cards doesn't reach inside a custom component yet.

## The look

**Use Dipper's tokens unless there is a reason not to.** The frame has every Dipper token for color, text, borders, radius, shadow, series colors, and fonts, and follows the person's light or dark mode and accent. A component built on them matches the cards around it and stays readable in both modes.

An author may use something else, such as a brand color or a print-like layout. Three things make tokens the easy choice:

- The starter code uses them.
- The agent's guide tells it to use them unless the person asks for another look, and lists them by purpose.
- The check notes hard-coded colors and names tokens to use instead. The note never blocks a publish.

A small kit, `@dipper/kit`, covers what most components need, already on tokens: a tooltip, a legend, a number with its change, an empty state, and basic line and bar charts. Beyond the kit, code can import any of the [packages Dipper supplies](custom-code.md), the same list custom apps have, and use Tailwind classes.

## Safety

The code is untrusted, as a [custom app's](custom-apps.md#runtime-and-security-boundary) is, and runs under the same boundary: a sandboxed frame with no network, no access to the page, cookies, or storage, and no session.

- **Only what the card names.** Dipper sends the frame the results of `dataset` and `also`, read with the viewer's own access. Masked values arrive masked.
- **Only what the card declares.** There are no queries of its own or links to other pages, and no saved records, preferences, Python, or Dipper actions unless its [capabilities](#what-a-card-may-do) name them. Its other messages out are the ones on this page: change a listed input, offer rows to download, say it is drawing, and report an error. Dipper also takes its own ⌘K and ⌘J shortcuts from the frame.
- **One card fails alone.** An error in the code shows on its card, with a way to retry and, for editors, to send it to Ask. The rest of the app keeps working.

Each custom component has a frame of its own. Cards load their frames as they near the screen, and an export loads them all. One app holds at most 24: on a four-core machine, 24 drew in 3 seconds and 60 took 28, longer than an export waits.

## Editing and publishing

- **Any editor.** Whoever can edit and publish the app can add, change, and publish its custom components, under the same [rules and lock](edit-lifecycle.md#who-can-edit-and-publish). It takes no developer: the code reads only what the app already reads and can do no more than a custom app, which any editor can publish.
- **In chat.** A person asks for the component, Dipper drafts it, looks at a screenshot, and fixes what it sees. The same commands serve external MCP, so someone can write the code in their own editor's agent.
- **One draft.** The code is part of the app's shared draft. A change to it is one change in Review, with who made it, and can be undone like any other. Review shows the card and, for those who want it, the code.
- **The check.** Before a publish, Dipper compiles the code, confirms that its datasets, inputs, and options exist, and draws the card in a headless browser with the app's data. A component that doesn't compile or draw blocks the publish. Type errors and hard-coded colors are notes for the author, and block nothing.
- **Saved together.** A publish commits `app.yaml` and the code in one commit. Restoring a version brings back the code from that version.

```text
apps/weekly-sales/
  app.yaml
  components/channel-bubbles/index.tsx
  components/channel-bubbles/...        # other code and CSS it imports
  functions/forecast.py                 # a function a card may run
  tables/notes.yaml                     # a table a card may save records in
```

An app's own code belongs to that app. Duplicating the card makes a second card on the same code, and changing the code changes both; for a separate version, the agent copies the code first. Copying the app copies its code. A publish removes code that no card uses, but never a table, whose records outlast the card.

## Sharing one

A component worth using twice becomes the workspace's, as a [function](functions.md#where-a-function-lives) does. Its card names it by `source: workspace.channel_bubbles`, and its files are in the client repo's `components/channel_bubbles/`, with `index.tsx` as the entry.

- **Who.** Any editor drafts one with `app.component.share`, from an app's own component or from files, and sees only their own drafts. A developer or an admin publishes it with `draft.publish`.
- **It works on any dataset.** The code names no columns. Each one it reads is a field option, required when it can't draw without it, and the card says which column of its dataset that is. `index.tsx` opens with a comment that says what it draws and when to use it, which `app.component.list` shows.
- **In answers.** A chat answer can draw one, since it has no code of its own. It draws the query's rows, or an earlier result's, and its fields must be among their columns.
- **One version.** Every app draws the newest published one, so a fix reaches them all. The question before a publish names each app it changes. A version that would stop a card in a published app, by needing an option the card doesn't set, is refused, and goes out under a new name instead.
- **Trying one.** An app's draft draws the component's draft for whoever may see that draft. The app publishes only once the component has.
- **Removing one.** `app.component.unshare` refuses while a published app draws it, and names the apps. Those the person can't open are counted, never named.
- **No new access.** Sharing shares code and no data. A card's datasets run as the viewer, in the app they opened, whoever wrote the code.

## How it is marked

The card carries no badge or label. Its "⋯" menu ends with a quiet line, "Custom component", for everyone who can see the app. Review always says when a change adds or edits code.

The data going in is governed, but the code can calculate anything from it. So "Ask about this" gives the agent the component's datasets and tells it the card is custom, and the agent never calls a number the code worked out [governed](../GLOSSARY.md).

## Later

- Shared hover and highlights.
