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

/** A line on what a package is for, or that and more. */
type About = string | Omit<AppPackage, "name" | "area">;

const BY_AREA: Readonly<Record<PackageArea, Readonly<Record<string, About>>>> = {
  Interface: {
    react: "React 19",
    "react-dom": "React's DOM package, for portals",
    "radix-ui": "accessible menus, dialogs, tabs, sliders, and other controls with no styling",
    "@floating-ui/react": "tooltips and popovers placed by hand",
    cmdk: "a searchable command list",
    sonner: "toasts",
    vaul: "drawers",
    "react-day-picker": "calendars and date pickers",
    "react-resizable-panels": "panels people resize",
    "react-grid-layout": "a grid people rearrange",
    "embla-carousel-react": "carousels",
    "@dnd-kit/core": "drag and drop",
    "@dnd-kit/sortable": "lists people reorder",
    "@dnd-kit/modifiers": "limits on where a drag goes",
    "@dnd-kit/utilities": "helpers for dnd-kit",
    "@use-gesture/react": "drag, pinch, and wheel gestures",
    "react-error-boundary": "error boundaries",
    "usehooks-ts": "common React hooks",
    clsx: "class names from conditions",
    "class-variance-authority": "class names from variants",
    "tailwind-merge": "merges Tailwind classes",
  },
  Icons: {
    "lucide-react": "the icons Dipper uses",
    "@tabler/icons-react": "a larger icon set",
    "simple-icons": "brand logos, such as Meta, Google, and TikTok",
  },
  Charts: {
    recharts: "standard charts as React components",
    echarts: "a very wide range of interactive charts, drawn on a canvas",
    "echarts-for-react": "ECharts as a React component",
    "@visx/visx": { about: "chart building blocks on D3", members: VISX },
    "@nivo/core": "what the Nivo charts share",
    ...Object.fromEntries(
      [...NIVO, ...MORE_NIVO].map((part) => [`@nivo/${part}`, `a Nivo ${part} chart`]),
    ),
    d3: { about: "scales, shapes, layouts, and geography for charts drawn by hand", members: D3 },
    "d3-sankey": "flow layouts",
    "d3-hexbin": "hexagonal bins",
    "d3-cloud": "word clouds",
    "d3-regression": "regression lines",
    "@observablehq/plot": "statistical charts in a few lines",
    "chart.js": "standard charts, drawn on a canvas",
    "react-chartjs-2": "Chart.js as React components",
    "plotly.js": "scientific, statistical, and 3D charts, in the build that runs without eval",
    "react-plotly.js": "Plotly as a React component",
    uplot: { about: "very fast time series", styles: "uplot/dist/uPlot.min.css" },
    "lightweight-charts": "financial charts",
    roughjs: "a hand-drawn look",
  },
  Maps: {
    "topojson-client": "reads map shapes for d3-geo",
    "us-atlas": "US states and counties as TopoJSON files",
    "world-atlas": "countries as TopoJSON files",
    cobe: "a small globe",
  },
  Tables: {
    "@tanstack/react-table":
      "sorting, grouping, and pivoting rows. This is version 9, where useTable replaces useReactTable",
    "@tanstack/react-virtual": "long lists that scroll smoothly",
    "ag-grid-community": "a full data grid",
    "ag-grid-react": "AG Grid as a React component",
  },
  Diagrams: {
    "@xyflow/react": {
      about: "node diagrams people can pan and edit",
      styles: "@xyflow/react/dist/style.css",
    },
    "@dagrejs/dagre": "automatic layout for a diagram",
    cytoscape: "network graphs",
  },
  "Motion and 3D": {
    motion: "animation, through motion/react",
    "@react-spring/web": "spring animation",
    "@number-flow/react": "numbers that roll as they change",
    "canvas-confetti": "confetti",
    three: "3D scenes. A browser keeps about 16 at once, so use a few per app",
    "@react-three/fiber": "Three.js as React components",
  },
  "Forms and state": {
    "react-hook-form": "forms",
    "@hookform/resolvers": "checks a form with a schema",
    zod: "schemas",
    zustand: "a small store",
    jotai: "state in atoms",
    immer: "edits to nested state",
    "use-immer": "Immer as a React hook",
    "@tanstack/react-query": "loading, caching, and retrying a custom app's reads",
  },
  "Data and dates": {
    "date-fns": "dates",
    "@date-fns/tz": "time zones for date-fns",
    dayjs: "dates, in the style of Moment",
    luxon: "dates with time zones",
    "lodash-es": "grouping, sorting, and other helpers",
    remeda: "typed data helpers",
    "simple-statistics": "statistics",
    mathjs: "math, matrices, units, and formulas",
    "decimal.js": "exact decimal arithmetic",
    "fuse.js": "fuzzy search",
    papaparse: "reads CSV text",
    nanoid: "ids",
    "chroma-js": "color scales and contrast",
  },
  Text: {
    "react-markdown": "Markdown",
    "remark-gfm": "tables and task lists in Markdown",
    "prism-react-renderer": "highlighted code",
    katex: { about: "math notation", styles: "katex/dist/katex.min.css" },
    "qrcode.react": "QR codes",
  },
};

export const APP_PACKAGES: readonly AppPackage[] = PACKAGE_AREAS.flatMap((area) =>
  Object.entries(BY_AREA[area]).map(([name, about]) => ({
    name,
    area,
    ...(typeof about === "string" ? { about } : about),
  })),
);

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
