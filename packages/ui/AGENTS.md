# packages/ui

The web app: a React and Vite client in `src/client/`, and the small Node server in `src/server/`
that serves it, runs commands, hosts chat, and serves external MCP. The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too. How it should look is
[DESIGN.md](../../DESIGN.md); what each screen does is in [concept/](../../concept/interface.md).

## Before you build

- Show the user a mockup before you build a new screen or change how one looks: a Storybook story
  or screenshots of two or three options. Build once they pick one.
- Use the `--theme-*` tokens in `src/client/styles.css` and the components in `src/client/components/`
  before writing new ones. Table cells align to the top.

## Where things are

- `src/client/shell/routes.tsx` lists every page by address; pages live in `src/client/pages/`.
- `src/client/api.ts` is the only module that calls the server. Every reply is parsed with a
  schema from `@dipper/core/browser`. The other `*-api.ts` files group calls by page.
- `src/server/main.ts` starts the server (`pnpm web` at the repo root). `src/server/commands.ts`
  is the one JSON endpoint that runs a command as the signed-in person; `src/server/chat.ts` is
  the chat API over `@dipper/agent`; `src/server/view.ts` is the view MCP hosts draw results in.
- `src/client/components/` holds the shared widgets: `search-box.tsx` (a field that narrows a list),
  `confirm-remove.tsx` (a remove button that asks first), `more-menu.tsx` (an ellipsis menu, with `MENU` and `MENU_ITEM` for dropdowns and their items), `status-chip.tsx` (a status as a round
  chip), `tag.tsx` (a small rounded label), `problem.tsx` and `notice.tsx` (an error and a note),
  and `toast.tsx`.
- `src/client/data/` holds the shared words and hooks: `format.ts` (numbers, counts such as
  "1,234 rows", days, spans of days, and months), `clock.ts` (`useClock`: the client's time zone,
  which every time on a page is written in), `as-of.ts` (`formatAsOf`: "6:00 AM" or "Nov 8,
  11:30 PM"), `when.ts` ("12 minutes ago"), `run-status.ts` (`inFlight`: a run that is queued or
  running; a history load that hasn't ended is the predicate from `@dipper/core/browser`),
  `refresh.ts` (`useEvery`: run on an interval while the tab shows), and `load.ts`.
  Write a date, a time, a count, a run's status, or a polling loop with these before adding
  another, and never write a time with `toLocaleString()` or a formatter without a `timeZone`. Write names in a sentence with `listed` from
  `@dipper/core/browser`, not a join by hand or a new `Intl.ListFormat`.
- `@dipper/charts` supplies chart primitives (line, area, bar, scatter, axes, tooltips, markers).
  Tile components here prepare their data and configure them.
- `src/vendor/` holds code copied from shadcn, with a README saying what changed and a ratcheted
  file/line budget in `vendor-budget.json`. Lint skips it.

## Rules

- Browser code imports core only from `@dipper/core/browser`, and nothing it reaches imports a Node
  module. `dependency-cruiser.config.js` enforces this.
- A new thing the page needs from the server is a command in `packages/core`, called through
  `api.ts`, not a new server route.

## Tests and stories

- A component test is `*.test.tsx` and starts with `// @vitest-environment happy-dom`.
  `test/client/fake-api.ts` answers commands for tests and stories. Sample data is in `stories/`,
  and server harnesses are in `test/server/`.
- `src/client/stories.test.tsx` draws every story in light and dark mode, so a story that stops
  drawing fails `pnpm check`.
- Storybook mockups of screens that don't exist yet go in `src/client/prototypes/`. They never
  ship, so lint skips its size limits there (`oxlint.config.ts`) and the copied-code check skips
  them (`scripts/checks/clones.ts`). Every other check applies.
- `pnpm storybook` at the repo root shows the screens without the stack. Check keyboard and
  focus behaviour there or in a real browser; happy-dom does not run ProseMirror's key handling.
