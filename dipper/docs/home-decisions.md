# Home decisions to revisit

These choices fill gaps in the December 23 Hills handoff. They are implementation decisions for
review. [The product spec](../concept/interface.md#home) says what Home is. This page keeps the
smaller choices behind it.
The questions most worth trying in person are how often the bird should speak, how large
the grid should be on a wide monitor and whether the team defaults should follow later changes.

## Replacing the previous Home

The Hills desktop replaces Home for everyone at once. There is one Home route and no switch
back. The app, chat, CLI and scheduled refreshes all use the same desktop. This rollout was
confirmed on December 24.

- At startup or on `stack.migrate`, the database upgrade converts saved choices into personal
  layouts and removes the old pin, metric and date tables in one transaction. An interrupted
  upgrade leaves the original choices intact for the next attempt.
- A desktop someone already arranged wins over any older records. Someone who saved only
  pins or dates gets the workspace’s configured numbers in that first personal layout.
  Someone with no saved choices continues to follow the team layout.
- Upgrade the server and CLI together. Old versions of Dipper expect tables that are gone
  after the upgrade. The changelog marks the change as breaking because the earlier Home
  and its storage are retired and command inputs and results have expanded.

## Starting layouts and personal choices

- A person with saved pins, metrics or dates starts with those choices. Without them, Home follows
  the team's starting layout until the first edit. Opening Home alone never freezes a copy.
  People who used Home without saving anything count as new for this purpose.
- In an empty workspace layout, the bird’s **Start me off** previews up to three visible apps
  and three eligible numbers in catalog order. The person chooses what to add. There is no
  ranking by popularity or automatic pinning on sign-in.
- An admin arranges their own Home, then deliberately saves a copy for the team. Publishing a
  starting layout leaves arranged desks alone. Private notes, personal links, conversations,
  personal skills, window positions and filter values stay out of the copy. Readers still need
  access to every resource. Start over takes a fresh copy of the current starting layout.
  Folder and shortcut names are shared. The admin sees this in the confirmation.
- The first copy of a team layout leaves out inaccessible items and frees their space. A
  personal layout keeps an item that later becomes inaccessible in case access returns.
  Each read hides unavailable resources, including shortcuts inside folders.
- The team's starting numbers take precedence over `home.metrics`. The configuration supplies
  the starting numbers until an admin publishes a layout. Use default restores just the numbers
  and days. Start over replaces the whole desk. Existing pins beyond ten start in More apps.
- Each copy of an app or hub can have its own Home name. The last copy keeps the original pin
  date. Unpin from a page or chat removes all copies. Moving between folders keeps the pin.
- Writes use versions. A stale tab must read the latest layout before trying again.
  A model rename updates all affected numbers in one change per layout.
  Its summary counts the team layout separately from personal ones.
  With no database, Home offers the app and hub catalog and configured numbers for browsing.
  Menus offer pinning only when the server can return the current pins.

## Interaction

- Keep the prototype's centered 1488 × 792 limit and 12 by 6 grid. Below 900 pixels the same
  items fold into a scrolling view. Folding never changes a saved position. If the usual size
  of a new widget won’t fit, Home tries the largest smaller size before asking for more space.
  A full grid still accepts shortcuts dropped directly into folders.
- The bird greets at most once per person per workspace day. A person can dismiss the bubble or
  ask the bird to repeat it. It waits during a drag or open window. Automatic greetings stay
  off on narrow screens and when at least 60 of the 72 grid cells are occupied. A greeting
  can still cover a nearby item on a sparse, custom layout. A late reading gets a warning.
- The automatic sky uses the viewer’s local clock. The greeting, comparisons and freshness
  use the workspace time zone. A pinned time of day changes the wallpaper only.
- A window remembers its size and position per app or hub. Filters travel with the window
  to the full page. A spreadsheet opens read-only on Home, with editing on its full page.
- Add is one searchable list with a heading per kind. It offers no conversations, and that
  includes the Conversations widget. The starting layout still has one, so a person who removes
  it gets it back from **Start over** or the CLI. It lists a metric only as a live number, whose
  title opens the definition. Home has no metric shortcuts, and an upgrade took off saved ones.
  A search drops matches far weaker than the best.
- Links open in another tab and must use HTTPS without embedded credentials. A skill uses the
  same chat flow as search, including any required questions.

## Numbers, charts and work waiting

- The bird compares the absolute relative change from each number's previous value, even for
  percentages. It reports the winning change in the same units as its tile. Zero baselines,
  unchanged values and missing comparisons do not compete. A failed read never counts as zero.
- A published dashboard can opt in by giving one KPI a short `homeBadge` label. Its dataset must
  return a single nonnegative whole count at the app's defaults. The query runs with the visitor's
  access. Home sums each app once, including apps with no shortcut. Opening a queue opens that
  app. Its count is independent of Home filters. Failed counts stay visibly unknown.
  Counts refresh every five minutes while Home is in use. Badges show **99+** above 99.
  The queue gives the exact number. This assumes each app describes distinct work.
  If two apps count the same task, both counts contribute to the total.
- Home stores the app and component IDs. A chart uses the published app's datasets when visited.
  A single unlocked date input follows Home automatically. Other shared filters use matching
  app input names and compatible types and choices. Per-widget overrides take precedence.
  Numbers always follow dates alone. A widget with multiple date inputs needs its own settings.
  Charts and custom components run the app’s live queries. Only numbers use the Home mirror.
  Scheduled refreshes include personal layouts and the current starting numbers. Publishing
  a team layout stops refreshes of configured numbers that no layout uses.
  A custom component also keeps inputs it declares under `sets`. A selection can change
  the highlighted slice and carry into the app even when the chart still shows every slice.
- Recent apps includes hubs opened after the upgrade. A successful `hub.get` records the hub ID
  in the existing usage event's app column under that command. The usual retention period applies.
  Opening a Home widget alone does not create a recent visit.
- New unread replies have a short text preview in their owner's conversation index. Marking one
  read clears it. Existing unread replies have no preview until a new reply arrives.
  The preview is limited to the first 160 characters. It stays out of team layouts.
- Short release notes are curated in `packages/core/src/home/updates.ts`. Keep them with the
  corresponding changelog entry and review the date on the Home tip before release.
