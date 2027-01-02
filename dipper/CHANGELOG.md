# Changelog

Each passing push to `main` updates the `nightly` prerelease. Each night or on a manual run,
the `Dipper` workflow moves the entries waiting in [changes/](changes/README.md) here and
publishes them as a stable release tagged `v<version>` after all checks pass
([docs/release-policy.md](docs/release-policy.md)). Add an entry there, never here. Each client pins a version
in `dipper.env`, and `pnpm client:restart` runs that tag. Each section lists the changes a person
would notice, starting breaking ones with "Breaking:", and the steps a client upgrade needs.

## 0.19.3

- A developer can keep the tables a dbt check built for up to 14 days with `draft.check.keep`. With the
  new `dbt.drop_expired_checks` setting on, Dipper Connectors deletes them a day after the check ends,
  so an open draft no longer holds storage for good. Upgrade step: upgrade Dipper Connectors to the
  release with `dbt_check_sweep`, read its first report in Dagster, then turn the setting on.
- Added a Skills page (`/skills`, linked from the account menu and search) for browsing, inspecting, running, and managing workspace, personal, and built-in skills. Upgrade step: none.

## 0.19.2

- On a tall screen, a deck's slide sits in the middle of the page instead of at the top. Upgrade step: none.
- Slides show fonts with a number in their name, such as Source Sans 3, and fonts given as a Google Fonts stylesheet URL. A custom app or component whose font couldn't be fetched once gets it on a later open. Upgrade step: none.
- When a separate load worker refuses a request, such as before it is switched on, Dipper says why. Upgrade step: rebuild the load worker's image, if you run one.
- Custom apps, custom dashboard components, and slide decks now support custom fonts (Google Fonts by family name or HTTPS font stylesheets and `.woff2`/`.woff`/`.ttf`/`.otf` URLs). Dipper fetches and inlines them on the server as `@font-face` rules so sandboxed frames and slide exports render them without external browser requests. Upgrade step: none.
- Dipper replies to a comment on a slide deck without asking you first, in Manual and Auto. It still asks before a reply
  that @mentions someone. Upgrade step: none.
- On the Data health page, a load that a separate load worker runs shows when it only waits its turn
  and why, and when it has loaded and its models are building, instead of showing as running
  throughout. Upgrade step: update the load worker to the same release. An older one still shows
  each run as running.
- A slide deck's number font now shows, on KPI values, tables and chart axes, on the page and in its PowerPoint file. It was fetched and never used. Upgrade step: none.
- Chat uses a custom font when you ask for one in a custom app or component. Its own instructions still said fonts from the web weren't allowed. The [custom code guide](docs/guide/custom-code-sdk.md#custom-fonts) says how. Upgrade step: none.
- Share any app with one person, to view, comment or edit, from **Share…** in its menu, which was **Visibility…**.
  Someone who can edit may change and publish that app whatever their role. Editors now see the emails of everyone
  in the workspace, to pick whom to share with. Upgrade step: none.
- Choose the theme every new slide deck starts with. Upgrade step: none.
- Put a logo on every slide, in the corner and size you pick, and add your company's own fonts. PowerPoint files name
  the font, so it shows where it is installed. Upgrade step: none.
- A slide theme now sets every color: quiet text, good and bad, and up to 8 chart colors, which charts, tables and KPIs
  on the slides follow. Type a color as its code. Upgrade step: none.
- Save a slide in place of any of Dipper's layouts, with its pictures. Upgrade step: none.
- The font menu on a slide and in the brand panel lists your company's fonts, common ones and Google fonts, and takes
  any Google font by name. Upgrade step: none.
- See who else has a slide deck open, which slide they are on and what they have selected. Upgrade step: none.
- Name a coworker in a deck's comment with **@**, which puts it in their Inbox. Change or delete your own comments, and
  see which threads are new to you. New comments show within a few seconds. Upgrade step: none.
- Dipper answers in the comment's thread after changing a deck, with links to what it changed. Upgrade step: none.
- Pick a font for any text on a slide from a menu in its toolbar. PowerPoint files keep it. Upgrade step: none.
- Dipper looks at a deck one slide at a time, so it can check decks of nine slides or more, uses the company's
  saved theme, and marks missing facts with a placeholder. Upgrade step: none.
- Dipper copies a photo from a website into a slide deck, after asking you about each new site, so it shows in
  screenshots, PDF, PNG and PowerPoint. The deck's check points out photos that are only linked. Upgrade step: none.

## 0.19.1

- Dipper can take a picture of a dialog, menu or tab in a custom app, by clicking and filling
  what opens it first. Upgrade step: none.
- The guide to custom code lists every design token, with its light and dark values.
  Upgrade step: none.
- A script that calls a command scripts can't run, such as `app.table.update`, is told to run it
  on its own, not that it doesn't exist. Upgrade step: none.
- Dipper can test saving and drag and drop in a custom app's draft. Each test works on a copy of
  the preview data, deleted when it ends. Upgrade step: none.
- Publishing or discarding a dbt draft starts a cleanup only when a check of that draft left a build to delete, so publishing a chain of drafts no longer holds up the next check with empty cleanups. Upgrade step: none.
- Chart axes tell small numbers apart (0.005 and 0.01, not 0 and 0), write 1.25K instead of 1.3K,
  and no number shows as -0. Upgrade step: none.
- The first cube in a workspace finds its dbt model's table in the warehouse by itself, and a table
  name may be in capitals, as Snowflake lists it. Upgrade step: none.
- Errors say more: which values a setting takes, which inputs an app has, which cells refer to each
  other in a circle, and which map has a problem. Upgrade step: none.
- Custom apps and custom components import one module, `@dipper/sdk`, described in one
  [guide](docs/guide/custom-code-sdk.md). Code that imports `@dipper/app-sdk` or
  `@dipper/component-sdk` keeps working. Upgrade step: none.
- A custom app that fails while it loads shows the error, with a way to send it to Dipper, instead of a
  blank page. Upgrade step: none.
