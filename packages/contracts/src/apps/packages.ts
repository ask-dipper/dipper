// The packages code in a custom app or a custom component may import (concept/custom-code.md).
// This list is the only one: the check, the compiler, the agent's guide, and the docs all read it.
// packages/app-kit installs them, and the server's tests compile and draw each one.

/** What a package is for, in the order people read the list. */
const PACKAGE_AREAS = [
  "Interface",
  "Icons",
  "Charts",
  "Maps",
  "Tables",
  "Diagrams",
  "Motion and 3D",
  "Forms and state",
  "Data and dates",
  "Text",
] as const;
type PackageArea = (typeof PACKAGE_AREAS)[number];

interface AppPackage {
  readonly name: string;
  readonly area: PackageArea;
  readonly about: string;
  /** Packages it is made of, which code can import by their own names too, such as d3-scale. */
  readonly members?: readonly string[];
  /** The stylesheet the package needs, which code imports itself. */
  readonly styles?: string;
}

const NIVO = ["bar", "bullet", "calendar", "funnel", "heatmap", "line", "pie"] as const;
const MORE_NIVO = ["radar", "sankey", "stream", "treemap"] as const;

const D3 =
  "array axis brush chord color contour delaunay dispatch drag dsv ease force format geo hierarchy interpolate path polygon quadtree random scale scale-chromatic selection shape time time-format timer transition zoom"
    .split(" ")
    .map((part) => `d3-${part}`);

const VISX =
  "annotation axis bounds brush clip-path curve delaunay drag event geo glyph gradient grid group heatmap hierarchy legend marker mock-data network pattern point responsive sankey scale shape text threshold tooltip voronoi wordcloud xychart zoom"
    .split(" ")
    .map((part) => `@visx/${part}`);

