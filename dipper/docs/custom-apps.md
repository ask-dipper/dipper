# Custom apps: product discussion and feasibility notes

**18 December 2026 · Research and handoff, not an approved spec or a shipped feature.**

The idea is a third app type alongside dashboards and spreadsheets. Ask Dipper for a tool in chat, try it immediately, then keep improving it with the people who use it. A custom app owns the full page, runs code, reads the company's governed data, remembers work between visits and can request permitted Dipper actions. **State matters from the first version. Reverse ETL (sending warehouse data to external services) is explicitly out of v1.**

## What the user asked for

The original brief, in the user's words:

> idea for a new app type - completely custom apps. they can run arbitrary code from a generous list of libraries pre-provided in python and typescript/javascript. they can run from a safe list of commands within dipper too so there can be buttons and suhc. full screne/full page apps. gives ability to create claude - style artifacts

The follow-up changed the emphasis from interactive answers to durable business tools:

> Yeah imagine eventually being able to like write back to ducklake or snowflake in a sandbox schema, or building reports and models and stuff. agree. can you scope it out and do some reseaerch on feasibility and such. I think stateful is important. Imagine almost building a lightweight CRM in this tool that can sync segments you build visually out into Klaviyo!

The latest scope decision supersedes the earlier suggestion to prototype an outbound connector alongside the runtime:

> we can still grep github repos ands tuff otherwise! but i agree in general i'd skip reverse etl for now for this first version and focus on the other stuff

The user endorsed the general direction, not a particular database design, package list, API, publishing role or release sequence. Warehouse writeback, reports and models remain important directions. “Eventually” is not a commitment to deliver both warehouse implementations in v1. Reading existing Klaviyo data, saving segment rules inside Dipper and publishing app data to the client's own warehouse are distinct from sending an audience to Klaviyo.

## The product bet

A dashboard answers repeatable questions using standard components. A spreadsheet lets people work in cells and formulas. A custom app lets the agent invent the interaction itself. Don't stretch the dashboard grid into a general app framework or require every custom experience to fit inside a tile. Keep the other two formats first-class: a standard report shouldn't need generated code.

The initial choice was between a dashboard escape hatch and a general internal tool builder. Three levels emerged: interactive artifacts, operational apps with buttons, and shared stateful tools. The CRM example makes the third essential. The differentiator is continuity: a team can understand its business, record a decision, act on it and measure the outcome without rebuilding the logic elsewhere.

The user shouldn't need to choose an app type before asking a question:

1. “What would happen to margin if we increased discounts?” Start with analysis.
2. “Make that interactive so I can play with the assumptions.” Open a working preview beside chat. Sliders and charts respond without another model call.
3. “Let me save scenarios and compare them.” Add durable records, not just chat history.
4. “Save it for finance.” Check, publish and share a full-page app through Dipper. Offer immersive full screen as well as the normal app shell.
5. A colleague reopens the app, compares scenarios and asks for a change. Preview the revision and allow reverting the code without reverting their work.

The strongest adoption signal would be a colleague returning to use and change the tool without its creator or a Dipper engineer. A beautiful one-off preview doesn't test that.

## Reference application: a retention CRM

Use one application throughout development. **The CRM is something a customer builds, not a hard-coded Dipper module.**

> Build our retention team a customer directory with purchase history, notes, assignments and a visual segment builder. Let us save segments and see how many customers match.

| Experience | Where the data comes from |
| --- | --- |
| Search and filter customers; open a customer timeline | Existing governed customer, order and engagement datasets, within the viewer's access. |
| See lifetime value and optional churn estimates | Existing metrics where available; clearly label custom predictions as analysis. |
| Add notes, tasks, owners and follow-up stages | Shared app records keyed by stable customer identifiers, not a second copy of every customer profile. |
| Save a personal view | Private preferences, separate from the team's business records. |
| Build segments with nested AND/OR groups and live counts | Store a validated rule definition and evaluate it against permitted data. A rule, a current result and a historical snapshot are different things. |
| Ask chat to find Sarah's assigned customers with over £500 in lifetime revenue and no order in 90 days | The same records, definitions, permissions and operations as the app uses. |
| Add a wholesale kanban board and an “Awaiting samples” stage next week | Change the interface and data definition without losing notes or assignments. |
| Later, compare retention after personal outreach | Publish selected activity data for reporting alongside Shopify orders and Klaviyo engagement. A comparison alone doesn't establish causation. |

