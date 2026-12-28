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
  lead:
    fontFamily: "Plus Jakarta Sans Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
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
  mark: "4px"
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

<!-- impeccable:design-map -->
Name: Dipper
Colors: page #eff3f8, card #ffffff, popover #ffffff, hover #e6ecf3, selected #e3eefb, sunken #e9eef4, text #1f2430, text-2 #545b69, text-3 #606978, border-faint #e4e9f0, border #d5dce6, border-strong #b4bfcd, accent #d9574f (+30 more in the frontmatter)
Fonts: Plus Jakarta Sans Variable (display, headline, title, lead, body, label, caption, badge)
Spacing: control-gap 8px, gutter 16px, page 24px, row-unit 72px
Radius: mark 4px, chip 8px, md 10px, control 12px, card 16px, full 9999px
North Star: "The Morning Desk"
Rules:
- Design for laptops and desktops, not phones. Keep narrow windows usable. On phones, show the bird at its pond and “Dipper works on bigger screens!” instead of the workspace. Keep external app sign-in and consent available.
- The Tokens Only Rule. `tokens.css` is the only file that writes a color, a type size, a corner, a shadow, the focus ring or how long a transition takes. Space inside and between things is a step of 4px, or half of one. `pnpm check:tokens` fails on one anywhere else.
- The No Coral in Data Rule. The accent never appears in a chart or a number tile.
- The One Ink Rule. At most one filled Ink button is visible in a view.
- The Tabular Rule. Any number that sits above, below, or beside another number uses tabular
- The Weight Before Size Rule. To set a value apart from its label, make the value medium or
- The No Nesting Rule. A card never sits inside a card, and a bordered box never sits inside a
- The Once Rule. A chart draws in and a KPI counts up the first time it shows its data on a
- The Stillness Rule. With reduced motion on, nothing changes place or size and no number
- The Same Way Out Rule. Whatever slides or fades in leaves the same way, no slower than it
Elevation:
- Card: shadow-card
- Pop: shadow-pop
- Panel: shadow-panel
Don't:
- Don't write a color in a component, or branch on dark mode there.
- Don't use the accent in a chart or a number tile, or show good or bad by color alone.
- Don't show more than one filled Ink button in a view.
- Don't put a card in a card, or a bordered box in a popover.
- Don't line up a row of outline buttons above the content.
- Don't add a type size.
- Don't change the top bar, the layout, or the bird for a client.
Do:
- Do use the Tailwind token names for every color, radius, and shadow.
- Do make secondary actions ghost or icon-only, and fold related ones into a menu.
- Do put a control's name inside it, quiet, before the value.
- Do use tabular figures for numbers, dates, and times that line up.
- (+4 more)
Map: packages/ui
Map: packages/ui/src/client/styles.css
Map: concept/interface.md
Map: concept/themes.md
Map: PRODUCT.md
Map: packages/ui/src/client/data/depth.ts
Map: packages/ui/src/client/pages/home/scene.tsx
Map: packages/ui/src/client/states/bigger-screen.tsx
Full: .impeccable/design-full.md (read a section when you need its detail)
