---
name: Dipper
description: A calm, well-lit workspace where a brand's numbers are the loudest thing on the page.
colors:
  page: "#eff3f8"
  card: "#ffffff"
  popover: "#ffffff"
  hover: "#e6ecf3"
  selected: "#e3eefb"
  sunken: "#e9eef4"
  text: "#1f2430"
  text-2: "#545b69"
  text-3: "#606978"
  border-faint: "#e4e9f0"
  border: "#d5dce6"
  border-strong: "#b4bfcd"
  accent: "#d9574f"
  accent-strong: "#b8423b"
  accent-tint: "#fcebe9"
  primary: "#1f2430"
  primary-foreground: "#ffffff"
  destructive: "#c62f2b"
  good: "#1d7a45"
  good-bg: "#e2f4e8"
  cheer: "#1fa855"
  cheer-mark: "#ffffff"
  bad: "#c62f2b"
  bad-bg: "#fde6e4"
  neutral: "#5b6170"
  neutral-bg: "#edf1f6"
  warning: "#9a6200"
  warning-bg: "#fdf1dc"
  info: "#2867b2"
  info-bg: "#e3eefb"
  water: "#4a8fdc"
  water-deep: "#1f5fae"
  band: "#d6e6f7"
  reed: "#5f8c50"
  series-1: "#1f5fae"
  series-2: "#b8801f"
  series-3: "#548264"
  series-4: "#7277b5"
  series-5: "#3c8d90"
  series-6: "#995b9d"
  series-7: "#5c6a7d"
  series-8: "#8a7a3a"
  series-other: "#8e949d"
  prior: "#8f95a0"
  chart-grid: "#eceef2"
typography:
  display:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.025em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
  title:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
  label:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
  caption:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
  badge:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
rounded:
  chip: "8px"
  md: "10px"
  control: "12px"
  card: "16px"
  full: "9999px"
spacing:
  control-gap: "8px"
  gutter: "16px"
  page: "24px"
  row-unit: "72px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 12px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text-2}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 12px"
  button-ghost-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.text}"
  pill:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 10px"
  pill-hover:
    backgroundColor: "{colors.hover}"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
  popover:
    backgroundColor: "{colors.popover}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
  top-bar:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    height: "56px"
---

# Design System: Dipper

How the web app in `packages/ui` looks today, written from its code. The values live in
`packages/ui/src/client/styles.css` as `--theme-*` tokens, and that file wins over this one. What
the interface contains is in [concept/interface.md](../concept/interface.md), how a client changes
its colors is in [concept/themes.md](../concept/themes.md), and who it is for is in
[PRODUCT.md](../PRODUCT.md).

## Overview

**Creative North Star: "The Morning Desk"**

Dipper looks like a tidy, well-lit desk that someone sits down at first thing. The page is a cool
pale blue-grey, the air over Dipper's water, the work sits on white cards with soft shadows, and corners are generously round.
Nothing on the desk shouts. The numbers are the largest and darkest things in view, the charts
carry the only strong color, and the controls around them stay quiet until someone reaches for
one.

The warmth is small and deliberate: a coral bird, a friendly greeting, a kind empty state. The
numbers themselves are stated plainly. The frame is the same for every client; a client changes
the accent and the chart palette, never the layout or the top bar.

**Key Characteristics:**

- Cool blue-grey page, white cards, soft two-layer shadows.
- One typeface, with tabular figures wherever numbers line up.
- Near-black for the one filled button in a view; coral only as a small accent.
- Quiet controls: ghost and icon buttons by default, labels inside the control.
- Light and dark modes from the same tokens.

## Colors

A nearly colorless interface, so that chart colors and good-or-bad marks carry the meaning.

### Primary

- **Ink** (`primary`): the one filled button in a view, such as Apply or Done, and the current
  app's button in a hub. In dark mode it flips to a pale grey fill with dark text.

### Secondary

