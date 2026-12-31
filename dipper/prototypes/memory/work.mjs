// What people do: the single steps, and the mix many people repeat.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, chat, command, must, send, sleep } from "./lib.mjs";

const EDITOR = "maya@acme.com";
const DEVELOPER = "support@dipper.dev";

export async function openPage(email, calls) {
  // A browser has six connections to one address.
  const line = [...calls];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let call = line.shift(); call !== undefined; call = line.shift()) {
      await send(email, call.label, call.method, call.path, call.body, call.path.startsWith("/api/app-") ? { headers: { "accept-encoding": "br, gzip" } } : {});
    }
  }));
}

export const SESSIONS = {
  measures: ["visits.sessions"],
  dimensions: ["visits.device_type", "visits.visitor_country", "visits.traffic_type", "visits.marketing_channel"],
  timeDimensions: [{ dimension: "visits.visited_at", granularity: "second" }],
};
const SALES = {
  measures: ["sales.net_revenue", "sales.units"],
  dimensions: ["sales.product", "sales.variant", "sales.sales_channel"],
  timeDimensions: [{ dimension: "sales.happened_at", granularity: "second" }],
};
const TOP = "SELECT visits_marketing_channel, visits_device_type, sum(visits_sessions) AS n, count(DISTINCT visits_visited_at_second) AS seconds FROM result GROUP BY 1, 2 ORDER BY 3 DESC";

const lab = (n) => ({
  "src/App.tsx": `import { useEffect, useState } from "react";
import { BarChart, Bar, XAxis, Tooltip } from "recharts";
import { dipper } from "@dipper/app-sdk";
export default function App() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { void dipper.query({ measures: ["orders.count"], dimensions: ["orders.sales_channel"] }).then((r: any) => setRows(r.rows)); }, []);
  return <main><h1>Build ${n}</h1><BarChart width={600} height={300} data={rows}><XAxis dataKey="orders.sales_channel" /><Tooltip /><Bar dataKey="orders.count" /></BarChart></main>;
}`,
});

const made = new Set();
const slug = (email) => email.split("@")[0].replaceAll(/[^a-z0-9]/g, "");
let count = 0;
export async function customBuild(email) {
  const app = `lab-${slug(email)}`;
  count += 1;
  if (made.has(app)) await must(command(email, "app.custom.edit", { app, files: lab(count) }));
  else {
    await must(command(email, "app.custom.create", { app, title: `Lab ${slug(email)}`, files: lab(count), capabilities: { queries: ["orders.count", "orders.sales_channel"] } }));
    made.add(app);
  }
  await must(command(email, "app.custom.bundle", { app, draft: true }));
}

const books = new Map();
export async function workbook(email, rows = 1000) {
  const app = `plan-${slug(email)}`;
  let book = books.get(email);
  if (book === undefined) {
    book = await must(command(email, "app.workbook.create", { app, title: `Plan ${slug(email)}` }));
    const cells = {};
    for (let r = 1; r <= rows; r += 1) {
      cells[`A${r}`] = { value: r };
      cells[`B${r}`] = { value: (r * 37) % 1000 };
      cells[`C${r}`] = { formula: `=A${r}*B${r}` };
      cells[`D${r}`] = { formula: `=SUM(C$1:C${r})` };
    }
    const saved = await must(command(email, "app.workbook.edit", { app, revision: book.revision, ops: [{ op: "setCells", sheetId: book.sheetId, cells }] }));
    books.set(email, { ...book, revision: saved.revision ?? book.revision + 1 });
    return;
  }
  count += 1;
  const saved = await command(email, "app.workbook.edit", { app, revision: book.revision, ops: [{ op: "setCells", sheetId: book.sheetId, cells: { B3: { value: count } } }] });
  if (saved.ok) book.revision = saved.result.revision ?? book.revision + 1;
  else books.delete(email);
  await command(email, "app.get", { app }, "app.get (sheet)");
}

