---
title: Build and use a custom app
for: everyone
commands: [app.custom.create, app.custom.edit, app.custom.get, app.custom.check, app.custom.interact, app.custom.test, app.table.find, app.table.restore, app.draft.get, app.publish, app.discard, app.history, app.restore_version, app.set]
---

# Build and use a custom app

A custom app is for interactive tools that go beyond a standard dashboard or
spreadsheet — a retention workbench with team notes, a Black Friday discount
and margin simulator, a visual segment builder, or a full-screen office wallboard.
You describe the tool in chat, try an isolated live preview beside the
conversation, and publish it to **Apps** when it’s ready.

A custom app owns the page below Dipper’s header (and can expand to full screen)
and may use its own layout and visual styling while still reading governed
metrics, keeping team records, and running isolated Python. Developers
and agents writing custom app code can read the full `@dipper/app-sdk` method
signatures, table schema format, and Python contract in the
[Custom app SDK](custom-app-sdk.md) guide.

To give one card of an ordinary dashboard its own code, use a
[custom component](custom-components.md) instead. It can save records, run Python and ask for actions too.

**Who can do this:** Viewers can open custom apps shared with them, interact
with controls, save their own personal preferences, and run allowed Python
functions. Creating, editing, and publishing custom apps takes an editor or
developer who can open the app (unless the owner has locked it, which restricts
edits to the owner and admins).

## Create a custom app from chat

1. Start from a question or choose **Apps → New app → Custom app** to open
   chat with a starter prompt. Describe the interaction you want, for example:

   > Build a customer retention workbench with LTV and dormancy sliders, a
   > sortable directory, and shared team outreach notes.

2. Dipper builds the first version in a private draft and shows a **Preview**
   card in chat. Open it to test the live app in a split pane beside the
   conversation — sliders, filters, and custom charts respond immediately
   without another AI call.
3. Ask for adjustments in plain words: add a shared table for team notes or
   saved scenarios, wire in a Python Monte Carlo calculation, or change the
   visual theme. Draft previews read and write isolated scratch storage so
   experiments never touch live team records. A line above the preview marks
   it as **Draft data**.
4. When you’re ready to share or keep it, open the app page and choose
   **Review**. Check the automated safety checks, declared capabilities
   (datasets, tables, Python functions, and allowed Dipper actions), and any
   table schema changes. If you entered records in the draft, choose whether to
   [copy them to the live app](#keep-the-records-you-entered-in-a-draft). Then
   choose **Publish**.
5. [Choose who can open the app](share-an-app.md). A new custom app starts
   private to you and workspace admins until you share it.

## Test a custom app's controls

Editors can ask Dipper to try a custom app's buttons, fields and filters, on a
draft or on the published app. On Home, choose **Test a custom app**, or ask in
chat, for example:

> Try the Count button on the retention workbench and tell me what changed.

Dipper opens the app in a fresh read-only browser as you, takes the steps, and
reports for each one the text on screen, the data the app read and any error.
Nothing is saved: the test can't write records, run Python, leave the app or
approve an action.

To keep a test, ask Dipper to save it with the app. Saved checks live in the
app's files. They replay the steps you tried, or test a calculation with made-up
numbers.

An app with saved checks needs a run on the draft's latest version before you can
publish it. Open **Review** and choose **Run checks**, or ask Dipper to run them.
Review then shows when they ran and what failed:

- A check that **failed** blocks publishing until the app is fixed.
- A check that **failed with live data** or **couldn't run** may not be the app's
  fault, such as when the warehouse is down. Read what happened, then tick
  **Publish even though some checks failed with live data or couldn’t run** if
  you accept it.

Any change to the draft after a run needs another run.

When you choose **Publish**, Dipper’s web server also compiles the exact code
in the draft. If that fails, the draft stays open for fixes and the published
app stays as it was. If someone edits the draft during that check, review
the new version before publishing again.

## Keep the records you entered in a draft

**Review** shows how many records each table of the draft holds, and what
publishing does with them:

- **The first time you publish an app**, Dipper copies the records to the live
  app, with who wrote each and when. To start with empty tables, clear **Copy
  these records to the live app**.
- **When you publish changes to a live app**, records entered in the draft stay
  out of it, so experiments never mix with your team's records.

Dipper keeps the records a publish leaves out for 30 days. An editor can get
them back by asking in chat, for example:

> Restore the cards I entered in the idea board's draft.

Restoring adds them to the records already in the live app. Personal preferences
set in a draft aren't kept after you publish or discard it.

**When you discard a draft**, Dipper also keeps its records for 30 days, and
tells you how many before you confirm. For a published app, restore them the
same way. If the app was never published, its owner or an admin can ask Dipper
to create the app again with the same ID and tables, and to restore the records
to the new draft. The discarded app's code isn't kept.

## Edit a published custom app and restore safely

Once published, open the app and choose **Ask** in the top bar to iterate
inside the full-page app shell while keeping full width. Every change goes into
the app’s shared draft; viewers keep seeing the published version until someone
publishes.

Restoring an older version from **History…** puts the older code into a draft
for review. It keeps your team’s records, any tables and columns added since
that version, and the app’s current sharing and lock settings.

If Dipper can’t read a table definition in either version, it names the file
and leaves the draft unchanged. Ask a developer to check that definition
before trying again.

## Data, privacy, and approvals

Choose **Data & safety** in the app header at any time to inspect what a custom
app is allowed to do:

- **Sandboxed execution:** Every custom app runs in an isolated browser frame
  with external network requests blocked and no access to your sign-in cookies
  or other workspace apps.
- **Permissions follow the viewer:** Every dataset read and ad-hoc query runs
  with your own groups, row policies, and personal-data scopes. Dipper blocks
  sharing a custom app that reads restricted personal data alongside shared
  writable tables with groups that don’t hold that scope.
- **Personal vs. shared state:** Personal preferences (like your preferred
  theme or default filters) stay private to you. Shared operational tables
  (such as team notes or saved scenarios) enforce schema types, write roles,
  and edit conflicts, and can be queried directly from **Ask Dipper** alongside
  your governed metrics.
- **On-demand Python:** Calculations declared in a custom app run in Dipper’s
  no-network Python sandbox and are always labeled **Custom calculation**, never
  metrics.
- **Host-owned confirmations:** When a published custom app asks Dipper to
  create a dashboard, alert, routine, or model draft, Dipper always opens its
  own confirmation dialog outside the app showing the exact command and inputs.
  Drafts cannot run production actions, and viewers cannot approve restricted
  actions.

## Troubleshooting

- **Publish waits for the saved checks.** Open **Review** and choose **Run
  checks**. If one fails, choose **Ask the agent to fix them**.
- **Publish is blocked by a safety or migration check.** Open **Review** to see
  the exact issue — such as a disallowed package import, a destructive table
  column removal, or a personal-data sharing conflict — and ask Dipper to fix
  it before publishing.
- **You can’t save a shared note or record.** Check the table’s write policy
  under **Data & safety**; shared tables default to editors unless configured
  otherwise. Personal preferences remain available to viewers.
- **Records you entered in the draft are missing after publishing.** Dipper keeps
  them for 30 days. Ask in chat to
  [restore them](#keep-the-records-you-entered-in-a-draft).
- **A confirmation dialog’s Approve button is disabled.** The requested Dipper
  action needs a higher role (such as editor or developer) than your current
  account has. [Check your access](access.md).