- **Bird Coral** (`accent`, `accent-strong`, `accent-tint`): the bird, focus rings, the current
  page's text and underline in the top bar, and small marks. `accent-strong` is the shade that
  passes 4.5:1 as text. Each person may replace it from tested presets, in Settings.

### Tertiary

- **Good Green** and **Bad Red** (`good`, `bad`, each with a `-bg` tint): whether a change is
  good for the business, judged by each measure's direction, not by up or down.
- **Warning Amber** and **Info Blue** (`warning`, `info`, each with a `-bg` tint): the draft
  mark, a hub's draft banner, and notices.
- **Series colors** (`series-1` to `series-8`, `series-other`): water blue, honey, sage, lavender,
  teal, plum, slate, olive, and a grey for overflow. `prior` is the muted grey of dashed
  prior-period and budget lines. Outside charts they appear only as the color an editor picks
  for an app's or a hub's icon on the Apps page, Home, and search: a tinted tile, a bare icon, or a dot.

### Neutral

- **Page Mist** (`page`): the background behind everything.
- **Card White** (`card`, `popover`): every surface that holds content, and the top bar.
- **Hover, Selected, Sunken** (`hover`, `selected`, `sunken`): a hovered row or control, a chosen
  row, and a recessed field such as the search box.
- **Three text strengths** (`text`, `text-2`, `text-3`): values and titles, supporting text, and
  the quietest labels such as a pill's name or "As of". All three pass 4.5:1 on every surface.
- **Three borders** (`border-faint`, `border`, `border-strong`): table rules, control outlines,
  and the crosshair or a focused field.

Dark mode redefines tokens under `.dark` in `tokens.css`. Use Dipper’s Tailwind names in the app;
the vendored controls’ aliases point to the same tokens. When a surface overrides a token, read
it on that surface so its children inherit the local value.

### Named Rules

**The Tokens Only Rule.** `tokens.css` is the only file that writes a color, a type size, a corner,
a shadow, the focus ring or how long a transition takes. Space inside and between things (padding,
margin, gap) is a step of 4px, or half of one. `pnpm check:tokens` fails on one anywhere else, and on a class that names no token.
Components use the Tailwind names for the tokens: `bg-card`, `text-fg-2`, `border-line-strong`,
`text-label`, `rounded-control`, `shadow-pop`.

**The No Coral in Data Rule.** The accent never appears in a chart or a number tile. Bad is a
clearer red than the accent, and always comes with an arrow or a sign, so it never depends on
color alone.

**The One Ink Rule.** At most one filled Ink button is visible in a view. If a second action
wants the same weight, one of them is not the main action.

## Typography

**Body and display font:** Plus Jakarta Sans Variable (with ui-sans-serif, system-ui)
**Numbers font:** the same family by default. A theme may name another, which must have tabular
figures.

**Character:** one friendly geometric sans at modest sizes. Hierarchy comes from weight and from
the three text strengths, not from large jumps in size.

### Hierarchy

- **Display** (700, 28px, line-height 1, tight tracking, tabular): the value in a number tile.
  Home's number tiles use the same size, and shrink it to fit a tile one row high.
- **Headline** (600, 20px): an app's title on the page and in exports, and a full-page state's
  heading.
- **Title** (600, 18px, tight tracking): section headings on the Apps page and the empty chat's
  line.
- **Lead** (16px): the top bar's app title and a card's own title at 600, and a summary's prose at
  400.
- **Body** (400, 14px): the default, for prose, list rows, tables, chat, and popover content.
- **Label** (500, 13px): controls and chrome: pills, menu items, banners, the top bar's links.
- **Caption** (400, 12.5px, usually `text-3`): "As of", resolved dates, legends, and hints.
- **Badge** (600, 11px): chips, badges, and keys only. The smallest size.

### Named Rules

**The Tabular Rule.** Any number that sits above, below, or beside another number uses tabular
figures. Tables and chart text get them automatically; add `tabular-nums` to tiles, dates, and
times.