export async function draftEdit(email, app = "weekly-sales") {
  count += 1;
  const id = firstCard(app);
  await must(command(email, "app.edit", { app, ops: [{ op: "component.update", id, set: { title: `Edited ${count}` } }] }));
  await command(email, "app.draft.get", { app });
}
const cards = new Map();
function firstCard(app) {
  if (!cards.has(app)) {
    const text = readFileSync(join(ROOT, `fixtures/client/apps/${app}/app.yaml`), "utf8");
    const layout = text.slice(text.search(/^layout:/m));
    cards.set(app, /\bid: ([a-z0-9_]+)/.exec(layout)?.[1]);
  }
  return cards.get(app);
}

export const python = {
  small: `import dipper
rows = dipper.query({"measures": ["orders.count"], "dimensions": ["orders.sales_channel"]})
dipper.answer(str(len(rows)))`,
  typical: `import dipper, pandas as pd, numpy as np
rows = dipper.query({"measures": ["orders.count", "orders.order_value"], "dimensions": ["orders.sales_channel", "orders.shipping_region"], "timeDimensions": [{"dimension": "orders.ordered_at", "granularity": "day"}], "limit": 20000})
df = pd.DataFrame(rows)
import statsmodels.api as sm
x = np.arange(len(df)); m = sm.OLS(np.random.rand(len(df)), sm.add_constant(x)).fit()
dipper.answer(str(df.shape))`,
  hog: `import numpy as np, time
kept = [np.ones(25_000_000) for _ in range(9)]
time.sleep(12)
print(sum(float(a[0]) for a in kept))`,
};
export const script = (email, code, label = "code.run") => chat(email, { tool: "code_run", code }, label);
export const cliHeaders = { "x-dipper-client": "cli" };

const times = (n, work) => async () => {
  for (let i = 0; i < n; i += 1) await work(i);
};

/** One person's steps. Each is repeated a few times on a server that has just started. */
export const steps = (pages) => ({
  home: times(3, () => openPage(EDITOR, pages.editor["/"])),
  dashboard: times(3, (i) => openPage(EDITOR, pages.editor[["/apps/executive-overview", "/apps/paid-acquisition", "/apps/products"][i]])),
  "custom cards (6 builds)": times(1, () => openPage(EDITOR, pages.editor["/apps/component-lab"])),
  "table, 10,000 rows": times(3, () => must(command(EDITOR, "query.run", { ...SALES, limit: 10000 }))),
  "csv, 353k rows": times(2, () => must(send(DEVELOPER, "csv", "POST", "/api/downloads/warehouse", { sql: "SELECT * FROM lake.marts.fct_sessions" }))),
  "csv, 1M rows": times(1, () => must(send(DEVELOPER, "csv 1M", "POST", "/api/downloads/warehouse", { sql: "SELECT s.*, t.shopify_sale_id AS other FROM lake.marts.fct_sessions s JOIN (SELECT shopify_sale_id FROM lake.marts.fct_sales LIMIT 3) t ON true LIMIT 1000000" }))),
  "csv, app dataset": times(3, () => must(send(EDITOR, "csv app", "POST", "/api/downloads/dataset", { app: "products", dataset: firstDataset("products") }))),
  pdf: times(3, () => must(command(EDITOR, "export.app", { app: "executive-overview", format: "pdf" }, "export pdf"))),
  png: times(3, () => must(command(EDITOR, "export.app", { app: "products", format: "png" }, "export png"))),
  "png, 6 custom cards": times(1, () => must(command(EDITOR, "export.app", { app: "component-lab", format: "png" }, "export png custom"))),
  spreadsheet: times(6, () => workbook(EDITOR)),
  "custom app build": times(4, () => customBuild(EDITOR)),
  "60 custom app builds": times(60, () => customBuild(EDITOR)),
  "check 6 custom cards": times(2, () => must(command(EDITOR, "app.check", { app: "component-lab" }))),
  "20 draft edits": times(20, () => draftEdit(EDITOR, "executive-overview")),
    "sql, 74k rows": times(3, () => must(command(EDITOR, "query.run", { ...SALES, sql: "SELECT sales_product, sum(sales_net_revenue) AS n FROM result GROUP BY 1 ORDER BY 2 DESC" }, "sql 74k"))),
  "sql, 353k rows": times(2, () => must(command(EDITOR, "query.run", { ...SESSIONS, sql: TOP }, "sql 353k"))),
  "sql, 353k rows, 3 at once": times(1, () => Promise.all([EDITOR, "user06@acme.com", "user09@acme.com"].map((email) => command(email, "query.run", { ...SESSIONS, sql: TOP }, "sql 353k x3")))),
  chat: times(3, () => chat(EDITOR, { tool: "query_run", measures: ["orders.count"] })),
  "script, small": times(3, () => script(EDITOR, python.small)),
  "script, pandas": times(2, () => script(EDITOR, python.typical)),
});

