---
title: Packages for custom code
for: everyone
commands: [app.custom.edit, app.edit]
---

# Packages for custom code

A [custom app](custom-apps.md) or a [custom component](custom-components.md) can import any
package below by name. Dipper supplies them, so there is nothing to install. Tailwind classes work
too. An import that isn't on this list fails the check.

The code runs with no network, so a package can't load outside images, fonts, map tiles or data.
For a font, use [custom fonts](custom-code-sdk.md#custom-fonts) instead.
Web workers don't run either. A package that can work without one does.

## The list

### Interface

- `react`: React 19
- `react-dom`: React's DOM package, for portals
- `radix-ui`: accessible menus, dialogs, tabs, sliders, and other controls with no styling
- `@floating-ui/react`: tooltips and popovers placed by hand
- `cmdk`: a searchable command list
- `sonner`: toasts
- `vaul`: drawers
- `react-day-picker`: calendars and date pickers
- `react-resizable-panels`: panels people resize
- `react-grid-layout`: a grid people rearrange
- `embla-carousel-react`: carousels
- `@dnd-kit/core`: drag and drop
- `@dnd-kit/sortable`: lists people reorder
- `@dnd-kit/modifiers`: limits on where a drag goes
- `@dnd-kit/utilities`: helpers for dnd-kit
- `@use-gesture/react`: drag, pinch, and wheel gestures
- `react-error-boundary`: error boundaries
- `usehooks-ts`: common React hooks
- `clsx`: class names from conditions
- `class-variance-authority`: class names from variants
- `tailwind-merge`: merges Tailwind classes

### Icons

- `lucide-react`: the icons Dipper uses
- `@tabler/icons-react`: a larger icon set
- `simple-icons`: brand logos, such as Meta, Google, and TikTok

### Charts

- `recharts`: standard charts as React components
- `echarts`: a very wide range of interactive charts, drawn on a canvas
- `echarts-for-react`: ECharts as a React component
- `@visx/visx`: chart building blocks on D3
- `@nivo/core`: what the Nivo charts share
- `@nivo/bar`: a Nivo bar chart
- `@nivo/bullet`: a Nivo bullet chart
- `@nivo/calendar`: a Nivo calendar chart
- `@nivo/funnel`: a Nivo funnel chart
- `@nivo/heatmap`: a Nivo heatmap chart
- `@nivo/line`: a Nivo line chart
- `@nivo/pie`: a Nivo pie chart
- `@nivo/radar`: a Nivo radar chart
- `@nivo/sankey`: a Nivo sankey chart
- `@nivo/stream`: a Nivo stream chart
- `@nivo/treemap`: a Nivo treemap chart
- `d3`: scales, shapes, layouts, and geography for charts drawn by hand
- `d3-sankey`: flow layouts
- `d3-hexbin`: hexagonal bins
- `d3-cloud`: word clouds
- `d3-regression`: regression lines
- `@observablehq/plot`: statistical charts in a few lines
- `chart.js`: standard charts, drawn on a canvas
- `react-chartjs-2`: Chart.js as React components
- `plotly.js`: scientific, statistical, and 3D charts, in the build that runs without eval
- `react-plotly.js`: Plotly as a React component
- `uplot`: very fast time series (import `uplot/dist/uPlot.min.css` too)
- `lightweight-charts`: financial charts
- `roughjs`: a hand-drawn look

### Maps

- `topojson-client`: reads map shapes for d3-geo
- `us-atlas`: US states and counties as TopoJSON files
- `world-atlas`: countries as TopoJSON files
- `cobe`: a small globe

### Tables

- `@tanstack/react-table`: sorting, grouping, and pivoting rows. This is version 9, where useTable replaces useReactTable
- `@tanstack/react-virtual`: long lists that scroll smoothly
- `ag-grid-community`: a full data grid
- `ag-grid-react`: AG Grid as a React component

### Diagrams

- `@xyflow/react`: node diagrams people can pan and edit (import `@xyflow/react/dist/style.css` too)
- `@dagrejs/dagre`: automatic layout for a diagram
- `cytoscape`: network graphs

### Motion and 3D

- `motion`: animation, through motion/react
- `@react-spring/web`: spring animation
- `@number-flow/react`: numbers that roll as they change
- `canvas-confetti`: confetti
- `three`: 3D scenes. A browser keeps about 16 at once, so use a few per app
- `@react-three/fiber`: Three.js as React components

### Forms and state

- `react-hook-form`: forms
- `@hookform/resolvers`: checks a form with a schema
- `zod`: schemas
- `zustand`: a small store
- `jotai`: state in atoms
- `immer`: edits to nested state
- `use-immer`: Immer as a React hook
- `@tanstack/react-query`: loading, caching, and retrying a custom app's reads

### Data and dates

- `date-fns`: dates
- `@date-fns/tz`: time zones for date-fns
- `dayjs`: dates, in the style of Moment
- `luxon`: dates with time zones
- `lodash-es`: grouping, sorting, and other helpers
- `remeda`: typed data helpers
- `simple-statistics`: statistics
- `mathjs`: math, matrices, units, and formulas
- `decimal.js`: exact decimal arithmetic
- `fuse.js`: fuzzy search
- `papaparse`: reads CSV text
- `nanoid`: ids
- `chroma-js`: color scales and contrast

### Text

- `react-markdown`: Markdown
- `remark-gfm`: tables and task lists in Markdown
- `prism-react-renderer`: highlighted code
- `katex`: math notation (import `katex/dist/katex.min.css` too)
- `qrcode.react`: QR codes