**The Weight Before Size Rule.** To set a value apart from its label, make the value medium or
semibold and the label `text-3` at normal weight. Don't make it bigger.

## Layout

- **Frame:** a sticky top bar 56px tall with 32px controls, then the page with 24px padding.
  Design for laptops and desktops. Tablets and narrow computer windows use the same app.
  Let controls wrap when space runs out, including beside chat. Don't design phone layouts or
  add phone presets to Storybook.
- **Apps:** a 12-column grid of 20px rows with a 16px gutter. A component's height is a count of rows, less the gutter.
  Components fill their cell. A section has no card: its title in Title type sits on one
  `border` hairline at the bottom of its place.
- **Filter bar:** one slim row above the app, straight on the page with no card behind it. Filters are
  white pills on the left with 8px between them. "As of", then the page's tools after a hairline rule, sit on the right. When it runs out
  of width, the right group wraps to a second line.
- **Rhythm:** 8px between controls, 16px between cards, 24px around the page. Group related
  controls tightly and keep distinct groups apart with space or one hairline, not boxes.

## Elevation & Depth

Depth comes in three steps. Cards are outlined on a slightly darker page, so each one has a clear edge. Only things that float above the page cast a real shadow.

### Shadow Vocabulary

- **Card** (`shadow-card`): every card and tile at rest. It draws the 1px outline, so
  what wears it takes no border.
- **Pop** (`shadow-pop`): popovers, menus, the search list, dialogs, and chart tooltips.
- **Panel** (`shadow-panel`): the chat panel, which also has a `border-strong` outline.

The values are `--theme-shadow-*` in `tokens.css`, with darker versions in dark mode.

### Named Rules

**The No Nesting Rule.** A card never sits inside a card, and a bordered box never sits inside a
popover. Inside a surface, separate with space or a single hairline.

## Shapes

Round and soft, in a fixed scale. Cards and bars use the largest corner (16px). Controls, pills,
inputs, and popovers use 12px. Chips, badges, and chart tickers use 8px. Buttons use 10px. Marks too
small for those, such as a checkbox or a bar on a timeline, use 4px.
Avatars, the search box, and status badges are fully round. Borders are 1px hairlines in
`border`; a control has a border, and a card has the outline in `shadow-card`, never both.

## Motion

Motion says where something came from or that a number has arrived, and then it stops. Nothing
moves to decorate, nothing loops except the bird while the agent works, and no one waits on an
animation: a control answers the press at once, and a page can be read and clicked while it
settles.

### Motion Vocabulary

- **Quick** (150ms): a change of color or opacity under the pointer or the keyboard, such as a
  hover fill or a focus ring.
- **Move** (240ms): something that changes place or size, such as the chat panel sliding in from
  the right, a popover opening, or a tile gliding to its new place in a layout.
- **Reveal** (600ms): data arriving, once: a chart drawing in, or a KPI counting up to its value.

Everything eases out, quick to start and soft to land (`cubic-bezier(0.32, 0.72, 0, 1)`), so the
answer to a press is felt in the first frame. Nothing bounces or overshoots. A transition is Quick
unless it says `duration-move`, and a stylesheet reads `--theme-quick`, `--theme-move` and
`--theme-ease`.

### Named Rules

**The Once Rule.** A chart draws in and a KPI counts up the first time it shows its data on a
page. A new filter, date range, or window size updates it in place, without replaying. A PNG
export never moves.

**The Stillness Rule.** With reduced motion on, nothing changes place or size and no number
counts: things are there or gone, and a value shows as its final figure. Changes of color and
opacity stay. Every piece of motion says here what it does with reduced motion on, as the toast
and the bird do.

**The Same Way Out Rule.** Whatever slides or fades in leaves the same way, no slower than it
came. While it leaves, it takes no clicks or keys and screen readers skip it.

## Components