function firstDataset(app) {
  const text = readFileSync(join(ROOT, `fixtures/client/apps/${app}/app.yaml`), "utf8");
  return /^datasets:\n(?:\s*#.*\n)*\s+([a-z0-9_]+):/m.exec(text)?.[1];
}

export async function metricDraft(email, i) {
  const title = `Large orders ${slug(email)} ${i}`;
  await must(command(email, "metric.draft", { cube: "orders", title, description: "Orders above a value.", type: "count", filter: `order_value > ${100 + i}`, format: "number", better: "higher" }));
}

/** The mix. Weights are out of 100. */
export async function act(user, pages, random) {
  const { email, role } = user;
  const edits = role !== "viewer";
  const own = pages[role];
  const roll = random() * 100;
  const pick = (list) => list[Math.floor(random() * list.length)];
  if (roll < 74) return openPage(email, own[pick(Object.keys(own).concat("/", "/", "/apps/executive-overview"))]);
  if (roll < 80) return command(email, "query.run", { measures: ["orders.count", "orders.order_value"], dimensions: ["orders.shipping_city"], timeDimensions: [{ dimension: "orders.ordered_at", granularity: "week" }], limit: pick([100, 1000, 5000]) }, "query");
  if (roll < 83) return command(email, "query.run", { ...SALES, sql: `SELECT sales_product, sum(sales_net_revenue) AS n FROM result GROUP BY 1 ORDER BY 2 DESC LIMIT ${pick([5, 10, 20])}` }, "sql 74k");
  if (roll < 86) return send(email, "csv app", "POST", "/api/downloads/dataset", { app: "products", dataset: firstDataset("products") });
  if (roll < 88) return command(email, "export.app", { app: pick(["executive-overview", "weekly-sales", "products"]), format: pick(["pdf", "png"]) }, "export");
  if (roll < 94) return chat(email, { tool: "query_run", measures: ["orders.count"], dimensions: ["orders.sales_channel"] });
  if (roll < 96) return script(email, python.small);
  if (!edits) return openPage(email, own["/"]);
  if (roll < 98) return draftEdit(email, pick(["executive-overview", "products", "paid-acquisition"]));
  if (roll < 99) return workbook(email, 300);
  return customBuild(email);
}

/** Everything that may run at once, asked for together by enough people that no one's limit stops it. */
export async function everything(pages, people, seconds) {
  const until = Date.now() + seconds * 1000;
  const editors = people.filter(({ role }) => role !== "viewer").map(({ email }) => email);
  const all = people.map(({ email }) => email);
  const loop = async (work) => {
    while (Date.now() < until) {
      try { await work(); } catch { await sleep(500); }
    }
  };
  await Promise.all([
    ...all.slice(0, 6).map((email) => loop(() => command(email, "query.run", { ...SESSIONS, sql: TOP }, "sql 353k"))),
    ...all.slice(6, 9).map((email) => loop(() => command(email, "export.app", { app: "executive-overview", format: "pdf" }, "export"))),
    ...all.slice(9, 13).map((email) => loop(() => script(email, python.hog, "script hog"))),
    ...editors.slice(0, 3).map((email) => loop(() => workbook(email))),
    ...editors.slice(3, 6).map((email) => loop(() => customBuild(email))),
    ...editors.slice(6, 9).map((email) => loop(() => command(email, "app.check", { app: "component-lab" }))),
    ...all.slice(13, 16).map((email) => loop(() => send(DEVELOPER, "csv", "POST", "/api/downloads/warehouse", { sql: "SELECT * FROM lake.marts.fct_sessions" }))),
    ...all.slice(16, 26).map((email) => loop(() => openPage(email, pages.viewer["/apps/executive-overview"]))),
  ]);
}