For the first demo, stop at **save and reopen the segment**. No destination configuration, outbound credentials, external sync scheduler or send button. Use made-up customers. Test whether a second user with narrower permissions sees only their permitted results, even when the rule was saved by a more privileged user.

Other examples raised in the discussion:

- Inventory purchasing simulator with demand forecasts, lead times, cash constraints and suggested quantities.
- Black Friday scenario planner with historical comparisons, discount sliders and margin projections.
- Customer geography explorer with clustering, drill-down and segmentation.
- Full-screen daily trading display for an office TV.
- Refund investigation tool with order histories, anomaly detection and saved findings.
- Python attribution playground for comparing statistical models.
- Data operations console for checking freshness, investigating failures and requesting approved loads.

These test different needs: bespoke visualization, expensive computation, shared records and consequential actions. Don't build a special Dipper component for every example.

## Starting point in this repository

| Existing foundation | What still needs proving or building |
| --- | --- |
| [Apps and hubs](../concept/apps.md) and [spreadsheets](../concept/spreadsheets.md) describe app files, access, drafts and a full-page alternative to the grid. | A custom app package, preview, renderer, version checks and lifecycle. Decide how hub filters, exports and headless rendering apply. |
| [Datasets and inputs](../concept/datasets.md) and [commands](../concept/commands.md) provide governed reads and checked operations. | A small app-facing interface, scoped to each app and viewer. An existing command is not automatically safe to expose. |
| [Sandbox design](../concept/sandbox.md), [TypeScript runtime](../packages/core/src/sandbox/) and [Python bridge](../packages/data-core/src/dipper_data_core/sandbox/) cover isolated computations and command exchange. | Interactive function calls, structured results for an app rather than a chat answer, cancellation, latency and browser isolation. The spec defers custom **components**; a whole stateful app is a larger proposal. |
| [Data stack](../concept/data-stack.md) describes Cube's read-only path, DuckLake, MotherDuck and Snowflake. Dipper already uses Postgres for sign-ins. | Durable operational storage with its own ownership, backup and privacy rules. Existing Postgres availability does not establish that sign-in storage should hold app records. |
| [Dagster conventions](dagster-conventions.md) and [connectors](../concept/connectors.md) separate Dipper commands from Dipper Connectors jobs. Dipper Connectors already ingests Klaviyo profiles and membership. | Managed warehouse publication is new. Inbound ingestion is not an outbound connector. Preserve standalone BI for clients without Dipper Connectors. |

The existing sandbox design gives a useful baseline: a fresh restricted container, scratch space, no credentials or network, a command bridge and bounded resources. Its proposed starting limits (2 CPUs, 2 GB, 60 seconds, 100 commands, 10 MB of input rows and 1 MB back to the model) are **not** measured interactive app limits. Don't assume the deployed runtime implements every design goal or that a chat-oriented response format fits an interactive app.

## Proposed runtime and command boundary

```text
Dipper chat and app shell: preview, identity, permissions, approvals
    └── isolated full-page React / TypeScript / JavaScript interface
          └── narrow, validated messages to Dipper
                ├── governed queries, metrics and datasets through Cube
                ├── private preferences and shared app records
                ├── isolated Python functions with bounded inputs and results
                ├── permitted Dipper commands and trusted confirmation UI
                └── later: managed warehouse publication through Dipper Connectors
```

**Arbitrary code does not mean arbitrary access.** Let the agent compose its own modules, components and functions from a generous, pinned library catalog. Don't expose credentials, host files, arbitrary database connections, runtime package installation or unrestricted networking. Dipper's own design system and charts should be available but not compulsory.

Use browser JavaScript for immediate interactions. Invoke isolated Python functions on demand for expensive calculations rather than running a permanent Python web server per app. Measure cold starts before deciding whether to pool resources. Consider background runs, caching and scheduled models later; never share cached results across incompatible permissions. Server-side JavaScript outside the browser is not yet a requirement.

### Candidate library catalog, not approved dependencies

