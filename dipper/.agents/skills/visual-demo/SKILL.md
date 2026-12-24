---
name: visual-demo
description: Run a hot-reload dev UI demo for visual changes and a Storybook prototype walkthrough for UI prototyping or exploration in Dipper. Use whenever making visual, styling, layout, component, page, or chart changes in `packages/ui` or `packages/charts`, or whenever prototyping, mocking up, or exploring a new screen, flow, or visual direction.
---

# Visual demos and Storybook prototypes

Every visual task in Dipper follows one of two tracks: a **hot-reload dev UI demo** for changes to
the real app, or a **Storybook prototype** for prototyping and exploration.

Run every command from `dipper/`, the folder beside `connectors/`. Paths here are from there.

## 1. Visual changes to the existing UI

Use this track when changing how an existing page, component, chart, or style looks or behaves.

### First: spin up and offer a hot-reload dev UI demo

Start the dev server **before** (or as soon as you begin) editing, so the user has a live
hot-reloading view while you work:

1. Target local **Acme** only (never a real client unless the user explicitly asks). Pin Acme by
   passing an empty `DIPPER_CLIENT_DIR=` (do not `unset` it, since `stack/env.sh` fills unset
   variables from `.env`).
2. Start the Vite dev server in the background as a daemon process:
   - If the local Acme stack (Docker Postgres + Cube) is already running, start
     `DIPPER_CLIENT_DIR= pnpm web` (add `DIPPER_SAMPLE_DATA_HEALTH=1` if working on Data health).
   - If the stack is not running yet or you need Acme's demo fixtures (Promotion plan, 30 Context
     notes, sample Data health runs), start `DIPPER_CLIENT_DIR= pnpm demo`. It brings up the stack,
     seeds missing demo examples without resetting, and launches `pnpm web` with Vite HMR.
3. Read the actual listening URL from the server output before sharing it. In dev mode
   (`packages/server/src/main.ts --dev`), Dipper picks the first free port starting at
   `http://127.0.0.1:5173`, so multiple worktrees do not collide.
4. Offer the live URL to the user right away, including a direct route and persona query parameter
   when helpful (for example, `http://127.0.0.1:5173/apps/promotion-plan?as=maya@acme.com`).
   Available Acme personas:
   - `maya@acme.com` (editor and admin)
   - `priya@acme.com` (editor)
   - `sam@acme.com` (viewer)
   - `dev@acme.com` (developer)

Special cases:

- **MCP host view** (`packages/ui/src/client/view/`): builds to `packages/ui/dist/view.html`. Run
  `pnpm --filter @dipper/ui build:mcp` and restart the dev server to preview updates.
- **Docs site** (`packages/ui/src/docs/` or `docs/guide/`): run `pnpm docs:preview` for the
  standalone docs preview, or `pnpm docs:build` to update `/docs` on the dev server.

### At the end: direct the user on what to review visually

Keep the dev server running and finish with a short, concrete **Visual review** section:

- **Where to look**: exact clickable URL(s) on the running dev server, including `?as=<persona>`
  when role or permissions matter.
- **What to check**: the specific visual changes, layout, alignment, typography, chart rendering,
  or motion to inspect.
- **States and interactions**: what to click, hover, type, or resize (light and dark mode, keyboard
  focus, empty/loading/error states, laptop vs. desktop widths, viewer vs. editor/developer views).
- **What stayed the same**: briefly note unchanged areas if it helps the user verify nothing
  regressed.

## 2. Prototyping and exploration

Use this track whenever the work is exploratory: designing a new screen, testing a new flow or
interaction, comparing layout directions, or mocking up a visual redesign before building for real.

### Always build the prototype in Storybook

1. Create the prototype under `packages/ui/src/client/prototypes/` with a `*.stories.tsx` entry
   file titled `Prototypes/<Name>` (for example, `title: "Prototypes/Home sky"`).
2. Follow the UI conventions in `packages/ui/AGENTS.md` and `DESIGN.md`:
   - Use `--theme-*` tokens from `packages/ui/src/client/styles.css` and existing components in
     `packages/ui/src/client/components/`.
   - Use made-up data (`sampleApi` from `packages/ui/stories/sample.ts` or
     `packages/ui/test/client/fake-api.ts`) so stories run offline with no backend.
   - When exploring directions, include 2–3 distinct options or interactive state controls so the
     user can compare them side by side.
3. Remember what checks still run on `packages/ui/src/client/prototypes/`:
   - Prototypes never ship, so `oxlint` skips size/complexity limits and `scripts/checks/clones.ts`
     skips them.
   - TypeScript, Prettier, and `packages/ui/src/client/stories.test.tsx` (which renders every story
     in light and dark mode) **do** run. Verify with `pnpm test packages/ui/src/client/stories.test.tsx`.

### Spin up Storybook and walk the user through it

1. Start `pnpm storybook` in the background as a daemon process. It picks the first free port
   starting at `6006` (`packages/ui/src/storybook.ts`), so read the actual URL from its output.
2. Walk the user through the prototype clearly:
   - Give the Storybook URL and the sidebar path (`Prototypes / <Name>`), listing each story or
     option.
   - Explain what each story demonstrates and how the options differ.
   - Call out interactive controls, state toggles, and Storybook's Light/Dark Mode toolbar switch
     to try.
   - Highlight the key trade-offs or design questions you want the user's call on, and wait for the
     user to choose or approve a direction before implementing the real screen or redesign.
