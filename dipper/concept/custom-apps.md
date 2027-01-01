# Custom apps

Implemented (v1). See [First release scope and deferred work](#first-release-scope-and-deferred-work) for deferred items.

A custom app is a third app type alongside [grid dashboards](apps.md) and [spreadsheets](spreadsheets.md). A person asks Dipper for a tool in chat, tries an isolated preview right away, saves it to Apps, and keeps improving it with their workspace. A custom app owns the full page below Dipper's app header (and can enter immersive full screen), runs custom React/TypeScript/JavaScript UI from a curated library catalog, reads governed data through Cube, invokes on-demand Python functions in the [sandbox](sandbox.md), keeps personal preferences and shared typed records, and requests permitted Dipper actions through Dipper's own confirmation dialog.

Standard reports stay dashboards and formula models stay spreadsheets. When one card of a dashboard needs to save a note, run a function, or ask for an action, that card [declares the same capabilities](custom-components.md#what-a-card-may-do), and the page stays a dashboard. A custom app is for when the interaction itself needs custom code: a retention CRM with notes and live segments, a Black Friday elasticity simulator with custom charts, an inventory planner, an office TV trading display, or a data operations console. **Dipper's design system and charts are available, never required.** A custom app may bring its own visual identity, styling, layout, and tables.

## Creation and editing flow

A person does not need to pick an app type before asking a question.

1. **Start in chat.** Ask a business question and get a governed answer.
2. **Make it interactive beside chat.** Ask for sliders, filters, a visual builder, or a bespoke layout. Dipper opens a live, isolated preview pane beside the conversation where interactions respond immediately in the browser with no extra AI model call.
3. **Add durable state in draft storage.** When the tool needs notes, assignments, saved scenarios, or personal views, Dipper adds typed table schemas backed by isolated draft scratch storage.
4. **Save and publish as an app.** Publishing runs automated checks, reviews declared capabilities, commits the app files to the client repo, and gives the tool a home on the [Apps page](interface.md#apps-page).
5. **Edit in place with Ask.** Once published, revisions stay inside the full-page app shell with the right-side **Ask** panel open (matching dashboards and spreadsheets), keeping full-width spatial context and the standard `Draft` / `Discard` / `Review` / `Publish` header controls.

## Who can edit and publish

Custom apps follow the same app permissions as dashboards and spreadsheets ([edit lifecycle](edit-lifecycle.md#who-can-edit-and-publish)):

- **Any editor** who can see a custom app can create, edit its shared draft, and publish revisions.
- **Locked.** The owner or an admin can lock the app (`locked: true`), restricting edits and publishes to the owner and admins.
- **Viewers** always see the latest published version, never an unpublished draft. They can interact with the UI, run allowed on-demand Python, and save their own personal preferences, but cannot edit app code, publish, or approve restricted Dipper actions.

Because generated code can request new data or commands, every publish shows a **capability diff** (datasets read, shared tables, Python functions, and permitted commands) alongside automated checks before confirming.

## App package in the client repo

Published definitions and source code live in the client repo under `apps/<id>/`, versioned in Git as human-readable files:

```text
apps/retention-crm/
  app.yaml                 # title, icon, color, owner, access, locked, instructions, capabilities, runtime pin
  src/App.tsx              # React / TypeScript / JavaScript entry point
  src/...                  # custom components, charts, and CSS (Dipper tokens optional)
  functions/*.py           # optional on-demand Python functions
  tables/*.yaml            # optional typed schemas for shared operational records
  tests/*.test.ts          # small checks of calculations and other business rules
  tests/*.interaction.json # repeatable actions and expected results in the app
```

Live customer records, team notes, saved scenarios, secrets, and warehouse snapshots are **never** committed to Git.

## Runtime and security boundary

**Arbitrary code does not mean arbitrary access.** Dipper treats every custom app's UI as untrusted code running inside a strict host boundary:

```text
Dipper host shell (identity, access, draft/publish, capability review, approvals)
  └── Sandboxed iframe (allow-scripts only, strict CSP, connect-src 'none')
        └── Narrow postMessage SDK (@dipper/app-sdk)
              ├── Governed reads through Cube (dipper.query, dipper.dataset)
              ├── Personal preferences & shared tables (dipper.preferences.*, dipper.tables.*)
              ├── Files the page saves for the person (dipper.download)
              ├── The app's own Python functions, in the sandbox (dipper.function)
              └── Permitted Dipper commands via host confirmation (dipper.actions.request)
```

- **Supplied packages.** The server compiles `src/` against the [packages Dipper supplies](custom-code.md): React, Tailwind, and a broad list of chart, table, map, icon, form, and motion packages. No runtime package installs and no arbitrary remote CDN fetches.
- **Iframe isolation.** Rendered in a sandboxed iframe with no access to Dipper's DOM, cookies, local storage, or session token, and with external network requests blocked by Content Security Policy (`default-src 'none'; connect-src 'none'`).
- **One command gate.** The SDK is a convenience wrapper, never a second authorization system. Every call crosses to Dipper's server command registry ([commands](commands.md)), which validates arguments and grants only the intersection of:
  1. Dipper's platform allowlist for custom apps,
  2. the app's declared capabilities in `app.yaml`, and
  3. the signed-in person's current role, groups, and scopes ([access](access.md)).
- **Files.** The frame can't start a download. The app hands Dipper a name and rows of cells, and Dipper's page [records the download](measurement.md), then writes a CSV or other plain text file itself. The app chooses the layout, so a file can match one another tool already imports.
- **Host-owned confirmations.** Consequential commands (such as `app.create` or `metric.draft`) always open Dipper's own confirmation dialog outside the iframe, showing what it does and, under Details, the exact command and inputs, open from the start. Generated UI cannot approve itself, and an unpublished draft cannot run production actions or mutate live records merely by rendering.
- **Data & safety.** A button in the app's header opens what the app may read, save, run and ask to change, and the limits above, in words that fit [how technical the person wants Dipper to be](chat.md#how-technical-it-talks). Everyone can switch it to the technical details, with the runtime, the entry file and the command names.
- **Immersive full screen.** Any custom app can expand to fill 100% of the viewport (for wallboards, war rooms, or dense tools), leaving only a minimal host exit control to return to Dipper's shell.

## Testing a custom app

Testing is part of building the app, not a task the person takes over after publishing. The agent exercises the primary interactions on a draft. A screenshot shows how the app looks, not whether a button works.

- **Small tests of business rules.** Write examples with made-up inputs for calculations, validation and edge cases. Run these on each edit in isolation, without the client's data, credentials or a way to run code on the host.
- **Interaction checks.** In a fresh browser, use the same sandbox and controls as the person. Inspect controls by name, fill fields, select options and click buttons. Check what changes on screen, and whether an action causes the expected read. A click alone, an unrelated read on opening, or a successful query that leaves stale figures on screen isn't proof that the interaction works.
- **Live verification.** When a result depends on live data, check the request and the answer the person may see, including the dates, and compare the displayed figures against that answer where relevant. Don't turn today's sales, private input or customer records into permanent test fixtures. Keep live results separate from repeatable checks with fixed inputs.

For a bug, reproduce it before editing where possible. Save a check alongside the app, fix the problem and replay the same steps. Replayed checks need no AI model. They travel with the app through review, publish, history and restore. A change to expected behaviour can change a test too; call out removed or weakened checks and why. Don't silently change an expectation to get a pass. When a check is missing, add it rather than chasing a coverage percentage.

**Browser boundary.** `app.custom.interact` exercises the published app or its draft as the editor. It takes bounded actions or replays a named interaction file. Dipper, not the app, records each step's visible result, governed reads and errors. Report what was observed separately from expectations that passed, failed or couldn't be checked. The browser can't operate the person's window, leave the app frame, approve actions, write real records or run arbitrary test scripts. Check stateful flows only against disposable state. A person may eventually demonstrate steps for replay explicitly; don't record normal use.

**Review.** Show the checks, when they ran and what failed in plain words. Results apply only to the exact version tested. A failed deterministic check blocks publishing. Report a live check that failed or couldn't run separately and require the person's acknowledgement before publishing; unavailable data isn't a failed calculation. Never claim to have verified a flow that wasn't exercised.

## On-demand Python functions

Expensive or statistical calculations live in `functions/*.py` rather than running a persistent server per app:

- They are ordinary [functions](functions.md#the-file), named `apps.<app>.<name>`: the same file, the same run in the [sandbox](sandbox.md), the same result, labeled **Custom calculation**. The app runs one with `dipper.function(name, params)`, and anyone who can open the app can run one with `function.run`.
- The app passes everything one works on, as its arguments. A function that reads through Dipper is refused here, one it uses included, since the app couldn't tell what it shows.
- A run stops when the person changes inputs or leaves the page.

## Persistence, privacy, and safe upgrades

| State tier | Examples | Home |
| --- | --- | --- |
| Ephemeral | Selected row, open drawer, slider drag before saving | Browser memory |
| Personal | Saved filters, table layout, preferred theme | Dipper-managed per-user preferences |
| Shared operational | Notes, assignments, saved segment rules, scenarios | Dipper-managed Postgres tables (separate schema from sign-in; in-memory fallback when no DB is configured) |
| Analytical (later) | Published snapshots that metrics and other tables can read | Dedicated DuckLake or Snowflake schema via Dipper Connectors jobs |

- **Keyed by stable IDs.** Operational records reference business entities by stable identifiers (such as `customer_id`), never duplicating governed customer tables.
- **Draft isolation.** Previewing an unpublished app or draft reads and writes isolated scratch tables so experiments never corrupt live team records.
- **Records entered in a draft.** Review counts them for each table. The first publish copies them to the live app, with who wrote each and when, unless the person leaves them out. Later publishes always leave them out. Dipper keeps what a publish leaves out for 30 days, and `app.table.restore` adds it to the live records.
- **Records in a discarded draft.** Discarding keeps the draft's records for 30 days too. The question before it, both dialogs in the web app and the command's result say how many there are and for how long. Because they can be restored, Auto may discard a draft unasked. Any editor who can open a published app restores them to the live app, or to a draft with `draft: true` when only the discarded draft had the table. An app that was never published leaves nothing that says who may see its records, so Dipper keeps whose app it was: only that owner and admins can read them. They create the app again with the same ID and tables, and restore the records to its draft. Someone else who takes the ID never sees them, and deleting that app doesn't delete them. The code and personal preferences in a discarded draft aren't kept.
- **Code rollback is not data rollback.** Restoring an earlier code version from History ([edit lifecycle](edit-lifecycle.md#history-and-restore)) puts the older interface into a draft while keeping all stored operational records intact. V1 allows safe additive schema changes and refuses destructive migrations or incompatible restores without a separate reviewed recovery path.
- **Permissions follow persisted data.** Governed reads apply the viewer's groups, row policies, and `pii` scope on every request ([privacy](privacy-and-retention.md)). A saved rule (such as a customer segment) evaluates live against the current viewer's permitted rows and masked fields. Conservative sharing rules prevent code from copying `pii`-scoped reads into broader writable tables readable by people without `pii`.
- **Shared with chat.** Operational app tables are accessed through typed commands (`app.table.*`), so **Ask Dipper** can query live team records alongside Cube datasets using the same permissions.

## First release scope and deferred work

**In v1:**

- Full-page custom app shell, immersive full screen, and Chat → Split-pane preview → Publish flow.
- Server-bundled React/TS/CSS runtime with a [broad list of packages](custom-code.md) (Dipper tokens optional) inside a strict no-network sandboxed iframe.
- Governed Cube reads (`dipper.query`, `dipper.dataset`), personal preferences, shared typed operational tables in Postgres, and chat queries over those tables.
- The app's own Python functions (`dipper.function`), with cancellation.
- Automated pre-publish checks, which compile the code where Dipper can and say so where it can't, capability diffs, additive migrations, data-preserving code rollback, and host-owned confirmation dialogs for allowlisted commands.
- Acceptance bar: a person on Acme builds a stateful tool (such as a retention CRM or scenario lab) themselves through chat; two people save shared records; a colleague edits and publishes v2, then reverts code to v1 without losing records; a restricted viewer sees only permitted rows and masked PII; outbound network requests are blocked.

**Deferred beyond v1:**

- One-way analytical warehouse publication (DuckLake and Snowflake schemas managed through Dipper Connectors jobs).
- Promoting an app's Python function into a reviewed, scheduled dbt/warehouse model.
- Cross-app table read grants and reusable custom app templates.
- Sending from an app to another tool. A [function](connections.md#making-changes) does it, from chat or a routine.