export const APP_PACKAGES: readonly AppPackage[] = [
  { name: "react", area: "Interface", about: "React 19" },
  { name: "react-dom", area: "Interface", about: "React's DOM package, for portals" },
  {
    name: "radix-ui",
    area: "Interface",
    about: "accessible menus, dialogs, tabs, sliders, and other controls with no styling",
  },
  { name: "@floating-ui/react", area: "Interface", about: "tooltips and popovers placed by hand" },
  { name: "cmdk", area: "Interface", about: "a searchable command list" },
  { name: "sonner", area: "Interface", about: "toasts" },
  { name: "vaul", area: "Interface", about: "drawers" },
  { name: "react-day-picker", area: "Interface", about: "calendars and date pickers" },
  { name: "react-resizable-panels", area: "Interface", about: "panels people resize" },
  { name: "react-grid-layout", area: "Interface", about: "a grid people rearrange" },
  { name: "embla-carousel-react", area: "Interface", about: "carousels" },
  { name: "@dnd-kit/core", area: "Interface", about: "drag and drop" },
  { name: "@dnd-kit/sortable", area: "Interface", about: "lists people reorder" },
  { name: "@dnd-kit/modifiers", area: "Interface", about: "limits on where a drag goes" },
  { name: "@dnd-kit/utilities", area: "Interface", about: "helpers for dnd-kit" },
  { name: "@use-gesture/react", area: "Interface", about: "drag, pinch, and wheel gestures" },
  { name: "react-error-boundary", area: "Interface", about: "error boundaries" },
  { name: "usehooks-ts", area: "Interface", about: "common React hooks" },
  { name: "clsx", area: "Interface", about: "class names from conditions" },
  { name: "class-variance-authority", area: "Interface", about: "class names from variants" },
  { name: "tailwind-merge", area: "Interface", about: "merges Tailwind classes" },

  { name: "lucide-react", area: "Icons", about: "the icons Dipper uses" },
  { name: "@tabler/icons-react", area: "Icons", about: "a larger icon set" },
  { name: "simple-icons", area: "Icons", about: "brand logos, such as Meta, Google, and TikTok" },

  { name: "recharts", area: "Charts", about: "standard charts as React components" },
  {
    name: "echarts",
    area: "Charts",
    about: "a very wide range of interactive charts, drawn on a canvas",
  },
  { name: "echarts-for-react", area: "Charts", about: "ECharts as a React component" },
  { name: "@visx/visx", area: "Charts", about: "chart building blocks on D3", members: VISX },
  { name: "@nivo/core", area: "Charts", about: "what the Nivo charts share" },
  ...[...NIVO, ...MORE_NIVO].map((part): AppPackage => ({
    name: `@nivo/${part}`,
    area: "Charts",
    about: `a Nivo ${part} chart`,
  })),
  {
    name: "d3",
    area: "Charts",
    about: "scales, shapes, layouts, and geography for charts drawn by hand",
    members: D3,
  },
  { name: "d3-sankey", area: "Charts", about: "flow layouts" },
  { name: "d3-hexbin", area: "Charts", about: "hexagonal bins" },
  { name: "d3-cloud", area: "Charts", about: "word clouds" },
  { name: "d3-regression", area: "Charts", about: "regression lines" },
  { name: "@observablehq/plot", area: "Charts", about: "statistical charts in a few lines" },
  { name: "chart.js", area: "Charts", about: "standard charts, drawn on a canvas" },
  { name: "react-chartjs-2", area: "Charts", about: "Chart.js as React components" },
  {
    name: "plotly.js",
    area: "Charts",
    about: "scientific, statistical, and 3D charts, in the build that runs without eval",
  },
  { name: "react-plotly.js", area: "Charts", about: "Plotly as a React component" },
  {
    name: "uplot",
    area: "Charts",
    about: "very fast time series",
    styles: "uplot/dist/uPlot.min.css",
  },
  { name: "lightweight-charts", area: "Charts", about: "financial charts" },
  { name: "roughjs", area: "Charts", about: "a hand-drawn look" },

  { name: "topojson-client", area: "Maps", about: "reads map shapes for d3-geo" },
  { name: "us-atlas", area: "Maps", about: "US states and counties as TopoJSON files" },
  { name: "world-atlas", area: "Maps", about: "countries as TopoJSON files" },
  { name: "cobe", area: "Maps", about: "a small globe" },

  {
    name: "@tanstack/react-table",
    area: "Tables",
    about:
      "sorting, grouping, and pivoting rows. This is version 9, where useTable replaces useReactTable",
  },
  { name: "@tanstack/react-virtual", area: "Tables", about: "long lists that scroll smoothly" },
  { name: "ag-grid-community", area: "Tables", about: "a full data grid" },
  { name: "ag-grid-react", area: "Tables", about: "AG Grid as a React component" },

  {
    name: "@xyflow/react",
    area: "Diagrams",
    about: "node diagrams people can pan and edit",
    styles: "@xyflow/react/dist/style.css",
  },
  { name: "@dagrejs/dagre", area: "Diagrams", about: "automatic layout for a diagram" },
  { name: "cytoscape", area: "Diagrams", about: "network graphs" },

  { name: "motion", area: "Motion and 3D", about: "animation, through motion/react" },
  { name: "@react-spring/web", area: "Motion and 3D", about: "spring animation" },
  { name: "@number-flow/react", area: "Motion and 3D", about: "numbers that roll as they change" },
  { name: "canvas-confetti", area: "Motion and 3D", about: "confetti" },
  {
    name: "three",
    area: "Motion and 3D",
    about: "3D scenes. A browser keeps about 16 at once, so use a few per app",
  },
  { name: "@react-three/fiber", area: "Motion and 3D", about: "Three.js as React components" },

  { name: "react-hook-form", area: "Forms and state", about: "forms" },
  { name: "@hookform/resolvers", area: "Forms and state", about: "checks a form with a schema" },
  { name: "zod", area: "Forms and state", about: "schemas" },
  { name: "zustand", area: "Forms and state", about: "a small store" },
  { name: "jotai", area: "Forms and state", about: "state in atoms" },
  { name: "immer", area: "Forms and state", about: "edits to nested state" },
  { name: "use-immer", area: "Forms and state", about: "Immer as a React hook" },
  {
    name: "@tanstack/react-query",
    area: "Forms and state",
    about: "loading, caching, and retrying a custom app's reads",
  },

  { name: "date-fns", area: "Data and dates", about: "dates" },
  { name: "@date-fns/tz", area: "Data and dates", about: "time zones for date-fns" },
  { name: "dayjs", area: "Data and dates", about: "dates, in the style of Moment" },
  { name: "luxon", area: "Data and dates", about: "dates with time zones" },
  { name: "lodash-es", area: "Data and dates", about: "grouping, sorting, and other helpers" },
  { name: "remeda", area: "Data and dates", about: "typed data helpers" },
  { name: "simple-statistics", area: "Data and dates", about: "statistics" },
  { name: "mathjs", area: "Data and dates", about: "math, matrices, units, and formulas" },
  { name: "decimal.js", area: "Data and dates", about: "exact decimal arithmetic" },
  { name: "fuse.js", area: "Data and dates", about: "fuzzy search" },
  { name: "papaparse", area: "Data and dates", about: "reads CSV text" },
  { name: "nanoid", area: "Data and dates", about: "ids" },
  { name: "chroma-js", area: "Data and dates", about: "color scales and contrast" },

  { name: "react-markdown", area: "Text", about: "Markdown" },
  { name: "remark-gfm", area: "Text", about: "tables and task lists in Markdown" },
  { name: "prism-react-renderer", area: "Text", about: "highlighted code" },
  { name: "katex", area: "Text", about: "math notation", styles: "katex/dist/katex.min.css" },
  { name: "qrcode.react", area: "Text", about: "QR codes" },
];