| Area | Candidates discussed |
| --- | --- |
| UI and styling | React, TypeScript, Tailwind, Dipper's design system, Radix, shadcn/ui, Lucide |
| Visualization | Dipper charts, ECharts, D3, Plotly, Recharts, MapLibre, deck.gl, React Flow, Three.js |
| Interaction and data | TanStack Table and Virtual, Motion, dnd-kit, React Hook Form, Zod, Zustand, date-fns, Lodash, math.js, PDF and Excel generation |
| Python data and statistics | pandas, Polars, NumPy, DuckDB, PyArrow, SciPy, statsmodels |
| Predictions and optimization | scikit-learn, XGBoost, statsforecast, Prophet, OR-Tools, PuLP |
| Python visualization and utilities | Matplotlib, Plotly, Seaborn, GeoPandas, Shapely, NetworkX, openpyxl, ReportLab |

Evaluate license, maintenance, version pinning, package size, native dependencies and offline behavior. A generous catalog needn't mean loading every package on every page. Maps, fonts and other remote assets need an explicit offline or trusted-source story.

### Illustrative SDK, not existing commands

| Job | Possible app-facing names |
| --- | --- |
| Query and navigate | `dipper.query`, `dipper.dataset`, `dipper.metric`, `dipper.navigate` |
| Work with records | `dipper.tables.find`, `dipper.tables.insert`, `dipper.tables.update` |
| Personalize | `dipper.user.current`, `dipper.preferences.get` |
| Compute | `dipper.python.run` |
| Request actions | `dipper.actions.request`, later `dipper.reports.create` |

Prefer one underlying command per operation shared by chat and the app. The SDK is a convenience, not a second authorization system. Validate arguments server-side. Grant only the intersection of the platform's safe list, the published app's declared capabilities and the current person's permissions. Distinguish ordinary record edits from actions that require Dipper's own confirmation. A generated button cannot grant itself approval. A draft cannot change production data merely by rendering.

## Persistence and warehouse writeback

| State | Example | Proposed home |
| --- | --- | --- |
| Ephemeral | Selected customer, open modal, zoom | Browser memory |
| Personal | Saved filters, layout, bookmarks | Dipper-managed per-user preferences |
| Shared operational | Notes, assignments, budgets, segment rules | Dipper-managed transactional tables, with Postgres as the leading candidate |
| Analytical | Forecasts, historical membership, scenario snapshots | Selected outputs in a dedicated DuckLake, MotherDuck or Snowflake schema |

The recommendation is to make small interactive edits durable independently of warehouse compute. Notes and kanban updates need fast feedback, concurrent editing and conflict detection. A warehouse-only implementation is an alternative worth measuring, not a requirement. Avoid two writable sources of truth: start with operational records as authoritative and publish a one-way analytical copy with visible freshness and recovery status.

Example logical records, not a fixed CRM schema:

```text
customer_notes              id, customer_id, author, body, created_at
customer_assignments        customer_id, assigned_to, status, updated_at
segments                    id, name, definition, owner
segment_membership_history  segment_id, customer_id, entered_at, exited_at  (later)
```

Dipper should own identifiers, validation, creation and modification history, conflict handling, backups, recovery and access policies. Decide how records behave when a source customer is deleted or merged. Saving a rule need not materialize a list of customer identities. Treat notes and free text as potentially sensitive too.

For warehouse publication, examples are `dipper_apps_crm`, `dipper_apps_inventory_planner` and `dipper_apps_finance`, separate from raw, staging and analytics. Bind ownership to stable app IDs, not mutable display names. Publish only declared tables or queryable views; never give generated code the warehouse writer's credentials. Keep Cube read-only. Dipper would request a named job; Dipper Connectors would implement the write. Check both repos' contract and conventions before designing that change.

Test each backend independently for schema isolation, permissions, incremental updates and deletes, concurrent loads, interrupted jobs, repeat runs without duplication, reconciliation, recovery and cost. Keep app storage useful even when a workspace has only a read-only warehouse connection. A dedicated schema for published analytical results is not the same as the isolated scratch storage used to test an unpublished app.

## Reports, models and reusable work

A Python demand forecast may start as an experiment. A merchandiser adjusts assumptions, saves scenarios and asks, “Run this every night and show it on our merchandising dashboard.” The intended path is:

```text
interactive analysis → saved computation → reviewed scheduled model
                     → governed dataset → dashboards, reports and custom apps
```

An app might offer “Save scenario,” “Generate weekly report,” “Create dashboard from results,” “Propose model” or “Schedule calculation.” Use the existing review and permission rules for each operation. A script result is analysis, not automatically a trusted metric. Preserve the inputs, version and assumptions needed to explain it.

