# PROTOTYPE: Dipper's look and feel

Throwaway. Not production code. What carries over to the real interface is the decisions, the
default theme values, the bird mark, and reference screenshots. The code gets rebuilt under the
repo's checks.

**Question:** What should Dipper look and feel like: its own brand, the app shell, and the main
screens (dashboard, chat panel, hub tabs and filters, home page) in their data, editing, and look
states?

**Done when:** one brand direction is chosen, the default colors pass the spec's theme checks
(text contrast, chart color contrast, color blindness, tabular figures), and every story is
approved by screenshot.

## Working decisions

- Design and preview laptop and desktop layouts only. Phones get the [pond notice](../../concept/interface.md#shared-states) instead of the web app. External app connections still work.
- Dipper's shell is fixed and never white-labeled. Clients set chart palettes and pick the accent
  color (the bird and small accents) from a short list of tested presets. The bird is red by
  default.
- The top bar is always white. Color appears only as accents, never as a filled bar.
- The persona is a red drinking bird. It is the chat avatar, its dip shows the agent is thinking,
  and replies come out as speech bubbles.
- The mark is plain geometry, all one red: a circle head, a triangle beak that overlaps it, a
  white eye exactly centered in the head, and a black pupil exactly centered in the eye
  (`bird/bird.svg`). The SVG is the real mark; image mock-ups only approximate it.
- At most one bird per area of the screen: the logo in the top bar, the "Ask dipper:" row in the
  open search list, and in the chat either the big bird of an empty chat or the bird under the
  newest reply, where it dips while working. The newest reply's bubble has a speech-bubble tail
  that ends at the beak, so the answer comes out of the bird. The search box shows a magnifying
  glass, the chat header shows only the words "Ask dipper", and older replies are plain bubbles
  with no avatar.
- Not everyone knows the drinking-bird toy, so the working state doesn't rely on it. A highlight
  sweeps across the status text, the common "still working" signal. Each dip sends one blue ripple out
  from the beak tip, like water, so the motion reads as dipping into something. With reduced motion turned
  on, the bird holds a tilt, the ripple is hidden, and the text is plain.
- Brand red never appears in charts or number tiles. "Bad" uses a clearer red with an arrow or
  sign.
- Chart colors are primaries plus green, adjusted until they pass the checks: mustard instead of
  bright yellow, and blue and green at different lightness.
- Warm words in greetings, empty states, and loading lines. Answers about numbers stay plain.
- Only client admins change chart palettes and accent presets, since they apply across all of
  Dipper. Add this rule back to `concept/access.md` when the theme spec is rewritten (it left with
  the revert of 774a433 on branch 3).
- Date filters follow Lightdash's style, and viewers choose the comparison: previous period, same
  period last year, same weekdays last year, or none. Weeks start on the client's `week_start`.
  See "Dates" in `concept/datasets.md` (5f99b40 on branch 3). The prototype's date filter now
  copies Quilt's layout instead (see "Date filter" below). Branch 3 put that layout and a new
  `on` operator in the spec as "The control" (aecd864).
- The real web app is React and Vite on a small Node server (31ed764 on branch 3). The renderer
  there builds working parts with plain default colors, and this look goes on top later. So this
  prototype's main output is values for the renderer's tokens, plus the shell design, not
  components.
- Each palette has eight series colors plus an "Other" gray. Bklit's palettes have five, so Dipper
  ships its own.
- Built with the spec's libraries (React, shadcn, Bklit, TanStack Table, Streamdown, Tiptap) in
  Storybook on Vite, in this folder with its own lockfile and the repo's supply-chain rules.

## Steps

1. Image mock-ups: the bird and three brand directions (`mockups/`). Pick a direction or mix them.
2. Storybook stories in the chosen direction, on generated sample data.
3. Theme checks on the default palette and the accent presets.

## Brand directions

1. **Mid-century desk toy:** tomato red, teal, mustard, and olive on warm cream, with a left
   sidebar.
2. **Bold primaries:** dusty red top bar, cobalt, deep mustard, and green on crisp white, with no
   sidebar.
3. **Soft modern:** coral red used sparingly, sky blue, sage, and honey on a cool off-white, with a
   slim icon rail.

The three also differ in shell layout, so you can mix parts, such as the colors of one with the
navigation of another.

## Mock-ups (round 1)

Generated images, not built screens. They show direction only: exact colors, chart values, and
spacing get settled in Storybook and by the theme checks.

- `mockups/0-bird.jpg`: three mark options (plain, with a top hat, on a pivot), four chat avatar
  states, and two wordmarks.
- `mockups/1-mid-century.jpg`: left sidebar, serif headings, warm cream.
- `mockups/2-bold-primaries.jpg`: red top bar with the navigation in it, boxed Lightdash-style date
  filter, heavy rules.
- `mockups/3-soft-modern.jpg`: icon rail, pill tabs and filters, soft cards.

Every screen shows the same made-up numbers, so only the look differs.

**Feedback:** none is strong enough yet. Soft modern (3) is the most compelling and is the base
for round 2. The shell uses a top bar, not a sidebar or icon rail. Round 2 also borrows proven
patterns from Quilt (`~/Developer/personal/quilt`, the user's own copy), with screenshots in
`reference/quilt/`.

## Top bar options (round 2a)

All three use the soft modern look. Only the top bar changes.

- `mockups/4-topbar-a-quiet.jpg`: a white bar with page links, search, an "Ask dipper" button,
  and the avatar. The title, hub tabs, and filters sit in the page. Calm and familiar, but they
  take a quarter of the screen before any numbers.
- `mockups/5-topbar-b-two-tier.jpg`: a coral bar, then a white strip with the hub name, tabs, and
  filters on one line, so numbers start higher. The coral bar sits close to the "bad" red. Ignore
  the 3D icons in the number tiles, which the image tool added.
- `mockups/6-topbar-c-switcher.jpg`: no page links. "Sales ▾ / Daily pulse ▾" menus switch hubs
  and apps, and one box both asks and searches. Shows the docked chat and the dipping bird. Hubs
  are harder to find, and one box for two jobs makes Enter unclear.

**Feedback:** C's top bar is the one: the logo, "Sales ▾ / Daily pulse ▾" switchers, the
"Ask dipper or search…" box, and Home, Conversations, and avatar on the right. No red bar, just
accents. C's chat panel and its default cards and charts are also liked. The round 1 bird was
not; it became the geometric mark above.

## Round 2

- `bird/sheet.svg` (and `sheet.jpg`): the geometric mark with choices for eye size (1a–1c), beak
  (2a–2d), real sizes, the dip, and which red (5a–5c). Tipped forward to drink, it reads like a
  speech bubble with a tail.
- `mockups/7-round2-dashboard.jpg`: layout C with the new mark, plus three Quilt details: "As of
  6:00 AM · Copy link" above the tiles, a hover card on the change badge with the earlier value
  and its dates, and a Copy and Sources row under each answer.

**Feedback:** medium eye (1b), coral (5a), and the wide, blunt beak (2d), but bigger. The mark
looks best at 32 or 48 px.

- `bird/sheet-2.svg` (and `sheet-2.jpg`, at 2x): the wide beak in three bigger steps (2e–2g), each
  at 48 and 32 px, in the top bar, and dipping in the chat.

**Feedback:** 2e. It keeps the head as the main shape and still shows a clear beak at 16 px.

- `bird/bird.svg`: the final mark (1b eye, 2e beak, 5a coral). 32 px in the top bar, 48 px as
  the chat avatar, 16 px as the tab icon. The dip turns it on the head's center.
- `mockups/8-search-open.jpg`: the top bar box open. The first row asks dipper, and Enter runs
  it. Below are apps, metrics with their one-line definitions, and actions, with key hints.
- `mockups/9-chat-empty.jpg`: a new conversation. The bird, "Ask about the numbers on Daily
  pulse.", four starter questions, a Recent menu in the header, and a ⌘J hint. Clicking a starter
  question fills the box instead of sending, as in Quilt.

The image tool still draws some birds with a darker beak. `bird.svg` is the real mark.

**Feedback:** too many birds in 9, which showed four. The big bird in the empty chat is a
favorite, and so is the bird on the "Ask dipper:" row in the search list, but not in the search
box itself. That became the one-bird-per-area rule above.

- `mockups/8-search-open.jpg` and `9-chat-empty.jpg`: redone with the rule. The search box has a
  magnifying glass, and the chat header has no bird.
- `mockups/10-chat-conversation.jpg`: a conversation with the rule. The answer has no avatar, and
  the only bird in the panel dips beside "Checking returns…".

**Feedback:** go ahead with Storybook.

## Storybook (round 3)

Built screens on made-up numbers, in the soft modern look with layout C and the final bird.

```sh
pnpm install          # in this folder; it has its own lockfile
pnpm storybook        # http://localhost:6006
pnpm shots            # builds, then saves each story to screens/ (git ignores it)
pnpm shots --dark --accent ocean --filter screens-   # one mode, preset, or group
pnpm theme-check      # contrast, color blindness, presets, tabular figures
```

The toolbar switches Mode (light or dark) and Accent (coral, tangerine, forest, ocean, grape,
graphite) on every story.

- **Screens/Dashboard:** the dashboard; chat new, working, and answered; search typed and empty;
  the date filter, Compare menu, and change badge hover open; every tile loading; and tiles that
  load, fail, or come back empty on their own. Also the home page.
- **Chat panel**, **Dashboard parts** (number tiles, charts), **Date filter** (one story per rule), **Foundations** (colors, type),
  and **Brand/Bird** (mark, sizes, poses, lockups) on their own.
- Colors live in `src/styles/tokens.css`. These values are what the real renderer's tokens
  should take.

Choices made while building, for review:

- **Search:** "Ask dipper: …" is always the first row, so Enter always asks. Matching apps and
  metrics sit below it, and the arrow keys reach them.
- **Trend lines:** the small lines in number tiles fit their range to the data, so a 4% change
  shows. Full charts start at zero.
- **Bars:** every category bar has a name, shortened if needed, with the full name on hover.
  Bars by date skip labels instead. Value labels sit above bars on the dashboard but not in chat,
  where they collide.
- **Ask boxes** (chat and home): Enter sends and Shift+Enter starts a new line. The box grows
  with the text up to six lines, then scrolls. Send fades until there is text. (User feedback.)
- **Theme check fixes:** the faintest text and the "Other" and "previous period" grays got
  darker to pass contrast. Six series colors moved slightly, by 3° of hue at most, to pass the
  color-blindness checks. All 6 presets pass in light and dark.

For a designer to look at:

- In light mode, "Other" and "previous period" are now almost the same gray. Both need 3:1
  contrast on white. Previous-period lines are dashed, so charts still tell them apart.
- Forest sits close to the "good" green, ocean matches the first chart blue, and coral sits
  fairly close to the "bad" red. All pass, but each could confuse a reader.
- Two color-blindness pairs pass by a small margin (blue and sage in light, blue and lavender in
  dark). Rerun `pnpm theme-check` after any color change.

- **Screens/Settings:** Profile, People, workspace Appearance, and Approvals. The other pages
  in the left list show their spec summary and "Not designed yet." Workspace pages are for admins.
- **Screens/Automations:** every automation with its trigger, destination, and last run; the
  paused filter; and "New automation," which opens the chat.
- **Screens/Apps, "Avatar menu open":** Automations, Data health, Metrics, Settings, and Sign out.
  Restricted apps show a lock and their groups in the list; Workspace apps show nothing.

- **Screens/Metrics:** every metric with its icon (Gross revenue shows the default), definition,
  other names, what it splits by, targets, and the apps that use it, plus "Not tracked yet."
- **Screens/Data health:** each source's "complete up to" time and any problem in plain words,
  with who fixes it. The "As of" time on dashboards links here.
- People now shows the Developer role, and Approvals no longer has metric changes, since
  developers publish those themselves (concept/metrics.md).

Not built yet: editing (Tiptap), the remaining settings pages, and the onboarding checklist.

**Feedback:** waiting.

## Quilt reference

Quilt (`~/Developer/personal/quilt/interfaces/data-apps/`) is the user's earlier product, also
called Dipper in its interface. Four agents read its code and captured 17 screenshots of its
offline demo in `reference/quilt/`. The demo has no definition hover card, so none is captured.

### Keep

- **Top bar:** 56px tall with 32px controls. Mark (links Home), page links, a centered "Search or
  jump to… ⌘K", then actions and the account button. The current page gets accent text and a 2px
  underline; hub tabs use a filled pill, so the two levels look different (`03-dashboard.jpg`).
- **⌘K palette:** pinned, recent, all apps, then actions. Search covers app, tile, and tab titles
  and allows one typo. `?` opens keyboard help. Quilt keeps search and Ask apart; layout C joins
  them, so its palette's first row is "Ask dipper: …" and the rows below jump to apps.
- **Docked panel:** its own card beside the content, 400px wide, dragged out to 640px while the
  content keeps 480px. Width is remembered, keys resize it, and it slides in over 220ms.
- **Chat:** one plain progress line ("Querying your data…") that folds into "View activity" when
  done; the bird's dip belongs on that line. Charts in an answer hold their space until their text
  arrives. Starter questions fill the box instead of sending. One quiet footer: Copy, Sources,
  Try again, time.
- **Number tiles:** good or bad is judged apart from up or down, with an icon as well as color.
  Hovering the badge shows the earlier value and its dates (`10-comparison-hover.jpg`). No badge
  when the earlier value is missing or zero. Headline numbers in a row line up.
- **Numbers:** one K, M, or B scale per axis, "<0.01" instead of "0", "—" for missing values, and
  full values in tooltips and tables.
- **Legend:** hovering fades the other series, and clicking hides one.
- **Hub apps:** gray rounded buttons straight on the page, with the current app filled dark.
  Below them, a white bar holds the filters, left aligned, and "As of" on the right.
  Only hubs have these buttons; an app opened on its own has none. A hub with many apps wraps
  the buttons onto more lines, so nothing hides in a "More" menu (stories "Hub with 10 apps",
  with and without chat). Tried and dropped: filled pills beside the filters (looked like
  filters), underlined text tabs with filters on the right, and folder tabs joined to the bar.
- **Top bar:** the hub name as a plain title (no menu) and a "⋯" settings menu. Switching
  hubs, as in Quilt, happens on a separate Apps page that lists every app and hub, reached from
  an Apps button beside Home and Conversations on the right. Home stays the daily view. The app name left the top bar because the
  buttons in the page already show and switch apps. The menu has one section for the app and
  one for the hub, each with Pin to Home, Copy link, Rename, and Archive (in red). Copy link
  moved here from the filter bar. Home shows neither, since it is not in a hub. Rename and
  Archive are for editors only, as "Archive" in `concept/apps.md` says.
- **Apps page** (stories under Screens/Apps): for finding and opening any app or hub, not for
  bulk changes. A left rail lists All apps, Not in a hub, and each hub; editors also get
  "New hub" and "Archived". Hubs sit in the rail instead of Quilt's hub cards, because a hub
  can hold 10 apps and an app can be in several hubs. Above the list are a search box and quick
  filters: All, Pinned, Recently opened, and, for editors, Mine and Drafts. Rows show the name,
  a one-line description, and "Updated … by …", sorted A–Z (Recently opened sorts by last
  opened). Picking a hub shows its name, description, an Open hub button, and its "⋯" menu,
  then its apps in tab order. Drafts lists never-published apps and published apps with your
  unpublished edits; neither kind shows elsewhere. Archived lists archived hubs and apps with
  Restore. New app and New hub open the chat with a prompt, since the agent builds apps. Dropped
  from Quilt: Collections (hubs already group apps) and Verified (every published app is
  verified). Each row's "⋯" menu reuses the top bar's items, without Rename and Archive for
  viewers.
- **Compare menu:** each choice has an icon, its dates, and one plain line saying what it lines
  up, so "Same period last year" and "Same weekdays last year" are easy to tell apart. The
  chosen one is highlighted and checked.
- **Date filter:** copied from Quilt's `DateRangeFilter`. The pill reads "Order date: Last 8
  completed weeks · Sep 7 – Nov 1" with the label muted. The popover has a rule menu grouped as
  Quilt groups it (relative to today, specific periods, specific date, date range, missing
  dates), then the fields that rule needs: a count and unit, chosen months or weeks as removable
  chips over a grid or calendar, one date, or a two-month range calendar. A line under the fields
  gives the exact dates, or says what is missing. Nothing changes until Apply, Apply stays off
  while the rule is incomplete, and Cancel puts the old rule back. One change from Quilt: the
  menu lists "Relative to today" first, since those are the most common choices. Code in
  `src/dashboard/date/`, stories under **Dashboard/Date filter**.
- **Tile states:** each tile loads on its own, with a skeleton in its final shape, an inline
  error with Retry, and "No data matches these filters."
- **Tokens:** one set of `--theme-*` values feeds the interface and the charts, a test forbids
  hard-coded colors, and chart color choices are saved as token names so they follow dark mode.
  The token list (surfaces, three text strengths, four borders, accent, good, bad, warning, info,
  series) is a good start for the renderer.
- **Theme tests:** text contrast on every surface, chart colors against cards, and surface layers
  in order in dark mode. Dipper must also check all 8 series and color blindness, which Quilt
  does not.
- **Home:** a greeting with the date, a pill ask box, and number tiles with sparklines
  (`01-home.jpg`).

### Avoid

- The floating Ask button and chat card, the separate Analyze page, and four chat surfaces.
  Dipper has one docked chat with Expand.
- Per-person themes. Admins pick the theme; each person picks only Light, Dark, or System.
- Presets that change fonts, corners, and spacing. Dipper's presets change only the chart palette
  and the accent color.
- Series 1 as the interface accent, and red in the palette or in sparklines (`01-home.jpg` draws a
  falling sparkline in red). Brand red stays out of charts.
- A red-tinted frame for unverified apps. Provisional labels stay neutral.
- Apply buttons both in each popover and on the filter bar.
- Comparisons fixed by each dataset, weeks fixed to Monday, and tables of 10 rows a page.
- Flat bordered cards on a warm page, and 6px filter corners. Soft modern uses soft shadows,
  a cool page, and pill filters.

### Open spec question

Quilt's filter changes don't add a Back step. `concept/chat.md` says Back undoes an agent's view
change. The spec needs to choose whether every view change adds a Back step, or only the agent's.

## Proposals

Features the prototype suggests that the spec doesn't describe. Each needs a screenshot and a
reason. Accepted ones go into the spec in one change.

Candidates, not yet reviewed:

- **Product images in tables.** Mock-ups 2 and 3 added product thumbnails to the top products
  table unprompted. Shopify already has an image for each product, and people scan pictures
  faster than names.
- **Common features from Quilt the spec doesn't mention.**
  - Chat: Stop, Try again, Copy answer, sending while the agent works, new and recent chats in the
    panel header, a shortcut to open the chat, a "Latest message" button, and unsent text kept
    across pages.
  - Tiles: Retry on each tile, skeletons, empty text, Refresh, Copy link that keeps filters and the
    hub tab, Show SQL, Copy data, and CSV export.
  - Shell: ⌘K palette, keyboard help, Light, Dark, or System, the account menu, a sign-in-ended
    prompt that returns to the same view, an "Unavailable" page for links a person can't open,
    tab titles that name the app, and a warning before leaving unsaved work.
  - Later: trash with restore, version history, and duplicating an app.