/** The modules Dipper writes itself, which only the code of the kind named can import. */
const DIPPER_MODULES = {
  "@dipper/app-sdk": "app",
  "@dipper/component-sdk": "component",
  "@dipper/kit": "both",
} as const;
export type CodeKind = "app" | "component";

/** The package a specifier names: its first part, or its first two under a scope. */
export function packageOf(specifier: string): string {
  return specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
}

const PARENTS: ReadonlyMap<string, string> = new Map(
  APP_PACKAGES.flatMap(({ name, members = [] }) => [
    [name, name] as const,
    ...members.map((member) => [member, name] as const),
  ]),
);

/**
 * The listed package that supplies a specifier, such as d3 for d3-scale and date-fns for
 * date-fns/locale. Undefined for one that isn't on the list.
 */
export function suppliedBy(specifier: string): string | undefined {
  return PARENTS.get(packageOf(specifier));
}

/** Whether this kind of code can import one of Dipper's own modules. */
function isDipperModule(specifier: string, kind: CodeKind): boolean {
  return Object.entries(DIPPER_MODULES).some(
    ([name, only]) => name === specifier && (only === "both" || only === kind),
  );
}

/** Why the code can't import the module, or undefined when it can. */
export function importProblem(specifier: string, kind: CodeKind): string | undefined {
  // A path out of the package, or one of the compiler's own suffixes such as ?raw.
  if (/(?:^|\/)\.\.?(?:\/|$)|[\\?#]/u.test(specifier)) {
    return `"${specifier}". Name the package, or a file inside it.`;
  }
  if (isDipperModule(specifier, kind) || suppliedBy(specifier) !== undefined) {
    return undefined;
  }
  if (Object.hasOwn(DIPPER_MODULES, specifier)) {
    return `"${specifier}", which is only for custom ${kind === "app" ? "components" : "apps"}.`;
  }
  return `"${specifier}", which isn't one of the packages Dipper supplies. docs.get custom-code-packages lists them.`;
}

/** The list as Markdown, a line for each area, as the agent's guide and the docs give it. */
export function packagesMarkdown(): string {
  return PACKAGE_AREAS.map((area) => {
    const packages = APP_PACKAGES.filter((each) => each.area === area).map(
      ({ name, about, styles }) =>
        `- \`${name}\`: ${about}${styles === undefined ? "" : ` (import \`${styles}\` too)`}`,
    );
    return `### ${area}\n\n${packages.join("\n")}`;
  }).join("\n\n");
}