- An operator can hand daily loads to a separate worker. Dipper still starts and cancels them, shows
  their runs and history, switches their schedules and changes their times. See
  [assigning a load to a separate worker](docs/dagster-conventions.md#assigning-a-load-to-a-separate-worker).
  Upgrade step: none.
- **New app** has a **Slides** card, which opens the chat to build a slide deck with you. Upgrade step: none.
- A change to people or groups goes by what you may do when it is made, not when you asked. Two admins who
  removed each other at the same moment could both succeed, which left the workspace with no admin. Now
  the second is refused. Upgrade step: none.
- Renaming a group or scope to `true` or `null` no longer breaks the files that name it. Upgrade step: none.
- Before someone is removed, Dipper says their apps are left with no owner until an admin picks one, as
  happens, not that they stay the owner. Upgrade step: none.
- In Auto, chat now reads every change an app's draft makes before it publishes the draft in one
  commit with model drafts. Before, it could miss all but the first few and publish changes nobody
  had asked for. It also no longer takes the AI model's own summary of a custom app for Dipper's
  description. Upgrade step: none.
- Chat no longer asks you to allow several model drafts or joins at once when your role can't make
  them. It says so instead. Upgrade step: none.
- Copying a chart from another app works when a filter there gives the chart its own copy of a
  dataset its SQL reads. It was refused, or could read another dataset of the same name.
  Upgrade step: none.
- One `app.edit` can add a custom card before its code even when it also connects a filter or
  copies a chart. Upgrade step: none.
- When Dipper's database fails just after a notebook is published, the publish says so and how to
  run the notebook again, instead of failing. Upgrade step: none.
- Discarding a slide deck that was never published keeps the draft when its comments and pictures
  couldn't be deleted, so you can discard it again. Upgrade step: none.
- A custom app keeps what you did in it when it enters or leaves full screen. Escape leaves full
  screen from inside the app too, and closes an open question first. Upgrade step: none.
- A browser stays signed in until 7 days pass without using Dipper, as the CLI does. Before, it was
  signed out 7 days after signing in, however often it was used. Upgrade step: none.
- A chart's tooltip shows the new numbers when its data refreshes under the pointer, and comes back
  when the pointer returns to a point from a marked date. A stacked bar chart with only negative
  values fills its plot. Upgrade step: none.
- A chart in chat no longer refuses hourly data across a clock change, whatever the server's time
  zone. Upgrade step: none.
- A large picture with a transparent background no longer turns black when you send it in chat.
  Upgrade step: none.
- A routine's next run in chat changes from "Tomorrow" to "Today" when the day comes, even if the
  page stayed open. Upgrade step: none.
- Copying an answer keeps the code in it exactly as shown. Upgrade step: none.
- A function's table under "View activity" says when some of its rows were left out. Upgrade step:
  none.
- Chat recovers better from a lost connection: a failed read no longer stays on screen once the
  conversation loads again, and no longer hides "Try again" for a message that wasn't sent.
  Upgrade step: none.
- When Dipper restarted just as it told a chat that a run had ended, and its person had reached a spending limit since, the chat could stop hearing about its other runs. It now carries on from the message already there. Upgrade step: none.
- A chat reply no longer disappears from the page while the agent works when the connection falls behind. Upgrade step: none.
- A chat title, preview or routine summary that is cut short no longer ends in half an emoji. Upgrade step: none.
- `dipper mcp` now answers every request an agent sends to a Dipper on another machine. A reply that
  held no answer, such as a proxy's page, left the agent waiting. Upgrade step: none.
- `dipper login` says when an earlier sign-in couldn't be ended, and `dipper logout` refuses a second
  address in place of ignoring it. Upgrade step: none.
- The CLI removes control characters from a server's error before printing it, so the text can't drive
  your terminal. It also gives a plain error for a `DIPPER_TOKEN` with a line break in it, and for
  `--out -` when the program reading it stops early. Upgrade step: none.
- A table's highlight on a date now works. It used to miss a date the table groups by week, month or
  another period, and "equals" or "on or before" a day left that day out. Upgrade step: none.
- Restoring an earlier version of an app keeps what its tables have since been allowed to hold, such
  as an optional column or a new choice, so the restored app can be published. Upgrade step: none.
- Copying a chart whose SQL starts with a query in parentheses, such as `(SELECT …) UNION ALL SELECT …`,
  renames every dataset it reads, so the copy reads its own. Upgrade step: none.
- A starter layout works on a slide with a long ID. When the brand library holds two versions of one
  layout, a new slide uses the one the layout list names. Upgrade step: none.
- Opening a cube to a new group keeps back a metric that reads a column another cube on the mart
  hides from that group, also when it reads the column through another metric or dimension.
  Upgrade step: if you opened such a cube to a new group before, check what that group sees.
- Removing a cube keeps the views written in its file, and removing a cube or a join works when the
  first metric Cube would run is hidden. Upgrade step: none.
- A cube can move to another mart or table when its key dimension isn't named after its column, and
  can go back to a key of several columns it had before. Upgrade step: none.
- When Cube's reply is cut off or takes too long, Dipper asks again or says so, not that the reply
  couldn't be read. Upgrade step: none.
- `dipper.tables.find` and `app.table.find` match a column that holds a list or an object only when all
  of it equals the filter. In Postgres, a list that only contained the filter's values matched too.
  Upgrade step: none.
- Saving a record or a preference that Postgres can't keep, such as text that ends in half of an emoji,
  now says so instead of failing as an error in Dipper. Upgrade step: none.
- A custom app's checks no longer take words on a page, such as `Change from "old" to "new"`, for an
  import. They say which table file has an alias that can't be read, and which file is too large.
  Upgrade step: none.
- A file with a long blank stretch after `import` no longer makes Dipper stop answering while it checks
  a custom app or component. Upgrade step: none.
- Comparing with the same period last year no longer drops February 28 when the range ends the day before a leap day. Upgrade step: none.
- A question that puts metrics from several cubes on one shared calendar no longer widens a range or filter with a time of day to whole days. It says the metrics can't be combined that way instead. Upgrade step: none.
- Dipper now sees that a dbt model reads another one when the SQL has `--` or `/*` inside a comment or quoted text, or names a version in `ref()`, so lineage shows it and the model it reads can't be removed by mistake. Upgrade step: none.
- A segment's preview works out the share of rows it keeps from the cube's count of every row, not from a count with a filter or of one column's values that comes first. A cube with no count of every row still uses its first count. Upgrade step: none.
- On Snowflake, a metric, dimension or segment can hold text with a backslash escape, such as `'O\'Brien'`, and a subquery hidden behind one, or behind a colon in quoted text, is refused. Upgrade step: none.
- Dipper now refuses a drafted dbt model or macro that hides a second SQL statement behind quotes,
  comments, a dbt block or a macro, such as `select '--' as a; drop table x`. Upgrade step: none.
- `dbt.remove` and `dbt.cleanup` now see a model that reads another only through a comment dbt
  follows, such as `-- depends_on: {{ ref('fct_orders') }}`, so neither deletes a table it needs.
  Upgrade step: none.
- Drafting a new dbt model no longer replaces a YAML file that already has the model's name. Its
  entry is added to that file. Upgrade step: none.
- A YAML file of seeds or snapshots that can't be read is named when you draft any dbt model, instead
  of Dipper reporting a fault of its own. Upgrade step: none.
- `dbt.cleanup` leaves a removed model's name alone once a seed or a snapshot has it, and
  `dbt.cleanup.list` no longer lists it. Upgrade step: none.
- A group of dbt drafts can hold a model that reads the one it is grouped under. It was refused as
  two models that read each other. Upgrade step: none.
- `schedule.status` no longer says the retention pass deletes a custom app's leftover draft records,
  and says it deletes functions' runs after 7 days. Upgrade step: none.
- Your drafts stay yours when an admin changes the case of your email in `access.yaml`. Editing a cube, a Cube view, or a dbt file accepts version 0 to start a draft, as other drafts do, and undoing a change always shows the draft as the undo left it. Upgrade step: none.
- A filter says that its values are loading, or why they couldn't load, instead of showing an empty
  list or "No matching values". Upgrade step: none.
- `dipper host update` puts a client's old versions back when the new ones don't come up, even if
  the client's repo changed meanwhile. When it can't commit the new versions, it leaves the repo as it was. Upgrade step: none.
- `dipper host backup` leaves no half-made copy behind when it is stopped. Upgrade step: none.
- `dipper host restart` and `dipper host update` find a client by name in `DIPPER_CLIENTS_DIR`, as
  the other `dipper host` commands do. Upgrade step: none.
- `dipper host feedback-setup` leaves no copy of the token behind when a step fails. Upgrade step: none.
- Inbox keeps Undo for your last move when an earlier one fails, and a row always opens from the
  keyboard. Upgrade step: none.
- Holding down a shortcut for search, chat, or the shortcuts list opens it once, where it opened
  and closed over and over. While you edit an app, Alt, Ctrl, or ⌘ with an arrow key goes to the
  browser, so Alt+Left goes back and no longer moves or resizes a component. Upgrade step: none.
- `load.history.start` no longer starts a second history load of the same load when Dagster can't say whether one is running, and it returns the history load it started even when Dagster can't read it back. `load.history` and its preview report the failure instead of saying the load has no past days or no history loads. Upgrade step: none.
- `load.history.cancel` says so when it couldn't find the queued and running runs to stop. Upgrade step: none.
- `run.logs` gives the real last lines of a run with more than 20,000 events, where it gave lines from the middle. It refuses a log of more than 100,000 events. Upgrade step: none.
- `run.list` says a queued run can't start while Dagster's limit on runs is 0, where it said the run was next. Upgrade step: none.
- `source.pipe.remove` is refused while a dbt snapshot watches one of the pipe's raw tables, as `source.remove` already is. Upgrade step: none.
- For someone without the `pii` scope, AI models no longer get customer emails with accented letters,
  such as `rené@acme.com`, or ones a result uses as names, as in totals by email. Upgrade step: none.
- Run logs now mask quoted secrets that hold spaces or commas, secrets in escaped JSON, and passwords in
  addresses with no user, as Redis writes them. Masking a very long log line no longer holds up the
  server. Upgrade step: none.
- The Metrics page opens the metric you pick in search even while a draft is open, keeps unlisted
  metrics in the list while you click through them from a link to one, and no longer leaves you on
  an empty area after you hide them. Upgrade step: none.
- Editing a metric's wording clears the note about a shared title once the title is its own, and
  keeps an alias that has a comma in it whole. Upgrade step: none.
- An admin who opens someone else's routine reads that only its owner can see its runs, in place of
  an error. Upgrade step: none.
- `web.read` gives up within seconds on a page built to be slow to read, which could hold up the whole server for minutes before. Upgrade step: none.
- A saved function's result of several megabytes is read in a fraction of a second, where one of 32 MB could hold up the server for several seconds. Upgrade step: none.
- A saved function keeps the first and last periods of dates written with a time, such as `2026-08-01T00:00:00.000` to `2026-10-31T23:59:59.999`. They were left out as unfinished. Upgrade step: none.
- A connection refuses a path that climbs out of its address through an encoded slash, such as `..%2Fadmin`. Upgrade step: none.
- A routine's report or an alert whose text holds a zero byte or half of an emoji now reaches Inbox.
  Before, Postgres refused it, so a run that had worked counted as failed. A routine with a check
  no longer starts its work again while an earlier run of it still goes. A schedule for a day that
  never comes, such as February 30, is refused instead of kept and never run. `run.history` refuses
  an `until` it can't read instead of leaving it out. Upgrade step: none.
- Settings says an invite was sent again only once it went, so you can retry one that failed.
  Upgrade step: none.
- Adding a person, group or access token keeps what you type for the next one while the first saves.
  Upgrade step: none.
- Pressing Escape no longer hides why a spending limit didn't save. Upgrade step: none.
- Your profile shows a role an admin changed after you saved your name. Upgrade step: none.
- A number in a chat answer keeps its card when a word such as "bookings" or "months" follows it.
  Dipper used to read the word's first letter as billion or million. Upgrade step: none.
- `theme.series.set` changes or clears a color whose value `colors.yaml` writes without quotes, such
  as `true` or `2026`. It used to say it had, and left the old one in place. Upgrade step: none.
- `skill.save` refuses a name a workspace skill has even while that skill's file has a mistake in it,
  since the saved skill could never run. A skill's blank description or title is now a mistake too,
  which `dipper validate` names in a workspace skill. Upgrade step: none.
- `skill.switch` keeps the format of the file it changes. Upgrade step: none.
- `ai.ask` takes blank text from the AI model as an empty cell, and refuses a date that isn't on the
  calendar, such as February 30. Upgrade step: none.
- Editing a slide by hand no longer loses work: a click inside a text box keeps it open, Backspace in
  the chat leaves the selected element alone, no key deletes one the slide grid hides, and two
  pictures added one after the other are both saved. Upgrade step: none.
- On a slide, pulling a resize handle too far keeps the opposite edge still, moving a thin line keeps
  its height, text grows from the size it shows, and a comment box can be let go outside the slide.
  Upgrade step: none.
- One Esc leaves a full-screen presentation, and its controls fade without a mouse move. The deck
  toolbar's menus close with Esc or a click outside, and it says when a slide link wasn't copied.
  Upgrade step: none.
- Saving a slide layout named without Latin letters, or after a built-in one, no longer replaces
  another layout. Upgrade step: none.
- A slide deck's PowerPoint file matches its slides more closely. Pictures keep their shape or are
  cropped as the slide sets, instead of being stretched. Lines are thin and in their own color, and
  clear shapes stay clear. Horizontal bars run in the same order, and series that don't add up,
  such as averages, are no longer stacked. A deck whose text or data holds a stray control
  character now opens, and one with an SVG address holding a percent sign now exports.
  Upgrade step: none.
- In a spreadsheet, a formula that fills several cells, such as `=SEQUENCE(3)`, now counts in all of
  them. Dipper reads each cell's result, and a change that reaches a protected range through those
  cells waits for review instead of publishing at once. Upgrade step: none.
- A spreadsheet formula that is true or false now reads as true or false, not 1 or 0. Upgrade step: none.
- Chat can repair a spreadsheet that has a circular reference, as long as it has no named ranges and
  no draft. Upgrade step: none.
- Deleting a spreadsheet row or column whose cells differ in the draft now stays in the draft, and so
  does changing such a cell in the same edit that moves it. Undoing either used to publish the draft's
  values. Upgrade step: none.
- A named range still counts as used when the formula also names a tab with a double quote in it.
  Upgrade step: none.
- `explain_factors` no longer calls a factor a clear link because of rounding, when the outcome
  never changes or is an exact sum of other columns. Upgrade step: none.
- `predict_outcome` takes true and false for a yes or no column, and shows the sign of numbers
  below zero when a scenario goes past the data. Upgrade step: none.
- `trend`, `anomaly`, `explain_factors` and `predict_outcome` stop on a row with no period. Before,
  they read it as the latest period. Upgrade step: none.
- `test_difference` and `cluster` work on tables stacked with `pd.concat`. Upgrade step: none.
- Very small numbers in a statistic's summary show their real size: 1.2e-10 read as 1.2e-1.
  Upgrade step: none.
- A length of time in a code run's table is text, such as `3 days 00:00:00`, not a broken date, and a
  function's table with no rows keeps each column's type. Upgrade step: none.
- A code run that a cancelled task or another non-standard exception stops now reports the error.
  Before, it looked like it had finished. Upgrade step: none.
- `trend` stops with a clear message when `season_length` is below 1. Before, 0 found the length, as
  leaving it out still does. Upgrade step: leave `season_length` out instead of giving 0.
- `anomaly` works without a period on a table with a column named like one it adds, such as `group`.
  Upgrade step: none.
- Reviewing a custom app's draft no longer shows an empty list under "Changes to what it saves"
  when publishing would refuse a change to its tables. Upgrade step: none.
- A table sorted by a column puts its empty cells last in both directions. In a column of numbers
  they used to sort as zero. Text now always sorts the same way, whether or not it starts with a
  capital letter. Upgrade step: none.
- Text typed in an edit box while an earlier change to it is still being saved is no longer lost, and a
  column width that isn't a number leaves the width as it was. Upgrade step: none.
- A reference line or axis bound typed as `1,5` is refused, as an alert's threshold already is,
  instead of being read as 15. Upgrade step: none.
- An alert's preview no longer shows for a condition changed while it was being worked out.
  Upgrade step: none.
- "8 hours ago" under a KPI is right across a change to or from summer time. Upgrade step: none.
- Screen readers and voice control name a chart option, such as "Target" or "Linear", by the words on
  its button, and the search box in a driver tree's split menu has a name. Upgrade step: none.
- Removing an app or another file that was copied into the client repo and never committed works. Dipper commits the file first, so git keeps it. Before, Dipper undid the removal and said Git couldn't commit it. Upgrade step: none.
- A `warehouse.query` or `warehouse.export` row that holds a NaN or an infinite number keeps its text as it is. Before, the word NaN or Infinity in that row's text could turn into null. Upgrade step: none.
- A spreadsheet with warehouse data stays open, with its unsaved edits, when its draft is published
  or discarded elsewhere, when a window on Home shows the published copy, and when a check of your
  access fails for a passing reason. It still closes when you lose access. Upgrade step: none.
- Leaving a spreadsheet while a cell can't be finished says so, without marking the sheet as not
  saved. A second editable copy of a data tab gets a name of its own. Upgrade step: none.
- A workspace file with a YAML alias that has no anchor, such as `*total`, or a bad merge is named with its problem. Before, Dipper itself broke on it. Upgrade step: none.
- Copying a chart into an app that already uses its dataset's name no longer breaks SQL in which an
  alias or a `WITH` query has that same name. Upgrade step: none.
- Dipper still knows your own work when `access.yaml` changes the case of your email address: a plain
  undo of an app change, writing to a custom app's owner-only table, what your saved checks saw, and
  the preview a deletion needs. Publishing a dbt model no longer calls your own drafts someone
  else's. Upgrade step: none.
- Run logs and errors now mask email addresses with accented, Greek or Cyrillic letters in full.
  Upgrade step: none.
- A code run that prints or answers with half a split character, such as part of an emoji, keeps its
  result, with � in that place. Before, the whole run was lost. Upgrade step: none.
- A code run's table takes NumPy's long numbers, and shows NumPy dates in plain rows as dates, not
  huge numbers. Upgrade step: none.
- Inbox keeps Undo for an item you moved twice when its first move fails. Upgrade step: none.
- Your profile stays open while your name saves, so you see why if it fails. Upgrade step: none.
- `dipper mcp --as` answers the requests it has already been sent when the agent closes its input.
  Before, it dropped them and stopped, as `dipper mcp` without `--as` never did. Upgrade step: none.
- Dipper now refuses a drafted macro with `{{`, `{%` or `{#` inside a `{% raw %}` block, which could
  hide a second SQL statement from its checks. Upgrade step: none.
- Lineage and the checks before a source or table is removed now see a model or source that dbt
  follows from an SQL comment, such as `-- depends_on: {{ ref('fct_orders') }}`, as `dbt.remove`
  does. Upgrade step: none.
- Alt, Ctrl, or ⌘ with an arrow key goes to the browser from the edge of the chat, a spreadsheet's
  tabs, and a presentation too, so Alt+Left goes back. You can open a comment on a slide with the
  keyboard. When the chat can't be read after a new run, it no longer offers to send an older
  message again. Upgrade step: none.
- An app, hub or pipe file that uses a YAML alias with no anchor, such as `title: *t`, is listed with its
  problem instead of breaking the pages that read it. An app edit or a setting that would take out a value
  the file uses again by its anchor is refused, and says so. Upgrade step: none.
- A change to settings goes by what you may do when it is made, not when you asked. Upgrade step: none.
- The first change saved to a client repo that Git has no index for yet works. Upgrade step: none.

## 0.19.0

- Breaking: An app's draft is now read, undone, discarded and published with the same commands as every other draft: `draft.get`, `draft.undo`, `draft.discard` and `draft.publish`, with `kind: app` and the app's id as `name`. They replace `app.draft.get`, `app.draft.undo`, `app.discard` and `app.publish`. `draft.list` now lists app drafts too. Upgrade step: none for your drafts. Change any script, and any routine without AI that publishes an app, to use the new commands.
- Breaking: how an app must be changed is now written on the app, under **Instructions…** in its "⋯"
  menu, or for every app in Settings. Dipper reads both before it first changes an app in a chat,
  and the app's win where they disagree. Skills that applied by themselves are gone: every skill is
  one you ask for, only admins and developers publish shared ones, and the command `skill.resolve`
  is removed. Upgrade step: old automatic skills stop applying when you upgrade. Straight after, run
  `dipper validate`, which names each one. Copy its text to the app it was for or to the workspace's
  `instructions` setting, or make it a skill people ask for by removing `type`, `activation` and `applies`.
  Everyone who can open an app can read its instructions, so check a skill that was limited to some
  groups before you move its words.
- Breaking: slides take a `component` element in place of `chart`, `number` and `table`, and a deck's
  `frozen` no longer holds rows. Upgrade step: ask Dipper to rebuild those elements in each deck as
  components, and freeze the deck again.
- Breaking: frozen numbers and slide pictures are kept in Dipper's database, so freezing and adding a
  picture need one. Each person sees only the frozen numbers their access allows. Upgrade step: set up
  Dipper's database if you haven't.
- Breaking: Dipper no longer trims a source's older history, and **Trim older data** is gone from
  History. It never worked on Snowflake. `load.history.trim.preview`, `.apply`, `.status` and
  `.rebuild` are gone, and so are the `trim_builds` pass and the trim's fields in `load.history`.
  History still shows, loads, extends and keeps copied days. Upgrade step: upgrade Dipper
  Connectors with Dipper, and delete any `retain_from` line from `client.yaml`.
- Breaking: A spreadsheet can no longer show another spreadsheet's named range as a linked tab, and a
  named range no longer waits for review because another spreadsheet reads it. Formulas between tabs
  of one workbook, named ranges and protected ranges work as before. Upgrade step: before updating,
  search the client repo's `apps/` folder and open spreadsheet drafts for tabs with `kind: output`.
  Delete each one, or replace it with a warehouse tab or typed values, and publish. A spreadsheet
  that still has one won't open.
- Breaking: Dipper no longer gives apps, metrics, sources, people and groups permanent IDs, and no longer records what set off each command. `subject.initialize` and `subject.resolve` are gone, and `usage.totals` no longer gives `requests`. A metric's history starts again when it is renamed or moved to another file, and a renamed app leaves your recent apps until you open it again. Upgrade step: none. IDs already in your files do nothing, and you can leave them or take them out.
- Breaking: a deck no longer takes in a PowerPoint file. `app.slides.import`, the Import .pptx tab and
  the `import-a-deck` skill are gone. Ask the chat to build the deck instead, and set your colors,
  fonts and layouts under Brand and layouts. Decks already brought in stay, and exporting to
  PowerPoint works as before. Upgrade step: take `app.slides.import` out of any script that runs it.
- Breaking: Dipper no longer checks or publishes a dbt project prepared on the `dipper/project-check`
  branch. `dbt.project.check` and `dbt.project.publish` are gone, with their buttons on Data health and
  `projectCommit` and `projectCheck` in `load.list`. Drafts of models, snapshots, seeds and the
  project's own files work as before. Upgrade step: none. Merge a large import in git, then start
  Build models.
- Breaking: the `DIPPER_READ_WORKERS` setting is gone, and the web server answers every read itself.
  It was off by default, and made queries slower and memory use higher. Upgrade step: remove
  `DIPPER_READ_WORKERS` from your settings if you set it. Left in, it does nothing.
- Breaking: custom components are no longer shared across apps. Ask Dipper to copy one into another app
  instead. `app.component.share`, `.unshare`, `.list`, `.shared` and `.shared.bundle` are gone, and a
  chat answer is always drawn by a built-in chart or table. An app with a card whose `source` starts
  with `workspace.` doesn't open. Upgrade step: before updating, in the client repo, find such cards
  with `grep -rn "source: workspace\." apps`. For each, copy `components/<name>/` to
  `apps/<app>/components/<name>/`, with hyphens in place of underscores in the folder's name, and set
  `source` to `components/<name>/index.tsx`. Publish or discard drafts that have such a card.
- Breaking: Dipper updates a database only from 0.18.0 or later, and refuses an older one without
  changing it. It no longer converts old Home layouts, AI keys kept in files, or company
  descriptions, events and business terms kept in the client repo. The commands `context.upgrade`
  and `context.upgrade.preview` are gone, and `stack.migrate` no longer takes `checkContext`.
  Upgrade step: from a version before 0.18.0, move to 0.18.0 and run `stack.migrate` and
  `context.upgrade` there first ([guide](docs/context-upgrade.md)). From 0.18.0, update
  and run `stack.migrate`.
- Breaking: the command `app.slides.check` is gone. `app.check` now lists a slide deck's problems, such
  as text that overflows or overlaps, under `slides`, and Dipper sees them after every change it makes
  to a deck. Upgrade step: call `app.check` in scripts and in your own skills, with `draft: true` for a
  deck's draft.
- Breaking: The outside APIs functions use and the MCP servers the chat uses are now one thing, a connection. `connection.list` shows both, and `connection.remove` and `connection.share` take `kind: api` or `kind: mcp`. They replace `mcp.list`, `mcp.server.remove` and `mcp.server.share`. `mcp.server.edit` also sets what a server's tools may do, under `limits`, in place of `mcp.limit.set`, and `mcp.tool.list` takes words to search by, in place of `mcp.tool.find`. Chat can now remove an outside API's key, and always asks first. Upgrade step: none for your keys, servers and sign-ins. Change any script that uses the old commands.
- Breaking: `usage.audit` with `outside: true` lists what Dipper changed in other tools, and takes `connection` and `limit`. `connection.changes` is gone. Chat and other AI models still can't read the rest of the action log. Upgrade step: change any script or skill that calls `connection.changes` to call `usage.audit` with `outside: true`.
- Breaking: `run.get` and `run.wait` now return what a run found, in `outcome`, for developers: a check of copied history, a count of an emptied table, or a check of a published connector. `load.history.adopt.status`, `source.table.empty.status` and `source.pipe.diagnose.get` are gone. Upgrade step: change any script or skill that calls one of them to call `run.get` with the run's ID and read `outcome`.
- Breaking: dbt models, snapshots and seeds share one set of commands: `dbt.draft`, `dbt.get`, `dbt.edit` and `dbt.remove` take `kind` (`dbt`, `dbt.snapshot` or `dbt.seed`) and `name`, as `draft.*` does. The seven `dbt.snapshot.*` and `dbt.seed.*` commands are gone. Upgrade step: change any custom app, skill or script that calls `dbt.draft`, `dbt.edit` or `dbt.remove` with `model`, or `dbt.snapshot.*` or `dbt.seed.*`, to pass `kind` and `name`.
- Breaking: Personal and workspace skills are now the same file with one set of commands. `skill.save` replaces `skill.create`, `skill.edit` and `skill.copy`, `skill.get` with `saved: true` replaces `skill.inspect`, and `skill.remove` replaces `skill.delete`. `skill.preview` is gone, since `skill.publish` refuses a file with problems. Every skill command takes the skill's `name`. Personal skills can now ask questions and promise a table, and an admin or developer who publishes their own moves it into the workspace. Upgrade step: none for saved skills, which keep working. Change any script that calls the old commands.
- Breaking: the command `toolkit.get` is gone. `stack.get` already gave the same versions and release
  notes, for Dipper and Dipper Connectors together. Upgrade step: use `stack.get` in scripts.
- Breaking: `pnpm client:new` no longer takes `--warehouse`, since every workspace is on Snowflake, and
  Dipper refuses to start when `CUBEJS_DB_TYPE` names a warehouse other than Snowflake. Upgrade step:
  leave the option out of any script that runs `pnpm client:new`.
- Breaking: Snowflake is the only warehouse a workspace can use. DuckLake and MotherDuck are gone, with
  `dipper host lake-reader`, the `ducklake.time_travel_days` setting, and the `ducklake` and
  `motherduck` choices of `pnpm client:new`. Upgrade step: none on Snowflake. Keep a workspace on
  DuckLake or MotherDuck on the release it has, or set up a new one on Snowflake and load its
  history again. Nothing moves the data for you.
- Breaking: `dipper host setup` takes the workspace's two Snowflake logins from a private file, with
  `--snowflake`. Upgrade step: add it when you [set up a new client](docs/new-client.md#set-up-the-client).
- Breaking: `app.create` now makes every kind of app, named by `kind`: dashboard, slides, notebook, spreadsheet or custom. It replaces `app.custom.create`, `app.workbook.create`, and its own `analysis` and `slides` inputs. `app.list` gives each app's `kind`, in place of `customRuntime`. Chat no longer asks before it starts a blank spreadsheet, which only its owner and admins see. Upgrade step: none for your apps. Change any script that uses the old commands.
- Breaking: Earlier versions of apps, metrics and hubs are now read with `version.list` and brought back with `version.restore`, which take a `kind` and a `name`. They replace `app.history`, `app.restore_version`, `metric.history`, `metric.restore_version`, `hub.history` and `hub.restore`. Upgrade step: none for your apps and metrics. Change any script that calls the old commands.
- Breaking: Dipper no longer opens on phones. Every page shows “Dipper works on bigger screens!”
  instead of Pulse, Inbox and Chat, and Dipper can't be installed as an app. Signing in to connect
  Claude or ChatGPT still works on a phone. The commands `pulse.get`, `pulse.set` and
  `pulse.metric.run` are gone, and upgrading erases everyone's saved Pulse choices. Upgrade step:
  restart the web server, or run `dipper stack.migrate`, and remove calls to these commands from
  scripts.
- Breaking: Dipper no longer has notes, events or a description of the company. The `note.*`,
  `event.*` and `context.*` commands, the What Dipper knows page, event markers on charts and the
  Set up Dipper skill are gone, and chat, Claude and ChatGPT no longer read any of them. Metrics,
  their definitions and skills stay as they were, and a chart layer can still mark dates from a
  dataset. The update permanently deletes every
  note and event people wrote, so back up the database first if you want them. An `events` option in
  an app file does nothing. Upgrade step: take `note.`,
  `event.` and `context.` commands out of scripts, skills, functions and routines, take
  `set-up-dipper` out of `skills.off` in `dipper.config.yaml`, and delete `events.yaml`,
  `context.md`, `terms.yml` and `terms/` from the client repo.
- Breaking: Inbox requests are removed. You can no longer ask a colleague to approve exact commands:
  `inbox.request`, `inbox.answer` and `inbox.discuss` are gone, with request emails and receipts. Ask
  someone who can make the change to make it. On upgrade, unanswered requests are closed and never
  run. One that may have been cut off partway is marked unknown, for its approver or an admin to
  check. Old request items are kept but no longer shown. Upgrade step: answer any request you still
  want carried out before upgrading, and change any script that calls these commands.
- Breaking: long-running work is gone. The commands `run.start`, `run.update` and `run.note` are
  removed, as are Home's **In progress** bar and widget, and a chat plan no longer carries across
  conversations. Long-running work still open is stopped, and `dipper.note()` in a saved function now
  does nothing. Upgrade step: restart the web server, or run `dipper stack.migrate`, and stop calling
  the three commands from your own scripts.
- Breaking: Dipper no longer learns personal preferences or suggests routines and skills for repeated
  work, and **upgrading permanently erases everyone's saved preferences and memory and suggestion
  choices**. The commands `memory.list`, `memory.learn`, `memory.edit`, `memory.undo`,
  `memory.forget`, `memory.receipt`, `memory.block.remove`, `discovery.consent.get`,
  `discovery.consent.set`, `discovery.suggestions` and `discovery.dismiss` are gone, with **About
  you** on **What Dipper knows**. Old conversations keep their words, and so do database backups.
  Upgrade step: back up the database first if you need to keep anything, run `stack.migrate`, and
  remove calls to these commands from scripts.
- Breaking: shared chats are gone, so each chat has one owner and always runs with their access. As
  Dipper starts, chats people shared go back to their owners. Coworkers lose them, and whatever a
  coworker had asked for there stops. Coworkers' old messages stay, and Auto stays off in those
  chats. A chat whose owner has left is removed. Someone taken off `access.yaml` through Dipper has
  their chats deleted. `conversation.invite`, `conversation.people`, `conversation.person.remove`,
  `conversation.leave`, `person.list` and the `chat.sharing` setting no longer exist, and
  `access.edit` returns `leftBehind` in place of `sharedChats`. Share a dashboard or a notebook
  instead. Upgrade step: remove those commands from your scripts. A `chat` section left in
  `dipper.config.yaml` is ignored.
- Breaking: records saved while previewing the draft of a custom app, or of a dashboard with custom
  cards, are now throwaway. Publishing or discarding the draft deletes them, on a first publish too.
  They are no longer copied to the live app or kept for 30 days. The command `app.table.restore` is
  gone, as are `records` on `app.publish` and `kept` on `app.table.find`. Live records don't change.
  **Upgrading permanently deletes the records kept from earlier drafts.** Upgrade step: before
  upgrading, restore any kept records you need with `app.table.restore`, and publish a new app whose
  draft records should go live. Then restart the web server, or run `dipper stack.migrate`, and
  remove these from scripts.
- Breaking: a routine that uses AI now only reads when it runs by itself. It can't change anything,
  save a draft, read a web page or use an outside tool that changes things, and its report says
  what it couldn't do. Standing permissions are gone, with `routine.grant.add`,
  `routine.grant.revoke`, _Allow always for this routine_ and the Permissions button. Existing AI
  routines keep running, read-only: saved permissions are erased, and questions still waiting from
  a run are closed without running anything. Replying in a routine's chat works as any chat.
  Routines without AI are unchanged. Upgrade step: for a change that must still happen on a
  schedule, make a routine with a task and no AI.
- Breaking: the workspace no longer owns routines. `routine.transfer`, `routine.take`,
  `routine.lend`, managers and lent sign-ins are gone, and a `routines` section in `access.yaml` is
  ignored and grants nothing. Each routine the workspace owned goes back to whoever handed it over,
  paused, with lent sign-ins ended, waiting work stopped and a new chat for its next run. Its old
  chat is removed. One whose owner has left stays paused until an admin removes it. Upgrade step: ask each owner to turn their routine back on or remove it, and delete
  the `routines` section from `access.yaml`.
- Dipper now describes itself as your business's data, acted on, in the guide and when it explains a change you're asked to allow. Upgrade step: none.
- Bars whose names round to the same text, such as two prices shown as $130, no longer draw on top of
  each other, and the dots on hover sit on narrow grouped bars. Upgrade step: none.
- Copying a component whose SQL reads several tables separated by commas now reads the copy's own
  data for all of them. Before, all but the first could still read the original app's data.
  Upgrade step: check the data of components copied before this if their SQL lists tables that way.
- A missing date in a table that Dipper's Python returns is now empty, not the text "NaT".
  Upgrade step: none.
- Type errors in a custom app that are too long to check no longer appear in part, which could quote
  a file outside the app. Upgrade step: none.
- The question before removing a dbt model, snapshot or seed no longer repeats its kind as `dbt.seed`. Upgrade step: none.
- Saving a slide theme or layout for the company no longer drops the ones saved since the page opened.
  Upgrade step: none.
- Slide decks: a draft with a chart, table or KPI opens again instead of saying the page isn't
  available, and freezing its numbers keeps its charts. A PDF has one page for each slide and nothing
  else, a picture shows the whole slide, and Dipper sees the draft when it checks a deck's look. You can
  double-click text to edit it, dragging a picture no longer sticks to the mouse, a KPI without a title
  shows its metric's name, and the footer can be read on dark themes. Upgrade step: none.
- `dipper help` no longer lists notes, events, company context and the toolkit, which were removed.
  Upgrade step: none.
- Charts, tables and KPIs on a slide are now Dipper's own, drawn as on a dashboard, with its colors,
  number formats, comparisons and events, on the page and in PDF, PNG and PowerPoint files.
  Upgrade step: none.
- A slide deck shows its filters above the slides, and a downloaded file uses the values picked there.
  Upgrade step: none.
- **Add image** on a slide now picks a picture from your computer. Upgrade step: none.
- Only admins change a workspace's slide themes and layouts, and new workspaces start with one neutral
  theme. Upgrade step: none.
- Dipper can use your company's own slide layouts when it builds a deck. Upgrade step: none.
- On the Models page, a draft's check shows its result as soon as it ends, and Publish turns on without a reload. A failed check lists each rule, model and test that failed on a line of its own, once. Upgrade step: none.
- A workspace's first staging or intermediate dbt model can be checked and published. Its check always stopped with "no compatible build", because the draft also adds the layer to `dbt_project.yml`. That draft now checks and builds the whole project. Upgrade step: none.
- Developers can save a function's result as a table in the warehouse with `function.write`, such as a
  churn score for each customer, and a routine can keep it current. Upgrade step: needs Dipper
  Connectors 12.1.0. Make one folder both can read, and set `DIPPER_FUNCTION_RESULTS_DIR` in the
  client's `.env` and `FUNCTION_RESULTS_HOST_DIR` in `connectors.env` to it, as in
  [the setup guide](docs/new-client.md). Without it, `function.write` isn't offered.
- A table or column name typed in a question, such as `fct_orders__daily`, reaches Dipper as typed. Before, a metric's name inside it became a tag and broke the name. Upgrade step: none.
- **Breaking:** one small table of jobs replaces the workflow engine behind routines, alerts and saved functions. `run.needing`, `run.answer`, `run.retry` and `run.settle` are gone, and so is the Inbox notice to admins about work that needs someone. To try something again, run it again. In `run.get` and `run.list`, the states `ready` and `waiting` are now `queued`, and `stopped` is `cancelled`. A job whose person lost access now fails and says so, where it used to wait for an admin. Upgrade step: none for a deployment that `stack.migrate` or the web server updates. Work that changed nothing starts again, a run waiting in a chat goes on waiting, and work cut off during a change is marked unknown. Scripts that call the removed commands or read the old states need changing.
- The made-up Acme workspace keeps its data in one DuckDB file. Upgrade step: none. `pnpm stack` makes
  the file the next time it runs.
- `dbt.get` reads published snapshots and seeds too, so the chat can change one from what it says now instead of asking for it again. Upgrade step: none.
- A routine's email now links to the routine, and one that can't be sent goes to your Inbox with the
  reason. If you can see customers' personal data, the email says only that your report, question or
  problem is there, without the details. Running a routine without AI by hand now emails its result
  too, when it is set to. Upgrade step: none.
- A change you allow in chat now runs while Dipper takes your answer. If Dipper stops partway, it no
  longer finishes the change after a restart: the chat says it may have happened, so check before you
  try again. These changes no longer show in `run.list` or `run.needing`. Your decision and the change
  are still in the audit log, no longer linked to each other. Upgrade step: restart the web server
  when no one is waiting on a change they allowed.

## 0.18.0

- Breaking: Dipper searches company knowledge by the words you use and opens the exact version behind an answer. Every entry needs a title, and you can give it topics and other names. Upgrade step: [check and convert your workspace](docs/context-upgrade.md) before restarting. Replace `recall` in scripts, skills and routines with `context.search` and `context.get`, supply a title to `note.create`, `note.revise`, `brand.publish`, `memory.learn` and `memory.edit`, and check callers of `discover` that used its note and event hints.
- Breaking: Shared chats and external AI apps can read published notes but can no longer open your private drafts. Upgrade step: move calls to `note.create`, `note.revise` and `note.publish` to a private Dipper chat, the app or the CLI.
- Breaking: CSV files name their columns as the table does, such as "Sales channel" where they said
  "Sales Sales channel". When two columns would share a name, each gets a longer one. Upgrade step:
  if something reads these files by column name, update the names it looks for.
- Breaking: in a custom app, `dipper.tables.find` without a limit returns every matching record,
  instead of the newest 100, and fails past 10,000. `dipper.tables.page` reads a page and says how
  many records match. `app.table.find` takes an `offset` and a `limit` of up to 10,000, and
  returns the `total`. Upgrade step: pass a `limit` to `dipper.tables.find` in an app that relied
  on getting the newest 100.
- Breaking: The company description and business definitions are now notes. Admins can choose who can read a note or event and who starts with it. **What Dipper knows** shows the included documents and estimated tokens. Publishing a metric leaves notes alone. Upgrade step: Snapshot the database and client repo, follow the [context upgrade guide](docs/context-upgrade.md) to check workspace IDs and migrate, then replace `brand.*`, `term.*` and `discover.terms` with `context.always`, `context.search` and the normal note commands.
- Breaking: `function.apply` makes each change as the function runs. A run that fails or reaches its
  limit partway keeps the changes it already made and says which, where it used to make none, and a
  routine then pauses. `function.apply` no longer takes `seen`. Upgrade step: leave `seen` out of
  calls to `function.apply`, and check that functions which make changes can stop halfway.
- **Alert me** starts on the number its card shows, such as Conversion rate, rather than the first
  one the card's data holds. Upgrade step: none.
- An alert on a percentage takes its threshold as a percentage: 2 means 2%. Its name, preview,
  message and page say 2% too. Before, 2 meant 200%, so such an alert could send at every check or
  never. Upgrade step: open each alert on a percentage from **Routines**. If its **Check** says
  something like 200% where you meant 2%, make it again from its card and remove the old one.
- **Alert me** reads thresholds such as 1,000, $1000 and 8%, and says what is wrong with one it
  can't read. Upgrade step: none.
- **Alert me** works on a card whose numbers SQL or a saved function works out, such as a forecast, a
  score or an anomaly. The alert copies the calculation and all it reads, and its message says the
  numbers are a custom calculation when a function made them. In a check, `data` takes the place of
  `query`, and `routine.from_dataset` returns whichever fits. Upgrade step: none.
- **Alert me** and an alert's page no longer offer email where Dipper has none set up, and say why. `routine.create` and `routine.update` refuse it too, and a new alert that names no channel goes to Inbox there instead of both. Alerts that already go by email keep working, and their page says email isn't set up. Upgrade step: none.
- When an alert comes true but its message can't be sent, or reaches only one of Inbox and email, its page and `routine.runs` now say why. Upgrade step: none.
- A chat answer says when it shows only the first 500 rows, and **Add to app** no longer carries
  that limit into the app. `answer.export` saves up to 10,000 rows as a CSV, and fails past that
  instead of leaving some out. A card's notice points to the CSV only where the CSV has every row.
  Upgrade step: none.
- **Send to Dipper** on a custom app's or component's error now sends the error and title apart from your message, marked as untrusted data. Text an app shows in an error can no longer pass as your instruction, or as your go-ahead in Auto. Upgrade step: none.
- A custom component on a dashboard can now save shared records, remember each person's settings, run Python and ask for Dipper actions, as a custom app does. Ask for it in chat, such as "let the team leave a note on each channel". Review lists what a card can newly do before you publish, and the dashboard's records are kept when the card goes. Upgrade step: none.
- `app.check` on an app that was never published says to pass `draft: true` when you can read its
  draft, where it said there was no such app. Upgrade step: none.
- Auto is stricter about what a draft contains. It asks before publishing a draft that holds a
  removal or another draft nobody mentioned, or that shows a cube or Cube view to groups nobody
  mentioned. Edits the agent described before you said to go ahead count as asked for.
  Upgrade step: none.
- Publishing a function, component, dimension or pipe draft without its version names only
  `draft.get` as the place to find it, since those drafts have no preview. Upgrade step: none.
- An input that takes only one value, such as `true`, is refused with that value named.
  Upgrade step: none.
- The help for `function.draft` says an argument without a type takes any value, as it does.
  Upgrade step: none.
- What Dipper knows groups entries by topic or subject. You can follow a correction, compare versions and see the notes about a changed event. Upgrade step: none.
- Dipper can now send you a private Inbox suggestion when it spots work you repeat. You decide whether to set up a routine or save the steps as a skill. Upgrade step: none.
- Edit dbt models with nested macros, local variables, list and range loops and target conditions without rewriting them in plain SQL first. Upgrade step: none.
- Changes made by hand on a slide deck are saved: before, moving, resizing or retyping anything on a slide was lost with no message. An edit keeps what someone else changed meanwhile, a refused one says why, and a deck's page now has the draft's Undo, Review and Publish. Upgrade step: none.
- Comments on a deck carry the name of whoever wrote them, and posting one never removes someone else's. `app.slides.comments.add`, `app.slides.comments.reply` and `app.slides.comments.resolve` replace `app.slides.comments.save`. Upgrade step: none.
- A deck exported to PDF, PNG or PowerPoint holds its live numbers, charts and tables. Upgrade step: none.
- A line or area chart with one point shows it as a dot, on the page and in PNG and PDF exports.
  So does a point with a gap on each side. Before, it looked empty until you pointed at it.
  Upgrade step: none.
- Review now shows what would stop a dashboard's or a custom app's draft from publishing, such as a
  metric that a group the app is shared with can't see. So do `app.edit`, `app.custom.edit` and
  `app.draft.get`. Before, only **Publish** said so. The draft still takes edits. Upgrade step: none.
- `dipper help app.edit --op component.add` names the kinds of component and how to read one, instead
  of printing every kind's settings: 5 KB in place of 209 KB. Add `--all` for all of it.
  `dipper --help` and `dipper help app.edit` list `--op`, `--component` and `--field`. Upgrade step: none.
- Help for a command your role can't run says which role it needs, as running it does, where it said
  there was no such command. Upgrade step: none.
- **Data health** now shows developers the last error in a failed run's log when Dagster gives no other reason, and points to the chat only where chat is on. Upgrade step: none.
- A dynamic summary that keeps failing is tried less and less often in the background, from every 5 minutes to once a day, so it no longer reads the data and asks the AI model all day. Opening the app still tries again. Upgrade step: none.
- A PDF or PNG shows a table's rows and a note's whole text, not only the part that fits its card on
  the page. The tables in a file show up to 200 rows between them, and a longer one says how many it
  leaves out. A PNG over 20,000 pixels tall is refused rather than left blank at the end.
  Upgrade step: none.
- A filter over more than 1,000 values says so, and its search looks through all of them.
  `input.options` takes `search`, and returns `truncated` when there are more values. Upgrade step:
  none.
- One saved function can use connections and MCP servers together, and make changes with an MCP
  server's tools, such as replying to a ticket with the number of the order it just placed. Dipper
  asks about those changes as it does about a connection's, and counts them against the same limit.
  Only tools set to Always allow work, by the stricter of the workspace's setting and the person's
  own. The questions before a publish and before the changes name each service, and say that the
  function can pass what it reads in one to another. Upgrade step: none.
- A saved function can take up to 10 minutes, make 1,000 calls and read 100 MB, up from 1 minute, 100
  calls and 10 MB, wherever you start it: in chat, from the CLI, from Claude or ChatGPT, or in a
  routine. One that takes longer than 20 seconds goes on by itself: you can keep chatting, and the
  result comes when it is ready. Anyone can stop a function they ran, and quick functions don't wait
  for slow ones. `function.run` and `function.apply` then give a run in place of the result, which
  `run.get` reads for 7 days. Upgrade step: in a script that calls the CLI, add `--wait` to
  `function run` and `function apply`.
- A saved function that changes another tool can use one change's reply in the next, such as adding
  lines to the order it just made. The first time, Dipper shows what it would change and asks. You
  can allow it once, or until its code changes: it then runs for you without asking, in chat or on a
  schedule, up to its limit of changes. `function.approval.list` shows what you allowed, and
  `function.approval.revoke` takes it back. Upgrade step: none.
- A connection that only reads now refuses a GraphQL mutation written in a request's address, and a saved GraphQL query named only by its ID. A connection that makes changes asks you first. Upgrade step: in a function that sends only a saved query's ID, send the query's text too.
- Renaming a group keeps its members' use of connections and their view of shared skills and events,
  and removing one takes it out of all three. A new group with an old group's name no longer
  inherits what the old one could use or see. Removing a group is refused while it is the only one
  that sees an event. Upgrade step: check the groups named under connections, shared skills, and
  events if you renamed or removed a group, or reused a name, before this update.
- If a published custom app's files are deleted by hand in Git while its draft is open, only its
  owner and admins can still open the draft and its records. Editors in a group the app was once
  shared with could before. Upgrade step: none.
- `dipper help` and the agents' command lookup say what isn't set up, such as Dagster or the code
  sandbox, for a command this Dipper can't offer yet, instead of saying there is no such command.
  Upgrade step: none.
- Moving a source's history start back and loading those days takes one answer in chat. If the date
  can't be saved, nothing loads. Upgrade step: none.
- Auto keeps going after you allow a change or pick an answer to Dipper's question, and covers the
  changes a script lists. A refusal still makes it ask. Upgrade step: none.
- Dipper can work for 100 turns in one go, up from 25, and carry on after 20 runs in a row that end
  without a message from you, up from 5. Upgrade step: none.
- When two people change different fields of one record in a custom app at the same moment, both changes are kept. Upgrade step: none.
- Discarding a custom app's draft no longer deletes the records entered in it. Dipper keeps them for 30 days, and says how many before you confirm and in `app.discard`'s result. Restore them with `app.table.restore`, which now takes `draft: true` to add them to a draft, as for an app that was never published. Upgrade step: none. The database gains one column, added when the server starts.
- Developers and admins can keep an MCP server to some people and groups with `mcp.server.share`, or by asking in chat. Everyone can still use a server until someone does. The list follows a group that is renamed, and drops a person or a group that is removed. Upgrade step: none.
- A metric now has a History. On the Metrics page, or with `metric.history`, see each time that
  metric was changed, by whom, when and in which parts. **Restore**, or `metric.restore_version`,
  puts an earlier version in the metric's draft to check and publish, for the people who may draft
  a metric. It never publishes by itself, changes no other metric, and shows the metric to nobody
  new. Upgrade step: none.
- New app has nine more templates, such as **Reorder planner**, **Budget vs actual** and **Decision log**, and you can narrow the gallery to a team. Upgrade step: none.
- When a template needs data you don't have yet, Dipper asks where it lives and helps bring it in, or starts with what you have. It estimates what's missing or uses the closest thing, and says so beside the number. Upgrade step: none.
- A custom app can save a CSV or plain text file in any layout, such as an order your purchasing tool imports. Ask Dipper to match a file you already use. Upgrade step: none.
- When you build from a template, Dipper asks how your team does the job today and works out the app's buttons with you. Upgrade step: none.
- In Auto, when you clearly ask, Dipper pauses a routine, revokes its permission, forgets something
  it remembers about you, checks a prepared dbt project, or adds a warehouse tab without a question.
  Upgrade step: none.
- A published app's draft with no changes left is no longer published as if it had some: Publish is
  off, and `app.publish` says there is nothing to publish. A new app can still be published empty.
  Upgrade step: none.
- Discarding a draft with no changes says it has none, instead of asking to drop all 0 changes.
  Upgrade step: none.
- A notebook step that reads the warehouse keeps each text value whole, instead of its first 200
  characters, so the steps below it match and count on all of it. Run a notebook again to replace
  values an earlier run cut short. Upgrade step: none.
- A date input's default of the wrong shape is refused with one message that lists the operators and
  gives two examples, where it repeated "must be object" five times. Upgrade step: none.
- `connection.changes` also lists the changes made through MCP servers, from functions and straight from chat. One made with a person's own sign-in names only the tool. Upgrade step: none.
- An app can now be published in one step with the unpublished cube, metric and view changes it needs. Review names them and offers **Publish together**, chat asks once, and `draft.publish` takes them all under `drafts`. All of it goes live, or none does. Upgrade step: none.
- In Auto, Dipper publishes a dbt model, seed or snapshot, dbt project files, a pipe, a function or a component without a second question when you clearly asked for it. It doesn't show a summary of the code first. It still asks when your request is unclear or when someone else last changed the draft. Choose Manual to be asked each time. Upgrade step: none.
- Publishing the draft of a pipe or a dbt model on its page no longer shows an error after it worked. Upgrade step: none.
- **Raw tables** opens on a table of the source's own data instead of the loader's internal ones, which are listed last. Where Dipper isn't set up to bring data in, the page says so in plain words. Upgrade step: none.
- An Inbox request that turns on a load's schedule and then starts that load no longer stops after the first step. Upgrade step: none.
- Someone who gets the email address of a person who left starts fresh. They no longer inherit that
  person's long-running work, private or shared skills, unpublished apps, drafts, records kept from
  a discarded draft, app preferences, wording level, spending, spending limit, or a sign-in lent to a
  routine. Work, skills, drafts, and those records are kept under a former name. Skills shared with
  coworkers keep working, and admins can still open the unpublished apps and restore the records. Upgrade step: if an address was given to someone new before this update,
  remove it and add it again with `access.edit`. That also puts what its new owner made since out of
  their reach, so first have them publish or copy what they need.
- A routine now asks each time it would publish a metric, segment, dimension or Cube view, since that can show data to more people. It also asks before a dbt draft that stops marking a column as personal data, and names the column. Upgrade step: none. Permissions already given for those four kinds stop working, so such a routine waits for your answer.
- A routine without AI can't be set up to publish one of those four kinds any more. Upgrade step: none.
- A routine or alert can start each time new data comes in, in place of a set time or a limit on a number: ask in chat, or give its check `newData: true`. Dipper refuses where it can't tell when the data last changed. Upgrade step: none.
- A routine whose task reads a number that doesn't exist, or that you can't see, is refused when you
  make or change it, rather than failing at its first run. Upgrade step: none.
- While AI chat is off or not set up, a routine that needs it says it is waiting for chat, and why.
  The Routines page no longer tells you to ask in the chat then. Upgrade step: none.
- An alert's page says what it watches for in words. Its SQL is under **Show technical details**.
  Upgrade step: none.
- While AI chat is off, **New app** and a spreadsheet's **Add sheet** menu say what needs it, why it
  is off, and which admin can turn it on. Upgrade step: none.
- Ask Dipper to check several open table drafts together and publish them in one commit. Upgrade step: none.
- Checks of dbt models, snapshots and seeds wait for a running project build and reuse unchanged inputs. Publishing asks for a build of affected models, including pending loads. Upgrade step: update Dipper Connectors too. Older versions may still rebuild the project.
- A script gets every row its `dipper.query()` matches, up to 200,000, instead of the first 10,000
  with no sign that the rest are missing. Past that it fails and says so. Upgrade step: none.
- The guide to slide decks and the skills for reviewing and importing one give steps that work: before, Dipper followed examples it then refused, and offered to read a PowerPoint file that chat can't take. Upgrade step: none.
- Dipper now supports **Slides** (`app.create` with `slides: true`), a 16:9 canvas app type for live data presentations with typed text, chart, KPI number, table, shape, and image elements, direct canvas editing, snap guides, full-screen presenting, frozen snapshots, spatial comments for anyone who can open the deck (`app.slides.comments.list` / `.add` / `.reply` / `.resolve`), workspace brand themes and custom/overridden layout presets (`app.slides.brand.get` / `app.slides.brand.save`), visual QA (`app.slides.check`), PowerPoint (`.pptx`) import (`app.slides.import`), native `.pptx` and 16:9 slide PDF/PNG export (`export.app`), and built-in presentation skills (`build-a-deck`, `pyramid-principle`, `review-a-deck`, `import-a-deck`). Upgrade step: none.
- Dipper no longer asks in chat before its own approval card for trimming history, publishing a
  prepared dbt project or changing settings, and carries on when a change ran unasked. Upgrade step:
  none.
- Developers who aren’t admins can now manage the keys to your other tools without chat, in **Settings → Keys to your tools**: add, replace and remove keys for loading, reading and making changes, then turn a source on and load it. AI models, their keys and spending stay with admins. Upgrade step: none.
- A spreadsheet's warehouse tab says how many of its rows didn't fit, and so do the other tabs, an
  editable copy, and spreadsheets linked to it, whose formulas miss those rows. Upgrade step:
  none.
- When `pnpm stack` or `dipper host` can't prepare the sign-in database, it shows Docker's or
  Postgres's own error, where it told you to check the password file. Upgrade step: none.
- A routine that stops before it finishes, such as at its step limit, counts as failed and tells its
  owner, instead of being recorded as done. A long routine's report also no longer goes missing when
  Dipper summarizes its chat. Upgrade step: none.
- Chat can read an app's dynamic summary, and a routine can send one to Inbox or email with the task `command:app.summary`. Claude and ChatGPT can read a saved one. Upgrade step: none.
- The page for a link you can't open names the admins, who can help. It reads the same whether or
  not the page exists. Upgrade step: none.
- `draft.undo` takes the last change out of a draft of a metric, cube, view, dbt model, pipe, function or component, as undo already did for an app's draft. Ask for it in chat, and run it again to go back up to 20 changes. Upgrade step: none.
- Before a function changes something in another tool, the question shows all of each change instead of its first 300 characters. Dipper refuses a change over 10,000 characters, except in a routine or a function you already allowed. Upgrade step: none.

## 0.17.0

- Breaking: Renamed `context.get`, `context.publish`, and `context.history` to `brand.get`, `brand.publish`, and `brand.history` so brand brief commands are clearly separated from `recall`. Upgrade step: update any CLI scripts or MCP calls using `context.get`, `context.publish`, or `context.history` to use `brand.*`.
- Breaking: Dipper no longer sends developers an Inbox item when people ask chat for missing data. Items already in an Inbox stay. `schedule.run` and `schedule.status` lose their `gaps` pass, and `dipper feedback-review` lists only ratings and comments. Upgrade step: remove `gaps` from any script that runs `schedule.run`.
- Breaking: Renamed `context.assemble` to `recall` and promoted `recall` and `code.run` alongside `discover` and `query.run` as first-class chat tools. `discover` now reports counts of matching notes and events, `run_command` natively batches related write approvals (replacing `ask_together` and `publish_cube_drafts`), and `set_thinking` and `report_gap` were removed. Upgrade step: update any CLI scripts or MCP prompts calling `context.assemble` to call `recall`.
- An alert that stays true tells you once, however long that lasts. Before, an hourly one told you
  again after about 10 days, and a daily one after 90, and each started the alert's work again.
  Upgrade step: none.
- An alert you change or turn back on has the full time again before it pauses for failing. Before,
  it could pause at its next failure. Upgrade step: none.
- An hourly alert now pauses when `alerts.failures.pause_after_days` is more than about 10.
  Upgrade step: none.
- Ask Dipper whether two sets of data agree, such as your store's stock and your warehouse's, or a supplier's price list and yours. A new built-in function, `builtins.stats.compare_rows`, pairs the rows and lists what is missing, extra or different. Upgrade step: none.
- The guide explains how to connect a new Shopify store with an app’s client ID and secret. Upgrade step: upgrade
  Dipper Connectors to the release that adds them before connecting a new store.
- Connect Shopify one step at a time: choose the data, copy the exact permissions, test the connection, then start the first load. **Add key** in **Settings → AI and API keys** opens it. The new command `source.key.check` tests a saved key. Upgrade step: Shopify’s steps and test need a newer Dipper Connectors; without it, the key form works as before.
- Fixed a security problem: the code of a custom app or component could read files from the server Dipper runs on, outside its own folder. It is now refused when the code is compiled. Importing a web worker, which never ran, now says so. Upgrade step: upgrade every hosted workspace to this release as soon as you can.
- **Data & safety** on a custom app now uses words that fit how technical you want Dipper to be, the level you pick under Settings → Profile. Choose **Show technical details** or **Show plain words** there to switch it while it is open. More pages will follow. Upgrade step: none.
- Renaming or editing a one-off routine while it runs no longer marks it as unfinished, or runs it
  twice when you had started it early with Run now. One you move to a later time still runs then.
  Upgrade step: none.
- While a history load that failed is still stopping its other runs, Dipper shows it as canceling,
  starts no second one beside it, and lets you cancel it. Before, it counted as ended. Upgrade step:
  none.
- The first time you publish a custom app, Dipper copies the records you entered in its draft to the live app. They used to be deleted without a warning. Review and `app.custom.check` show how many there are, and you can choose to leave them out. Upgrade step: none.
- Records that publishing a custom app leaves out are kept for 30 days. Ask in chat to restore them, or use `app.table.restore`. Upgrade step: none.
- A custom app's preview marks what you save in it as draft data. Upgrade step: none.
- `app.table.insert_many` adds up to 500 records to a custom app's table at once. Upgrade step: none.
- More of Dipper uses words that fit the level you pick under Settings → Profile: the steps chat shows as it works, its cards, custom app reviews, notebooks, spreadsheets and driver trees. Less technical people no longer see names such as dbt, MCP and pipes there. Upgrade step: none.
- When a question or an app names no order, its rows no longer come back in the order of personal data you can't see. Rows that would have been are sorted by the groupings you can see, or left unsorted when there are none. Other lists keep their order, such as the top customers by sales with their names hidden. Upgrade step: none.
- An alert leaves one message in Inbox when Dipper stops just after sending it and tries again.
  Before, it could leave two. Its email can still arrive twice then. Upgrade step: none.
- When something goes wrong on a page, Dipper says why in words that fit the level you pick under Settings → Profile. Less technical people read “Dipper isn’t set up to bring data in here” where a developer reads which setting is missing. Upgrade step: none.
- When your company changes the address of your Google account, you can sign in to Dipper with the new address as soon as an admin lists it. Before, you were locked out, or signed in as whoever had been given your old address. Upgrade step: none.
- An address that is taken off Dipper and later given to someone else no longer shows the former person's name and picture. Someone taken off and added back gets their name from Google again, or sets it in **Settings → Profile**. Upgrade step: none.
- Save your own warehouse query as a CSV from the CLI with `dipper warehouse.export`, up to 1,000,000 rows with long text whole. For developers and people with the warehouse scope. Upgrade step: none.
- After saving a tool’s key in **Settings → AI and API keys**, a developer can choose what to load, from which day, and start the first load right there, without going to chat. Upgrade step: none.
- The Data, Data health, Metrics and Settings pages use words that fit the level you pick under Settings → Profile. Less technical people read “tidied up each time new data arrives” where a developer reads about loads and models. Upgrade step: none.
- When an alert set to start some work turns true while chat is off, the work now starts once chat is
  back within a week. Before, an hourly alert lost it after a day. Upgrade step: none.

## 0.16.0

- Breaking: Settings → Stack and `stack.get` now check cached GitHub Releases (falling back to local release notes offline) for both Dipper and Dipper Connectors, showing whether an update is restart-only or needs manual steps, lifting breaking changes and upgrade steps to the top, and letting admins and developers re-check on demand. `stack.get` now returns version details under `dipper` (`running`, `pinned`, `latest`, `newer`, `unreleased`) instead of a plain string, along with `source` and `checkedAt`. Upgrade step: update any scripts reading `stack.get` to read `dipper.running` instead of `dipper`.
- In Auto, Dipper makes any change it can undo without a second question when you clearly asked for
  it. That now includes publishing edits to cubes and views, publishing several drafts at once, who
  sees an app or a cube, roles and groups, and most workspace settings. What can't be undone
  still asks, and so does publishing a dbt draft, a pipe, a function, or a component. Before a
  publish, Jev now reads what the draft changes. Choose Manual to confirm every change. Upgrade step: none.
- Dipper asks which BILL filenames to match before importing an active worksheet. Existing worksheet choices keep working. Upgrade step: none.
- Dipper asks which BILL worksheets to load for each vendor when your connector supports it. Raw cells stay off by default. Upgrade step: none.
- Chat plans now automatically back onto long-running kernel runs (`r_*`) so multi-step work can be
  resumed across conversations, and Python functions and scripts can append markdown notes to a
  run's log with `dipper.note()`. Upgrade step: none.
- Fixed a query tool definition that could prevent Claude from starting chats and scheduled routines. Upgrade step: Resume any routines paused by this error.
- Developers can check a prepared dbt project commit from Build models, chat, or `dbt.project.check` without publishing it. Upgrade step: none.
- **`dipper connection.save` shows the right key advice for `changes: true`.** Saving a key for making changes at a terminal now advises making a job-scoped key and notes in the confirmation that functions can make changes with it, sharing the key hints with Settings. Upgrade step: none.
- The CLI installer can build the downloadable command again. Scatter plot help now gives shorter field summaries, with examples in the full descriptions. Upgrade step: none.
- **The CLI refuses options that don't apply to a call instead of dropping them.** One option allow-table covers every CLI action so misplaced options (such as `--input` on a workspace command, `--profile` on `status`, or `--out` on `mcp`) fail loudly before anything is sent, while `--json` keeps error envelopes and `dipper mcp` keeps stdout clean. Upgrade step: none.
- The page that connects an app such as Claude now says the app can start, update and add notes to
  your long-running tasks. Upgrade step: none.
- When a command breaks, the server's log now says which command, the release, and the lines of Dipper's source it broke in, still without the error's message. Chat and MCP replies give a reference that finds that log line, and Dipper's support account sees the source lines too. Upgrade step: none.
- On a Mac, `app.check` could say a custom component "reads a file outside its own folder" when it
  didn't, and skip checking its types. It now checks them. Upgrade step: none.
- An app that was never published can be deleted from the Apps page: its menu offers **Delete draft…**
  and leaves out the pin, settings and archive items, which need a published app. Before, **Delete app…**
  failed with "There is no app". Upgrade step: none.
- Updating the database after an `event.export` copies `events.yaml`, instead of bringing back the events as they were before the export. Upgrade step: none.
- **Events and terms refuse placeholder contact overwrites from AI surfaces.** Editing an event with `event.publish` or a term with `term.publish` from chat, MCP, or a routine is refused when `[email]` or `[phone]` placeholders would replace saved contact details; direct web and CLI edits are unchanged. Upgrade step: none.
- Home now shows active long-running work in the bottom bar when runs are open and offers an
  optional **In progress** Home widget, each with a **Continue in chat** button to resume any run in
  a new conversation. Upgrade step: none.
- **Clicking an Inbox row opens it even if the list reorders mid-click.** Primary mouse presses open the row immediately on pointer down so a live refresh between press and release can no longer drop the click. Upgrade step: none.
- Long-running runs now support structured state (`title`, `summary`, `steps`, `artifacts`), append-only markdown notes in the work log, and cross-conversation discovery through `run.start`, `run.list`, `run.update`, `run.note`, and `run.get`. Upgrade step: none.
- Developers can turn Loop return label collection on or off without clearing return history. Older returns change only when reloaded. Upgrade step: none.
- Look something up in Slack, Notion or another MCP server the same way every time, without AI. A saved function can now make any number of calls with `dipper.mcp("slack").call("<tool>", {...})`, and a routine can run it on a schedule. It uses the sign-in and limits of whoever runs it, or of the routine's owner, and only tools that read and are set to **Always allow**. Editors can run their own without publishing it, and a developer or an admin publishes one for everyone. Upgrade step: none.
- Claude, ChatGPT and other apps connected to Dipper are now asked to be as technical as you picked in Settings → Profile. Upgrade step: none.
- When chat can't answer because data is missing, your workspace's developers now get an Inbox item with a count of how often it was asked for, never who asked. Chat no longer says the Dipper team was told. Upgrade step: none.
- In Settings → MCP servers, browse by topic or search for a server before setting it up. You can now add Read.ai, Northbeam, Google Sheets, Google Slides, OuterSignal, Brand24, Meta Ads, Loop Returns, Motion Creative Analytics, Postscript, QuickBooks Online, Rivo, and TikTok for Business without looking up their server addresses. Upgrade step: none.
- What a release adds now arrives once in the Inbox of each person who can use it, with a picture
  and a button to try it. **New in Dipper** is no longer on Home, and Help still lists the last 30 days, now with
  pictures. News from
  before this upgrade isn't sent. Upgrade step: none.
- Business events now live in the database alone, with permanent IDs and revisions, and `event.import` and `event.export` are removed. Upgrade step: run `stack.migrate` or restart the web server to copy any existing `events.yaml` once; you can delete `events.yaml` afterward.
- On a phone, the Account sheet keeps the keyboard and screen readers inside it and gives focus back when it closes, and the header, tab bar and an open Inbox item keep clear of the screen's edges. Upgrade step: none.
- On a phone, **Ask Dipper about** an app, hub or page now tells chat exactly which one, so two apps with the same title can't be mixed up. The guide has a page on using Dipper on a phone. Upgrade step: none.
- Added the three-tab phone companion and installable PWA (Pulse with 7-day and 30-day completed-day metrics synced with Home or customized in Chat, Inbox, embedded Chat, and desktop link handoff) along with `pulse.get`, `pulse.set`, and `pulse.metric.run`. Upgrade step: none.
- Developers can publish a [prepared dbt project](docs/dagster-conventions.md) from Data health, chat, or `dbt.project.publish` after reviewing its passing check. Dipper makes that exact commit live and requests a build. Upgrade step: run `dbt.project.check` again before publishing a project checked on an earlier version.
- Chat names the Pulse settings it reads or changes. Alerts label results such as Value and Threshold with a capital letter. Upgrade step: none.
- **Reused emails no longer inherit app ownership or connection permissions.** Removing a person or re-adding their email clears `owner` on apps they owned and removes them from connection change permissions. Upgrade step: none.
- Removing a person or reusing their email address retires their private chats, detaches them from shared chats they owned (leaving those read-only for coworkers), and clears their Inbox items so a new person at the same address inherits none of them. Upgrade step: none.
- Removing a person or reusing their email address clears their Home layout, phone Pulse choices, MCP tool choices, and personal routines and alerts (keeping workspace-owned routines intact). Upgrade step: none.
- `run.update` changes only long-running work opened with `run.start`. It could mark any of your runs done, such as a request waiting for your yes, or a change that was cut off and that only a person may settle. Upgrade step: none.
- Taking a repeated-work suggestion in an empty chat keeps its commands, dates, and schedule readable for the agent while hiding the offer from future empty chats. Upgrade step: run `stack.migrate` or restart the web server.
- **Local and hosted CLI help now share one printer and the same compact `command.describe` format.** Hosted `dipper help` now shows full access rules, `--wait`, and examples; `app.edit` help uses `--op`, `--component`, and `--field` everywhere; and the separate `app-edit-help` code and `--dataset`, `--input`, and `--schema` flags are removed. Upgrade step: none.
- **`usage.totals` no longer reveals inaccessible app slugs to developers.** Non-admin developers only receive rows for apps and hubs they can open (plus app-less rows); admins continue to see every app. Upgrade step: none.

## 0.15.0

- Breaking: an alert is now a routine with a check. Alerts and routines share one list, one page (**Routines** in the account menu) and one set of commands, and a routine that uses AI or runs a task can have a check of its own, such as "when refunds pass 8%, find out why". Your alerts, their history and links to them carry over, and nobody is told again of what they were told. The `alert.*` commands and a routine's `alert` setting are gone: use `routine.*`, with a `check`. Upgrade step: a script or custom app that calls an `alert.*` command calls the `routine.*` one of the same name instead, with the query, condition, channel, note and options under `check`. Connect Claude or ChatGPT again if it still lists the old commands. The database updates itself as Dipper starts.
- Breaking: The action log now includes browser CSV downloads from chat answers and custom cards. These downloads need a working audit log. Upgrade step: start the updated web server or run `stack.migrate`. Update strict `usage.audit` readers to accept the optional `metadata` field, either export details or `"unreadable"`.
- Breaking: Dipper’s built-in task workflows are skills again (`skill.list`, `skill.get`), and `guide.list`, `guide.get`, and `command.describe`'s `guides` field have been removed. Upgrade step: use `skill.list` and `skill.get` (or `/name` in chat) in place of `guide.list` and `guide.get`.
- Breaking: Dipper keeps one log of who did what, in its database. Commands, approvals and changes in other tools are lines of it, and `usage.audit` names the approval that let an action go ahead. What a function sent to another tool is still cleared after 365 days, but that it was sent now stays. A Dipper without a database can no longer publish, export or make other shared changes. On your own machine, `pnpm web` without sign-in now uses the stack's Postgres, so it can, and what people pin and choose there lasts. Upgrade step: back up the database, then start the updated web server or run `stack.migrate`. It moves every record over, or changes nothing. An older Dipper can't use the database afterwards, so restore the backup before going back. If Dipper runs without sign-in on your machine, start its stack with `pnpm stack` first. If a nightly or `main` build ran without a database, keep `DIPPER_DATA_DIR/audit/actions.sqlite` if you want its records, since Dipper no longer reads it. Update readers of `usage.audit`: `outcome` is `null` while an action is open (was `authorized`), then `done` (was `succeeded`), `failed`, `stopped` (was `aborted`) or `unknown`. In `connection.changes`, `state` is `done` (was `made`), `failed` (was `refused`) or `unknown` (was `unsure`).
- Breaking: Offering a personal skill to the whole workspace is now the same Inbox request as any other skill, sent to an admin or developer by name. Your private skill stays yours instead of moving. `skill.request`, `skill.withdraw` and `skill.review` are gone. An admin whose role is viewer can publish workspace skills again. Upgrade step: call `inbox.request` with `skill.publish` in place of `skill.request`. A skill that was waiting for review is still in its owner's list, and has to be requested again.
- Breaking: Home no longer has a bird widget or daily greeting. The upgrade removes the widget from personal and team layouts without moving other tiles. Upgrade step: remove `bird` widgets from scripted Home edits and stop calling `home.greeting.get` and `home.greeting.mark`.
- Breaking: Asking for a workspace skill to be published is now an ordinary Inbox request, which its approver allows or declines in Inbox. `skill.propose` and `skill.approve`, which only nightly versions had, are gone. Requests already waiting stay in Inbox, and the first **Allow** shows what the skill would change before a second one publishes it. Upgrade step: call `inbox.request` with `skill.publish` in place of `skill.propose`, and `inbox.answer` in place of `skill.approve`.
- Breaking: Stable references now follow renamed apps, notebooks, Cube members, installed sources, people and groups. Recent Apps no longer transfers activity to a replacement with the same name. Upgrade step: initialize IDs once after upgrading. With no uncommitted changes in the client repo, an admin can run `dipper login <address>` (without `--read-only`) in a terminal, then `dipper subject.initialize`. On the host, run `DIPPER_CLIENT_DIR=<client folder> pnpm dipper --as <admin-email> subject.initialize` from Dipper's `dipper/` folder instead. Before going back to v0.14.0 or earlier, stop Dipper and save the client repo's current commit hash. In `access.yaml`, remove only the top-level `workspaceId` and every person's and group's `id`. Commit the file, then start the older release. Older releases reject the file with those fields, blocking sign-in. When upgrading again, restore the IDs from the saved commit to the same workspace, people and groups and commit the file before running `subject.initialize`. Otherwise Dipper assigns new IDs and existing notes become inaccessible.
- Breaking: Admins and developers can inspect shared changes, approvals and exports with `usage.audit`. Daily usage now distinguishes requests from attempts. Upgrade step: start the updated web server or run `stack.migrate` before making changes. Update strict readers of `usage.totals` to accept the new `requests` field, which is null for older data.
- The action log now records API tokens, connected apps and `dipper login`: who allowed, declined or ended each, and with what access. `access.edit` records the changes requested and their outcome. Allowing access needs a working audit log. Ending it waits up to 2 seconds for the log, then goes ahead. An approval page takes one answer, so after going back, start again from the app or with `dipper login`. Upgrade step: none, unless you parse `usage.audit` strictly. Then accept `metadata` with a `grant` field.
- Dipper refuses to change an `access.yaml` that uses YAML anchors, aliases or merge keys, and says to write each list out in full first. In every release up to v0.14.0, adding someone to a group or giving them a scope could give it to everyone who shared the list, and removing it could report success and change nothing. Upgrade step: if `access.yaml` contains `&`, `*` or `<<:`, check who has which role, groups and scopes, and write each shared value out in full.
- The New app page has ten **templates**, such as a weekly business review, a 13-week cash forecast and an account tracker. Pick one and Dipper builds it on your data with you in chat. The new commands `app.template.list` and `app.template.preview` read them, and `skill.get` loads the steps of each, such as `template-weekly-review`. Upgrade step: none.
- Developers can ask Dipper to limit the bytes BigQuery bills per query on a connection without clearing loaded tables. Upgrade step: use Dipper Connectors 11.0.0 or later to set a limit.
- Developers can connect BILL for selected vendors, load history by bill update
  day and optionally import a named worksheet from bill documents. Upgrade step: use a connector library that lists BILL.
- BILL shows its own logo in the list of connectors. Upgrade step: none.
- Chat now opens the brand context with what the company is and sells, instead of its story. Upgrade step: none.
- Use **Ask about this** on a chart and name the value in your question. Selecting a bar or line point no longer opens a question menu. Hover or use the arrow keys to inspect values. Upgrade step: none.
- Chat no longer shows shortcut buttons under answers. Ask in the same chat to set an alert, schedule a routine, keep a notebook or save a skill. Upgrade step: none.
- Chat now adjusts its height automatically. You can still move the popup, drag its left edge to change its width, or expand it to a full page. Upgrade step: none.
- A chat leaves more room above its first message. Upgrade step: none.
- A note can cite an action, such as a publish or something a person approved, as its evidence. Give `evidence` a link of kind `action` with a run's ID, a change's ID from `connection.changes` or an `operation` from `usage.audit`. Only people who may see that action see the link. Upgrade step: none, unless you parse `usage.audit` strictly. Then accept the `run` field, the work a decision was about.
- When your terminal can't find `dipper` after an install, the installer prints the exact line to
  run for your shell. Upgrade step: none.
- Pattern discovery is now repetition-first and wholly configurable at the workspace level via `settings.set` (`discovery.*`). Ad-hoc repeated work suggests a skill, regular cadences discovered from actual timestamps suggest a routine, and admins can optionally enable AI workflow clustering (`discovery.ai_clustering`) to group broader recurring workflows beyond exact fingerprints. Upgrade step: Run `stack.migrate` to add the `pattern_suggestion` table.
- Developers can name a source's connection, such as "East Warehouse" for a VeraCore system called
  `east`, in chat, with `source.connection.name.set`, or with **Rename connection…** in its menu in
  Settings. Its loads, runs and key then show that name. Upgrade step: none.
- Dipper now uses what your team wrote down. Ask why something changed, what happened or what was decided, and chat, routines and apps connected over MCP gather the published notes, with their evidence and corrections, events and business terms that bear on it. The new `context.assemble` command does the same from the CLI. It returns only what you can open, with each item's source, and says when something couldn't be read. It gives a short answer unless you ask for `size: full`, and leaves out the brand context unless you pass `brief: true`. In chat, View activity lists what Dipper read. In a shared chat, everyone sees the notes an answer used. Upgrade step: none.
- Developers now record history copied from another pipeline in chat or through the CLI. The History dialog still shows recorded days and lets you load, extend or trim history. Upgrade step: none.
- The Data page and `cube.list` now leave out a cube’s default date when its column is hidden from you. Upgrade step: none.
- Edits to several fields of a cube or view check what uses those fields faster. Upgrade step: none.
- In Data health, choose **Custom** under **How often** to draft a schedule change in chat. **Custom schedule** above the table replaces Manage schedules for changes across loads. Preset frequencies and on/off switches stay in the table. Upgrade step: none.
- In the alert form, **Custom** opens an editable chat draft instead of sending a message straight away. Upgrade step: none.
- Dashboard edits reach Review faster, especially when applying several changes at once. Upgrade step: none.
- Cube drafts and edits look up table names faster in dbt projects with many models configured in the same folder. Upgrade step: none.
- Dipper can build the public guide again. The custom component SDK page used inline code in two section headings, which stopped the build. Upgrade step: none.
- Draft queries now use the draft’s own sources to tell you how current the numbers are, including when you query a view you haven’t published yet. Upgrade step: none.
- People can now write private notes about the workspace, apps, metrics or sources, publish them, and read them back with their history: `note.create`, `note.revise`, `note.publish`, `note.get`, `note.list` and `note.history`. Only people with access to everything a note is about can read it. Before publishing, chat previews the exact version with your current access and says whether it replaces an earlier one. Contact details masked in the preview stay in the original. Notes need sign-in. Upgrade step: start the updated web server or run `stack.migrate`. If the workspace doesn't have stable IDs yet, initialize them once. With no uncommitted changes in the client repo, an admin can run `dipper login <address>` (without `--read-only`) in a terminal, then `dipper subject.initialize`. On the host, run `DIPPER_CLIENT_DIR=<client folder> pnpm dipper --as <admin-email> subject.initialize` from Dipper's `dipper/` folder instead.
- `event.export` refuses while `events.yaml` still holds the events, before an import or after an earlier export. It used to replace the file with an empty or old list. Upgrade step: none.
- Admins can import business events from `events.yaml` into the database with `event.import` (and export back with `event.export`), giving each event a permanent subject ID for notes, revision checks, and distinct reporter vs actor attribution. Upgrade step: run `stack.migrate` or restart the web server.
- Developers can turn on recipient names and billing detail labels separately for each Extensiv connection. Both are off by default. Upgrade step: use a Dipper Connectors version that lists these settings.
- Derived datasets can read the first large page of measures from Cube faster, including when all the rows fit on that page. Upgrade step: none.
- Having Dipper forget a preference clears that preference only from your own finished chat work. It used to also clear teammates' chat work that held the same words, such as `US`, and could cut off a change still under way. A preference with quotes in it is now cleared too. Upgrade step: none.
- An old **Remembered for you** line in chat shows what Dipper remembers now, so **Undo** there takes back the change you see. Upgrade step: none.
- Gumroad and Patreon show their own logos in the list of connectors. Upgrade step: none.
- Home's Conversations widget is easier to scan: rows have more room and a faint line between them, only unread titles are bold, and pointing at a row no longer shifts its text. The menu and resize handle of every widget now sit inside its card. Upgrade step: none.
- On a big screen, Home shows a faint outline around the space where you can place things.
  Upgrade step: none.
- The private note you place on Home is now called a **Home note**, so it isn’t confused with the notes your workspace publishes. What you wrote stays as it is. Upgrade step: none.
- On a big screen, Home scales up to fill more of the window: its widgets, shortcuts and text grow
  together, up to one and a half times their usual size. Upgrade step: none.
- On a big screen, the windows, folders and **Add** panel you open on Home scale up with it.
  Spreadsheets keep their usual size. Upgrade step: none.
- Dipper now records when a signed-in person starts a run themselves in the web app, such as **Run all** on a notebook or **Run now** on a routine, apart from runs the agent makes while answering them. Earlier runs stay as they were recorded. Upgrade step: none.
- Dipper no longer replaces a damaged permanent ID, such as one left by a Git merge conflict, which would have cut off its notes and activity. `subject.initialize` says what to repair, and one damaged file no longer closes links to everything else. Upgrade step: none.
- `workspace.validate` and `dipper validate` fail on a cube file that isn't valid YAML, such as one with Git conflict markers, and warn about damaged and repeated IDs and cube files Dipper can't read. Upgrade step: none.
- `cube.edit` warns when notes and other links to a metric, dimension or segment will stop opening, and never passes them to a different one. Use `model.rename` to rename one and keep them. Upgrade step: none.
- Inbox now sits to the right of Home in the top bar, and Home comes first in search and the keyboard shortcuts list. The shortcuts themselves are the same. Upgrade step: none.
- Developers can ask for separate daily Klaviyo form and segment reports and observed list sizes without loading profiles. Upgrade step: none. To opt in, use a Dipper Connectors version that lists `klaviyo_audience` and verify the shared key has forms read access.
- Developers can ask for every updated Klaviyo profile when connecting, including consent changes without orders. Conversion profiles remain the default. Upgrade step: use Dipper Connectors with `load_updated_profiles` and reconnect with the original choice to resume retained history.
- Cards on a DuckLake no longer fail after the nightly compaction until Cube restarts. Cube opens the lake again and runs the query once more. If that fails too, the card shows a short error, without DuckDB's stack trace. Upgrade step: none.
- Previews of large seed files now compare rows faster when columns are added, removed or reordered and the optional Rust library is installed. Upgrade step: none.
- Lineage opens faster in workspaces with lots of alerts and metrics. Upgrade step: none.
- Lineage spends less time matching fields to cubes in large models. Upgrade step: none.
- The lineage view opens faster on projects where many models read raw tables directly. Upgrade step: none.
- On Data health, text in the Loads table no longer runs over the next column. A source's name stays on one line with its History button or load count in most windows, each schedule's name sits below how often it runs, and a click anywhere on a group's own row opens it. A group where nothing has run says "Not run yet" instead of naming one audit.
  Upgrade step: none.
- On Data health, a source with several schedules, such as Klaviyo, now starts closed to one row that
  says how many are on, how they last ran and when the next one runs. Open it for a row per schedule.
  Upgrade step: none.
- Checking dashboards with city, county or state maps is faster when several maps use the same boundaries. Upgrade step: none.
- Models and lineage find which cubes read a dbt model faster in projects with large US city lookups, including installations without the native library. Upgrade step: none.
- Dipper now masks email addresses and phone numbers in the brand context it sends to connected apps for people without personal data access. The instructions from `dipper mcp --as` always hide these details. Chat and connected apps also guard against saving placeholders over contact details in the brand context and notes. Upgrade step: none.
- Added four built-in skills: `automate-a-workflow` (alerts, prompt/skill routines, and no-AI task routines), `build-a-function` (saved Python functions and API connections/write-backs), `debug-a-load` (diagnosing failed, queued, or stale loads and custom pipes), and `create-a-skill` (personal, workspace, and automatic scoped skills). Upgrade step: none.
- Home has six more wallpapers: Mountains, Pine forest, Desert dunes, Seaside, Snowy hills and City skyline.
  Pick one in Home settings, or ask Dipper. Plain sky now shows its picture there too. Upgrade step: none.
- Chat can read saved numbers faster from queries with thousands of rows and just a few columns. Charts still have all the rows. Upgrade step: none.
- Pressing G followed by another key no longer navigates or opens a shortcut hint. Use the top bar or search (⌘K or Ctrl K) to get around. Press ? to see the remaining shortcuts. Upgrade step: none.
- **New app** on the Apps page now opens a page of its own, at `/new`. Describe what you want and Dipper builds it with you in chat, or start blank with a dashboard, spreadsheet, notebook, driver tree or custom app. Upgrade step: none.
- Developers can connect Northbeam journey reports in Google Cloud Storage from chat.
  Upgrade step: use a Dipper Connectors version that lists `northbeam_touchpoints`.
- Correct a published note without changing someone else’s words. Readers can follow the correction from the exact version you chose. Upgrade step: start the updated web server or run `stack.migrate`, and update the CLI before using corrections.
- Reopen chats without a long wait for a note preview and try again on the same card without approving it. For `conversation.get`, omit `note_preview` to keep checking all previews, pass `false` to defer checks, or supply the question set ID to check just that card. Upgrade step: none.
- Admins can irreversibly erase a note's text, effective days, evidence links and stored work copies from the CLI or a signed-in web session, leaving a content-free record. Upgrade step: run `stack.migrate` or restart the web server.
- Link evidence that supports or contradicts a note. The links stay with the version you publish, and readers see only links they can open. Upgrade step: start the updated web server or run `stack.migrate`, and update the CLI before publishing notes with evidence.
- **What Dipper knows** now draws headings, bullets and bold in notes, brand context and instructions, and lists a long note by its title. Upgrade step: none.
- Chat now keeps a note to one fact or reason, and offers brand context for who the company is. Upgrade step: none.
- Mark a published note as replaced by a newer one with `note.supersede`. Readers of the old note see which note replaced it, and Dipper relies on the newer one. Its author can, and so can editors, developers and admins who can read both. It can't be undone. Upgrade step: start the updated web server or run `stack.migrate`, and update the CLI, since an older one doesn't show the mark and can still publish over a replaced note.
- Authors and admins can withdraw a published note from current answers while keeping its permitted history. Upgrade step: run `stack.migrate` or restart the web server.
- Analyses are now called **notebooks**, in the app, chat, the guide and the docs. Your saved ones open, run and share as before. Their files and commands keep `analysis: true` and `analysis.run`. The guide page moved from `/docs/analyses` to `/docs/notebooks`, and the agent guide `build-an-analysis` is now `build-a-notebook`. Upgrade step: update bookmarks to the guide page, and any script that reads the agent guide by its old name.
- The guide has a page on notes: how to write, publish and find one, and who can read it. It also says how to turn shared chats off, how approvals work in them, and how to see who changed what. Chat answers from it. Upgrade step: none.
- Notes use the person and workspace from one access check. If the workspace changes while Dipper gathers context, it leaves the notes out until you try again. Upgrade step: none.
- The brand context now lives in Dipper's database, with every earlier version. `context.publish` still changes it, and admins read earlier versions with the new `context.history`. Updating copies `context.md` from the client repo once and leaves the file there. Dipper no longer reads it, so you can delete it. Upgrade step: none.
- Added private, opt-in personal preferences (`memory.list`, `memory.learn`, `memory.edit`, `memory.undo`, `memory.forget`, `memory.receipt`, `memory.block.remove`) with inline expandable receipts and do-not-learn category blocks. Upgrade step: run `stack.migrate`.
- Developers can connect Postscript Parquet exports from Google Cloud Storage when Dipper Connectors lists `postscript_prequel`. Upgrade step: none.
- Metric changes can show their before and after numbers sooner. Metric and cube previews keep both sides on the same dates even if a query crosses midnight. Upgrade step: none.
- You can ask Dipper to [protect a Google Sheets tab](docs/guide/google-sheets.md#protect-a-tab-from-being-cleared)
  by checking that one column has data before replacing the last good copy.
  Upgrade step: to use this option, update Dipper Connectors to a release that offers
  `required_column` for Google Sheets.
- Large queries and SQL datasets can load faster when a measure is grouped two ways, such as by month and region. Upgrade step: none.
- Large queries with repeated labels such as regions or categories can transfer those columns faster, especially with multilingual names. Upgrade step: none.
- Loading, extending, copying or trimming a load's history, checking a table's key, and saving a date in a custom app's table now refuse a day the calendar doesn't have, such as February 30. Before, some of these could start a run that was bound to fail, and a custom app's table kept the date. Upgrade step: none.
- Added the `rebuild-a-tool` built-in skill for editors and developers to recreate outside tools
  and interfaces in Dipper from screenshots, data gap analysis, pipelines/models, and custom apps.
  Upgrade step: none.
- Developers can ask Dipper to refresh incremental models after a history load so older rows reach reports. With a compatible connector release, the setting is off until you turn it on. Upgrade step: none.
- Developers can ask Dipper to refresh VeraCore warehouse balances and open backorders with orders during the day, one connection at a time. This needs a connector version that offers `refresh_stock_reports`. Existing connections keep their current schedule and reads. Upgrade step: none.
- Developers can connect RetailNext to load half-hour traffic counts and data quality
  for active stores. Upgrade step: use a Dipper Connectors release that lists RetailNext.
- The guide says how to hand a routine to the workspace, how to lend it a sign-in and take it back, and what an admin can set about suggestions for repeated work. Chat answers from it. Upgrade step: none.
- A routine can now combine a deterministic `task` (a saved function or command) with a `prompt` or `skill`: Dipper runs the task first and passes its output to the AI turn as data. Upgrade step: none.
- Routines with prompts, skills, or tasks now share the same `channel` setting (`inbox`, `email`, or `both`) as alerts, configurable via `routine.create`, `routine.update`, and the Routines page. Upgrade step: run `dipper stack.migrate` (or let the server apply the `routine.channel` column migration on startup).
- People can independently opt into private routine suggestions for saved notebooks refreshed on five consecutive local Monday mornings, with 90-day pattern retention and dismissal (`discovery.consent.get`, `discovery.consent.set`, `discovery.suggestions`, `discovery.dismiss`). Upgrade step: run `stack.migrate` or restart the web server.
- Saving a hub no longer reports a failure after the save because another hub has an unreadable app file. Upgrade step: none.
- Previewing changes to several load schedules is faster. Adding the first audit time now keeps comments inside an empty `audits` mapping in `client.yaml` and leaves the file valid. Upgrade step: none.
- Skills support subject and task scoping (`applies`, `activation`, `summary`), scoped publishing authority for app editors, Inbox requests to publish a skill (`inbox.request` with `skill.publish`), and task-time resolution with budget and conflict handling (`skill.resolve`). Upgrade step: none.
- The search bar (`⌘K`) now navigates to every page and sub-page you can open, including Data, Data health, Routines (and alerts), Data layers (Models, Staging, Raw tables, Lineage), and Settings sections. Upgrade step: none.
- Search conversations by name or filter for routines in **Recent**, just as in the chat sidebar. Each conversation now has its own “⋯” menu in Recent. Upgrade step: none.
- `pnpm dipper host setup` now takes a client that pins `nightly`. It keeps the build the client runs, and
  the nightly update moves it to stable once a release has everything in that build. Upgrade step: none.
- The action log now records who was invited to a shared chat, removed from it or left it, by email, team and the chat's ID, never its title or messages. Deleting a chat that was ever shared is recorded too. Removing someone, leaving and deleting no longer wait more than 2 seconds for the audit log. Inviting still needs it. Upgrade step: none, unless you parse `usage.audit` strictly. Then accept `metadata` with `grant` set to `chat`.
- Inviting several people into a chat, or another person later, now tells each of them in their Inbox. Before, they were added but only the first was told, and the invitation showed an error. Upgrade step: none.
- Removing someone from Dipper now ends their part in the shared chats others invited them to, so a new person given the same email address doesn't get them. If Dipper can't do that, the removal still goes ahead and the reply says so in `sharedChats`. Adding someone first clears what a removal by hand in Git left under their address, and adds nobody if it can't. One `access.edit` can no longer remove a person and add the same address again: use two. The CLI needs the web server running to add someone where people have chatted. Upgrade step: none.
- You can now invite coworkers into a chat with Dipper: up to 20 people, or a whole team at once. Everyone in it sees all of it, past and future, and Dipper answers each person with that person's own access. Anyone can leave, the owner can remove people, and Auto is off in a shared chat. An admin can turn shared chats off for the workspace under **Settings → AI and API keys**, or with `chat.sharing` in the CLI. In the CLI: `conversation.invite`, `conversation.people`, `conversation.person.remove`, `conversation.leave` and `person.list`. Upgrade step: none.
- Opening and editing a dashboard skips the files of shared components it doesn't use. Upgrade step: none.
- App checks and dynamic summaries now read a trend once when several cards use the same dataset and dates. Upgrade step: none.
- When loading missing days, Dipper Connectors skips tables that already have the entire
  period. Asking to reload still reads every table kept by day. Upgrade step: none.
- Connecting Slack to chat takes no typing in Slack: Settings → MCP servers opens Slack with the app already filled in, or gives you its manifest to copy. A Slack added this way reads public channels only, until an admin allows more. Upgrade step: none.
- Developers can choose columns and match one text value before loading a BigQuery or Snowflake replacement snapshot. Upgrade step: use a Dipper Connectors release that lists `columns` and `row_filter` in `source.list`.
- In a dbt draft, describe how a weighted count splits credit or give a local clock reading its time zone. Upgrade step: upgrade Dipper Connectors to 11.4.0 or later before using either declaration.
- A new page, **What Dipper knows**, shows the notes, instructions, events, words and brand context Dipper goes by, with search and ways to fix them. Developers and admins also get more filters, history, raw entries and recent changes. In a workspace from before notes existed, an admin turns them on there with one button. Upgrade step: none.
- Chat now offers to keep the reason as a note when you explain or decide something, once in a conversation at most, and saves it when you choose **Allow**. Upgrade step: none.
- Chat now reads the automatic instructions saved for a dashboard before it changes it. Upgrade step: none.
- Dipper now remembers how each person likes to work, privately, and shows a small line with **Undo** each time. It is on for everyone who hasn't turned it off, and each person can switch it off under **About you**. Upgrade step: none.
- An empty chat asks once whether to point out work you repeat, and then suggests a routine or skill for it. Upgrade step: none.
- Dipper compares drafts of cubes with long lists of columns or metrics faster and uses less memory. Upgrade step: none.
- Large spreadsheets with percentages, dates or long decimals open faster, including those imported from CSV. Upgrade step: none.
- Reviewing spreadsheet edits and refreshing warehouse tabs is faster on workbooks with long chains of formulas, including installations without the optional native library. Upgrade step: none.
- Refreshing a spreadsheet is faster when many formulas read the same warehouse cells. Upgrade step: none.
- Editing and reviewing spreadsheets with many named ranges is faster, especially when formulas use those names. Upgrade step: none.
- Large spreadsheets open faster when their cells span several tabs or include text like “Profit & Loss”. Upgrade step: none.
- An admin or developer can hand a recurring routine to the workspace from its chat page, so it goes on when they leave. They choose what it may see and do, and can lend it their Slack, Notion or other sign-in for reading. Anyone who looks after it can answer what it asks or make it theirs. Upgrade step: none.

## 0.14.0

- Breaking: `command.describe` now lists a component's fields with their types, choices and required settings in one lookup. Component and field lookups no longer repeat the full `app.edit` description. Upgrade step: scripts that read `component.fields` as a list of strings should read each entry's `name` instead.
- Breaking: `draft.preview` shows the published and drafted files for `cube.edit` and `cube.view.edit`. Cube edits also show before and after numbers for affected metrics and segments, and explain missing comparisons in `noNumbers`. Upgrade step: scripts reading `numbers` should check `change` and `segment`, and handle a null `before` or `after` rather than treating a missing value as zero.
- Breaking: The label on numbers worked out beyond your team's metrics now reads **Custom calculation**
  instead of Not governed. On a card it shows only while you hover, and opens to one sentence on how
  the numbers were worked out, which Dipper writes when it builds the card (`how` on a dataset and on
  `answer.chart`). A card whose dataset has no sentence yet uses the first one of its function's own
  description. `label` in function and script results, and the end of a CSV's file name, use the new
  words. Upgrade step: in a custom app, change code that compares `label` with "Not governed".
- Breaking: `mart.rows` returns a table's first rows only. Its `columns`, `where`, `order`, `group_by` and `count` options are gone. Upgrade step: a script that used them should send the SQL to `warehouse.query` instead.
- Breaking: A custom app's Python runs as an ordinary function, so `dipper.python.run` is now `dipper.function(name, params)` and the command `app.python.run` is now `app.custom.function`. It gets 60 seconds instead of 30, and repeated runs with the same inputs can reuse the day's result. Upgrade step: in a custom app with Python, change `def run(input)` to name its inputs, read the answer from `values` and `tables`, and call `dipper.function`.
- Developers can keep history they copied from another pipeline. In a load's **History**, or in chat,
  Dipper checks the copied tables and shows the days with no rows. Once a developer confirms, it
  records the days as loaded, so the load goes on from there. The commands are
  `load.history.adopt.preview`, `load.history.adopt.apply` and `load.history.adopt.status`.
  Upgrade step: to use it, upgrade Dipper Connectors to a release with the `source_history_adopt` job.
- A dashboard draft now previews the open cube drafts you can query, so you can check a chart
  against a new metric before publishing either change. The heading and `app.check` list the drafts in
  use and explain any omissions. Publish any cube changes the dashboard needs first. Upgrade step: none.
- In Auto, Dipper changes your Home layout or sets the team's starting Home without a second question
  when you clearly asked for it. Start over still asks, because it can't be undone. Upgrade step: none.
- Auto counts a request worded as a question, such as "are we able to set my homepage as the new user
  default", as asking for the change. Upgrade step: none.
- Cards, the pinned filters and the chat stand out from the page: cards and the chat have a clear outline, the page is a
  little darker, and card titles are bolder. Upgrade step: none.
- Hovering a scatter plot in a window on Home shows the point under the pointer, not one up and to its left. Upgrade step: none.
- Ask Dipper now shows a searchable conversation sidebar when the chat popup is dragged wide (680px or wider, up to 960px) or expanded to a full page, grouped by day with a Routines filter and a collapse toggle in the header. **New chat** stays in the header across every size, and the header keeps its card background so widening or collapsing doesn't flash. Upgrade step: none.
- When Dipper builds a connector, it can look at how Airbyte and dlt read the same tool, for details the tool's own documentation leaves out. Upgrade step: none.
- `app.check` now flags table headings that a saved column width is likely to cut off and suggests how to make them fit. Upgrade step: none.
- Click a picture in a table to see it larger in a popup, and click it again or anywhere outside to
  close it. The column's `href` can name a column that holds a larger version, so the popup is sharp
  while the table stays quick to load. Upgrade step: none.
- The bird on Home now takes one cell of the grid instead of at least four, so its box fits it and leaves
  room for other things. It can't be resized. Homes that have the bird keep it where it stood. Upgrade step: none.
- `pnpm dipper host restore <client> <folder>` gets a client that `host setup` made back from its nightly off-machine copy, on the same machine or a new one: its repo, lake, databases, chats and saved keys. Nothing is deleted, since what was there moves aside. `host setup` now ends by naming only the steps that client still needs. Upgrade step: none.
- Square and PayPal POS (formerly Zettle) are ready-made connectors, with their logos in **Add key**
  and Data health. They need the Dipper Connectors release that adds them. Upgrade step: none.
- **Add key** in Settings says which connectors are ready-made and shows each tool's logo, as Data
  health does. Developers can choose **Add a custom connector** there, which opens the chat to build
  one. Upgrade step: none.
- Restarting a client, and its nightly update, now also wait for a history load that is between two of its runs or still being canceled. Before, the update could begin in such a moment and then stop when the next run started. Upgrade step: none.
- The stack uses less memory when you edit models and custom apps. Cube and the web server release cached lake results and compiled apps after ten idle minutes. Postgres keeps 32 MiB of shared buffers. Upgrade step: none.
- Previewing and starting history loads fetch less data from Dagster. Dipper checks fewer runs when you open the list of loads again. Upgrade step: none.
- Dipper restarts the affected Dagster code server automatically when a settings change needs it. The new servers use less memory between loads. A save can take a few seconds longer. Upgrade step: update Dipper before switching to a Connectors release that advertises [code server restarts](docs/dagster-conventions.md#reloading-code-locations).
- Name the sections a scatter plot's reference lines make, such as the four corners of a 2x2. Each name shows how many points it holds and can tint its section. Any number of lines works, and a scatter plot's lines and section names are now in its Edit menu. Upgrade step: none.
- A scatter plot can name its points by any fields you choose, such as the product, while it colors
  them by another, such as the category. Ask Dipper to set the tooltip's title. Upgrade step: none.
- `host setup` and `host restore` now fetch the Dipper release the client's repo pins, so a client that pins another release than the newest one starts. Upgrade step: none.
- `pnpm dipper host setup`, and the restarts and nightly updates of clients it sets up from now on, run at low
  priority, so installing one client no longer slows the others on the machine until their health checks
  fail. Upgrade step: none.
- Restarting or updating a client takes Dipper offline for less time. The image that code runs in is now built and copied before anything stops. On one server that took about 3 minutes of the time offline. Upgrade step: none.

## 0.13.0

- Breaking: New chats now suggest up to three tasks for the current page. The `view.set` command and its mode and accent events have been removed. Upgrade step: Choose light, dark or system mode and an accent color in Settings under Appearance. Existing browser preferences are preserved.
- Breaking: The command that makes one request through a connection is now `connection.request`, not `connection.read`. Upgrade step: change any script that runs `connection.read`.
- Breaking: On Home, choose metrics under Add. Dates now takes any date filter an app does, such as
  month to date, last quarter, a fixed range, all dates or a comparison with last year, and keeps
  your metrics in place. `home.set` takes that filter as `range`, where null is all dates, and
  `home.metric.list` returns it, with `period` in the form datasets use. Upgrade step: in scripts
  that send `home.set` a `range`, send a date filter such as
  `{"operator":"in_last","count":4,"unit":"week","completed":true,"compare":"previous_period"}`.
  Saved weeks and months convert on their own. One that also counted the current week or month so
  far becomes the last weeks or months through yesterday.
- Breaking: Numbers a Python function or a script works out are now labeled **Not governed** instead of Analysis, so that an analysis means one thing: the page you keep work in. The label has the same meaning as before. `dataset.run` and `app.check` return it as `ungoverned`, and `function.run`, `code.run` and custom apps' `dipper.python.run` say `label: "Not governed"`. Upgrade step: a custom app whose code compares that label with "Analysis" needs the new text.
- Breaking: The commands that list and disconnect apps signed in to Dipper, such as Claude, are now `connected_app.list` and `connected_app.revoke`. `connection.list` lists the outside APIs functions can read. Upgrade step: change any script that runs `connection.list` or `connection.revoke`.
- Breaking: Document apps are gone, with their reading and presentation modes, `app.create`'s
  `document` option, and the `document.*` edits. A chart copied with `component.copy` no longer
  takes `block` or `position`. Upgrade step: Before upgrading, recreate any document you need as a
  dashboard with notes, then delete its folder from `apps/` in the client repo.
- Breaking: Dashboards now use Draft, Review and Publish throughout. Sketch mode, placeholder cards, promotion and sketch callouts are gone. Upgrade step: Before upgrading, save any notes you need, replace or remove placeholder cards, and publish the completed drafts. Remove any remaining `sketch` and `callouts` fields from app files. Stop sending `sketch`, `placeholder` or `callout.*` in app commands.
- Breaking: `run.take_over` is gone. When someone loses access after they allow a request, an admin stops it or gives them their access back so they can try it again. Upgrade step: stop using `run.take_over` in scripts, and send a new request to whoever should allow the work.
- Breaking: An admin or a developer can give someone access to the warehouse without making them a developer. The built-in `lake` scope, which did nothing, is now `warehouse`. An editor who holds it can run SQL on any table in chat, look through models, staging, raw tables and lineage on the Data page, and make, publish and share analyses. They can draft a metric, which a developer publishes from the Metrics page. They can't change sources, models, cubes or published metrics. The scope shows every table Dipper can read, customer details and numbers that metrics hide included, and Dipper says so before giving it. Upgrade step: if `access.yaml` or a cube's access policy names `lake`, take it out before you upgrade. Rename any group or scope of your own called `warehouse`.
- AI providers' keys are now kept in the same encrypted keychain as the keys for outside APIs and MCP servers. Dipper copies the saved ones as it starts, so nobody enters a key again. Upgrade step: none.
- The guide has a page on analyses: how to start one, run it, share it and make a step a metric or a function. It also says how a saved function changes something in another tool. Chat answers from both. Upgrade step: none.
- Developers, and editors with the `warehouse` scope, can keep a chat answer as an analysis. Under an answer, choose Keep as an analysis, and Dipper rebuilds it as text and steps you can open and rerun. Or start an empty one with New app on the Apps page. A step can use metrics, SQL on any warehouse table, SQL on the steps above it, or Python. Steps run only when you run them. You can change a step's code, add and remove steps, and switch between a table and a chart on the page, or ask Dipper to. Publish one to share it: others see the rows your last run returned, without the code, and only the columns you pick under Others see. When a step is worth relying on, Make a metric or Save as a function asks Dipper to draft it from the step. Upgrade step: none.
- Ask Dipper in chat to set up an API key for another tool. It looks up how the tool's API works and
  shows a secure form with everything but the key filled in. Once you save the key, Dipper tries it
  with one read and carries on by itself, as it now does after a source's key too. Upgrade step: none.
- A key for functions can carry other headers its API wants on every request, such as a version.
  Upgrade step: none.
- Requests to outside APIs and MCP servers now say they come from Dipper. Tools such as Squarespace
  refused them with a 403, even with a valid key. Upgrade step: none.
- A copy on the Apps page now shows its icon, color and description while it is still a draft. Upgrade step: none.
- Approval cards show only the question, a short summary and the buttons. Everything technical is under Details, which starts closed, and loads and schedules go by their titles instead of their technical names. Upgrade step: none.
- Approvals are easier to read, in chat, Inbox, custom apps and when you publish a draft. Each says in plain words what it changes, and keeps the exact command under Details. A long one in chat or Inbox also gets a short summary by AI, which the buttons never wait for. Upgrade step: none.
- Apps now sorts by name A–Z, last updated or created (newest first). Folders stay alphabetical, and Recently opened always lists the last app opened first. Links with retired sort options fall back to A–Z. Upgrade step: none.
- Chat now offers next steps such as “Alert me” only when the latest reply showed a chart, table or number. Upgrade step: none.
- Chat plans show each step's latest result even when an earlier check showed the run was waiting or had failed. Upgrade step: none.
- The web server now checks that a custom app compiles before publishing it. If the code fails to compile, the draft stays open and the published app stays unchanged. Upgrade step: none.
- Dipper catches repeated columns in a cube key or join even when their capitalization differs. Join previews now say when Cube needs to count a composite key. Upgrade step: none.
- You can now add, update or remove datasets in a custom app that already has a dataset. Upgrade step: none.
- Custom app starter code now compiles when you choose a JavaScript, JSX, or plain TypeScript entry file. Upgrade step: none.
- If publishing a custom app finishes but leaves its draft behind, Dipper clears the draft when an editor reopens it. Later edits are kept. Upgrade step: none.
- On Linux, `pnpm client:restart` now gives Dagster the group that owns Docker's socket, so it can
  start jobs. Before, every load, build and lake job failed as it started unless the host had set
  `DOCKER_SOCKET_GID` in `connectors.env`. A value set there still wins. Upgrade step: update the
  checkout you run `pnpm client:restart` from, then restart each client on a Linux host.
- A dbt model, seed or snapshot draft made from Claude or ChatGPT is saved even when the check of its rules takes over a minute. Before, the call timed out and the draft was lost. Upgrade step: none.
- Deleting an analysis now also deletes the rows its steps returned. Before, they stayed in Dipper's database, and a new analysis with the same name and steps showed them and could publish them without a run. Upgrade step: none. Rows left by an analysis you deleted earlier stay until you delete another analysis or custom app of the same name.
- Removing a join now checks the queries in an app draft after all its edits, including restored versions and queries grouped only by time. A removed dataset or a filter value that looks like a column name no longer blocks the change. Upgrade step: none.
- Drafting a dbt model whose rows are told apart by several columns, such as an order and its line,
  no longer fails with "Unresolved alias". When Dipper itself breaks during a chat step, the agent
  now knows which step it was and that your request wasn't refused. Upgrade step: none.
- Driver trees count a gap between a rate and its underlying totals only once. When the figures disagree too much or a rate divides by zero, the tree keeps each driver's own change and leaves its contribution blank. Upgrade step: none.
- Driver tree splits leave missing averages and empty values blank instead of showing a change to or from zero. A missing group still counts as zero for sums and counts. Upgrade step: none.
- Requests started while the page loads now stop when canceled or when they time out. A timeout partway through a reply is reported as a timeout. Upgrade step: none.
- When you change a filter in a chat app, Dipper asks the host to cancel dataset reads for the old filter and ignores late results. Upgrade step: none.
- Choose Edit details… in an app’s ⋯ menu to change its name, description, icon, and color in one save. Upgrade step: none.
- Chat loses its connection to the AI model less often on servers with an unreliable IPv6 route: the
  web server now tries IPv4 first, and still uses IPv6 when IPv4 can't connect. Upgrade step: none.
- A saved function can now change something in another tool, such as pausing ads that earn less than twice what they cost. It works from chat, or on a schedule as a routine without AI. Dipper shows every change first, makes none past the run's limit, sends each one once, and records what the tool answered. It needs a connection saved for making changes, with a key of its own. Developers and admins may use one, and an admin can name others with `dipper connection.share`. Upgrade step: none.
- Routines without AI that read an outside API now work on their schedule. Before, they worked only when someone ran them by hand. Upgrade step: none.
- An alert that is already due during quiet hours shows when those hours end as its next check. Upgrade step: none.
- `pnpm dipper host setup <client> --copy-to <file>` ends each nightly backup with one encrypted copy off
  the machine: chats, accounts, the client's repo, the lake and its catalog, Dagster's database and the
  passwords ([how](docs/new-client.md#keep-copies-off-the-machine)). Upgrade step: none.
- `pnpm dipper host doctor <client>` checks that everything a client runs on this machine works: its
  containers, web app, Dagster, disk space, and any job whose last run failed. It also says what a
  new client still needs: an AI key, sign-in, an address that reaches it, code runs, or a nightly
  backup. It starts a harmless
  job, since containers can all be healthy while no job can start. `pnpm client:restart` now ends
  with the same test job, and exits with 1 when jobs can't run
  ([check a stack](docs/new-client.md#check-that-a-stack-works)). Upgrade step: none.
- `pnpm dipper host setup <client>` takes a Linux machine from nothing to a client's running Dipper on
  DuckLake: its own account, repo, passwords, connector images, services, private ports, HTTPS address,
  a separate Docker for code runs, and a nightly backup on the machine. It ends with `host doctor`.
  Running it again with only the client's name carries on after a failure, or starts the versions the
  client's repo now pins ([how](docs/new-client.md#set-up-a-client-on-a-linux-machine)). Upgrade step: none.
- `pnpm dipper host update <client>` moves a client to the latest stable releases of Dipper and Dipper
  Connectors, waits for running loads, and puts the old versions back when the new ones don't come up. A
  release that needs steps waits until you name it with `--reviewed`. A client made by `host setup`
  runs it each night ([how](docs/new-client.md#update-a-client)). Upgrade step: none.
- Pick how technical Dipper talks to you in chat, from no jargon at all to full data engineering language, with a slider in Settings → Profile. Until you pick, developers get the technical end and everyone else gets everyday words. Upgrade step: none.
- A cube can be joined to a cube that has only dimensions, and that cube can be given its first metric. Before, both were refused because of its empty metric list. Upgrade step: none.
- Resizing a card with the arrow keys keeps any changes another editor made to its other edge. Upgrade step: none.
- Commands that leave the library closed no longer load its database or trigger its SQLite warning on earlier Node 24 releases. Upgrade step: none.
- Dipper's Cube and Postgres are checked every 30 seconds once they run, not every 2. On a machine
  with several stacks the old checks used over a core. `pnpm stack` now needs Docker Engine 25 or
  newer, as Dipper Connectors already does. Upgrade step: none.
- Developers and admins can ask Dipper what an outside tool holds, such as "what do our email lists look like?". Dipper asks the tool through a saved connection and shows what came back. It only reads, and nothing is saved. Upgrade step: none.
- Settings → AI and API keys now has one list of the keys to your tools, and one **Add key** button that asks what the key is for: loading data, reading, or making changes. Each key says what it does, and never does more than that. Upgrade step: none.
- A saved function can read from another tool's API, such as today's spend from an ad platform, with a key it never sees. A developer or an admin adds a key for reading in Settings → AI and API keys, with the tool's address and a read-only key. Dipper adds the key to each request, sends it only to that address, and refuses any request meant to change something. Upgrade step: none.
- A connector you build keeps dates and words such as `no` as you wrote them. They could reach the
  tool in another format, and the tool could refuse them. Upgrade step: none. A published connector
  gets the fix with the next Dipper Connectors, or when you publish it again.
- A connector you build for your own tool now loads by day, as the built-in ones do. You can load its past days, load a day again and see its freshness. If a column changes type, the load stops and names the column, instead of loading it empty. Publishing a new version takes effect at once. Upgrade step: if you have files under `pipes/`, take the Dipper Connectors release that adds this with this one, and give each resource with `incremental` a `primary_key`, take `append` out, and change each Python function to `(http, since, until)`.
- A connector you build for your own tool now only reads, so its key can't change anything there. Its draft lists each path where a POST only reads, such as a sign-in for a token, and Dipper Connectors refuses the rest. Upgrade step: with the Dipper Connectors release that adds this, list those paths in `reads` in each file under `pipes/` that sends a POST.
- Chat plans use the same run status for every step that tracks that run. Upgrade step: none.
- When a query groups dates in several ways, its time columns now follow the order you requested, even if Cube lists them differently. Upgrade step: none.
- Dipper refuses Cube pre-aggregations, in a cube's draft and in `dipper validate`. Publishing one made
  every question it covered fail. For a slow question, build a summary table in dbt and add a cube on
  it. Upgrade step: none.
- `pnpm client:restart` installs the browser each release draws screenshots and PDFs with, so they keep
  working after an update. `pnpm dipper host doctor` checks that it starts. Upgrade step: none.
- Dipper now compresses query results that reach 16 KiB because of multibyte text, such as Japanese place names. Upgrade step: none.
- Restoring a custom app keeps the latest table columns, sharing and lock settings even if they changed while Dipper read the old version. An unreadable table definition stops the restore and leaves the draft unchanged. Upgrade step: none.
- A routine without AI can take an action, such as starting a load or publishing an app, as soon as you set it up. Confirming the routine is the permission, so there is no separate step on the command line, and a one-time routine can act too. It does only the exact action you confirmed, with your access at the time, and its run says what it did. Claude and ChatGPT can't set one up. Upgrade step: none.
- `pnpm client:restart` copies the release's sandbox image to the Docker daemon the web service runs
  code on, when its `DOCKER_HOST` names one of its own. Before, code runs failed after an update until
  someone copied it. Upgrade step: none.
- Changing schedule times or adding a first schedule on Data health no longer holds the dialog open while Dagster reads every source again. The row shows the new timing while Dagster checks it, and goes back with the reason if Dagster refuses. Skipping, pausing and undoing still wait, since the start they hold back can run until Dagster has the change. Upgrade step: none.
- Once Dipper saves a change to a source or a schedule, it finishes checking it with Dagster, or puts it back, even if you close the page or stop the chat. Upgrade step: none.
- Alerts and routines show the correct next run when clocks change. They skip times that never occur and run at both occurrences of a repeated time. Upgrade step: none.
- The chart alert form now offers threshold checks and hourly, daily or weekly schedules. Choose Ask Dipper in the form to describe a custom condition or schedule in chat. Upgrade step: none.
- Skills launched from Search or Home now ask for missing required details in chat. You can answer in your own words and include any extra context in the same reply. Upgrade step: none.
- Moving a load’s history start earlier on Data health no longer holds the dialog open while Dagster reads every source again. The new date shows at once and Dagster checks it in the background, even after you leave the page. If Dagster refuses it, Dipper puts the old date back and says why. Upgrade step: none.
- An admin's Inbox notice about stuck work has a **Stop it** button, and one about a change that was cut off asks whether it ran. Before, both named commands to type in a terminal. An admin no longer needs the developer role to stop this work. Upgrade step: none.
- `pnpm dipper host setup <client> --url <address> --tunnel <file>` serves a client through Cloudflare Tunnel with
  no other proxy in between. `DIPPER_CLIENT_IP_HEADER` names the header Dipper reads a visitor's address
  from, such as `cf-connecting-ip`. Unset, it still reads `X-Forwarded-For`
  ([how](docs/public-hosting.md#route-only-this-workspace)). Upgrade step: none.
- Reloading a spreadsheet keeps your current version and offers a retry if the draft disappears while the page is loading it. Upgrade step: none.

## 0.12.0

- Breaking: Chat handles reasoning automatically and no longer requests priority service. Upgrade step: Remove `speed` and `thinking` from `conversation.create` calls. Use `conversation.set` only for approvals. Stop reading speed and thinking choices from conversation replies. You can remove `DIPPER_ULTRAFAST`.
- Breaking: `skill.reference` is gone. It gave a setup plugin's standard dbt models and cubes, and Dipper has shipped no such plugin since `shopify-sales` was retired, so it answered `not_found` for every skill. `source.remove` still refuses to turn off a source that the Shopify sales models use. Upgrade step: remove `skill.reference` from scripts, and ask Dipper to build the tables you need.
- Breaking: Claude and ChatGPT no longer have `load.history.preview` on the analyst profile. It sizes a history load, which only the developer profile can start. Chat, the CLI and the developer profile keep it. Upgrade step: connect with the developer profile to size a history load over MCP.
- Breaking: edits and undo must keep at least one window enabled on a source audit with custom windows. An empty audit calendar can prevent all sources from loading. Upgrade step: update Dipper first, keeping the previous Connectors version running. In the client folder, set `version` to the candidate image tag and find the exact setting with `docker run --rm --network none -v "$PWD/client.yaml:/etc/analytics/client.yaml:ro" --entrypoint analytics-client-config "analytics-ingestion:$version" check /etc/analytics/client.yaml`. In Dipper, enable a window or restore regular timing on each affected audit, repeating the check until it passes. Then upgrade Connectors. `pnpm client:restart` checks the candidate version before replacing the running stack. It cannot protect a live `nightly` tag already replaced by a release build. When a location fails, `load.list` reports `failedLocations` alongside the available loads.
- Breaking: `source.add` and `source.schedule.add` no longer take `start`, which had no effect because no schedule has a start. The example settings for a BigQuery table are now ones it takes. Upgrade step: remove `start` from scripts, and give `historyStart` to say where history starts.
- Breaking: publishing a custom app that has saved checks now needs a run of them on the draft's exact version. Choose **Run checks** in Review, ask Dipper, or run `app.custom.test`, which replays `tests/*.interaction.json` and runs `tests/*.test.ts` in an isolated browser page. Review shows when they ran and what failed. A failed check blocks publishing. One that failed on live data or couldn't run asks you to accept it first (`acknowledge` in `app.publish`). Review also names saved checks a draft removed or edited. Upgrade step: scripts that publish a custom app with files under `tests/` run `app.custom.test` first, and test files import `test` and `expect` from `@dipper/app-test`.
- Breaking: the desktop replaces Home for everyone. Arrange shortcuts, folders and widgets in the app, through chat or from the CLI. Open apps and hubs in windows. An admin can save a starting layout for the team. A dashboard can use one KPI’s `homeBadge` label to show a count of work waiting. `app.recent` can include hubs with `hubs: true`, and `conversation.list` can include a short `preview` of an unread reply. Upgrade step: update the server and CLI together. Restart the server or run `stack.migrate` before standalone CLI use. The upgrade moves saved pins, numbers and dates into personal layouts and removes the old tables.
- Breaking: admins can turn AI chat off for the whole workspace and on again, with a switch in **Settings → AI and API keys** or the new `enabled` field of `ai.models.set`. While it is off, nobody can ask, and routines and app summaries pause. Conversations, models, keys and limits are kept. In `ai.settings.get`, `chat` is now `not_set_up` when nobody has chosen a model, and `off` means an admin turned chat off. Upgrade step: update scripts that read `chat: "off"` as not set up.
- Breaking: `app.create` with `document: true` starts a document with no blocks, where it used to add an empty text block named `b1`. When two people start typing in the same new document at once, both now keep their words, and clearing a document leaves no block either. Upgrade step: in scripts that write to `b1` after creating a document, use `document.block.add` instead of `document.block.update`. Documents you already have don't change.
- Breaking: Dipper’s standard library is now called Dipper Connectors. `stack.get` returns `connectors` instead of `pipelines`. Upgrade step: Update callers and follow [the connector rename checklist](docs/new-client.md#move-to-dipper-connectors) to move host settings to `connectors/connectors.env` and rename `DIPPER_PIPELINES_CONTRACT` and `DIPPER_PIPELINES_CHANGELOG` to `DIPPER_CONNECTORS_CONTRACT` and `DIPPER_CONNECTORS_CHANGELOG`. Keep the numbered `TOOLKIT_VERSION` pin. Rebuild nightly images from `connectors-nightly`.
- Breaking: `source.key.set`, `ai.key.set` and `mcp.secret.set` refuse secrets in command arguments. They prompt without displaying the secret and show its destination before saving. Upgrade step: pass the full input to scripts with `--input-file <path>` or `--input-file -`.
- Breaking: apps need a current approval to use their tokens. Removing someone through `access.edit` or reconciling access with `access.list` ends their sign-ins, tokens and connected apps. The result reports when it couldn't. Direct Better Auth routes for changing names, managing sessions and deleting consents are off. Upgrade step: use the person, session and connection commands instead. Reconnect apps with no stored approval.
- Breaking: a new or changed metric, segment, dimension or geography join is refused when it reads a column nobody has said is personal data or not. Before, a cube with SQL of its own, or on a warehouse with no dbt project, let these through unchecked. The new `cube.review` command records it on any existing cube: whether each column is personal data and, if you know them, its type, whether it is unique, and the cube column it points at. Ask Dipper, or run it from the CLI. Cube counts the columns in the preview, and the Data page shows the draft. With facts recorded, such a cube can match private ZIPs to US metros and take one-to-one joins without a second cube. A city or state marked personal can now be used for these matches. `cube.edit` still only warns. Published metrics, segments, dimensions and joins keep working. Upgrade step: before changing a metric, segment or dimension on a cube dbt doesn't describe, run `cube.review` for the columns it reads. The refusal names them.
- Breaking: a source's first schedule is now one of its settings. `source.set` adds it, and
  `source.schedule.add` is gone. Upgrade step: in scripts, send
  `{"source": …, "settings": {"schedule": {"refresh": "daily"}}}` to `source.set`. A routine that was
  allowed to add a schedule asks once more.
- Breaking: Removed `home.offer.list`, `home.offer.mark` and `home.news.list`. `home.steps.get` returns the steps and the news together. Marks people made on Home's tips are deleted. Upgrade step: if a script calls one of the removed commands, use `home.steps.get`.
- Breaking: Home no longer has metric shortcuts. **Add** lists each metric once, as a live number
  whose title opens the definition. The upgrade removes shortcuts people already placed, and any
  folder that held nothing else. `home.layout.edit` refuses new ones. Upgrade step: upgrade the
  server and CLI together. The database updates as the server starts or on `stack.migrate`.
- Breaking: the commands `lake.move.preview` and `lake.move.start` are gone, so a lake's move to a
  bucket, or back to disk, is one job for the host. Dipper Connectors' `lake-cutover` already copied
  and checked the files itself while the lake stayed live
  ([Switch Cube during a lake move](https://github.com/ask-dipper/dipper/blob/v0.18.0/dipper/docs/new-client.md#switch-cube-during-a-lake-move)).
  Upgrade step: update Dipper before the next Dipper Connectors release, whose `contract.json` no
  longer has the section older Dipper releases ask for. To move a lake, ask the host to run
  `lake-cutover`.
- Breaking: Inbox now delivers reports, alerts and approvals. Ask Dipper to request exact actions with `inbox.request`. Direct messages, shared conversations and message triggers are removed. Upgrade step: Finish or cancel pending requests and message-triggered runs, settle unknown outcomes and save any messages you need before upgrading. The upgrade deletes messages and sending permissions and pauses sender-based routines. Choose schedules before resuming those routines.
- Breaking: Chat now offers Manual and Auto. New conversations start in Auto when Jev is configured and Manual otherwise. Conversations saved in Approve all now use Manual. Upgrade step: Omit `approval` from `conversation.create` to use the default. Replace `approval: "all"` in scripts with `"manual"` or, where available, `"auto"`.
- Breaking: Removed the `models.overview` setting, which Dipper had stopped reading. Upgrade step: delete `overview` under `models` in `dipper.config.yaml` if your file has it.
- Breaking: Removed `pnpm support`, the Mac Chrome window that ran Dipper's chat on a developer's own ChatGPT plan. To work on a hosted Dipper from your own AI app, connect it with [`dipper mcp`](concept/external-mcp.md) or use the CLI. Upgrade step: if you installed it, close the PI tab, remove **Dipper Pi** from Chrome, and delete the native host registration and support folder it printed when it was installed.
- Breaking: one pair of commands now changes everything about when a load runs. `load.schedule.preview`
  and `load.schedule.apply` also take a `cadence`, an `at` time, or both, so those changes can go in a
  batch, show the next starts and warnings first, and be undone. `load.cadence.preview`,
  `load.cadence.set` and `load.time.set` are gone. Upgrade step: in scripts, send
  `{"changes": [{"load": …, "schedule": …, "cadence": …, "at": …}]}` to `load.schedule.preview`, then
  the same with its `version` to `load.schedule.apply`. A routine that was allowed to change a load's
  cadence or time asks once more.
- Breaking: saved Python functions replace the six `stats.*` commands. Nine ship with Dipper and work on any query, with no `customers` cube, hashed key or 30-customer minimum: `builtins.stats.trend`, `anomaly`, `test_difference`, `cluster`, `explain_difference`, `explain_change`, `explain_factors`, `predict_outcome` and `affinity`. They can return a row for each customer or product, not only summaries. Editors can write their own with `function.draft` and try the draft with `function.run`. A developer or an admin publishes it for everyone with `draft.publish`, and `function.remove` removes one. Functions can call each other, and scripts and custom apps call them with `dipper.function("builtins.stats.trend")`. `function.list` and `function.get` show how to call each and its source. Results are still labeled Analysis. `anomaly` no longer lists overlapping events, so ask for those beside it. Upgrade step: rebuild the code run image, which `pnpm client:restart` does. In scripts and skills, replace `stats.correlate` with `builtins.stats.explain_factors`, `stats.compare` with `test_difference`, `stats.drivers` with `explain_difference`, and the others with the function of the same name, all through `function.run`. In `conversation.get` and `conversation.wait`, `analysis` and `analyses` have the new result's shape. Cards of statistics in older conversations are no longer drawn; the answers' text stays.
- Ask chat to name or sort rows that already exist, such as "group our customers and name each
  group". The new `ai.ask` command adds the names as a real column you can chart by, marked as
  written by AI. It counts toward your AI limits. Upgrade step: none.
- A skill's file can list the columns of the table it closes with under `output`, and Dipper checks
  them. Upgrade step: if a skill already has an `output` field, run `dipper validate` and follow
  what it says, or rename the field.
- Alerts' runs are now kept with the rest of Dipper's own work, in one record with one log. What each
  alert sends, and when, stays the same, and so do its settings and 90 days of history. The log also
  says when a developer ran someone else's alert. Upgrade step: none.
- An alert can now start a routine: when revenue drops, Dipper can look into why by itself, or run a
  function without AI. Give `routine.create` or `routine.update` your alert's ID as `alert`, in place
  of a schedule. Upgrade step: none.
- A date filter set to **In the last** has an **Include today** box. It keeps today in the range when the filter also has a comparison, which used to stop at yesterday without saying so. Saved filters keep the dates they had. In an app's files and in commands, set `includeToday: true` beside `compare`. Each rule in the date filter's menu also has an icon. Upgrade step: none.
- **Full screen** on an app or hub window on Home keeps the numbers the window already loaded, along with its filters, instead of running every query again. Custom apps and spreadsheets still open afresh. Upgrade step: none.
- Apps can go in folders on the **Apps** page. Choose **Move to folder…** in an app's **…** menu, or ask Dipper, then click a folder to open or close it. Everyone has the same folders, and a folder has no permissions: people see only the apps in it that they can open, and no folder when that is none. A copy made with `app.copy` stays in the original's folder, so each month's business review joins the last. Rename a folder in one step from its own **…** menu, or with the new `app.folder.rename`. `app.set` takes `folder`, a name or null for none, and `app.list` and `app.get` return it. Upgrade step: none.
- Dipper now refuses more dbt macros in a drafted model or macro: those that write to the warehouse by themselves, such as `drop_relation`, however they are named or called. dbt runs them with the warehouse's write login, so a draft's check could have changed live tables. Upgrade step: none. A published model or macro that uses one still builds, but Dipper refuses a new draft of it until the call is gone.
- Dipper now uses the personal-data marks Dipper Connectors reviewed for its cleaned tables. `source.tables` gives each column's mark as `pii`, and the Data page's **Staging** layer shows **Personal data** on those columns. A snapshot of a cleaned table keeps the marks: `dbt.snapshot.draft` no longer needs `pii` for those columns, and refuses a draft that unmarks a personal column or leaves one out. You can still mark more columns, and drafting a published snapshot again keeps the ones you marked. With a Dipper Connectors version that publishes no marks, `source.tables` says nothing about personal data and a snapshot needs your decision as before. Upgrade step: none. To get the marks, move to the Dipper Connectors release that adds `pii` to `contract.json`. A snapshot already published keeps its YAML until you draft it again; an open snapshot draft that unmarks a personal column, or doesn't describe one, must be drafted again.
- **Settings → Stack** marks a newer Dipper Connectors release **Needs steps** when an upgrade asks for more than changing the version and restarting, even if nothing in it is breaking. `toolkit.get` and `stack.get` return this as `needsSteps` for each newer release. Upgrade step: none.
- Lineage shows how many rows the last load brought in for each table of a library source, such as "37 rows loaded". It showed no count for these before. For a raw table this is what that load wrote, not the table's size. Upgrade step: none.
- Dipper now names a cube's sources as Dipper Connectors does, such as `shopify_orders`, so `freshness.list` and lineage can say how fresh a cube's sources are. Its own examples said `shopify.orders`, which matches nothing Dipper Connectors publishes. Upgrade step: if `freshness.list` gives no time for a source with a name such as `shopify.orders`, and Dipper Connectors loads it, find that name in the cube's `sources` and change it to the name in `source.list`. For a source with named connections, use `veracore.<connection>`.
- Developers can confirm that a source has really emptied a table, when its load refuses to delete every row. The failed run in **Data health** and the chat offer it: Dipper counts the rows, asks with the source, table and row count, then Dipper Connectors checks the source again and deletes them only if it is still empty. Over MCP and the CLI, a developer with write access applies a valid preview directly, as with the history trim. The commands are `source.table.empty.preview`, `source.table.empty.apply` and `source.table.empty.status`. Upgrade step: upgrade Dipper Connectors first, to the release with the `source_table_empty` job, then Dipper. With an older one, the failed run offers nothing, and the commands say the job is missing.
- `dipper host lake-reader --client <client> bucket <s3 prefix> <reader settings file>` or `disk <volume>` points Cube at a DuckLake's new root during a lake move, replacing `.env` edits by hand. Going back to disk, it first checks that the catalog points at disk and that the volume holds every file the catalog lists, readable, at its recorded size and with a Parquet start and end. If not, it leaves Cube and `.env` alone. It is safe to run again ([Switch Cube during a lake move](https://github.com/ask-dipper/dipper/blob/v0.18.0/dipper/docs/new-client.md#switch-cube-during-a-lake-move)). Upgrade step: before moving a lake, move the client to this release, then run this between `lake-cutover bucket` or `disk` and `lake-cutover finish`. `stack/lake-reader.sh` still takes the same arguments.
- Dipper's contract check accepts Dipper Connectors versions that list a source's own lookups under `source_jobs` in `contract.json`, as well as the releases that give `google_sheets_tabs` a key of its own. Listing a spreadsheet's tabs works with either. Upgrade step: before you move a client to Dipper Connectors with `source_jobs`, update the Dipper checkout that runs `pnpm client:restart`. The Dipper app it runs can be upgraded before or after.
- `source.list` says what each table of a source takes, such as a BigQuery table's `window_column` or a Google Sheets tab's `header_row`, in `tableTakes`. Upgrade step: none.
- Dipper reads the cadences each source allows from what Dipper Connectors publishes for that source, so a kind of schedule added there later isn't taken for a source that runs by hand. Upgrade step: none.
- Dipper refuses a pipe named like a source's connection, such as `veracore_3pl`, when its draft is saved. Before, the draft's check refused it, after someone had entered its key. Upgrade step: none.
- When the chat agent does several things in one script, the chat now shows what it shows after a single command, even if the script then fails: a new app opens, each custom app it drafted is previewed, each statistic has its card under **View activity** (the last 10, with a count of the rest), and Dipper follows the runs the script started and reports back when they end. Commands that only show the person something, such as a draft's preview, a page or a source's key form, are refused inside a chat script, so the agent runs them on their own. Over MCP, a script that drafts custom apps or components returns up to 4 pictures of them. In `conversation.get` and `conversation.wait`, a script's step can carry `customPreviews`, `analyses`, `analysesLeftOut` and `images`: the drafts it wrote, its statistics and how many were left out, and its pictures when there are several. Each picture says which app it shows. Upgrade step: none.
- A team can let Dipper start its refresh job in Dagster and keep the schedule and cancellations to itself. Dipper reads Dagster's own permission fields: where the connection doesn't allow a schedule change or a cancel, the Data health page and chat don't offer it, and the commands refuse it. A Dagster that allows everything works as before. Upgrade step: none for a stack that runs Dagster 1.13. If a gateway in front of Dagster limits what Dipper may do, have it report those permissions too ([Dagster conventions](docs/dagster-conventions.md#a-start-only-connection)).
- Select a bar or a dated line point and choose **Explain this**, **Break this down** or **Ask a question**. Each opens chat with a draft to edit and the value's series, dates, filters and comparison attached; nothing is sent. Upgrade step: none.
- Chart event markers are easier to notice. Inspecting a date close to an event names it under **Nearby** in the tooltip and darkens its marker, selecting a line point lists every event there with its link, and markers respond to a tap and to the keyboard. Upgrade step: none.
- A bar attached to a message in `conversation.send`, `conversation.get` and `conversation.wait` can carry the value it shows and its comparison, in `displayed`. A comparison that lines up by category has no `bucket`. Upgrade step: none.
- While there is no chat, the **Ask** button stays in the top bar and says why: chat isn't set up yet, or an admin turned it off. It leads an admin to the settings and names the admins for everyone else. Upgrade step: none.
- When you join two paragraphs in a document's Notebook, split them again, and Dipper can't save the join, the second one's words now show once instead of twice. They can still show twice in rarer cases, such as when other changes hadn't saved yet. Upgrade step: none.
- Words you type in a document's block that someone else removes are now saved as soon as the page hears it was removed, not at your next change. Upgrade step: none.
- The TypeSafe key form in **Settings → AI and API keys** links to the page where you make one. Upgrade step: none.
- Dipper answers faster, most of all for a client with large cube files such as US city and county lookups. It now reads the Cube model and the dbt project's files again only after they change, instead of on every request, so Home, dashboards, metric lists, the Data page and lineage open sooner and one server keeps up with more people. An edit to a file still shows at once, committed or not. Upgrade step: none.
- Dipper stays quicker when many people use it at once. The lists of apps and hubs load faster, and recording usage no longer makes pages wait for the database. Editing an app's draft usually takes about the same time however many changes it already holds, and connecting a dashboard filter while Cube is slow no longer holds up other people's changes. Upgrade step: none.
- Setup says what is missing before it starts, and starts faster after the first time. `pnpm install`, `pnpm demo` and `pnpm client:restart` list every missing tool and taken port at once, each with its fix, before they download or stop anything. The demo also warns when Docker is short of disk space for its images, and `pnpm client:restart` stops when under 2 GB is free. `pnpm install` finishes with a warning when it can't download DuckDB's extensions. `pnpm stack` and `pnpm demo` keep Acme's data for the rest of the day unless the demo's files changed, so they also keep changes you made in the local warehouse, which each start used to erase: run `pnpm acme --fresh` or `pnpm demo --reset` to load it again. The demo opens before the image for code runs is built. The `dipper` command, the web server and the first page all load sooner. Upgrade step: on a client's machine, install any tool `pnpm client:restart` lists.
- Large CSV downloads, spreadsheets, seed files and long query results are now faster on machines without Rust. `pnpm setup:native` downloads the library behind this, built for Linux with glibc and for macOS, instead of always building it, and installs it only after checking GitHub's signed proof that this repo's own workflow built it. `pnpm demo` and `pnpm client:restart` do this for you, and a restart tries again when an earlier one couldn't. Where there is no build or no network, Dipper builds the library if Rust is installed, or works as before without it. Upgrade step: none.
- Heavy work now takes turns, so one person's slow SQL, screenshots, downloads or scripts no longer freeze Dipper for everyone else or use up its memory. Each person gets a fair share, and SQL that only waited its turn isn't refused as too slow. A script's 60 seconds also stand still while something it runs waits its turn, for up to 60 seconds in all. A statistics question has 30 seconds to read its data and then 30 more to calculate. When too much is waiting, Dipper says it is busy and to try again in a moment. A second export or screenshot waits for the first, for several minutes if its page is slow, and a spreadsheet's warehouse tab keeps its last values when Dipper is too busy to refresh them. Upgrade step: none.
- One person's large comparisons no longer keep everyone else's charts and questions waiting. Queries to Cube now take turns by person, and the time a query waits doesn't count toward the two minutes Cube has to answer it. A query that has waited three minutes for its turn says Dipper is busy and to try again in a moment. When many people open the same pages at once, Dipper asks Cube once, not once each, which metrics their groups can see and how fresh the data is, and it stops asking once nobody waits for the answer. What each person can see stays the same. Upgrade step: none.
- Spreadsheets open and save faster. Dipper keeps a calculator ready for a few minutes after a spreadsheet is used, and opening one that hasn't changed no longer calculates it again. Two spreadsheets calculate at a time, one for each person, and the rest wait their turn, so many people opening large ones at once use far less memory. When the calculator can't start, Dipper says so instead of blaming the formulas. Upgrade step: none.
- A busy workspace can keep chat, sign-in and small requests quick while many people load dashboards. The new `DIPPER_READ_WORKERS` setting has the web server answer most reads on that many worker threads, from 0 to 8. It is off by default and needs sign-in. In tests with 50 people busy at once and 2 workers, small requests answered up to five times as fast, queries took up to about a third longer, and Dipper used 100 to 250 MB more memory. Upgrade step: none. To try it, set `DIPPER_READ_WORKERS=2` on a machine with four cores or more and restart Dipper.
- Install the CLI from your Dipper with `curl -fsS https://<your Dipper>/cli/install.sh | sh` (Node 24.11 or newer). Run `dipper login https://<your Dipper>`, check the code in your browser and approve it. The server enforces your role, groups and optional `--read-only` limit. Manage sign-ins with `dipper hosts`, `status` and `logout`. Scripts can use `DIPPER_HOST_URL` and a read-only `DIPPER_TOKEN`. Upgrade step: restart the web server for the sign-in tables. If a proxy restricts paths, allow `/connect/device` and `/cli/`.
- On the stack machine, `dipper --as <email>` uses the running web server when available, so routines, invitations and sign-in management work there too. Commands that need the server say so. Upgrade step: restart the web server so it records its address. Use `--local` for scripts that must stay in process.
- `dipper mcp` connects a local agent to a hosted Dipper with your CLI sign-in. The CLI now reaches every workspace command, including code runs, feedback and outside MCP tools. `mcp.call` requires `--confirm` for each **Ask first** call and refuses **Never allow**. Upgrade step: none.
- `--out <path>` saves files such as CSVs, pictures and PDFs. `--out -` sends the file to standard output. Dataset CSVs stream from the web server. Upgrade step: none.
- `dipper ask "<text>"` sends a message and waits for a reply. When Dipper asks for a decision, it prints the choices and the command for each. The `conversation.*` commands let you manage your chats, send messages, wait, answer, stop and rate replies. Upgrade step: none.
- `answer.export` saves a query's chart or table as CSV or PNG. `conversation.answer.export` saves one from a chat. PNG needs the running web server. Upgrade step: none.
- Only a routine’s owner can grant standing permission with `routine.grant.add`, as with **Always allow** in chat. `routine.create` refuses a one-off for a conversation it cannot check. Upgrade step: use the running web server for one-offs that name a conversation.
- `whoami` shows your identity, access and connection permissions. `person.name.set` changes your name. Find and end sign-ins and connected apps in **Settings → Apps and devices**, or with `session.list`, `session.revoke`, `connection.list` and `connection.revoke`. Admins can manage everyone's. Upgrade step: none.
- `settings.list` and `settings.get` show workspace settings in `dipper.config.yaml` and `client.yaml` and who can change them. `settings.set` checks the file and commits as you. `theme.palette.set` sets chart colors. Upgrade step: none.
- `source.set` and `source.table.set` change settings of a source or table already in use. Settings that select different data can change only while nothing is loaded. Upgrade step: none.
- `dbt.project.get` and `dbt.project.edit` cover macros, tests, `dbt_project.yml` and `packages.yml` in a checked, reviewable draft. Refusals explain which edits Dipper supports. Upgrade step: none.
- Run an alert now with `alert.run`, which keeps the run and emails the owner when the condition is met. Create, update or preview alerts with presets instead of SQL, and set hourly, daily or weekly schedules without cron. Upgrade step: none.
- Developers and admins can inspect scheduled work with `schedule.status`, start a pass with `schedule.run`, and see which features are configured with `stack.config`, without seeing secret values. Old alert and routine runs expire even on stacks without AI. `load.history.trim.apply` explains what starts the next reporting build. Upgrade step: restart the web server or run `stack.migrate` to update Dipper’s database tables before using the CLI.
- `usage.totals` shows developers and admins daily usage by command, surface and app without names. Automatic work uses the `schedule` surface instead of a person's CLI call. Upgrade step: none. Earlier records keep their original label.
- `app.check` shows KPI changes and whether they are good or bad. With `detail`, inspect driver contributions and waterfalls, reference lines, trendlines, table highlights and datasets behind live document metrics. Expand and split driver nodes without editing the app. Upgrade step: none.
- `dataset.run`, `export.dataset`, `app.check`, `export.app` and `view.screenshot` accept a `hub` to apply the same filters as the hub page. Upgrade step: none.
- `load.history.preview` estimates days and runs and shows the suggested date range. `home.metric.run` reports a tile's change, `lineage.get` marks what a stale or failed source affects and `home.offer.list` reports what Home shows on the server. Upgrade step: none.
- `discover` finds hubs, skills and apps by component title, accepts close spellings and lists metric dates. Upgrade step: scripts that read `match` should handle `close`.
- Copy a chart or insert a live metric with `app.edit` operations `component.copy` and `document.metric.insert`. Import a CSV as a spreadsheet tab with `app.workbook.edit` and `importCsv`. `dbt.seed.draft` accepts CSVs up to 2,000,000 bytes from the CLI and web API. AI input stays limited to 20,000 characters. Upgrade step: none.
- `app.custom.check` reports whether it compiled the code. `app.remove` refuses to delete a custom app without access to its stored rows and reports any rows it couldn't clear. Upgrade step: connect the stack database when deleting custom apps from the CLI.
- Developers can run the workspace checks with `workspace.validate`. On the host machine, `dipper host` lists and runs operator scripts, including `dipper host backup` for a private copy of the database and data folder with restore instructions. Upgrade step: none.
- Claude, ChatGPT and other MCP hosts now read your brand's context before Dipper's list of commands, so a host that cuts long instructions short, such as Claude Code, still gets it. A long command list names only its groups. Upgrade step: none.
- `dipper mcp` checks a person's access again on every call: someone who becomes a developer while connected is still asked before a change, and someone removed from `access.yaml` can no longer load a skill's steps. Upgrade step: none.
- Error messages beside a form or list now share one size and color across the app. Upgrade step: none.
- A line, bar or area chart can draw a forecast with its shaded range, or mark dates such as
  stockouts, from any dataset in the app. Ask Dipper in the chat, for example "add the forecast to
  this chart". Each one says whether it is governed or worked out by Python. Upgrade step: none.
- A change you allow in chat is now kept with the rest of Dipper's work: who said yes, to what, and
  how it went. When Dipper restarts partway, it goes on by itself and the chat hears how it ended. A
  change that was cut off is never repeated, and shows in `run.needing`. Upgrade step: none.
- `cube.join.preview` reads the open drafts of both cubes, so you can check a join on a cube nobody has published. Its result lists them in `drafts`. `cube.view.draft` and a view's preview do the same for the view's cubes. Adding a join and publishing still read only what is published. Upgrade step: none.
- Closed ways a drafted dbt model could change or drop live tables while it was being checked. Text a draft gives a macro can no longer hold a semicolon, which could start a second SQL statement, and YAML a draft adds beside a model, a snapshot or a seed can no longer hold Jinja, which could run SQL. Jinja already in a file can stay. On Dipper Connectors after 9.0.0, a check also follows every macro a draft calls, those from added dbt packages included, and refuses one that could write before anything runs. Upgrade step: none for Dipper. To get the macro check, pin a Dipper Connectors release after 9.0.0.
- Text sizes, corners and shadows are the same everywhere: each comes from one short set of tokens. Draft cards in chat have their rounded corners back, and several lines, chips and hover colors that weren't showing now do. Every control and text box shows keyboard focus with the same ring, and checkboxes take Dipper's ink. Custom apps and components can use the same type sizes, such as `text-label` or `var(--theme-size-label)`. Upgrade step: none.
- A Python function that already ran on the same rows with the same arguments answers at once,
  without starting another sandbox run. Upgrade step: none.
- When you allow a change in chat, such as publishing a new metric, the chat shows your choice and
  that Dipper is working on it at once, where the question used to sit greyed out until the change
  was made. Publishing after a preview is faster too, since Cube no longer compiles the model a
  second time. Upgrade step: none.
- Pages show their data sooner. Dipper asks for a page's data and code as soon as its address opens,
  instead of one after the other. On an everyday connection, the first visit after an upgrade is 0.1
  to 0.3 seconds faster and a reload about 0.05 seconds faster. Upgrade step: none.
- The Data page and other lists of loads open in about a fifth of the time, since Dipper asks
  Dagster for every load's latest runs together. Looking at warehouse tables and running SQL take
  about a third of the time, since Cube no longer compiles your whole model first. Cube also starts
  compiling a new metric as you save its draft, and the changed model as you publish it, so the
  preview and the next page rarely wait for it. A page reuses the custom components it already
  downloaded. Upgrade step: none.
- Home now shows one list of what to do next. Admins and developers see what is left to set up in the workspace and whom to ask for the steps they can't do. Everyone else sees their own first steps. Dipper ticks a step once it's done, and what's new in the last 30 days follows. It replaces the tips, **Start me off** and **What's new**. Upgrade step: none.
- Help, in the menu under your picture, replaces Docs. It has the same list, questions to ask Dipper, the docs, your own AI use against your limit, and whom to ask about your access. Upgrade step: none.
- **Settings → Apps and devices** shows the address that connects Dipper to Claude or ChatGPT, with a button to copy it. Upgrade step: none.
- Calling a Python function with a missing or misspelled argument is refused at once, with what is
  wrong and how to call it, before any query runs. Upgrade step: none.
- A dashboard can show what a saved Python function works out, such as a forecast beside weekly
  sales. It follows the page's filters, and its cards say Analysis. Ask Dipper in the chat for one.
  Upgrade step: none.
- What uses a saved function no longer names an app you can't open, or its functions. `function.get`,
  `function.draft`, publishing, and `function.remove` count such apps instead, as Dipper does for a
  metric. Upgrade step: none.
- **Add** on Home searches widgets, apps, metrics, charts and skills in one box, with the results
  under a heading for each. **Link** is now a widget, and pasting an HTTPS address into the box adds
  it. Conversations are no longer listed in Add. Keep one from the **Conversations** widget with
  its **+**. Upgrade step: none.
- Ask Dipper to arrange your Home, or do it from your terminal: add, move, resize, file and remove
  widgets and shortcuts, or change the wallpaper. Chat used to say this needed the browser.
  `home.layout.edit` has a new `place` change that puts several items in exact spots at once, and
  `command.describe` explains each change on its own. Upgrade step: none.
- Filters on Home open the same panel as an app page's, with operators such as "is not". Date
  filters no longer run off the window: the panel scrolls and keeps **Apply** in view, on Home and
  on hubs. Upgrade step: none.
- An app opened in a window on Home is zoomed out a little, so it lays out as on its own page and
  its cards don't wrap or cut what they show. A number card whose title takes two lines keeps its
  comparison in view beside the change, and a chart's dates are no longer cut short. Upgrade step: none.
- The guide has a page for **Inbox**, and its alert and routine pages say what now arrives there. Ask Dipper about Inbox and it answers from the same page. Upgrade step: none.
- When Dipper is cut off while it runs a request you allowed in Inbox, you can now say whether it ran.
  Before, the request stayed at "Check what ran" for good. Upgrade step: none.
- A request you allowed in Inbox now goes ahead even if Dipper restarts before it begins. It still
  never repeats a change that may have happened. Upgrade step: none.
- `run.answer`, `run.retry`, `run.settle` and `run.take_over` answer work that waits, and carry on
  work that failed, was cut off or lost its person. `run.get` and `run.cancel` also take the id of an Inbox request's work, which starts `r_`. Upgrade step: none.
- Dipper keeps a log of who asked for each Inbox request, what its approver was shown, what they
  said and how it ended. Upgrade step: none.
- **Inbox** collects routine reports, questions, failures and alerts. Press **G** then **I** to open it. Answer in the original conversation, mark an item Done and undo it. New alerts use Inbox and email by default. Each alert can use either channel on its own. Existing alerts keep their saved channel. Upgrade step: restart the web server, which creates the Inbox tables on startup. For a separate migration, run `stack.migrate` before using the new commands.
- Changes show the moment you make them, instead of after the server answers: adding, deleting and
  duplicating cards and callouts in an app, roles, groups and scopes in Settings, an app's name, icon
  and folder, marking Inbox items done or read, and pausing alerts. If Dipper refuses a change, it
  goes back and says why. Adding or removing a card no longer reloads the others. Upgrade step: none.
- Conversations open much faster. A conversation you had open shows at once when you go back to it,
  one you point at in Recent is read before you choose it, and any other loads as soon as you choose
  it, where the page used to read the whole conversation twice and carry every row of every query.
  A conversation on its way no longer shows a new chat's greeting. `conversation.get` takes
  `quoted_rows` to leave out the query rows no answer quotes. Upgrade step: none.
- On DuckLake, opening a dashboard again is much faster, and leaves the bucket or disk alone, until a load or build changes a table it reads. Cube keeps the rows of each query and asks the lake's catalog what changed before using them, so numbers are as current as before. On any warehouse, waiting for Cube to be ready no longer runs `DIPPER_READY_QUERY` every few seconds once it has passed, and Cube no longer asks the warehouse for the time. For a report with no “As of” time on Snowflake, that also means a dashboard opened after a break waits for current numbers, where its first view could show the last ones Cube had, however old ([Repeated queries](docs/cube-conventions.md#repeated-queries)). Upgrade step: none.
- A change you allowed can no longer be made twice when the computer running Dipper sleeps just
  before it begins. If Dipper has to wait before it tries a change again, it looks first, and asks
  you again when what you allowed has changed. A routine no longer fails when its summary is cut in
  the middle of an emoji. Upgrade step: none.
- Settings, Home and chat describe MCP servers in general terms instead of naming Gorgias, Gmail and Shopify as examples. Upgrade step: none.
- Every command now states whether Claude, ChatGPT and other MCP hosts can run it, so a command added later reaches them only when someone decides it should. What they can run today is unchanged. Upgrade step: none.
- The guide page [Use other services in chat](docs/guide/mcp-servers.md) now covers any MCP server instead of a few named services. It says how to tell whether one needs a sign-in, an app registered first, an API or service key, or nothing, and how to set up each. Upgrade step: none.
- MotherDuck now works as DuckLake and Snowflake do. Cube connects to the client's own database
  alone, and can reach MotherDuck at all: Cube's image has no certificates, so earlier versions
  failed to connect. Old snapshots are deleted after 7 days, or the days
  `ducklake.time_travel_days` sets on the Settings page, once the workspace runs a Dipper Connectors
  version that does so. `pnpm e2e --motherduck` [tests it all](https://github.com/ask-dipper/dipper/blob/v0.18.0/dipper/docs/motherduck-check.md) on a
  disposable database. Upgrade step: in an existing MotherDuck client's `cube.js`, add
  `driverFactory: () => dipper.motherDuckDriver(process.env),` below the
  `...dipper({ model: ... })` line.
- "dark mode", "light mode" and "open settings" typed in chat now go to the AI model like any other message, and do the same thing. Upgrade step: none.
- `conversation.options` and `conversation.get` no longer have `models` and `model`, which only that window filled in. Upgrade step: none.
- A target line, a table highlight, a heatmap's scale and an axis limit can read their number from
  any dataset, so they move when the data does. Ask Dipper in the chat, for example "draw the target
  line from the goals table". When the data has no value, the card says so. Upgrade step: none.
- With `DIPPER_READ_WORKERS` set, the web server keeps running when a read worker ends while it is
  still starting. Node could crash the whole server then. Upgrade step: none.
- The **Recent apps** widget on Home wraps onto more rows instead of scrolling sideways, so a taller
  widget shows more of your apps. Long names wrap onto a second line. The highlight under the pointer
  now has even space around the icon and name. Upgrade step: none.
- Renaming a metric, segment, dimension or cube now updates the saved Python functions that name it,
  and open drafts of them. Before one is removed, Dipper names the functions that use it. In a
  custom app's Python, a rename no longer touches code such as `orders.count()`. Upgrade step: none.
- Ask chat to show an earlier result as a table, including one a function or a script worked out.
  Upgrade step: none.
- A routine you answered around a restart of Dipper now says how it went as soon as it is done. It
  could say "Waiting for an answer" for up to a minute, and when you ran it again in that minute, the
  earlier run showed the later run's result and cost. Upgrade step: none.
- A routine's run is now kept with the rest of Dipper's work, so a restart in the middle of one
  carries on and never starts it twice. Your routines, their history and their settings stay as they
  are, and a run that waits for your answer goes on waiting. Upgrade step: none.
- A routine can run one saved Python function or one command on its schedule, with no chat, no AI
  model and no AI cost. Its result goes to your inbox. Ask for one in chat, or give `routine.create`
  a `task`. One that changes something waits until you allow exactly that change with
  `routine.grant.add` from the command line. Upgrade step: none.
- Routines without AI count with your alerts, 25 active in all. Your 10 routines that use AI are
  counted as before. Upgrade step: none.
- A custom component can be used in any dashboard, document, or chat answer. Ask Dipper to
  share it, and a developer or an admin publishes it for everyone. Every app draws the newest
  version, and Dipper names the apps a change reaches before it is published. Upgrade step: none.
- Developers can check a BigQuery or Snowflake table's merge key from Dipper before its first load,
  with the new `source.table.key.check` or by asking in chat. A key that misses a column merges
  separate rows into one and the load still succeeds. The check counts the rows that share a key over
  the days you name, shows no values and changes nothing. Chat asks first, because the source bills
  the read. It needs a Dipper Connectors release newer than 9.0.0. Upgrade step: none.
- Your own messages in chat show more of your accent color, in light and dark mode. Upgrade step: none.
- Each admin now gets an Inbox item when Dipper's own work gets stuck, or when a change was cut off and
  may or may not have happened. `run.needing` lists all such work, and shows everyone else only their
  own. Upgrade step: none.
- Inbox shows a routine's question as answered within a few seconds. The list could say **Needs
  you** for up to 15 seconds after. The list also stays where it is when that question moves to
  Done, where before it switched to Done by itself. Upgrade step: none.
- Renaming a cube now reaches the descriptions of other cubes, and the metrics
  marked as a copy of one of its own. Upgrade step: none.
- Dipper now describes itself as a data platform rather than a reporting tool, in the guide, the docs and its own chat instructions: it brings data in, turns it into something useful and sends it where it's needed. The spec's [What Dipper is for](CONCEPT.md#what-dipper-is-for) says which parts are built. Upgrade step: none.
- When you change, remove or rename a metric, Dipper names only what you can open and counts the
  rest, such as "2 alerts you can't open". Upgrade step: none.
- Renaming a metric also updates routines and personal skills that name it, and a routine that names
  a metric stops it from being removed. Upgrade step: none.
- Renaming a metric no longer makes a due alert skip its run. Upgrade step: none.

## 0.11.0

- Breaking: Dipper now lives in `dipper/` in this repo, beside `pipelines/`. Run every `pnpm` command from `dipper/`. Clients' repos, data, ports and sign-ins don't change. `pnpm client:restart` starts only releases from after the move, and refuses an older pin before stopping anything ([docs/release-policy.md](docs/release-policy.md#start-a-release-from-before-the-move)). Upgrade step: once, in the Dipper checkout you run `pnpm client:restart` from, run `git pull`, then `mv .env dipper/.env` if there is a `.env` at its root, then `cd dipper` and `pnpm install --frozen-lockfile`. Restart the client from there right away, since its web service reads that `.env`. A checkout at commit 968b3a4efeb1b79160a671ba5c78774b9211e195 can restart a client onto this version without these steps, so you can do them later. If you use `pnpm support`, run it again from `dipper/`.
- A document's Notebook is now one continuous page to write on. You can select across blocks with the mouse or Shift and the arrow keys, then delete, cut, or copy them and paste them elsewhere on the page. Pasting several lines makes a block for each, and pasted Markdown becomes headings, lists, and dividers. Backspace at the start of a paragraph joins it to the one above, and the arrow keys stop on dividers. When two people add a block at the same moment, both now keep theirs. Upgrade step: none.
- Editors can add custom components to a dashboard: a card drawn by code Dipper writes for that app, for a chart or control no other card type has. Ask for one in chat. It follows the app's filters, permissions and dates, downloads as CSV, and shows in PNG and PDF exports. It can also change a filter when someone clicks it, offer the rows it worked out as "Export what's shown", and have settings that editors change in its Edit menu. Its code runs in a sandboxed frame with no network, is reviewed and published with the app, and can't be published if it fails to draw. Upgrade step: none.
- Custom apps and custom components can import any of nearly 100 packages by name, such as Recharts, ECharts, Plot, D3, Nivo, Three.js, React Flow and Radix, and use Tailwind classes. The guide's "Packages for custom code" page lists them. Upgrade step: none.
- PNG and PDF exports of a dashboard taller than the screen show its title and first row, which the bars at the top used to cover. Exports wait for charts to finish moving, 3D charts are drawn in PDFs, canceling an export stops it, and one that can't finish within 60 seconds after loading says so. Upgrade step: none.
- Deleting an app removes everything in its folder, so the next app with that name starts empty. Upgrade step: none.
- A chart split by a dimension, such as monthly spend by platform, now keeps its parts in the same order and colors each time it loads. In any app dataset that sets an `order`, rows that tie are now sorted by the dataset's other dimensions, so a `limit` also keeps the same rows. A dataset with no order is unchanged. Upgrade step: none.
- Dipper's chat can now use outside services, such as Gorgias, Gmail or Shopify, through their MCP servers. A developer or an admin adds a server in Settings → MCP servers, or asks in chat, and it is kept in `mcp.yaml` in the client repo. They set what its tools may do: tools that only read start on Always allow, all others on Ask first, and either can be set to Never allow, as can a single tool. A setting holds everywhere, routines included, and Approve all never skips Ask first. Each person signs in as themselves in Settings → MCP sign-ins and can make the settings stricter for themselves, or the server uses one key everyone shares. Gmail, Google Drive and Google Calendar share one Google client, which an admin registers once. Settings shows each server's own icon. Sign-ins and keys are encrypted and never shown again. Shopify has to approve Dipper before its server takes sign-ins. Upgrade step: none for stacks started with Dipper's own scripts, since the web server makes its new tables when it starts. A web server started another way needs `DIPPER_OUTBOUND_PROXY_URL`, the setting that also lets chat read web pages. If you ever change `DIPPER_AUTH_SECRET`, people sign in to MCP servers again and an admin saves their keys again.
- Typing in a document is no longer lost when a save returns or someone else edits the document at the same time, such as typing "# " and then a title. Your cursor stays where it is, undo keeps working after your changes save, and other people's changes to other blocks still appear. Upgrade step: none.
- When a block you moved, removed, or turned into another type in a document can't be saved, the document goes back to what is saved instead of still showing the change. Words you typed stay on screen, and your next change to them saves them. Upgrade step: none.
- Text such as "2 * 3 * 4" in a document's Notebook no longer turns italic, and making a word bold or italic with the space after it now shows the same in Reader. Bold or italic saved earlier with a space just inside its asterisks shows the asterisks in Notebook, as Reader already did, until you mark it again. Upgrade step: none.
- Opening or closing a custom app preview beside the chat no longer clears your unsent message and attachments or loses your place in the conversation. Upgrade step: none.
- A driver tree's full view now keeps the keyboard inside it and gives the focus back to the button that opened it. Escape in an open split menu closes the menu, not the whole view. Upgrade step: none.
- A change you just saved, such as pausing an alert, making a token, choosing Home's metrics, or editing a metric's wording or a cube's icon, no longer briefly reverts when an older refresh of the list finishes late. Upgrade step: none.
- The summary card's picker calls an untitled map by the title on its card, such as "US states", instead of "US map". The "Browse metrics" link on an empty Home is dark enough to read easily in the light theme. Upgrade step: none.
- Breaking: Pipelines, which loads and stages data, now lives in this repo, in `pipelines/`. It keeps its own versions, tagged `pipelines-v<version>`, and its own changelog. `pnpm client:restart` finds the toolkit a client pins in this repo and no longer reads a Pipelines checkout beside it or `DIPPER_PIPELINES_DIR`. It also keeps the pinned toolkit's contract at `toolkit/current/contract.json` in the client's data folder. Upgrade step: update the Dipper checkout you run `pnpm client:restart` from, and keep the toolkit images you have. A client pinned to a toolkit release needs nothing more until it moves to a newer one, whose images you build from `pipelines/`. A client pinned to `TOOLKIT_VERSION=nightly` needs images built again from the `pipelines-nightly` tag, or a release pinned instead. Then restart, point `DIPPER_PIPELINES_CONTRACT` in the client's `.env` at the new path, and only after that remove the old Pipelines checkout ([docs/new-client.md](docs/new-client.md#upgrade-a-toolkit-from-before-the-move)).
- Breaking: Dipper needs Pipelines toolkit 7.3.0 or later. On an older one, the commands for sources, keys, loads, pipes and lake moves refuse and name the version the client runs and the fix. Publishing a dbt model still saves it but doesn't start its build. Dipper still starts, and queries and apps work. Lineage still draws, without load health or the staging tables that only the toolkit lists, and says why. Upgrade step: check `TOOLKIT_VERSION` in the client's `toolkit.env`. If it is below 7.3.0, read `pipelines/CHANGELOG.md` from that version on and do its upgrade steps. A lake that still has raw schemas named before toolkit 2.1 must first run `raw_upgrade` on toolkit 6.0.0 with its current Dipper, since later toolkits no longer rename them. Then build a newer toolkit's images, change `TOOLKIT_VERSION` and `DIPPER_VERSION` together, and run `pnpm client:restart <client>` once ([docs/new-client.md](docs/new-client.md#upgrade-an-existing-client)). A client on 7.3.0 or later needs nothing.
- Dipper checks the format of the pinned toolkit's `contract.json`. If a later Pipelines changes that format, the commands for sources, keys, loads, pipes and lake moves refuse and say to update Dipper or pin an older toolkit, instead of misreading the file. Queries and apps still work. Upgrade step: none.
- `pnpm client:new` pins the toolkit release that was the latest when its Dipper version was released, instead of 2.1.1, and fills in the DuckLake volume, network and catalog names that `pnpm client:restart` uses. `pnpm client:restart` now runs a MotherDuck client, and refuses a warehouse the pinned toolkit doesn't have. Upgrade step: none.
- Security: stricter checks on what a custom app's code and CSS may load. Custom apps you have work as before. Upgrade step: none, but upgrade soon if you use custom apps.
- Security: a custom app's code can no longer load a script from another site or open a peer connection. Its frame blocked ordinary network requests, but code an editor saved could still use those two to send out what the person using the app could see. In current Chrome it also can't open a bare connection to another site. Upgrade step: none. If you use custom apps, check that you trust the code in each one.
- In a driver tree, a slice's hover card always shows that slice's own trend. Before, splitting a node another way could leave the earlier slice's trend under the new slice's name. A split inside a slice also stays with that slice when a filter changes the slices' order, instead of moving to whichever slice took its place. Upgrade step: none.
- Dipper is now licensed under the Apache License 2.0 instead of the Elastic License 2.0. You may use, change and share it for any purpose, including running it as a hosted service for others. Versions up to 0.10.0 keep the Elastic License. Upgrade step: none.
- A script that Claude, ChatGPT or another connected app runs now finds the guides, skills and commands its connection has. Before, a script that only reads said there were no app-building guides or write commands, even on a connection that may make changes, and a script that edits drafts could be given guides the connection can't follow. Upgrade step: none.
- Dipper's chat now chains steps in one script by default, such as reading several results, calculating across them and editing drafts, instead of running each command in its own turn. Numbers a script shows straight from a query stay checked against the query and keep their source card. Numbers it calculates are still labeled Analysis. Upgrade step: rebuild the sandbox image, which `pnpm client:restart` does where one is set up. Without a sandbox, chat runs commands one at a time as before.
- Claude, ChatGPT and other connected apps can run scripts too. `run_read_command` and `run_write_command` take `code`, a Python script that chains commands. A read script changes nothing. A write script reads and edits drafts, and publishing stays a call of its own.
- Breaking: the external MCP has five tools instead of ten. `list_apps`, `run_dataset`, `create_app`, `edit_app` and `publish_app` are gone. Run `app.list`, `dataset.run`, `app.create`, `app.edit` and `app.publish` through `run_read_command` and `run_write_command` instead, and `hub.list` for the hubs `list_apps` included. Claude and ChatGPT may ask before each app edit, since `run_write_command` is marked as changing data. Upgrade step: refresh Dipper's tools in each ChatGPT workspace as an admin, reconnect other apps that keep an old tool list, and update scripts that call the removed tools.
- A summary block stands out from a Markdown block: its card is tinted in your accent color, with a sparkle by its title, and its text is larger. Upgrade step: none.
- Counts of a thousand or more now read with a comma in a few more places: the days a history load has loaded in chat, the rows of a CSV preview and a scatter chart's description for screen readers. A warehouse preview with one column says "1 column". Upgrade step: none.
- Admins can bring their own AI. **Settings → AI and API keys** takes keys for OpenAI, Anthropic, OpenRouter, Fireworks, Groq, Together, DeepSeek and xAI, and adds any server that takes OpenAI or Anthropic requests by its base URL. Pick the regular and the fast model from the provider's own list, try one, choose how long each thinks, send simple questions to the fast one, and enter the TypeSafe key for Jev. Everything applies from the next message, with no restart. Keys are encrypted in the data folder, sent only to the full address they were entered for, and never shown again. Upgrade step: none. Keys in `.env` keep working, and a key an admin enters wins over them. A provider on a private network needs its host in `DIPPER_AI_PRIVATE_HOSTS`. If you change `DIPPER_AUTH_SECRET`, enter the saved keys again.
- Admins set spending limits in Dipper: one for the workspace, one for each person, and a different one for anyone who needs it. Someone who reaches their own limit stops there while everyone else carries on. Routines, app summaries and followed runs keep to the same limits. `usage.limits.set` does it from chat and the CLI, and the Usage page shows each person's limit, which an admin can edit. Workspaces without a `usage` block still have no limit. In `dipper.config.yaml`, `usage` also takes `per_person` and `people`, every amount in it is optional, and `ceiling` may now be below `fair_use`. Upgrade step: none.
- Whoever hosts Dipper can pay for its AI up to an amount only they set. `DIPPER_AI_HOST_LIMIT` takes US dollars a month, or `none`, for the AI keys in the server's environment. No page or command can change it, or read, replace or remove those keys. At the limit, chat, routines and summaries on the host's keys stop, and a key an admin enters lets them go on at once. Use on the workspace's own key never counts toward it. Upgrade step: if you put AI keys in `.env` for people other than yourself, set `DIPPER_AI_HOST_LIMIT`. Until you do, the server logs a warning as it starts, and admins can lower the workspace's limit but can't raise it while Dipper runs on your key. One raised on the workspace's own key must come down again before Dipper goes back to yours, and until then the earlier limit still holds for any chat, routine or summary that runs on your key. An answer someone stops on your key counts for about what it used.
- Breaking: on an AI key in the server's environment, Dipper runs only models whose price it knows. One an admin priced by hand, a free one, or a router such as `openrouter/auto` needs a key entered in **Settings → AI and API keys**. Upgrade step: if you use such a model on a key in `.env`, enter that key in Settings.
- `usage.status` tells admins what was spent on the host's keys this month and the host's limit, in `host`, and whether they may raise the workspace's limit, in `canRaiseWorkspace`. A routine skipped at the host's limit gives the reason `host_limit`. Use from before this version counts as the host's. Upgrade step: none.
- Admins can see, enter, replace and remove the key of each data connection, on the same settings page or in chat, whatever their role. Turning a source on still takes a developer. The new `source.key.list` lists the keys that are set and who set them, never a key. The key of a published pipe can now be replaced without a draft of it. Upgrade step: none.
- Breaking: `usage.status` answers with more. It adds `perPersonUsd` and `yourLimitUsd`, and for admins `people` now lists everyone in `access.yaml`, including people who spent nothing, each with `limitUsd`, `ownLimit` and `listed`. A routine skipped at its owner's limit gives the reason `person_limit`. Upgrade step: update scripts that read `people` as only those who spent this month.
- The guide's "Build and use a custom app" page now explains how to have Dipper test an app's controls, and points to **Ask** in the top bar instead of a header button that was removed. Upgrade step: none.

## 0.10.0

- Breaking: Dipper no longer previews how much data a BigQuery query would scan. BigQuery loads and schedules are unchanged. Upgrade step: remove calls to `source.table.estimate` from scripts and routines.
- Developers, admins and support accounts can ask in chat to send feedback, report bugs or request features. Review the full issue before it goes to the Dipper team's private GitHub inbox. Breaking: `feedback.file` no longer runs outside chat or files in public repos. Create a `feedback` label in the private inbox. Run `pnpm feedback:setup [ssh-host ...]` for managed web services, or set `DIPPER_PRIVATE_FEEDBACK_REPO` and `DIPPER_PRIVATE_FEEDBACK_TOKEN` with metadata read and issues write access. Older settings still work.

- Dipper opens chats with large query results faster, previews large CSV attachments sooner and spends less time preparing, editing and comparing large seed drafts. Follow-up charts still use all the saved rows.
- Large queries with true/false fields or freshness details and SQL results with dates and timestamps load faster. Large time series CSV downloads start sooner. Dipper also recognizes summary information when Cube escapes a letter in the field name.
- The Data page opens models and lineage faster in projects with large dbt source declarations or long Cube SQL, including US geography lookups. Large spreadsheets open and save faster, especially when changes affect long chains of formulas. For these improvements and those above, rebuild the optional native library with `pnpm setup:native` and restart the server.

- Saving a spreadsheet now keeps a YAML comment written on the `workbook:` line. No upgrade steps are needed.

- Dipper answers questions about trends, correlations, comparisons and customer traits faster. The statistical tests and the numbers they report are unchanged. Rebuild the sandbox image to pick up the speedup.

- Fixes from agents building in Dipper. A custom app's `dipper.query` now returns `asOf`, the time its data is complete up to, as `dipper.dataset` does. `view.screenshot` with `draft: true` draws a dashboard's draft, so an editor can see it before publishing. A table that names its dataset's time dimension, such as `orders.ordered_at`, shows the bucketed column the dataset returns for it, with the label set for it, and an edit that names the bucketed column, such as `orders.ordered_at.month`, says to name the dimension instead. A chart's own `format` no longer reaches a numeric x, which showed 15 days as "1,500%" in `app.check` and in the chart's table view, and a numeric x no longer counts toward the mixed-units warning. A warehouse SQL cube no longer saves the names of its query's CTEs among its source tables: save the cube again to clear ones already saved. Upgrade step: none.

- The search box in the top bar reads "Ask Dipper or search…", and the search list and the docs header also write Dipper with a capital. A lint rule, `dipper/capital-dipper`, now fails the check when the web app's text names the product in lowercase. Upgrade step: none.

- Editors can ask Dipper to try a custom app's buttons and filters in a read-only browser. `app.custom.interact` shows the visible result, data reads and errors for each step. Save checks in `tests/*.interaction.json` to replay them on a draft or published app. Upgrade step: none.

- Breaking: removed the Context library system (notes, working notes, suggestions, object overviews/references, Context health, the built-in `review-context` skill, and the `/context` and `/context-health` pages). Brand context (`context.md`, `context.get`, and `context.publish`), events, and dynamic app summaries stay unchanged. Upgrade step: remove any scripts or prompts calling the retired `note.*`, `suggestion.*`, or `working.*` commands, and remove `review-context` from `skills.off` in `dipper.config.yaml` if present. Existing Context records in `library.sqlite` (`notes`, `note-links`, `broken-links`, `suggestions`, `working`, `overview-wording`, `object-changes`) are no longer read and can be deleted while keeping `app-summary` and `personal-skills`.

- Query cards in Claude and ChatGPT show a small Dipper bird in their bottom right corner. Hovering it makes the bird blink and shows "Made with Dipper". Upgrade step: none.

- A client can keep its data in MotherDuck. `pnpm client:new --warehouse motherduck --database <database>` writes a client whose Cube reads MotherDuck with a read scaling token, and `warehouse.get` names the warehouse MotherDuck, with DuckDB as the SQL its dbt models are written in. `warehouse.query`, `warehouse.catalog`, and plugins work there as they do on DuckLake. It needs a Pipelines toolkit release with the `motherduck` warehouse. No client has run on MotherDuck yet. Upgrade step: none.

- Chat shows when Dipper is retrying an interrupted reply and only reports an error if it can't finish. Failed drafts and tool calls that never ran no longer appear in the conversation. Upgrade step: none.

- Custom apps no longer show a second "Ask Dipper" button in the app header: the top bar's Ask is the one way into the chat. Search (⌘K), the chat (⌘J), and a new conversation (⌘⇧J) now also work while the keyboard is inside a custom app. Upgrade step: none.

- The chat popup resizes from its top left corner: drag it to change the width and the height in one move, and double-click it to reset both. The grip on the popup's left edge now shows only on hover, on keyboard focus, or during a drag, like the corner. Upgrade step: none.

- The chat's approval menu shows each mode's icon beside its name, the same shield the header shows while that mode is on. Upgrade step: none.

- Custom apps over external MCP: enabled `view.screenshot` (returning an MCP image block when `DIPPER_WEB_URL` is set, and attached automatically to `app.custom.create` and `app.custom.edit` drafts); documented the `@dipper/app-sdk` virtual module, table schemas, Python contract, and curated catalog in `docs/guide/custom-app-sdk.md` and `build-a-custom-app`, aligned `radix-ui` in static checks, and updated the starter template to use `@dipper/app-sdk`; allowed fixed `timeDimension.dateRange` values (relative phrases like `"last 12 months"`, `DateRangeValue` objects, or `[start, end]` tuples) on Cube datasets without requiring a `$input`; added incremental `patches` to `app.custom.edit` and raised the `/mcp` JSON body limit to 2 MB; routed `app.draft.get`, `app.publish`, and `app.discard` consistently across custom apps and spreadsheets (returning `not_found` when no draft is open) with clearer app-kind descriptions on top-level MCP tools; and improved draft version conflict messages to distinguish closed drafts (prompting `version: 0` or omit), already-open drafts, and stale versions. Upgrade step: none.

- Breaking: `cube.get`, `cube.view.get`, `mart.get`, `mart.sql`, `dbt.get`, and `dbt.snapshot.get` now take `name` instead of `cube`, `view`, `mart`, `model`, or `snapshot`. Upgrade step: update any scripts or prompts calling those six commands to pass `{"name": "..."}`.

- Added `draft.query` so developers and the support account can split, filter, and slice open Cube-model drafts (including metrics on cubes with no counting date) against live data before publishing. Upgrade step: none.

- `query.run` now automatically switches compatible multi-fact queries from a cube's declared primary date to `calendar.day` (for day-or-coarser granularities without post-query SQL), narrows fallback calendar hints to `calendar.day`, and preserves `asOf` freshness when querying `calendar` or static reference cubes. Hardened raw coverage detection against custom `sql:` cubes reading `pipelines.coverage`. Upgrade step: none.

- Warehouse-based `cube.draft` now supports multi-column and computed `warehouse.expressions` (blocking non-PII expressions from reading PII or restricted peer columns) as well as validated read-only `warehouse.sql` SELECTs for CTEs, window functions, joins, and aggregations with explicit reviewed output columns. `warehouse.catalog` now accepts either `database.schema.table` or an unqualified `table` alongside `database` and `schema`, and pattern validation errors echo field descriptions. Upgrade step: none.

- dbt model drafts now chain open `dbt.seed` and `dbt.snapshot` drafts read with `ref()` (checking, previewing, and publishing them together in one commit). Header-only empty seeds are now allowed when column types are declared, and `build-a-mart` / `shape-tables` / `dbt.edit` document Dipper's supported dbt Jinja subset up front. `mart.get` now inherits columns for pass-through staging models from declared source YAML. Upgrade step: none.

- External MCP, chat, and CLI command discovery now hide sandbox- and Dagster-dependent commands (such as `stats.*`, `load.*`, `run.*`, `dagster.*`, `dbt.draft`/`edit`, `draft.check*`, and `build-a-mart`) when those integrations are not configured, and sandbox errors now distinguish missing `DIPPER_SANDBOX_IMAGE` from missing `DIPPER_SANDBOX_RUNTIME`. `command.list` now includes `effects` and `required` keys per command (and tailors `mart` and `warehouse` group summaries to the caller's surface), MCP `instructions` include a compact live command index, and `run_read_command`/`run_write_command` advertise `includeInput` and `names` batch lookups. Upgrade step: none.

- MCP Apps `query` views now render two-unit results as dual-axis line charts (over time) or combo charts (over a category), with percent placed on the right axis, and fall back to tables for three or more unit styles. `app.check` warns when a single chart axis mixes unit styles. Acme's `sales.refund_rate` drops the misleading `return rate` alias in favor of an `agent_note`. Upgrade step: none.

- Totals, trends and other queries that don't use geography skip automatic US location matching. Maps and coverage still share one lookup. Upgrade step: restart Cube with the updated Dipper stack. Existing generated joins need no model edits.

- A dashboard Dipper builds in chat is easier to scan. Dipper keeps the main trend wide, pairs secondary charts side by side at equal height, puts a heading above the cards it names and leaves out a heading that adds nothing. `app.check` now also warns about three or more full-width charts stacked in a row, neighbouring charts of different heights, and a heading with no card under it. The warnings are advice: existing dashboards and layouts you arranged yourself don't change. Upgrade step: none.

- New DuckDB coordinate joins narrow the search by latitude before checking county boundaries, speeding up queries even when the dashboard doesn't group by area. Upgrade step: none. Existing joins keep their original SQL.

- When a custom app fails to build or stops with an error, it now shows a card in the middle of the canvas with the Dipper bird, the error, a Copy error button, Send to Dipper when the chat is available, and a way to reload the app. Upgrade step: none.

- Dipper now reads its steps for building a document or a custom app from two task guides, `build-a-document` and `build-a-custom-app`, instead of carrying them in every chat about apps. A connected assistant such as Claude or ChatGPT can read the same guides with `guide.get`, so it builds these apps the way Dipper chat does. Upgrade step: none.

- Breaking: Revoking one connector’s refresh grant now stops its current MCP access too, without signing you out of Dipper or disconnecting other grants. Upgrade step: existing offline connectors need to refresh their access token or reconnect.

- Connecting a chat app now shows what it can read separately from what it could change, with the choices side by side when there’s room. The Dipper bird appears in tabs and bookmarks even before the app loads. Upgrade step: none.

- Breaking: the web app now answers a browser only when the page's `Origin` and the request's `Host` name the same configured address. A page at the public address can no longer reach the loopback listener's address, or the reverse. Dipper's own screenshots and exports, sign-in and MCP connections are unchanged. Upgrade step: if a hosted stack's proxy rewrites `Host` to the listener's address, make it pass the public `Host` through, such as `proxy_set_header Host $http_host;` in nginx. Cloudflare Tunnel, Tailscale Funnel and Caddy already do.

- Zoom and pan maps without changing the underlying values, rankings or geographic level. Upgrade step: none.

- Map a measure by US state, county, city or metro without a population dataset. Preview geographic joins from matching fields on other cubes. Acme sales and refunds now use their order’s shipping destination. Upgrade step: none.

- Switch from metros to states on a US map, select a state to compare its counties, and ask about a selected area. Match reviewed private latitude/longitude pairs or postal fields inside the warehouse. Coordinates near boundaries can remain unmatched. Upgrade step: none. Existing maps and client files stay unchanged.

- Compare existing US state or county codes with 2020 and 2024 Census populations using `geo_states` and `geo_counties`. New calendar and geographic references record their version. Upgrade step: none. Existing clients can preview and add a join without replacing a custom model.

- Match US orders to metros by private ZIP, city and state, or both. Preview coverage and exclusions before adding a join. Acme’s Market reach dashboard now shows hundreds of metros and the percentage of US orders mapped, with a breakdown of matches and exclusions. Upgrade step: none. Existing joins stay unchanged.

- Hosted `/mcp` now supports the `developer` OAuth scope on the same connector URL and fixed tool list: developers (and Dipper's support account) can explicitly approve data-stack access on `/connect/allow` (with disclosure covering model, dbt, source, access, routine, and theme changes plus unmasked warehouse SQL reads), while non-developers never see that option and downgraded accounts fall back to the `analyst` profile on every call. Upgrade step: none; already-connected developers keep analyst access until they reconnect and approve data-stack changes.

- External MCP and command discovery improvements: `app.list` now includes each app's `datasets`, missing dataset errors list valid dataset names, `discover` reports `match` (`exact`, `partial`, or `none`) so hosts don't substitute loose hits for missing metrics, join-path errors on dates now suggest the shared date dimension name (such as `calendar.date`), `query.run` preserves `asOf` when Cube returns an empty `usedPreAggregations` object, `metric.list` accepts `include_calculation: true` to return each metric's SQL calculation and declared cube sources for any viewer, `command.describe` accepts `names` for batch lookups, `command.list` accepts `includeInput: true` with a `group`, Acme's `loop_returns.retention_rate` no longer carries the misleading `exchange rate` alias, and `sales.refund_rate` clarifies that it includes cancellations and refunds without a return. Upgrade step: none.

- Map US metro areas in chat and apps. Switch metrics, compare markets in a sortable table, or see how each market's share compares with its share of residents. Select a metro in a published app and choose “Ask Dipper about this” to compare it with the mapped average in chat. New clients start with a `geo` cube of 2020 and 2024 Census estimates. For existing clients, a developer's first explicit join to `geo.metro_code` can add the cube without replacing existing files. Acme's Market reach app compares orders across its shipping destinations. Upgrade step: none.

- Breaking: `DIPPER_PUBLIC_URL` must be an HTTPS origin, including on loopback, and the web server refuses to start otherwise. HTTP remains available to the `DIPPER_WEB_URL` listener on this machine. Upgrade step: if a hosted stack sets `DIPPER_PUBLIC_URL` to an `http://` address, change it to the HTTPS address its proxy or tunnel serves, or remove it for local development.

- Active chat plans now dock above the message box as a compact expanding chip so they stay visible while replies stream, expanding in place into a height-capped checklist card. Upgrade step: none.

- Developers can organize cubes into shared sections in Data or chat with `cube.organize`. Data and Metrics follow that order. Each section can sort alphabetically or manually. External MCP connections need the developer profile to organize cubes. Upgrade step: none.

- Document edits now save related changes together. Undo discards pending typing, clearing and restoring large documents works in one edit, and document shortcuts release focus when you move to another control. `app.edit` accepts `document.block.replace` with the expected block IDs. Chat retries keep the original request when follow-ups overlap. Custom apps handle punctuation in titles and share the interface's theme stylesheet. Upgrade step: none.

- Pages now show the dipping bird and a centered message while they open. Upgrade step: none.

- Home now uses the same number size as app KPI cards. KPI values stay in place while comparison chips load. Upgrade step: none.

- Custom apps now default to Dipper's design tokens (`--theme-*` and standard surface/chart aliases), automatically follow light/dark mode and accent changes, and stay easy to override with a custom theme when requested. Added a `build-a-custom-app` agent guide covering visual hierarchy, honest data visualization, required states, and screenshot review. Upgrade step: none.

- Fixed a timing issue where undo or redo could overwrite an edit that had just arrived from another document editor. Upgrade step: none.

- Developers can discover warehouse tables and views and draft cubes directly on them without dbt, including SQL filters, column transformations and lookups. Upgrade step: none.

- Dipper can take screenshots of published custom apps and drafts with `view.screenshot`. Chat automatically sends a fresh draft picture to image-capable models after each custom app creation or edit. Upgrade step: none.

- Search icons by name and choose from 60 more icons for apps, metrics, and cubes. Upgrade step: none.

- The chat agent no longer changes the thinking level of a conversation started before this release, where it could override a level the person picked and keep it for every later turn.

- Each chat conversation now has an approval mode, chosen from a menu in the chat header: **Manual** asks before every change, **Auto** skips the question when your own messages already asked for the change, and **Approve all** makes changes without asking. Dipper still asks in every mode before deleting warehouse data, changing who gets in, sending anything outside Dipper, or changing a routine. Auto now reads up to 8 of your recent messages, with the agent's message before each, so a request made a few messages back still counts; in Auto these go to TypeSafe. New conversations start in Auto when the workspace has a TypeSafe key and in Manual otherwise. Upgrade step: none.

- Fixed: a custom app's CSS `url()` or `@import`, or `new URL(..., import.meta.url)`, could pull a file from outside the app's folder on the server into its bundle, such as the client's `.env`. The bundler now refuses these, as it already did for imports. Upgrade step: none.

- Added **Document apps** (`document` blocks in `app.yaml`, `app.create` with `document: true`, and `document.block.*` edit ops) with a Notebook inline editor (supporting Notion-style `#`/`##`/`###`, `-`, `1.`, `---`, `**bold**`, `*italic*`, `` `code` ``, `@` inline live metrics, `↑`/`↓` block navigation, progressive `⌘A`, and `⌘Z`/`⌘Y`), **From another app** component browser with live preview and hand-edit formatting, inline **Ask Dipper** block authoring (passing exact block/component target context and Document rules to chat), Reader mode with a section outline, and Present mode for stepping through sections. Editors can create a blank document from **New app → Document** (or **New document** without chat). Upgrade step: none.

- The shorter `app.edit` overview still lists every operation. Use `dipper help app.edit --op <op>` for its fields and an example. Upgrade step: none.

- The guide lists “Build and use a custom app” under Apps and spreadsheets. Chat describes custom app steps in plain words instead of showing command names. Upgrade step: none.

- Added Custom Apps v1 (Phases 1–5): manifest schema, declared capabilities, typed operational table definitions, `app.custom.*` commands (`create`, `edit`, `get`, `check`, `bundle`, `dataset`, `query`, `pref.get`, `pref.set`, `action.preview`, `action.run`), `app.python.run` (on-demand no-network Docker Python functions returning Analysis with AbortSignal cancellation), and `app.table.*` commands (`find`, `insert`, `update`, `delete`), atomic publish with capability diffs, additive-only table migration checks, conservative PII sharing rules for apps with shared tables, data-preserving code restore via `app.restore_version`, dedicated `custom_apps` Postgres schema (with in-memory fallback) for per-user preferences and shared operational tables with optimistic concurrency and draft scratch isolation, server-side curated-catalog bundler, strict no-network sandboxed iframe renderer with typed `@dipper/app-sdk` bridge (`dataset`, `query`, `user.current`, `navigate`, `preferences.*`, `tables.*`, `python.run`, `actions.request`), host-owned confirmation dialogs for allowlisted Dipper actions, **Custom app** in the Apps catalog and **New app** menu, the full-page custom app shell with **Data & safety** and immersive full screen, Chat → Split-Pane live preview, agent prompt guidance, and the `docs/guide/custom-apps.md` user guide. Upgrade step: none.

- Table cell bars now draw as a crisp bottom ribbon under each value instead of a wash behind the digits, with a zero axis hairline for negative and mixed-sign columns and a 2px minimum mark for tiny non-zero values. Upgrade step: none.

- The two-month date picker now shows each date only in its own month, so selected dates no longer appear twice. Upgrade step: none.

- Dipper answers simple lookups directly and investigates likely reasons when you ask about a trend or change. Replies can use headings, longer explanations and more than one suggested next step. Upgrade step: none.

- Dipper uses the same rules to list and start loads. When Pipelines declares job roles, only jobs tagged `load` or `build` appear in Loads. A schedule alone can no longer make a maintenance job appear there. Older stacks keep working without role tags. Upgrade step: none.

- Breaking: Driver trees now reject grouped or incomplete results instead of showing the first row as a period total. Upgrade step: for affected trees, keep the date filter and comparison but remove dimensions and time granularity. Calculate rates from period totals.

- Dipper and external assistants can consult the same guidance on investigating changes, comparing periods, verifying numbers and choosing charts. Upgrade step: none.

- Breaking: Ask Dipper directly for a tour, available data or help explaining a change. The `dipper-101`, `my-data` and `why-did-this-change` skills are now agent guidance. Existing routines keep their questions. Upgrade step: replace those slash commands and external prompts with plain questions.

- Breaking: Dipper no longer ships the `shopify-sales` plugin or its templates. Existing models and Shopify connections stay in place. Upgrade step: reverify Context notes on the Shopify sales model once, even if the model hasn't changed. Replace any Shopify setup routine with a request to build or update the reporting tables and metrics you need.

- Dipper now consults dedicated instructions for driver trees, dashboard filters, load schedules, settings and access changes. Chat says when Dipper reads a task guide. Upgrade step: none.

- Breaking: Ask Dipper directly to build dashboards, spreadsheets, cubes, dbt models and pipelines. Dipper now consults agent guides rather than offering the built-in skills `build-app`, `build-a-cube`, `build-a-mart` and `build-a-pipeline`. Upgrade step: replace those built-in slash commands and MCP prompts with requests in plain words. Existing routines and client skills keep working. The old `guide.list` and `guide.get` names now return agent instructions, not public articles. For articles, use `docs.search` and `docs.get`.

- Chat can compare a draft’s KPI and driver values with independent totals without publishing. `app.check` accepts `expected` values and reports mismatches before display rounding. Upgrade step: none.

- Ask about a bar or dated line point on charts built from derived datasets. Chat keeps the selected series, date or category, and filters. Upgrade step: none.

- Breaking: Removed Discover, its catalogue and Library, and the `catalogue.*`, `collection.*`, `connector.get`, `example.*`, `question.*`, `request.*` and `template.*` commands. The `discover` search command still works. Open Context from the account menu. Upgrade step: before upgrading, copy any saved questions, examples, templates, collection checklists and notes attached to them that you still need. Stored records stay in place, but the app can no longer open them. Remove calls to retired commands, `page: "discover"` from `view.open`, `thing: "discover"` from `home.offer.mark`, and the `preview` field from chat messages. Reload the app.

- The Pi chat picker now offers only GPT 6.2 Sol and GPT 6.3 Astra. Sol starts at High thinking and Astra at Low when supported. Other `--model` choices apply only when neither is available and compatible. Upgrade step: update the workspace and reload the Pi tab.

- Chat now recovers after a restart when an interrupted reply left updates for a missing draft. Saved messages stay intact. Upgrade step: restart Dipper on this version.

- Chat now defaults to GPT-6.2 Sol for primary chats and GPT-6 Luna for fast chats and dashboard summaries. Both chat models default to high thinking. Fast chats inherit `models.thinking` unless you set `models.fast_thinking` in `dipper.config.yaml`. To keep Astra as primary, set `models.primary` to `openai/gpt-6.3-astra`. If you already use routing, set `models.fast` to `openai/gpt-6.2-sol` to keep Sol for fast chats and summaries. Upgrade step: none.

- Dipper Pi now uses your Pi subscription in Fast mode, reopens a missing PI tab from the toolbar, and lets you retry a failed text message with **Try again**. Upgrade step: update the workspace, close the PI tab, update the Mac checkout, rerun `pnpm support` with your usual options, and reload the extension.

- Dashboard summaries now use the full card width before wrapping. Upgrade step: none.

- App editors can set required or locked filter defaults and choose which cards each filter affects. Viewers can inspect a card’s filters, reset selections, and combine optional segments from the same cube. Shared links keep literal text choices and use saved defaults for filters that no longer accept a linked value. Upgrade step: none.

## 0.9.2

- Editors can add dynamic summaries to dashboards. The workspace’s fast AI model writes Markdown from selected data and optional chart screenshots. Summaries can update with the data, on a schedule, or by hand, and count toward the monthly AI limit. Upgrade step: none.

- Chat now supports opt-in Turn-1 binary model routing with Jev (`models.fast` or `models.router` in `dipper.config.yaml`), defaults `models.primary` to `openai/gpt-6.3-astra` and `models.fast` to `openai/gpt-6.2-sol` when `models` is configured, supports OpenRouter models via `OPENROUTER_API_KEY`, lets the agent adjust its own thinking depth mid-run via `set_thinking` (auto-resetting on the next user turn unless pinned in the UI), and records routing cohort and tier attributes on traces. Upgrade step: none.

- Ask Dipper now opens in a movable, resizable popup so dashboards keep their full width. Upgrade step: none.

- Chat keeps the dotted underline on metric names, not numbers. Hover over a number to see its source. New replies use currency symbols and fewer decimals. Upgrade step: none.

- Chat no longer asks who a new app is for before building it. It starts from what you asked to see, and offers sharing at the end. Upgrade step: none.

- Untitled notes no longer shift down when you edit an app. You can still add a title in the note’s Edit menu. Upgrade step: none.

- Tables and charts show readable SQL column names and round large numbers by default. Simple SQL aliases keep their units. App checks flag unclear labels and formats before sharing. Upgrade step: none.

- Removed optional Jev opening command discovery (`DIPPER_JEV_DISCOVERY`, `pnpm support --jev`, the preload activity line, and eval discovery variants). The base TypeSafe/Jev client, automatic write checks, and `grading: jev` eval grading remain. Upgrade step: remove `DIPPER_JEV_DISCOVERY` from `.env` if set, and reinstall `pnpm support` without `--jev` if you enabled it on macOS.

- Dipper Pi no longer opens Mac dialogs when you start a chat or make a draft. Permission cards still appear in Ask. Upgrade step: update the workspace and Mac checkout, rerun `pnpm support` with your usual options, and reload the extension.

- `cube.join.preview` and `cube.join.add` no longer require a dbt project or dbt mart metadata when join columns are named explicitly; Cube checks key uniqueness and runs a query across the join directly. Upgrade step: none.

- Closing a dialog from an app's "⋯" menu, such as Rename or Archive, puts keyboard focus back on the menu's button on the Apps page and on the app itself, instead of dropping it to the top of the page. Upgrade step: none.

## 0.9.1

- Apps now has one **New app** menu for editors with **Dashboard**, **Spreadsheet**, and **Driver tree** (as a full-page driver tree app), replacing the separate **New spreadsheet** and **New app** buttons. Upgrade step: none.

## 0.9.0

- Developers can compare chat answers on 100 Acme questions with a Jev scorecard that separates correctness, safety, command choice, efficiency and reliability. The baseline also catches missing replies and financial figures in refusals. Upgrade step: none.

- Breaking: Chat answers data questions directly and no longer copies dashboard charts into replies. Upgrade step: replace `answer.from_app` with `view.open` to open the original dashboard. To read the rows, use `app.get` to find the chart’s dataset ID and pass that ID and the filters to `dataset.run`. Use `answer.show` for a new chart.

- Developers can use `warehouse.query` for a read-only Snowflake SELECT through Cube, including quoted names, CTEs and `QUALIFY`. Upgrade step: none.

- Developers can preview and confirm a DuckLake copy to a bucket or back to disk in chat with `lake.move.preview` and `lake.move.start`. The host still activates the copy. Upgrade step: to enable moves, use a Pipelines version with `ducklake_relocation` and configure its move jobs.

- Select a bar or a dated line point and choose **Ask about this value**. When several series share a date, choose the series to attach. The dismiss button now shows keyboard focus like the action beside it. Upgrade step: none.

- Breaking: The CLI, chat and MCP now use one pair of commands to find and read guide pages. Upgrade step: replace `guide.list` with `docs.search {}` and read `pages` from the result. Replace `guide.get` with `docs.get` and read each available command's `name` from its hint.

- Chat leaves load and run commands out of its suggestions when Dagster is disconnected. Upgrade step: none.
- Load commands now refuse jobs missing from `load.list`, including maintenance jobs called by name. Upgrade step: none.
- Data lineage marks an overdue source as stale when its refresh is off, even if an audit is still on. Upgrade step: none.

- Chat distinguishes this week from last week, finds dates alongside metrics, and checks the first period of a comparison before requesting the rest. `dipper help query.run` lists the query options alongside an example comparing two periods. Upgrade step: none.

- Chat sends shorter instructions and tool descriptions to the AI model, leaving more room for the conversation. Upgrade step: none.

## 0.8.1

- Developers can unlist a dimension from chat, as they can a metric: `dimension.draft` takes `unlisted: true`. An unlisted dimension still works in apps and queries, but discover, a metric's split-by list, and Split by dimension stop offering it. Upgrade step: none.

## 0.8.0

- Dates on Discover's connector, data model and collection pages, a chat answer's note sources, and a sheet's change history are written in the workspace's time zone like the rest of the app, instead of the browser's, so a source turned on late in the evening no longer shows the day before. Upgrade step: none.
- Breaking: Developers can preview, change and undo load schedules in chat and Data health. `load.schedule.preview` and `load.schedule.apply` support custom times, pauses, staggering and dependencies. `load.list` shows editable calendars and eligible sources that can get a first schedule in Data health. `load.schedule` and `load.cadence.set` no longer switch companion audits. Upgrade step: upgrade Pipelines first for advanced timing, and switch each audit explicitly in scripts that used to rely on changing the refresh.
- Data lineage is easier to read: wires are darker and stay one colour, a selected card keeps its stale or failed border, names that start the same show their different endings, the focus card scrolls into view, and a search with no match offers to clear it or search the whole stack. When Dagster is off it says why raw tables are hidden. Small badge and caption text across the app now uses two sizes, 11px and 12.5px. Upgrade step: none.
- An app's editing header is two rows instead of four. Edit, Done, Undo, Review and Publish end the title row, a sketch's placeholder count sits beside the Draft mark and opens its counts, Promote all and "Add page callout", and the filters keep their own row with App context. Upgrade step: none.

- Ask Dipper how to do a task or what it can do for you. `docs.search` finds articles and commands available on your connection. `docs.get` reads the same articles as the docs site, which opens from Docs in the avatar menu and matches the version you run. Upgrade step: none.

- Data health no longer lists Lake Move and Lake Rollback as loads, so nobody starts a lake move with Run now. Upgrade step: none.

- The Loads card shows only Build models above the sources table. `load.list` now lists only the dbt build and loads of a source, so BigQuery Estimate and any other maintenance job, including ones Pipelines adds later, never show as a load or offer Run now. Upgrade step: none.

- Breaking: Discover shows active connectors first, then groups the rest by key status. Connector listings now include a `connector` summary with `active`, `total` and `key`. Their `status` reports key presence instead of unused counts. Upgrade step: reload open Discover tabs, allow the new field in strict catalogue readers and use `connector.get` for source dependencies.

- Suggested notes show the wording and who can see it, followed by Save note, Edit, and Dismiss. Upgrade step: none.

- Run `pnpm demo` to try Acme’s Promotion plan spreadsheet. Compare last week’s web orders with packing capacity, review a change before publishing and explore 30 Context notes across apps, charts, datasets, hubs, skills and the shared and personal libraries. Upgrade step: none.

- Data health shows the frequency you choose while it saves. If saving fails, you can retry
  beside the schedule. An off schedule stays off if its new frequency fails to save.

- Ask Dipper how much data a BigQuery read would scan, without starting a load. The estimate shows any separate deletion check. Upgrade step: use a Pipelines release with `bigquery_estimate`.
- Data health names a failed audit even after a refresh succeeds. Upgrade step: none.
- Reports no longer claim the time of a newer raw load. Statistics exclude separately built summaries unless you explicitly allow potentially incomplete periods. Upgrade step: set `meta.report_coverage: true` only on a [coverage cube that records successful report builds](docs/cube-conventions.md#coverage).

- Hosts can opt a client into `DIPPER_VERSION=nightly` and see the running commit in Settings → Stack and at `/version`. New and existing clients keep their numbered versions by default. Upgrade step: none.

- On phones, Dipper now shows the bird at its pond and asks you to open the link on a laptop or desktop. You can still connect and use Dipper in Claude or ChatGPT on your phone. Upgrade step: none.

- Visitors see Dipper’s pond during planned updates and restarts. Their page reopens automatically when Dipper is back. Upgrade step: none.

- Context notes use Dipper’s heading, reading measure, hairline sections, bordered action buttons, and overflow menu for downloading Markdown or removing a note. App cards keep Ask about this, Context, Alert me, and Export in one hover-revealed `⋯` menu. Upgrade step: none.

## 0.7.9

- Discover describes trial conditions using the reader’s metric labels. `example.create`, `example.get` and `example.share` can return `conditionInWords`. <!-- repairs 9e8856bab01f1bd64d749b397e2c11934aaa611c --> Upgrade step: none.

- Developers can choose a Codex model for each new chat in the Dipper Pi tab. The browser remembers the last choice. Upgrade step: update the workspace and Mac checkout, rerun `pnpm support` with your usual options, and reload the extension.

- Warehouse tab approvals no longer report changed data when tied rows come back in a different order. Upgrade step: none.

- Spreadsheet approvals summarize the purpose and affected tabs. They flag existing cells that will be replaced or cleared. The optional `purpose` field on `app.workbook.edit` supplies the action in the question. Upgrade step: none.

- Home no longer shows a sun or moon beside the greeting. Upgrade step: none.

- Routines that finish after a restart now show the correct cost and mark reports unread. Quiet runs show “Nothing new” without an unread dot. Upgrade step: none.

- In spreadsheets, Ask Dipper opens at 520 × 660 pixels when space allows and keeps the active range in a chip above the message text. Previously saved panel sizes still apply. Upgrade step: none.

- Keep a private working note for seven days and resume an unfinished investigation in a new chat while you still have access to the evidence. Upgrade step: none.

- Right-click a spreadsheet tab or use its menu to rename, duplicate, move, lock or delete it. Any editor can unlock an ordinary sheet. Right-click row numbers and column letters to insert, move or delete rows and columns. Drag a tab, selected rows or selected columns to reorder them. Sheet, row and column changes keep the grid open. Keep your place through imports, data refreshes and draft review. Undo the last sheet change from the header. Ask Dipper can make the same changes. Upgrade step: none.

- See how Shopify sales is defined, what it needs and which files differ before setting it up or reviewing updates in chat. Upgrade step: none.

- Browse connectors and see which sources are loading or unused. Developers can enter a key securely, start setup and confirm before turning a source off. Upgrade step: none.

- Try a routine or alert on your own data before scheduling it. Save a private example, share it independently, and open active controls from Library. Upgrade step: none.

- Create a personal skill in Discover, share a live version, or keep an independent copy. Submit a method for workspace approval and manage who can run it. Upgrade step: none.

- Ask a question from Discover or draft your own in chat. Share its wording and required data without sharing answers or granting access. Upgrade step: none.

- Request optional lower-cost wording for an overview. Dipper checks the same monthly AI limit as chat and reuses wording while the facts and permissions match. Upgrade step: none.

- Open Context beside an app to follow a chart to its metric and source. See decisions and stale assumptions without spending AI credits, or ask Dipper about the same selection. Upgrade step: none.

- Review Context health beside Data health, check connector field declarations and optionally schedule private chat digests. Upgrade step: none.

- Review suggested notes and preferences inline in chat or later in Context. Edit, approve or dismiss them before Dipper remembers anything. Upgrade step: none.

- See what a chat answer relied on. Mention a note with @, inspect its evidence or retry the question without that note for one answer. Upgrade step: none.

- Start blank notes of each type from Discover. Keep a private decision with a started collection without changing its checklist or verification. Upgrade step: none.

- Start or create a collection in Discover. Reuse apps, follow requests and return to your private checklist in Library or chat. Download the same progress as Markdown. Upgrade step: none.

- Keep notes on apps, components, datasets and other items. Review shared context and follow references. Deleting an app keeps linked notes as references with their original access. Upgrade step: none.

- Ask workspace developers for missing data in Discover. Review the recipients in chat or the app and track the request in Library. Upgrade step: for Dipper Pi, update the workspace and Pi together.

- Preview app templates with sample data. Save a layout privately, review before sharing, or turn one into an editable draft in Apps. Upgrade step: none.

- Keep Markdown notes in Personal or shared Context, search and download them, and review revisions, evidence, disputes and verification deadlines. Upgrade step: none.

- Open Discover to explore reusable work, preview sample dashboards and resume a featured collection. Save items privately and return to them from Library. Upgrade step: none.

## 0.7.8

- Ask Dipper keeps web reads outside scripts so each new site still needs your permission. Scripted changes now follow the same approval rules as other requests, including separate questions for access changes and warehouse tabs, and keep the exact email address you approve. Upgrade step: for Dipper Pi, update the workspace and Pi together.
- Retrying a chat message keeps new questions open and avoids saving attachments twice. You can retry a failed answer without repeating a completed change. Dipper can keep checking a finished job while an earlier question waits for you. Upgrade step: none.
- Routines that wait for approval or a load to finish now save the final summary and the full AI cost in one run. Upgrade step: none.

## 0.7.7

- Developer chat on the Mac no longer shows a wait for runs it cannot follow. Ask for an update to check a run. Reminders need a new workspace chat. Upgrade step: reinstall Dipper Pi on your Mac and reload the extension.

## 0.7.6

- Drag the top edge of Ask Dipper in a spreadsheet to resize the panel. Your browser remembers the height. Double-click the edge to reset it. The selected cells now have more space above the message box. Upgrade step: none.
- Keep Refresh visible on narrow spreadsheet screens when warehouse data is stale. Open the source details to see when it last refreshed. Upgrade step: none.
- Dipper Pi uses the same Ask commands and permission cards as workspace chat. Ask can switch your theme, open a tagged app, follow a skill, show a chart and work with attachments. Upgrade step: update the workspace, reinstall Dipper Pi from the same version on your Mac, then reload the extension.
- When you try to rename or remove `pii` or `lake` as a group, Dipper now explains that it is a built-in scope. Upgrade step: none.

## 0.7.5

- Refresh a warehouse tab without moving existing references. Review affected formulas before rows or periods disappear, and see when a refresh failed. Upgrade step: none.
- Ask Dipper for a warehouse tab. Preview the metrics, filters and dates, then add a read-only table or monthly pivot. Make an editable copy when everyone in the workspace can read the data. Upgrade step: none.
- Preview a CSV and import it as an editable spreadsheet tab. Leading zeros and formula-like text stay intact. Upgrade step: none.
- Name a spreadsheet range, link its published values from another workbook and protect the inputs that feed it. Review shared drafts before publishing while formatting and independent edits save immediately. Upgrade step: none.
- Select cells in a spreadsheet and ask Dipper to explain or change them. Review the exact edits before approving and ask which formulas changed. Upgrade step: none.

## 0.7.4

- Expand View activity on the first reply to see which commands Dipper preloaded or why it continued without them. Upgrade step: none.
- Dipper Pi on macOS asks once per chat. Send follow-ups in the Ask box with Enter or Send. Each draft still needs approval. Upgrade step: update the workspace, then reinstall and reload Dipper Pi.

## 0.7.3

- Developers on macOS can use `pnpm support` to set up a Chrome tab for Ask with their existing Pi Codex login. The hosted workspace still runs its commands. Add `--jev` to opt into command suggestions with a separate Mac TypeSafe setting. Upgrade step: none.
- Chat can now look up up to three relevant commands before answering your first message. To opt in, set `DIPPER_JEV_DISCOVERY=1` alongside the TypeSafe key and restart the chat server. This shares opening text and permitted command summaries with TypeSafe. Upgrade step: none.

## 0.7.2

- Create a spreadsheet in Apps, add sheets, and use formulas across tabs. Values and formatting save as you work. Share and lock it from the app menu. Upgrade step: none.

## 0.7.1

- The Python sandbox now uses Python 3.14.10 and builds from pinned images with only its runtime and dependency files. Upgrade step: none.

## 0.7.0

- Breaking: Cube receives only Cube and warehouse settings from the client's file. Upgrade step: [check custom settings and recreate Cube](docs/new-client.md#check-the-settings-cube-reads).

## 0.6.1

- Dipper's sign-in database now uses PostgreSQL 18.7. Upgrade step: [back up the database and check the PostgreSQL migration notes](docs/new-client.md#upgrade-the-sign-in-database) before restarting.

## 0.6.0

- Breaking: Dipper saves the approved hosts inside each custom pipe's encrypted key and protects a published pipe when a draft changes hosts. Upgrade step: pin Pipelines and its contract with pipe host checks before saving keys. [Confirm existing custom pipes' hosts](docs/new-client.md#share-source-credentials-with-dagster) during migration.

## 0.5.3

- Saving or removing a source key now waits for other workspace changes. Turning on a source checks its key again before committing. Upgrade step: none.

## 0.5.2

- Reopening a chat updates its source key status and removes forms that no longer match the destination or your access. Upgrade step: none.

## 0.5.1

- Paste a JSON source key into a masked field or choose a file on your device. Dipper receives the key only when you save it. Upgrade step: none.

## 0.5.0

- Breaking: a bucket reader needs a private settings file outside the client repo. Upgrade step: [check the bucket key file and Docker access](https://github.com/ask-dipper/dipper/blob/v0.18.0/dipper/docs/new-client.md#bucket-backed-ducklake) before a restart or lake move.

## 0.4.0

- Breaking: a client's web log, listener and server lock are private to the hosting account. Upgrade step: [check the data directory and existing web files](docs/new-client.md#keep-settings-files-private) before restarting.

## 0.3.7

- Customer clustering prepares categorical traits and compares candidate groups faster. Upgrade step: none.

## 0.3.6

- Customer clustering and driver analysis use less memory and prepare large samples faster. Upgrade step: none.

## 0.3.5

- Large queries and CSV downloads can now use the native reader when Cube sends numbers without quotes. Upgrade step: none.

## 0.3.4

- Large queries with many numeric measures return faster when the native Cube reader is installed. Upgrade step: none.

## 0.3.3

- Dipper limits sign-in and OAuth request bodies to 1 MiB, including streamed forms. Upgrade step: none.

## 0.3.2

- Short anomaly checks, trends with a chosen season and customer comparisons using only categories start faster. Upgrade step: none.

## 0.3.1

- Comparing customer groups runs faster and uses less memory for traits such as channel and region. Upgrade step: none.

## 0.3.0

- Hosted code runs, statistics and offline Python pipe tests require an isolated runtime. Upgrade step: [configure the sandbox runtime](docs/new-client.md#isolate-code-runs) to use these commands.
- Breaking: the stack refuses shared or linked settings files. Upgrade step: [check the owner and permissions of each settings file](docs/new-client.md#keep-settings-files-private) before restarting.
- CSV downloads without time buckets start faster on large results when the native reader is installed. Upgrade step: none.

## 0.2.2

- Hosted chat no longer uses a developer’s personal Pi login or default model. Upgrade step: [set a provider API key and the client’s primary model](docs/new-client.md#run-the-live-web-app-as-a-service) to enable hosted chat.
- Statistics start faster by loading only the method each question needs. Upgrade step: none.
- Each persistent stack gets a private sign-in database password. Upgrade step: [back up the database and restart the stack](docs/new-client.md#upgrade-the-sign-in-database) before starting the web app.
- Anomaly detection uses less memory and runs faster on long histories without a seasonal pattern. Upgrade step: none.

## 0.2.1

- On hosts with Rust, large SQL queries and CSV downloads use less memory when reading results from Cube. Upgrade step: none.

## 0.2.0

- Large CSV downloads with multibyte text finish when the browser requests an uncompressed file. Upgrade step: none.
- Chat keeps the newest answer in view as it loads, unless you scroll up to read earlier messages. Upgrade step: none.
- Home finds its metrics faster. Search and chat respond faster as you type. A dotted capital İ no longer freezes suggestions. Upgrade step: none.
- Apps and hubs fetch their contents while the page loads. Dipper loads the chat editor, charts, and tables as needed. Upgrade step: none.
- Reports with many time buckets and comparisons spend less time filling gaps and formatting dates. Upgrade step: none.
- Removing someone in Dipper ends their sessions across browsers. Adding them back requires a fresh sign-in. Upgrade step: none.
- Removing someone in Dipper also revokes their connected apps. They must approve each app again if they return. Upgrade step: none. Sign-in adds an optional account field at startup.
- Breaking: hosted sign-in and page addresses require HTTPS. Upgrade step: set `DIPPER_PUBLIC_URL` to the proxy’s HTTPS origin and keep `DIPPER_WEB_URL` on loopback. Use only a scheme, hostname and optional port.
- SQL over large numeric queries reads Cube results directly into columns on hosts with Rust. Upgrade step: none.
- Chat and connected AI tools spend less time masking contact details, especially in results with long identifiers. Upgrade step: none.
- Large CSV downloads use a faster reader on hosts with Rust. Upgrade step: none.
- Long conversations update faster as Dipper replies. Upgrade step: none.
- Driver trees keep your zoom when a branch finishes loading and release old branch data when you change filters. Upgrade step: none.
- Typing on the Apps page updates matching rows faster in workspaces with many apps and hubs. Upgrade step: none.
- Changing filters in an app uses less memory. Charts finish drawing without redrawing each time another card loads. Upgrade step: none.
- Home and app pages make fewer requests for chat suggestions and pinned items. Upgrade step: none.
- Bar and scatter charts draw faster and use less memory when they show many values. Upgrade step: none.
- Large tables, metric lists, and charts in chat open faster. The browser also uses less memory for metrics with the same breakdowns. Upgrade step: none.
- Dipper opens apps, hubs, and pinned items faster in workspaces with many files. Upgrade step: none.
- The CLI and local MCP server start faster and use less memory. Dipper also starts faster when chat is off. Upgrade step: none.
- Dipper compresses large query results, metric catalogs, and CSV downloads for browsers. Large CSV exports also use less memory. Upgrade step: none.
- Large tables open and scroll faster and use less memory before you sort them. Upgrade step: none.
- Trend analysis uses less memory and runs faster on long histories, including seasonal confidence calculations. Upgrade step: none.
- Dipper moves large numeric results into SQL in batches and stays responsive while loading them. Upgrade step: none.
- Large SQL queries use less memory and ask you to retry if Cube changes the columns partway through a read. Upgrade step: none.
- The browser downloads smaller files to open Dipper and reuses unchanged scripts and styles on return visits. Upgrade step: none.
- Large queries and repeated reads in the same request spend less time checking and preparing rows. Upgrade step: none.
- Queries check freshness faster when their sources load on different schedules. Upgrade step: none.
- Open an email sign-in link in another tab and the first tab returns to the page you asked for. Signing out from the account menu returns all open Dipper tabs in that browser to sign-in. Upgrade step: none.
- Dipper keeps source key notes private and refuses unsafe credential paths. Upgrade step: check that the settings directory is outside the client checkout, only its owner can write it, its `.dipper` subdirectory is private and the directories and files aren't links. See [source credential setup](docs/new-client.md#share-source-credentials-with-dagster).
- Breaking: Only a developer signed in to Dipper’s web app can save a source key. The form checks that its destination hasn’t changed before saving. Upgrade step: refresh open forms and use the web app for new keys. The CLI and local user picker no longer accept them. Existing keys and scheduled loads are unchanged.
- Conversation databases, attached CSVs and saved drafts now use owner-only permissions. Upgrade step: run the CLI and web app as the same user and keep their data on encrypted storage.
- Breaking: Dipper encrypts source keys for Pipelines ingestion and refuses to save them without a compatible contract and public key. Upgrade step: [prepare a new settings folder](docs/new-client.md#share-source-credentials-with-dagster) with the upgraded Pipelines release before enabling saves. Existing files are never converted in place.

## 0.1.28

- Editors can add notes and section headings, duplicate and delete cards, reset formatting, and change KPI dates, sparklines, targets and which direction is better. Undo restores changes. Editing hides downloads, alerts and Ask about this. Section headings now have a fixed height, so older layouts may tighten. Upgrade step: none.

## 0.1.27

- Dipper’s `build-app` skill now guides chart choices and checks drafts for clear labels, comparisons, section dividers and layout before showing them to you. In chat, it also asks Dipper to inspect a screenshot after publishing. Upgrade step: none.

## 0.1.26

- Select a dated point on a published line chart and choose “Ask Dipper about this” to attach the value, dates and filters to a chat question. Upgrade step: none.

## 0.1.25

- Navigation highlights glide between tabs, search unfolds from the top bar, and the bird looks toward a nearby pointer. Home trends draw in with their numbers. Chat, checklist steps, and Data health groups give clearer feedback. These movements respect reduced motion. Upgrade step: none.

## 0.1.24

- Changing a load's cadence or time now reads recent runs only for that load. This reduces waiting and avoids 15-second timeouts caused by fetching every load's history. Upgrade step: none.

## 0.1.23

- Developers can now read existing SQL snapshots with `dbt.snapshot.get` and draft comparison column changes with `dbt.snapshot.edit`. Check, preview and publish them as `dbt.snapshot`. Upgrade step: none.
- `load.cadence.preview` and `load.cadence.set` now report the recommended cadence and whether runs can overlap for library sources. Upgrade step: none.

## 0.1.22

- After Pipelines 6 switches the lake, set `DIPPER_CLIENT_DIR` to the client repo and run `stack/lake-reader.sh bucket s3://bucket/prefix/ /absolute/reader.json` or `stack/lake-reader.sh disk volume` from Dipper. Use the exact prefix or volume from Pipelines. Set a file-backed `DIPPER_READY_QUERY` first. Only run `lake-cutover finish` after the reader succeeds. On failure keep launches paused, correct the settings and repeat the reader step.

## 0.1.21

- Extending a source's history, changing how often it loads, and turning a source on no longer fail with "Dagster didn't answer within 15 seconds" on a stack whose code location takes longer than that to reload. Dipper now waits up to a minute for the reload. Before, it gave up, put `client.yaml` back, and left Dagster briefly showing the new setting. Upgrade step: none.

## 0.1.20

- Claude Desktop and other MCP hosts can now use Dipper's `edit_app` tool without rejecting it for an oversized schema. `edit_app` now lists its ops by name and points to `command.describe` for each op's fields, shrinking its schema from ~123 KB to ~3.5 KB while keeping full validation when it runs. Upgrade step: none.

## 0.1.19

- A developer can now use Dipper from a coding agent on their own machine, such as Claude Code or Cursor. `pnpm --silent dipper mcp --as <email>` serves Dipper's MCP tools over stdio on a new developer profile, which adds the data stack, modeling, routine, and access commands to what Claude and ChatGPT get. `--profile analyst` offers exactly what they get, and `--read-only` changes nothing. `/mcp` is unchanged and still offers only the analyst commands. Entering a source's key, tokens, and code runs stay off every MCP connection. Upgrade step: none.
- The chat now picks up by itself after it publishes a dbt model, snapshot, or seed. Dipper follows the build the publish starts, shows the wait, and carries on with the next step when the build ends, where a person used to have to write again. On the CLI, `draft.publish` takes `--wait`. Upgrade step: none.

## 0.1.18

- The chat no longer expands to a full page on its own. Running a skill that builds something, a wide answer, New app, and Home's Build an app all leave it docked beside the page. The Expand button and G, J, then E still make it a full page when a person wants one. `skill.list` and `skill.get` now mark the skills that build something with `builds` in place of `fullPage`.

## 0.1.17

- A sketch's callouts now sit on top of the card they are pinned to and are never cut off. A note too tall for its card, such as a long one on a KPI, starts under the card's title and hangs over its bottom edge, where it used to lose its first lines and cover the title. While editing, + Callout sits above a card's notes. Upgrade step: none.

## 0.1.16

- On the Data health page, "How often" now stars the cadence Dipper recommends for a standard connector: the fastest the source allows, but no faster than hourly. Faster cadences carry an alert, and picking one says "At this speed, runs can overlap". Upgrade step: none.

## 0.1.15

- On a local Codex chat started with `DIPPER_ULTRAFAST=1`, a Developer can now choose Ultrafast on the AI models OpenAI serves at that speed (GPT-6.2 Sol, GPT-6.2 Astra, GPT-6.1 Sol, and GPT-6 Astra). The bolt at the top of the chat now steps through the speeds the model offers: Standard, Fast (orange), and Ultrafast (orange, filled in). Ultrafast is off unless that setting is on. A conversation that had Fast on keeps it. Upgrade step: none.

## 0.1.14

- Home now shows people what Dipper can do. Under the ask box, "Get to know Dipper" lists a few things to try for the person's role, such as running a skill or setting an alert, and checks each off once done. Afterwards it becomes "New things to do in Dipper", up to three things they haven't tried, each of which they can hide. Under an answer in the chat, Alert me and Repeat this… start an alert or a routine from it, and admins and developers also get Save as a skill. A Home tile offers "Why did this change?" on hover. Upgrade step: none; the web server adds the `home_offer` table when it starts.

## 0.1.13

- On the Data health page and in chat, a cadence Pipelines adds, such as every 30 minutes, now reads in words ("Every 30 minutes") in place of its name in `client.yaml` (`every_30_minutes`). Giving a source its first schedule at such a cadence now also sees the new schedule arrive, where it used to take the schedule back out. Upgrade step: none.

## 0.1.12

- A driver tree no longer hides a large mismatch under a rate or ratio. When a parent below 1, such as a 3% conversion rate, had children that combined to something far from it, the gap was filed under Other (unattributed) as if it were small; it now reports as unreconciled, and `app.check` notes it. Upgrade step: none.

## 0.1.11

- A full-page driver tree now draws a waterfall across its top: one bar for each driver showing, from the largest increase to the largest decrease, ending on the net change. Each card shows what it contributed as an amount and a bar, in place of the pills on the connecting lines, so contributions can be compared across the tree. Titles wrap to two lines, cards that barely moved the result step back, and the tree stays fitted to the screen as branches load and after Expand all. Upgrade step: none.

## 0.1.10

- A driver tree's contribution amounts now add up at every level. A node can set `relation: formula` with the arithmetic that makes it from its children, such as `gross_per_unit * (1 - discount_rate - refund_rate)`, and each child's share of the change adds up to the parent's exactly. Under a product, quotient, or formula whose children don't quite make the parent, an `Other (unattributed)` branch shows the gap, as it already did under a sum. Breaking: a `directional` branch no longer shows estimated amounts (the ones marked ≈), which didn't add up to the parent and could credit a small rate change with more than the whole move; it shows `~` and each driver's own change. `app.check` now notes a node whose children don't add up, and the relation that fits. Upgrade step: none; to get amounts back on a directional branch, ask Dipper to give it an exact relation.

## 0.1.9

- On a phone, the Data page's card heading now shows the name of the cube, model, or table, with the Columns, Rows, SQL, and Lineage switch folded under it. Before, the name was cut to nothing under about 520 px and the switch could run past the card's edge (#208). Upgrade step: none.
- Pages load less code first: the ask box's editor now downloads when an ask box first shows, and the Markdown parser with the first answer, so the first download is about 40% smaller (590 kB, from 1,035 kB) on a page opened with chat closed (#213). The ask box shows its outline for the moment its editor takes to load. Upgrade step: none.
- In chat, discarding an app's draft, or restoring an earlier version over one, now has to name the version of the draft Dipper read, as publishing does. Dipper's question says which changes would be thrown away, and if someone changes the draft before you press Allow, the discard is refused and the draft is kept (#211). The CLI and external MCP can still leave the version out. Upgrade step: none.

## 0.1.8

- In chat, metrics, segments, and dimensions published together now land in one commit, all or none, so drafts that rely on each other can be published from chat. A direct `draft.publish` with `drafts` asks in Dipper's own words with what each draft changes, and a draft published alone before what it relies on says to publish those first (#194). Upgrade step: none.
- Discarding an app's draft, and restoring an earlier version over one, now refuse when someone else changed the draft since you looked, and show it as it is now, so a change you didn't see isn't thrown away (#107). `app.discard` and `app.restore_version` take the draft's `version`. Upgrade step: none.
- An admin or developer without the `pii` scope now sees the emails of the people in `access.yaml` in chat and through the external MCP, so they can manage access there. Customer emails and phone numbers stay masked for them (#10). Upgrade step: none.
- `draft.preview` of a cube's edit now shows each changed metric's numbers as they are now and as
  the draft makes them, over the last 30 completed days and 12 completed months, in chat and on the
  Data page (#49). Upgrade step: none.
- Developers can change a Cube view written by hand from chat and the CLI: `cube.view.get` reads its file, `cube.view.edit` drafts a change to its text, and `draft.preview` and `draft.publish` with the kind `cube.view.edit` check it in Cube and commit it. The draft says which fields the view gains or loses and which groups would see more or less. `cube.view.remove` also removes a hand-written view that has its file to itself (#47). Upgrade step: none.

## 0.1.7

- On Settings > People, arrow keys in a person's role list now only move through the roles.
  Space or a click picks one. Before, each arrow press saved the role it landed on, so reading
  down the list by keyboard changed the person's role each time. Upgrade step: none.

## 0.1.6

- Dipper can save and replace source and pipe credentials so Dagster can read them without granting
  access to other users. Upgrade step: if the services run as different users, [set up the private
  settings folder for Dagster group access](docs/new-client.md#share-source-credentials-with-dagster)
  before adding or replacing credentials.

## 0.1.5

- Apps and chat answers can show branching paths as Sankey charts, with counts for observed transitions between ordered stages (#45). Upgrade step: none.
- Developers can correct or add a row in a Dipper-managed seed through chat, then check and publish the draft without uploading another CSV (#48).
- `dbt.edit` and `draft.publish` now refuse a SQL hook or `sql_header` that reaches a model's YAML
  entry through a YAML alias, a `<<` merge key, a `+`-prefixed key, or a model version's `config`.
  Upgrade step: none.
- `view.screenshot`, `export.app` (PDF/PNG), and chat answer PNG downloads now work on hosted
  deployments with sign-in (`DIPPER_PUBLIC_URL` + `DIPPER_AUTH_SECRET`), authenticating the
  headless browser with short-lived, read-only render tokens instead of the local person picker.
  Upgrade step: none.

## 0.1.4

- Added `dbt.get` and `dbt.edit` for surgical `old -> new` edits to existing dbt model SQL and YAML
  files (and open dbt drafts) under the unified `dbt` draft kind, preserving comments, formatting,
  and extra YAML keys, and widened `draft.get` and `draft.preview` output for kind `dbt` to
  include file-based drafts and server-derived `columns`. Upgrade step: none.

## 0.1.3

- `combo` and dual-axis `line` charts now support `y_axis` (left) and `right_axis` (right) `min`/`max` bounds, dual-axis auto-scaling refines tick steps (including `2.5` steps for rates/shares and large values so `0–100%` lines no longer jump to `200%`), and the Edit menu now lets editors adjust `Min`/`Max` axis bounds on single- and dual-axis charts. Upgrade step: none.
- `stacked_bar` and `stacked_area` charts now support `percent: true` for 100% stacked charts (in apps and chat answers, including `horizontal: true` on `stacked_bar`), derived SQL columns can now stack, and `app.check` reports a `note` whenever a stacked chart falls back to unstacked or drops 100% stacking. Upgrade step: none.

## 0.1.2

- DuckLake clients can query data in S3-compatible storage through Cube and the Data page
  (#176). Upgrade step: follow [bucket-backed DuckLake setup](https://github.com/ask-dipper/dipper/blob/v0.18.0/dipper/docs/new-client.md#bucket-backed-ducklake)
  to configure the reader and update an existing client’s Cube driver factory.

## 0.1.1

- Admins, developers, and Dipper's support account can see the running Dipper release and, when
  configured, the pinned Pipelines version with update status and newer release notes in Settings →
  Stack (backed by `stack.get`). Upgrade step: none.
- UI polish: Home app and metric card titles now wrap to two lines, the chat Recent conversations
  menu scrolls internally so its bottom actions stay visible, and Data Health schedule labels wrap
  instead of overlapping the Last run column. Upgrade step: none.

## 0.1.0

- Breaking: History trim now shows the warnings published by Pipelines for the selected source. Upgrade step: Upgrade Pipelines to v5.2.0 or later before starting a preview or applying a trim. Prior runs remain readable (#16).

## 0.0.8

- A client’s web app serves the browser and MCP view built once for its pinned Dipper release.
  Local web commands retain hot reload (#175). Upgrade step: pin this release before running
  `pnpm client:restart` with the updated launcher.

## 0.0.7

- `app.edit` now supports node-level driver tree operations (`driver_tree.node.add`,
  `driver_tree.node.update`, `driver_tree.node.remove`, and `driver_tree.node.move`) keyed by node
  id, without resending the full tree (#169). Upgrade step: none.
- `metric.draft`, `segment.draft`, and `dimension.draft` now resolve references against open metric
  and dimension drafts and report `reliesOn`, `draft.preview` runs metrics that depend on other
  drafts, and `draft.publish` accepts `drafts` to check and publish related drafts together in one
  commit (#170). Upgrade step: none.
- `dipper export.app` accepts `--out <path>` to write the decoded PNG or PDF directly to disk and
  print path, type, size, and dimensions without base64 on stdout (#171). Upgrade step: none.
- `mart.rows` now supports `columns`, `where` filters (using query filter operators), `order`, and
  `group_by` with `count` (#172). Upgrade step: none.
- CLI ergonomics improvements: `query.run` hints the cube's date and time dimensions when a
  `timeDimensions` field is missing, `discover` accepts `query` as an alias for `text`, `app.check`
  and `app.draft.get` report driver tree depth and remaining levels, and `app.publish` notes when a
  newly published app is still private to the owner and admins (#173). Upgrade step: none.
- `dipper help app.edit` now prints a short overview by default (under 150 lines) with drill-down
  pages and validated examples via `--op`, `--component`, `--dataset`, `--input`, and `--schema`,
  and collapses recursive `driver_tree` node schemas so the node shape appears once (#178). Upgrade
  step: none.
- Chat answers now show readable plain text while the Markdown renderer loads, so agent messages no
  longer appear as blank white bubbles after an upgrade or restart. Upgrade step: none.

## 0.0.6

- Driver trees now show each link's impact in root units by default on currency-rooted trees (with
  `impactUnits: "parent"` available for per-parent views and `≈` on directional estimates), show
  each card's prior-period value when comparison is on (including in exports), and open the hover
  card from anywhere on the card while suppressing it during canvas panning (#168). They also report
  a validation problem when a node's dataset reads a comparing date input without `compare: true`
  (#164), preserve the minus sign on share-of-parent pills for subtracted children under a
  `signed_sum` parent (#165), and round edge pills under count-like parents to whole numbers unless
  the parent sets `decimals` while keeping exact figures in the hover card (#166). Upgrade step:
  none.

## 0.0.5

- Fix: Dipper reads the Pipelines 5 contract without breaking source and load controls. Pipelines 5
  handles its own history-trim lock; Dipper still sends the required tag on Pipelines 4. Upgrade
  step: none.

## 0.0.4

- Driver trees now auto-compact node figures and root deltas to K/M/B from 10K up (unless
  `compact: false`, keeping exact figures in the hover card), auto-compact connector deltas from 1K
  up with consistent 1-decimal compact plain numbers and full cents on small currency values, remove
  `pp` suffixes from connectors, and express `directional` (`~`) connector contributions in the
  parent node's units. Upgrade step: none.

## 0.0.3

- A client can pin Pipelines' nightly build with `TOOLKIT_VERSION=nightly` in its `toolkit.env`.
  `pnpm client:restart` runs it when the machine's nightly images match Pipelines' `nightly` tag,
  and `toolkit.get` reports the newest release and the changes nightly has beyond it. Upgrade step:
  none.

## 0.0.2

- Each push to `main` with entries here becomes a release once every check and test passes: CI
  raises `VERSION`, moves the entries under it, tags `v<version>`, and publishes a GitHub release
  that says whether the upgrade is a restart only or needs steps. `pnpm release` is gone. The web
  app answers `/version` with the release it runs, to anyone, and `dipper --version` prints the
  release instead of 0.0.0. Upgrade step: none.

- Admins can save or clear shared palette slots for individual chart series in chat or the CLI
  using `theme.series.set` (#39). Upgrade step: none.

- Routine scheduling continues while earlier turns are still running. Shutdown stops dispatch
  and bounds the wait for the current scheduling pass (#103). Upgrade step: none.

- Chat reconnects when its stream closes during a restart or a temporary server failure (#102).
  Upgrade step: none.

- Web writes finish or recover after the browser disconnects. Downloads and other reads still
  stop when their caller leaves (#99). Upgrade step: none.

- Settings commits bulk role changes together. If one change is refused, every role stays as it was
  (#100). Upgrade step: none.

- Chat shows plain words for chart color reads and app draft undo (#106). Upgrade step: none.

- Data health keeps slow reads running across poll ticks so their results can reach the page (#101).
  Upgrade step: none.

- Background draft checks on app pages no longer count as command usage (#104).
  Upgrade step: none.

- A sketch leaves placeholder status unknown when its gap check fails and retries after a write
  (#105). Upgrade step: none.

- App and hub select inputs can opt in to multiple values with `multiple: true` (#36).
  Upgrade step: none.

- History trim previews require write access because they start two Pipelines runs. Chat and
  `--wait` now follow both (#14). Upgrade step: use a signed-in session or the local CLI to
  start a preview.

- The History dialog shows when a trim is unverified and keeps start and cancel controls available
  to Developers (#98). Upgrade step: none.

- Downloads and paged SQL explain when grouping by personal data prevents them from reading
  every row without the `pii` scope. Explicit filters and sorts on personal data are still
  refused (#8). Upgrade step: none.
- People without the `pii` scope can no longer give a `dateRange` or `compareDateRange` on a
  time dimension flagged as personal data; the query is refused, as a filter on it is. Grouping by
  it still shows `[hidden]` (#7). Upgrade step: none.
- `dbt.remove`, `dbt.seed.remove`, and `dbt.cleanup` are refused, naming the snapshot, while a
  dbt snapshot watches the model or seed, and `dbt.cleanup.list` leaves such a model out (#12).
  Upgrade step: none.
- A pipe can no longer be named so its key file is a library source's connection's, such as
  `bigquery_vendor` for BigQuery's connection `vendor`: `source.pipe.draft`, `draft.check`, and
  `draft.publish` refuse the name, and `source.key.remove` and `source.key.set` leave that
  connection's key alone. A library key is never set or removed over the key of a pipe
  `client.yaml` lists with the same file (#13). Upgrade step: none.
- `hub.get` gives an editor only the hub's apps they can see, with a `hidden` count of the
  others, and `hub.save` keeps those others where they were. While a hub holds apps the editor
  can't see, its filters keep their names, types, and order. `hub.save` refuses to replace a hub
  the editor can't see, or to leave them no tab to open (#11). Upgrade step: none.
- `load.list` and `load.start` exclude drop jobs declared by the client's Pipelines release,
  including ones added after Dipper shipped (#15). Upgrade step: none.
- Editors can ask Dipper to list the saved versions of a hub and restore a removed hub from
  a version whose apps they can see (#37). Upgrade step: none.
- App datasets and saved chat answers can use nested `or` and `and` filters, including values
  from app inputs (#42). Upgrade step: none.
- Editors can ask Dipper to copy a published app into their own private draft for review
  and editing (#43). Upgrade step: none.
- Hub history, hub restore, and app copy are available in Dipper’s chat, web session, and
  CLI. The external MCP command list is unchanged. Upgrade step: none.
- An app's dataset can name Cube segments, such as `orders.returning_customers`, beside its
  filters, so an app filters by a segment the model publishes instead of repeating it. The agent
  adds them with `app.edit`, an answer whose query used one can be added to an app, and renaming
  or removing a segment finds the apps that use it. Upgrade step: none.
- Exports and screenshots give a connected page its full drawing timeout instead of treating
  slow page resources as a failure to connect. Upgrade step: none.
- A client's `dipper.env` names the one machine that runs it, as `DIPPER_HOST=<hostname -s>`.
  `pnpm client:restart`, `pnpm web`, and every stack command run with `DIPPER_CLIENT_DIR` refuse
  on any other machine and name the right one; without `DIPPER_HOST` they warn and go on. `pnpm
  client:new` writes the machine it runs on. Acme runs anywhere. Upgrade step: run `hostname -s`
  on the machine that runs each client, add `DIPPER_HOST=<name>` to its `dipper.env`, and commit it.
- A client's `dipper.env` can name its live web app's systemd `--user` service, as
  `DIPPER_WEB_SERVICE=<name>.service`. `pnpm client:restart` then runs that service from the pinned
  release, through a drop-in it writes, instead of a web app of its own on port 5173. Linux only.
  It refuses to replace an `override.conf` it didn't write, or one another client's restart wrote,
  and refuses while another drop-in sets the service's `ExecStart`. Upgrade step: none, or add
  `DIPPER_WEB_SERVICE` to a client whose live web app is a service; once, move the settings of a
  hand-written `override.conf` in that service's drop-in folder to another drop-in, or delete it
  if it only ran Dipper.
- A restart that reuses the Dipper process ID can recover a repo lock left by the previous
  process immediately (#18). Upgrade step: none.
- A client's second web server refuses to start and names the one that runs, since two write the
  same chats and break each other's. Acme's worktrees still each run one. Upgrade step: none.
- A client's Dipper stack starts again after its machine restarts, and the live web service that
  `pnpm client:restart` manages waits up to two minutes for the client's Postgres instead of
  failing at once. Acme's stack stays stopped. Upgrade step: run `pnpm client:restart <client>`
  once on this release.
- Cube edits warn when a member that explicitly says it is public disappears because a sibling
  cube is removed or the member changes kind (#24). Upgrade step: none.
- In sketch edit mode, editors can add, change, and remove callouts pinned to the page or
  a placeholder card (#38). Upgrade step: none.
- Editors can set, replace, or clear a published app's description through chat or
  `app.set`. Publishing an open draft keeps description changes made since it opened (#35).
  Upgrade step: none.
- Before the chat changes an app's description, it asks "Change the description of Weekly
  sales?" or "Remove the description of Weekly sales?" instead of "Change the settings of Weekly
  sales?" (#35). Upgrade step: none.
- Editors can also add, change, or remove an app's description from its settings menu (#35).
  Upgrade step: none.
- `pnpm client:new` generates client files with the same tagged Dipper release that it pins
  in `dipper.env` (#27). Upgrade step: none.
- Publishing an app or checking a sharing change leaves other workspace edits free to run
  while Cube answers. If the draft or app file changes during that check, Dipper asks the
  editor to retry (#17). Upgrade step: none.

## 0.0.1

- The first release: commands, the web app with chat, the `dipper` CLI, and MCP, on a client
  repo of `access.yaml`, `dipper.config.yaml`, a Cube model, and dbt over Pipelines' staging.
  Each client now pins its Dipper release in `dipper.env`, and `pnpm client:restart` runs that
  release from a checkout of its tag in `~/.dipper/releases/<version>` instead of the working
  tree. `pnpm client:new` writes the pin. Upgrade step: add `DIPPER_VERSION=0.0.1` to a new
  `dipper.env` in each existing client's repo and commit it, after this release is tagged.
- The agent always asks before `event.publish` and `skill.publish`, which can change who sees
  them, and a routine is never granted a call that changes who sees something (#2).
- In a turn Dipper started, such as a routine, a write is judged on the person's own
  instruction, not on an older typed message (#3).
- Internal only, with no change a person would notice: lists in a sentence come from one helper,
  also in the web app (#5), and one test says whether a history load hasn't ended (#6).