Keep meaningful records, computations and audiences accessible through Dipper, not trapped in a generated frontend. A person should eventually be able to ask for the same work directly in chat without building an app. Cross-app reuse requires an explicit grant, not global table visibility.

## Ownership, versioning and safety

One possible client-owned Git layout:

```text
apps/retention-crm/
  app.yaml
  src/App.tsx
  src/CustomerProfile.tsx
  src/SegmentBuilder.tsx
  src/ActivityFeed.tsx
  src/styles.css
  functions/churn_score.py
  functions/customer_summary.py
  tables/notes.yaml
  tables/assignments.yaml
  tables/segments.yaml
  tests/segments.test.ts
```

Version definitions, code, dependency versions, permissions and tests. Do **not** commit live customer records, notes, secrets or production snapshots. Preview against synthetic or isolated draft records. Check types, imports, rendering, declared capabilities, migrations and representative interactions before publishing. The deferred custom component design requires a Developer to publish; whether to adopt that rule for custom apps is open.

- **Code rollback is not data rollback.** Start with safe additive changes. Refuse incompatible restores or destructive migrations without a separate reviewed recovery path. Define what archive, clone, transfer and deletion mean for stored data.
- **Permissions must follow persisted data.** A privileged creator could otherwise copy restricted emails into shared records that a colleague can read. Per-query checks alone are insufficient. Start with conservative sharing boundaries; don't allow arbitrary sensitive reads to flow into broader writable tables. Test a later app revision as well as first publication. See [privacy and retention](../concept/privacy-and-retention.md).
- **Treat generated UI as untrusted.** Isolate it from Dipper's page and session. Constrain network, navigation, embedded resources and messages to the host. Keep genuine approvals outside the generated surface and show the exact operation, inputs and consequences.
- **Bound execution and storage.** Enforce time, memory, row, result, command and storage limits. Cancel stale work, surface failures, record who changed what and prevent retries from repeating consequential operations.
- **Review capability changes.** Editing an app that other people trust can grant new code access to old data. Recheck permissions on every call, including after role changes. A preview, published version and future scheduled run need distinct authority.

## Feasibility and proposed sequence

This is a qualitative assessment from repository inspection and product documentation, not a benchmark, security review, delivery estimate or implementation commitment. No prototype or live integration was run during this discussion.

| Area | Relative difficulty | Main uncertainty |
| --- | --- | --- |
| Governed reads | Low–medium | Reusing datasets without exposing excessive rows or bypassing permissions |
| Full-page rendering, conversational editing, Python calls, permitted buttons | Medium | Reliable preview, responsive compute, safe command exposure |
| Basic personal and shared persistence | Medium | Ownership, lifecycle and concurrent edits |
| Shared data across permission boundaries, safe upgrades, browser isolation | High | Preventing disclosure and data loss when generated code changes |
| Visual audiences | Medium–high | Stable identities and rule semantics across datasets and viewers |
| Warehouse publication and scheduled work | High | Two backends, recovery, freshness, cost and authorization |
| External destinations | High, deferred | Consent, identity matching, retries and real-world side effects |

### Suggested first release: prove a stateful app end to end

Build the full-page preview and publish loop, a broad curated runtime, governed reads, on-demand Python, personal preferences, shared typed records, safe additive changes, a small command allowlist and version history. Use the retention CRM as the acceptance example. Include the chat guidance, app controls and commands needed for a user to do this themselves. A hand-written CRM installed by an engineer would not prove the concept.

**Acceptance exercise:** On Acme or a synthetic workspace, ask Dipper to create the CRM. Have two people save notes, assign customers, build a segment, close the app and return the next day. Change the app through chat, publish it, then revert the interface. Records survive. A restricted viewer cannot recover protected data. The app cannot send data externally. No outbound integration is needed to pass.

### Next: connect work to reporting and modeling

Prove managed warehouse publication, app-generated data in reporting, background computation, reviewed scheduled models and reusable audiences. Test a report on outreach and subsequent purchases. Decide how much of this belongs in the first release after the storage experiments; don't silently equate postponing reverse ETL with abandoning writeback.

Longer term, explore templates, apps that can be copied between brands, reusable components and functions, app-specific agent guidance and richer automation. A useful test is installing the same retention tool for another made-up Shopify brand and adapting it conversationally without carrying over the original records.

