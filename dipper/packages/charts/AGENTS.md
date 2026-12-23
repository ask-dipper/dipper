# packages/charts

Browser-only chart primitives for the web app. The repo's [AGENTS.md](../../AGENTS.md)
rules apply here too. For visual changes or chart prototyping, follow
[.agents/skills/visual-demo/SKILL.md](../../.agents/skills/visual-demo/SKILL.md).

## Where things are

- `src/index.ts` is the entry point for chart frames, marks, axes, tooltips, and scale helpers.
- UI supplies the chart's data, labels, formatting, and theme. It owns any data fetching and
  product-specific chart behavior.
- `LICENSE` carries the MIT notice from Bklit, on which some primitives are based.
- `packages/ui/src/client/stories.test.tsx` draws the web client's chart stories, which live in
  `packages/ui/src/client/components/`.