**Quiet until needed.** A control is as plain as it can be and still look usable. It gains weight
only when it is the main action or when someone is using it.

### Buttons

- **Shape:** softly rounded (10px), 32px tall in bars and menus, 36px in dialogs.
- **Primary:** Ink fill with white text, for the one main action: Apply, Done, Publish.
- **Ghost:** no fill or border, `text-2`, turning to full-strength text on a `hover` fill. The
  default for secondary actions such as Edit and Cancel.
- **Icon:** a 32px ghost square holding one 16px icon, with an `aria-label` and a tooltip title.
  Used for export and "⋯" menus.
- **Destructive:** red fill, only on the confirming step of a destructive dialog. In a menu, a
  destructive item is red text.
- **Focus:** a 3px ring in the accent at full strength, on every control, so it shows at 3:1 on
  every surface. `styles.css` draws it once, and no component draws its own.
- **A toggle that turns on becomes Primary.** Edit is a ghost button with a pencil; while
  editing, it is a filled Done with a check.

### Pills (filters and inputs)

- **Style:** 32px tall, 12px corners, hairline border, white fill, 13px medium text.
- **Content:** the name inside the control in `text-3` at normal weight, followed by a colon,
  then the value in full-strength medium. Supporting detail after the value, such as the
  resolved dates, is `text-2` at normal weight with tabular figures, separated by " · ".
- **States:** `hover` fill on hover and while its popover is open; the focus ring on keyboard
  focus. A chevron at the right shows it opens.
- **Never** a label above the control in a bar.

### Cards and containers

- **Corner:** 16px. **Background:** `card`. **Depth:** `shadow-card`, no border.
- **Padding:** 16px for tiles and charts; 10 to 12px for a slim bar.
- **Title:** 14px semibold in `text` at the top left. A component's own actions appear on hover at the
  top right as a ghost icon.

### Popovers and menus

- **Style:** 12px corners, `popover` fill, `shadow-pop`, 6px off their trigger.
- **Layout:** a small header with an icon and a 13px semibold name, then the fields at full
  width, then a hairline above a right-aligned Cancel (ghost) and Apply (Primary).
- **Menus:** 13px items; sections split by a hairline; a destructive item last, in red.

### Inputs and fields

- **Style:** hairline border, `card` fill, 12px corners, 32 to 36px tall.
- **Focus:** the border strengthens and the accent ring appears.
- **Error:** a line of `destructive` text under the field, with `role="alert"`.
- **Checkbox:** 16px, tinted with Ink.

### Navigation

- **Top bar:** white, 56px, a hairline under it. The bird, then Home and Apps, then the app or
  hub name and its "⋯" menu; the search box in the middle; Ask and the avatar on the right.
- **Current page:** accent text with a 2px underline.
- **Hub tabs:** grey rounded buttons on the page, the current app
  filled Ink. They wrap; nothing hides in a "More" menu.

### Banners and badges

- **Banner:** a full-width card-cornered strip in a `-bg` tint (warning for a hub's draft, info
  for why a change failed), 13px text, with its actions at the right.
- **Draft mark:** a fully round chip in `warning-bg` with a dot and "Draft" in `warning`, after
  an app's name. Its actions end the heading's line: Undo and Review as ghosts, then Publish in
  Ink.
- **Send:** a round accent button at the end of the ask box. While the box is empty it is a quiet
  `sunken` grey with a `text-3` arrow, never a faded accent, which reads as broken.
- **Toast:** a fully round Ink pill with 13px text at the foot of the screen, for what just
  happened ("Published.", "Link copied"). It rises in and fades out by itself after about 4
  seconds, 8 when it carries a warning. With reduced motion on, it shows and goes without moving.
- **Change badge:** a fully round chip in `good-bg` or `bad-bg` with an arrow and the percent.

### The bird