### Experiments before committing to the design

1. **Browser runtime:** render a chart-heavy app with multiple dependencies. Check the preview and published version, compile errors, isolation from the host session, blocked external requests and unauthorized command attempts.
2. **Python interaction:** measure cold and warm response times for a parameter change, result sizes, cancellation and simultaneous viewers. Decide what can feel interactive and what needs a background job.
3. **Shared storage:** exercise simultaneous edits, role changes, draft isolation, adding a field, rolling back code and restoring records. Deliberately test the privileged-author/restricted-reader case.
4. **Warehouse publication:** on approved synthetic environments, publish the same table to DuckLake, MotherDuck and Snowflake, interrupt and rerun, compare counts and keys, check isolation and query the result from a report. Record costs and freshness. Keep live checks opt-in.
5. **Later only:** simulate an audience destination, including removals and partial failure. This was part of the original exploration, not the v1 experiment list.

## Deferred context: audiences and Klaviyo

Reverse ETL is recorded here to preserve the long-term use case, **not** as a v1 dependency. No generic connector framework, external write permission or scheduled audience delivery is needed now.

The example was “VIP customers at risk”: lifetime revenue over £500, last order more than 90 days ago, at least three orders and subscribed to email marketing. Show the count and historical revenue while editing. A future preview might show 1,284 matches, £942,310 in historical revenue, 126 additions, 38 removals and 12 unmatched profiles for a dedicated “VIP Winback” list at 07:00 daily. These are fictional values.

[Klaviyo distinguishes lists and segments](https://help.klaviyo.com/hc/en-us/articles/115005061447). A native segment is rule-driven; arbitrary profiles cannot be manually inserted. The proposed mapping is a Dipper-defined dynamic audience reconciled to a dedicated Klaviyo **list**, not an attempt to write Klaviyo segment membership. List membership is not marketing consent. Preserve suppression and consent, and never infer subscription from an audience match. [Joining a list can start a flow](https://help.klaviyo.com/hc/en-us/articles/360003040052), so an operation that looks like bookkeeping may send real messages.

If revisited, Dipper should own destination credentials, identity matching, preview, approval, change limits, incremental updates, retries, reconciliation, removals, logs and recovery. Never let generated code make arbitrary external calls. Make audiences and destinations usable from chat independently of any custom app. Other possibilities mentioned were Shopify customer tags, Meta Custom Audiences, Google Ads Customer Match, HubSpot contacts, Gorgias attributes and Slack notifications.

## Research record and open questions

- [Claude Artifacts](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them): conversational previews plus personal and shared persistence. At research time the help page described a default 100 MB or 25,000 documents for newer artifacts, with different legacy behavior. These are comparison points, not Dipper limits. Dipper should make retention independent of unpublishing code.
- [Sigma input tables](https://help.sigmacomputing.com/docs/intro-to-input-tables): designated warehouse write schemas, edit logs and query-friendly views. This is precedent for a warehouse-first alternative, not evidence that it meets our latency or deployment needs.
- [Hightouch marketing](https://docs.hightouch.com/getting-started/marketing) and [Klaviyo lists](https://hightouch.com/blog/what-s-new-at-hightouch-april-2022): precedent for saved warehouse audiences and separately managed delivery.
- Other analogies discussed, not independently evaluated: Retool for internal tooling, Streamlit for Python-driven apps, Lovable for conversational app generation and Hex for interactive analysis.
- The Context7 documentation lookup hit its monthly quota. Product help pages and local repository searches informed this discussion. No external GitHub source audit, current API compatibility check or library-by-library validation was completed. The user explicitly suggested searching public GitHub source as a further research method. For follow-up, inspect maintained upstream implementations and tests for isolated previews, runtime packaging and warehouse writes; record exact revisions, licenses and what the tests actually demonstrate.

**Decisions still needed:** Who can author, publish and change access? What is the smallest safe sharing policy for the CRM? Can the app read sensitive fields while writing shared records? Which commands are safe without a separate confirmation? How do private and shared records survive an ownership change? What happens when an app is archived? Which report and model actions belong in v1? Is warehouse publication required before the first release, and which backend should be proven first?

The most consequential unknown is whether a team can safely keep using its records as generated code, schemas and permissions change. Prove that before expanding the library catalog or adding destinations.
