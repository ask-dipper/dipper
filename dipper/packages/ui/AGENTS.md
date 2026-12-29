# packages/ui

The web app's client: React and Vite, in `src/client/`. The Node server that serves it, runs
commands, hosts chat, and serves external MCP is [packages/server](../server/AGENTS.md). The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too. How it should look is
[DESIGN.md](../../DESIGN.md); what each screen does is in [concept/](../../concept/interface.md).

## Before you build

- Follow [.agents/skills/visual-demo/SKILL.md](../../.agents/skills/visual-demo/SKILL.md) for visual
  work:
  - **Visual changes to existing UI**: spin up a hot-reload dev UI demo (`pnpm web` or `pnpm demo`)
    first, share its live URL, and finish with a visual review guide telling the user where to look
    and what states to check.
  - **Prototyping or exploration**: always build a prototype in Storybook under
    `src/client/prototypes/`, start `pnpm storybook`, and walk the user through the stories and
    options. Wait for the user to choose or approve a direction before building a new screen or
    redesign.
- Use the `--theme-*` tokens in `src/client/tokens.css`, which `pnpm check:tokens` enforces, and the components in `src/client/components/`
  before writing new ones. Table cells align to the top.

## Where things are

- `src/client/routes.tsx` lists every page by address; pages live in `src/client/pages/`.
- `src/client/api.ts` is the only module that calls the server. Every reply is parsed with a
  schema from `@dipper/core/browser`. The other `*-api.ts` files group calls by page.
- `src/client/view/` is the view MCP hosts draw results in. It builds as the standalone
  `dist/view.html`, which the server reads.
- `src/client/components/` holds the shared widgets: `search-box.tsx` (a field that narrows a list),
  `confirm-remove.tsx` (a remove button that asks first), `more-menu.tsx` (an ellipsis menu, with `MENU` and `MENU_ITEM` for dropdowns and their items), `status-chip.tsx` (a status as a round
  chip), `tag.tsx` (a small rounded label), `key-entry.tsx` (a form that takes a key, in chat and in
  Settings), `switch.tsx` (on or off), `notice.tsx` (a note), and `toast.tsx`.
  An error beside the form or list it belongs to is `Problem` in `src/client/states/problem.tsx`:
  write one with it, not with a new `role="alert"` paragraph.
- `src/client/components/kinds/` draws each kind of tile. `custom/` there is the card an app's own
  code draws, with the page's side of its frame's messages, and its settings in the Edit menu are
  `components/edit/custom-settings.tsx`. A whole page of custom code is `src/client/custom-app/`. What
  both frames may tell the page is in `src/client/browser/sandbox-events.ts`.
- `src/client/data/` holds the shared words and hooks: `format.ts` (numbers, counts such as
  "1,234 rows", days, spans of days, and months), `clock.ts` (`useClock`: the client's time zone,
  which every time on a page is written in), `as-of.ts` (`formatAsOf`: "6:00 AM" or "Nov 8,
  11:30 PM"), `when.ts` ("12 minutes ago"), `run-status.ts` (`inFlight`: a run that is queued or
  running; a history load that hasn't ended is the predicate from `@dipper/core/browser`),
  `refresh.ts` (`useEvery`: run on an interval while the tab shows), and `load.ts`.
  Write a date, a time, a count, a run's status, or a polling loop with these before adding
  another, and never write a time with `toLocaleString()` or a formatter without a `timeZone`. Write names in a sentence with `listed` from
  `@dipper/core/browser`, not a join by hand or a new `Intl.ListFormat`.
- `src/client/wording/` holds what a screen says at each [level of technical language](../../concept/chat.md#how-technical-it-talks),
  one file for each screen, written with `wording()` from `@dipper/wording`. Read them with `useWording`
  in `level.tsx`, which also has `TechnicalOnly` and `SwitchableWording`. How to write one is in
  [packages/wording](../wording/AGENTS.md).
- `@dipper/charts` supplies chart primitives (line, area, bar, scatter, axes, tooltips, markers).
  Tile components here prepare their data and configure them.
- `src/vendor/` holds code copied from shadcn, with a README saying what changed and a ratcheted
  file/line budget in `vendor-budget.json`. Lint skips it.

## Rules

- Anything a page can do, the CLI can do: call a command through `api.ts`, never a new address. Work
  a result out in the command, not on the page, unless it only draws. `pnpm check:cli` enforces this
  ([command conventions](../../docs/command-conventions.md#everything-is-a-command)).
- Browser code imports core only from `@dipper/core/browser`, and nothing it reaches imports a Node
  module. `dependency-cruiser.config.js` enforces this.
- A new thing the page needs from the server is a command in `packages/core`, called through
  `api.ts`, not a new server route.

## Tests and stories

- Bun gives each `*.test.tsx` file its own happy-dom window (`test/client/setup.ts`).
  `test/client/fake-api.ts` answers commands for tests and stories. Sample data is in `stories/`.
- `src/client/stories.test.tsx` draws every story in light and dark mode, so a story that stops
  drawing fails `pnpm check`.
- Storybook mockups of screens that don't exist yet go in `src/client/prototypes/`. They never
  ship, so lint skips its size limits there (`oxlint.config.ts`) and the copied-code check skips
  them (`scripts/checks/clones.ts`). Every other check applies.
- `pnpm storybook` in `dipper/` shows the screens without the stack. Check keyboard and
  focus behaviour there or in a real browser. Happy-dom has no
  caret movement, dragging, scrolling, or layout.