One per area of the screen: 32px in the top bar, 48px as the chat avatar, 16px as the tab icon.
It dips while the agent works, with one blue ripple (`water`) per dip. With reduced motion on, it
holds a tilt and the ripple is hidden. The working bird also glances up and to the left, dips, waits, and dips again on an uneven loop. The bird at an empty chat's pond and the bird under the newest reply blink now and then; the logo's and search's birds hold still. Each motion loops at its own length and each bird starts at a random point, so birds never move together. With reduced motion on, nothing blinks.

### Bird and water

A dipper is a water bird, so the water it dips into is Dipper's own color after the coral bird.
It stays quiet: the numbers are still the loudest thing on the page.

- **Water blue** (`water-deep`) is the first chart series, so most charts lead with it. `water` is
  the lighter blue of ripples and lines, and `reed` the green of the pond's reeds.
- **Sparklines** fill under the current line with its own color, fading to nothing at the bottom.
- **Bars shaded by depth:** a bar chart of one measure across categories shades each bar by its
  size, from the full series color for the largest to 70% of it for the smallest
  (`packages/ui/src/client/data/depth.ts`). Bars over time, several series, and comparisons keep one color.
- **Home's wallpaper:** a flat picture fills the page behind the desktop: Rolling hills, Pond,
  Mountains, Pine forest, Desert dunes, Seaside, Snowy hills, City skyline, or Plain sky, which is a
  still gradient (`packages/ui/src/client/pages/home/scene.tsx`, drawn in `landscapes.tsx`). In light
  mode the viewer's local time sets the sky, unless they choose a time of day: a low sun from 05:00,
  a high sun in a blue sky from noon, and a low sun in lavender and peach from 17:00 until morning.
  Dark mode keeps a midnight-blue sky, and the sun reads as a moon. The bird's greeting still uses
  the workspace calendar. Home uses `text-2` in place of `text-3` for contrast against the picture.
- **Loading:** an app's or hub's page shows the working bird and "Dipping into the numbers…"
  while it opens, and every skeleton block fills with water from the bottom and clears again.
- **The pond:** on an empty app, in an empty chat, and on the phone notice, the bird sits at the
  edge of a small pond with reeds and slow rings. In the chat, a water-blue arrow marks the
  starter under the pointer or the keyboard.

With reduced motion on, water elsewhere stays still: no rising water or rings.

### Shared states

**Phones:** show just the 220px pond centered above “Dipper works on bigger screens!” (28px
display) and “Open this link on a laptop or desktop to continue.” (14px body, `text-2`). Use the
page background, no card, buttons or top bar. The [connection flow](../concept/external-mcp.md)
keeps its sign-in and permission pages.

Each tile loads on its own with a skeleton in its final shape. An error is inline on the tile
with Retry. Empty says "No data matches these filters." Busy actions show a spinner and a
`role="status"` line such as "Making PNG…".

## Do's and Don'ts

### Do:

- **Do** use the Tailwind token names for every color, radius, and shadow.
- **Do** make secondary actions ghost or icon-only, and fold related ones into a menu.
- **Do** put a control's name inside it, quiet, before the value.
- **Do** use tabular figures for numbers, dates, and times that line up.
- **Do** check light and dark mode, and a narrow desktop window, for every change.
- **Do** check every piece of motion with reduced motion on.
- **Do** give every icon-only control an accessible name, and keep the focus ring visible.
- **Do** mark in-app controls that shouldn't appear in a PNG export with `data-export-hidden`.

### Don't:

- **Don't** write a color, a size, a corner or a shadow in a component, or branch on dark mode there.
- **Don't** use the accent in a chart or a number tile, or show good or bad by color alone.
- **Don't** show more than one filled Ink button in a view.
- **Don't** put a card in a card, or a bordered box in a popover.
- **Don't** line up a row of outline buttons above the content. That is what the filter bar's
  tools replaced.
- **Don't** add a type size. Pick from the hierarchy above.
- **Don't** change the top bar, the layout, or the bird for a client.
