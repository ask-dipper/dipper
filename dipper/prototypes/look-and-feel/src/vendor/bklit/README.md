# Bklit chart components

MIT-licensed source from https://github.com/bklit/bklit-ui, retrieved from the
official https://bklit.com/r registry on 2026-09-21. `registry-sources.json`
records registry endpoints and original file checksums; `LICENSE` retains the
upstream notice. Only modules reachable from the chart types in
[Rendering: formats, themes and components](../../../docs/contract/rendering.md) are included: line, area,
bar, composed, profit-loss line, pie, ring, funnel, gauge, heatmap, radar,
sankey and scatter charts, plus their axes, Grid, ChartTooltip, legend,
reference areas, markers and stat flow. Bklit distributes source through its
registry; there is no published `@bklitui/ui` npm package at the time of
integration.

Every file converts `@/lib/utils` aliases into relative imports. Further
local changes are each described under `localChanges` in
`registry-sources.json`: bar domain, gap and label fixes, numeric-x scatter
support across three files, a tooltip fix for series with no value at the
hovered point, axis tick thinning by measured label width, funnel scaling and
truncation, empty heatmap days, multi-line radar labels, sankey label
placement and fitting for narrow charts, and hover chrome (tooltips and the
date ticker) that reads theme colors, type, corners and shadows.
`charts/label-measure.ts` is a local
addition with no upstream source. `charts/time-series-chart-frame.tsx` is
another local addition: line and area share outer sizing, defaults, loading
chrome, phase callbacks and prop forwarding while keeping their own series
extraction and clip-path IDs. It preserves the animation options and `pan-y`
touch scrolling policy. `upstreamSha256` entries still hash the
original upstream source. `charts/use-chart-gesture.ts` is a local shared hook
for mouse/touch selection, scheduled tooltips and gesture cleanup. The public
interaction wrappers keep their coordinate conversion and point picking:
time-series hover reanchors after scale/data changes, while numeric scatter
keeps SVG-local coordinates and nearest-point picking in two dimensions.
The shared hook preserves `pan-y`, single-touch scrolling and touchcancel cleanup.
Styling tokens and the dashboard wrappers live in `src/dashboard`.
Treat these files as a tracked fork.

## Check and sync upstream

From the repository root, run `node deploy/bklit-sync.mjs`. Check mode never
writes tracked files. It fetches every recorded registry endpoint and writes
`.scratch/bklit-sync/report.md`, `report.json` and conflict folders with original
upstream, rewritten base, ours, new upstream and `three-way.diff`. Each immutable
`upstreamBase` URL was matched against the recorded SHA-256 in Bklit's Git
history; the checker verifies that checksum again before comparing. Upstream
files added or removed from the registry are reported for manual review. Local
additions without an upstream checksum are skipped.

Run `node deploy/bklit-sync.mjs --apply` to accept changed files with no recorded
or detected local edits. This rewrites `@/lib/utils` to the relative alias used
by the initial import. Apply preserves conflicting files and their old hashes;
updated files get new hashes, a retrieval date and an original source snapshot
under `upstream-bases/`. Registry additions/removals block apply because they can
change imports; reconcile the file set and dependencies manually first. For a
manual conflict resolution, retain the new original source as a base, update its
checksum/reference, and revise `localChanges` to describe the remaining patch.
Run chart tests and browser review after any source or dependency update.

The monthly `Bklit upstream report` GitHub workflow runs check mode with read-only
repository access. A separate job has issue-write permission to open or refresh
one bot-owned issue when changes exist. The run artifacts retain full reports
for 30 days; the issue links to the run. The workflow never applies source changes.

The initial visx `4.0.1-alpha.0` pins mirror Bklit’s
[import-era package manifest](https://github.com/bklit/bklit-ui/blob/0dfdfc57ca068470ccfb93c4501cebc555c9054d/packages/ui/package.json).
Bklit itself moved to stable in
[its visx update](https://github.com/bklit/bklit-ui/commit/f7b3bd2999a5c993863f9cc5523c9cf60b9f3bc2),
which also fixed strict ESM imports and responsive-container clipping.
The current registry metadata declares stable `4.0.0`; all ten direct visx
packages now use that stable version through the root pnpm catalog.

Stable visx positions `ParentSize` children absolutely. The original fluid
heatmap collapsed to its legend. We retain Bklit’s targeted compatibility fix:
heatmaps measure their wrapper with `useParentSize`. This partial upstream patch
is recorded in `localChanges`; the original base hash remains available for
reviewing the rest of the upstream changes. Radar also measures its existing
aspect-square wrapper directly, preserving overflow for multiline labels that
extend beyond the SVG into the app’s reserved label padding. The app uses arc gauges; the unused
upstream linear-gauge variant is not changed here.
