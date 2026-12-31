// What the memory measurement does. To measure something new, add one entry
// (README.md#when-to-add-a-scenario). Sampling and the report need none: they cover every process
// and container.
import type { Dipper } from "./dipper.ts";

export interface Scenario {
  readonly name: string;
  /** What the work needs first. Its memory counts in the scenario's idle. */
  readonly setup?: (dipper: Dipper) => Promise<unknown>;
  readonly work: (dipper: Dipper) => Promise<unknown>;
  /** The files that start the processes and workers this measures (scenarios.test.ts). */
  readonly starts?: readonly string[];
}

// From Acme's access.yaml.
const EDITOR = "maya@acme.com";
const ANOTHER = "priya@acme.com";
const VIEWER = "sam@acme.com";
const DEVELOPER = "support@dipper.dev";

/** One after another, as one person would. */
const times =
  (count: number, work: (dipper: Dipper, n: number) => Promise<unknown>) =>
  async (dipper: Dipper): Promise<void> => {
    for (let n = 0; n < count; n += 1) {
      await work(dipper, n);
    }
  };

/** 353,000 rows, near the most a query may hand to SQL. */
const SESSIONS = {
  measures: ["visits.sessions"],
  dimensions: [
    "visits.device_type",
    "visits.visitor_country",
    "visits.traffic_type",
    "visits.marketing_channel",
  ],
  timeDimensions: [{ dimension: "visits.visited_at", granularity: "second" }],
  sql: "SELECT visits_marketing_channel, count(*) AS n FROM result GROUP BY 1 ORDER BY 2 DESC",
};

const SCRIPT = `import dipper, pandas as pd
rows = dipper.query({"measures": ["orders.count"], "dimensions": ["orders.shipping_region"],
  "timeDimensions": [{"dimension": "orders.ordered_at", "granularity": "day"}], "limit": 20000})
dipper.answer(str(pd.DataFrame(rows).shape))`;

const appCode = (n: number): object => ({
  "src/App.tsx": `import { BarChart, Bar } from "recharts";
export default function App() {
  return <BarChart width={600} height={300} data={[{ n: ${String(n)} }]}><Bar dataKey="n" /></BarChart>;
}`,
});

async function sheet(dipper: Dipper, n: number): Promise<void> {
  const app = `memory-plan-${String(n)}`;
  await dipper.command(EDITOR, "app.workbook.create", { app, title: `Plan ${String(n)}` });
  await dipper.command(EDITOR, "app.get", { app });
}

const customApp = {
  app: "memory-lab",
  title: "Memory lab",
  files: appCode(0),
  capabilities: { queries: ["orders.count"] },
};

export const SCENARIOS: readonly Scenario[] = [
  {
    name: "pages",
    work: times(3, async (dipper) => {
      for (const path of ["/", "/apps/executive-overview", "/apps/products"]) {
        await dipper.open(VIEWER, path);
      }
    }),
  },
  // Six components, each compiled for the page.
  { name: "custom components", work: async (dipper) => dipper.open(EDITOR, "/apps/component-lab") },
  {
    name: "custom app builds",
    setup: async (dipper) => dipper.command(EDITOR, "app.custom.create", customApp),
    work: times(20, async (dipper, n) => {
      const { app } = customApp;
      await dipper.command(EDITOR, "app.custom.edit", { app, files: appCode(n + 1) });
      await dipper.command(EDITOR, "app.custom.bundle", { app, draft: true });
    }),
  },
  {
    name: "check custom code",
    work: async (dipper) => dipper.command(EDITOR, "app.check", { app: "component-lab" }),
    starts: ["packages/server/src/custom-types.ts"],
  },
  {
    name: "exports",
    work: async (dipper) =>
      Promise.all(
        [EDITOR, ANOTHER].map(async (person) =>
          dipper.command(person, "export.app", { app: "executive-overview", format: "pdf" }),
        ),
      ),
    starts: ["packages/core/src/apps/render.ts"],
  },
  {
    name: "warehouse CSV",
    work: async (dipper) =>
      dipper.post(DEVELOPER, "/api/downloads/warehouse", {
        sql: "SELECT * FROM lake.marts.fct_sessions",
      }),
  },
  {
    name: "SQL over a large result",
    work: async (dipper) =>
      Promise.all(
        [EDITOR, ANOTHER, VIEWER].map(async (person) =>
          dipper.command(person, "query.run", SESSIONS),
        ),
      ),
  },
  {
    name: "spreadsheets",
    work: times(3, sheet),
    starts: ["packages/core/src/apps/workbook/worker.ts"],
  },
  {
    name: "code runs",
    work: async (dipper) =>
      Promise.all(
        [EDITOR, ANOTHER].map(async (person) =>
          dipper.command(person, "code.run", { code: SCRIPT }),
        ),
      ),
    starts: ["packages/core/src/sandbox/docker.ts"],
  },
  {
    name: "chats",
    work: times(5, async (dipper) =>
      dipper.chat(EDITOR, { tool: "query_run", measures: ["orders.count"] }),
    ),
  },
];

/** What growth repeats, for as long as it is asked to: the everyday things, by several people. */
export async function everyday(dipper: Dipper): Promise<void> {
  await Promise.all([
    ...[VIEWER, EDITOR, ANOTHER].map(async (person) =>
      dipper.open(person, "/apps/executive-overview"),
    ),
    dipper.open(EDITOR, "/"),
    dipper.command(ANOTHER, "query.run", {
      measures: ["orders.count"],
      dimensions: ["orders.shipping_city"],
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "week" }],
      limit: 5000,
    }),
    dipper.chat(EDITOR, { tool: "query_run", measures: ["orders.count"] }),
  ]);
}

/** Files that start a process or worker no scenario measures, and why. */
export const EXCUSED: Readonly<Record<string, string>> = {
  "packages/core/src/commands/context-grep.ts": "greps the client's repo, holding only matches",
  "packages/core/src/native/setup.ts": "builds the native library before the server runs",
  "packages/core/src/native/try-load.ts": "ends as soon as the library loads",
  "packages/server/src/read-threads.ts": "off unless DIPPER_READ_WORKERS is set",
};
