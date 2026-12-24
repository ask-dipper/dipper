import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { WarehousePreview, WorkbookReading, WorkbookSaved, type Workbook } from "@dipper/contracts";
import { afterEach, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { stringify } from "yaml";
import { rejectionOf } from "../../../../../scripts/test/rejection.ts";
import { findPerson } from "../../access/access.ts";
import { ACCESS } from "../../commands/client-repo.ts";
import { draftsRepo, type DraftsRepo } from "../../test/drafts-repo.ts";
import { fakeCube } from "../../test/fake-cube.ts";
import { answer } from "../../test/result.ts";
import { calculate, type Reader } from "./calculate.ts";
import { changesByItself } from "./formula-cells.ts";

// Each new result here loads the whole engine, which takes a second on an idle machine.
setDefaultTimeout(30_000);

const fake = fakeCube();

afterEach(() => {
  setSystemTime();
});

const reader = (name: string, signal?: AbortSignal): Reader => ({
  person: findPerson(ACCESS, `${name}@acme.com`),
  timezone: "America/New_York",
  now: () => new Date(),
  ...(signal === undefined ? {} : { signal }),
});

const EMPTY: Workbook = {
  version: 1,
  revision: 1,
  sheets: [{ id: "plan", name: "Plan", kind: "sheet", cells: {} }],
};

const li = reader("li");
const sam = reader("sam");

/** Every book here has the same sheets and names, and differs in what they hold. */
function plan(price: number, range: string, formula = "=unit_price*2"): Workbook {
  return {
    version: 1,
    revision: 1,
    sheets: [
      {
        kind: "sheet",
        id: "plan",
        name: "Plan",
        cells: { A1: { value: price }, A2: { value: price + 1 }, B1: { formula } },
      },
    ],
    ranges: [{ id: "price", name: "unit_price", sheetId: "plan", range, protected: false }],
  };
}

test("each workbook gets its own result, whoever's came before", async () => {
  const first = await calculate(plan(10, "A1"), li);
  expect(first.values).toEqual({ plan: { B1: 20 } });
  expect((await calculate(plan(20, "A1"), sam)).values).toEqual({ plan: { B1: 40 } });
  expect((await calculate(plan(10, "A2"), sam)).values).toEqual({ plan: { B1: 22 } });
  // The same object, so nothing was calculated again.
  expect(await calculate({ ...plan(10, "A1"), revision: 7 }, sam)).toBe(first);
});

test("a result with the time in it is worked out again each time", async () => {
  // The engine reads the last one as a call too, after a tab whose name holds a quote.
  for (const formula of ["=today ()", `='a"b'!A1+NOW()&"x"`]) {
    const book = plan(1, "A1", formula);
    book.sheets.push({ kind: "sheet", id: "other", name: 'a"b', cells: { A1: { value: 1 } } });
    const first = await calculate(book, li);
    expect(first.errors).toEqual([]);
    expect(first.values["plan"]?.["B1"]).not.toBeNull();
    expect(await calculate(book, li)).not.toBe(first);
  }
});

test("TODAY and NOW read the client's clock, wherever the server is", async () => {
  // 04:05 on 25 December in UTC.
  const now = () => new Date("2026-12-25T04:05:06Z");
  const formula = '=TEXT(TODAY(),"yyyy-mm-dd")&TEXT(NOW()," yyyy-mm-dd hh:mm:ss")&ISDATE(TODAY())';
  const shown = async (timezone: string) =>
    (await calculate(plan(1, "A1", formula), { ...li, timezone, now })).values["plan"]?.["B1"];
  expect(await shown("America/Los_Angeles")).toBe("2026-12-24 2026-12-24 20:05:06TRUE");
  expect(await shown("Pacific/Kiritimati")).toBe("2026-12-25 2026-12-25 18:05:06TRUE");
});

test("a date without a year is worked out again once it is a new year in UTC", async () => {
  const book = plan(1, "A1", '=DATEVALUE("5-Jul")');
  setSystemTime(new Date("2030-12-31T23:59:00Z"));
  const before = await calculate(book, li);
  // Still 31 December here in New York.
  setSystemTime(new Date("2031-01-01T00:01:00Z"));
  const after = await calculate(book, li);
  expect(after).not.toBe(before);
  setSystemTime(new Date("2031-01-01T05:01:00Z"));
  expect(await calculate(book, li)).toBe(after);
});

test("only a formula that names the time or a random number may change by itself", () => {
  const changing = ["=NOW()", "=1+Today()", "=RAND()", "=@randbetween(1,2)", "=MAP(A1,RANDARRAY)"];
  // To the engine a quote inside brackets starts no text, so RAND is a call here.
  changing.push('=IFERROR([a"b],RAND())&"x"');
  const steady = ['="known"', "=unknown()", "=TODAY_1", "=A1"];
  const found = [...changing, ...steady].filter((f) => changesByItself(plan(1, "A1", f)));
  expect(found).toEqual(changing);
});

test("a circular reference is refused each time", async () => {
  for (const person of [li, sam]) {
    expect(await rejectionOf(calculate(plan(1, "B1"), person))).toMatchObject({
      code: "invalid_input",
      message: "Circular reference. Check the formulas before calculating again.",
    });
  }
});

test("one person's calculations take turns, and one they abandon frees its place", async () => {
  const running = new AbortController();
  const waiting = new AbortController();
  const first = rejectionOf(calculate(plan(101, "A1"), reader("omar", running.signal)));
  const second = rejectionOf(calculate(plan(102, "A1"), reader("omar", waiting.signal)));
  const third = calculate(plan(103, "A1"), reader("omar"));
  waiting.abort();
  expect(await second).toMatchObject({ code: "upstream" });
  running.abort();
  expect(await first).toMatchObject({ code: "upstream" });
  expect((await third).values).toEqual({ plan: { B1: 206 } });
});

const app = "plan";
const CHANNELS = {
  layout: "flat",
  dataset: { measures: ["orders.count"], dimensions: ["orders.channel"] },
};

/** Cube's rows for one person, whose own policy decides how many orders there are. */
const orders = (count: number) => ({
  annotation: {
    measures: { "orders.count": { type: "number", title: "Orders" } },
    dimensions: { "orders.channel": { type: "string", title: "Channel" } },
    timeDimensions: {},
  },
  data: [{ "orders.channel": "web", "orders.count": String(count) }],
});

/** A client repo with a spreadsheet that doubles the orders on its warehouse tab. */
async function planOnWarehouse(): Promise<DraftsRepo> {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.channel", kind: "dimension", type: "string" },
  ]);
  const repo = await draftsRepo(fake.cube);
  await mkdir(join(repo.repoDir, "apps", app));
  const shared = { owner: "li@acme.com", access: { visibility: "workspace" } };
  await writeFile(
    join(repo.repoDir, "apps", app, "app.yaml"),
    stringify({ ...shared, id: app, title: "Plan", layout: [], workbook: EMPTY }),
  );
  fake.replies.push(orders(1), orders(1));
  const { preview } = answer(
    WarehousePreview,
    await repo.run("li@acme.com", "app.workbook.preview", { app, revision: 1, source: CHANNELS }),
  );
  const ops = [
    { op: "addWarehouse", sheetId: "actuals", name: "Actuals", source: CHANNELS, preview },
    { op: "setCells", sheetId: "plan", cells: { A1: { formula: "=Actuals!B2*2" } } },
  ];
  answer(
    WorkbookSaved,
    await repo.run("li@acme.com", "app.workbook.edit", { app, revision: 1, ops }),
  );
  return repo;
}

const COUNTS = { sam: 100, ana: 7 };

test.each([[["sam", "ana"] as const], [["ana", "sam"] as const]])(
  "people with different access to a warehouse tab each get their own result, in the order %j",
  async (names) => {
    const repo = await planOnWarehouse();
    const input = { app, sheetId: "plan", range: "A1", revision: 2 };
    // Only each person's first read asks Cube. A second one would show a result of the other's.
    fake.replies.push(...names.map((name) => orders(COUNTS[name])));
    for (const name of [...names, ...names]) {
      const reading = answer(
        WorkbookReading,
        await repo.run(`${name}@acme.com`, "app.workbook.read", input),
      );
      expect(reading.cells).toEqual([
        { address: "A1", cell: { formula: "=Actuals!B2*2" }, result: COUNTS[name] * 2 },
      ]);
    }
  },
);

/** A plan with a named range, whose last cells hold these formulas. */
function forecast(formulas: readonly string[]): Workbook {
  return {
    version: 1,
    revision: 1,
    sheets: [
      { kind: "sheet", id: "actuals", name: "Actuals", cells: { B2: { value: 100000 } } },
      {
        kind: "sheet",
        id: "forecast",
        name: "Forecast",
        cells: {
          B2: { value: 0.05 },
          C2: { value: 0.04 },
          D2: { value: 0.06 },
          B3: { formula: "=ROUND(Actuals!B2*(1+B2),2)" },
          C3: { formula: "=ROUND(B3*(1+C2),2)" },
          D3: { formula: "=ROUND(C3*(1+D2),2)" },
          ...Object.fromEntries(
            formulas.map((formula, index) => [`A${String(index + 4)}`, { formula }]),
          ),
        },
      },
    ],
    ranges: [
      {
        id: "sum",
        name: "forecast_revenue",
        sheetId: "forecast",
        range: "B3:D3",
        protected: false,
      },
    ],
  };
}

test("calculates the formulas people use across sheets and named ranges", async () => {
  const { values, errors } = await calculate(
    forecast([
      "=SUM(forecast_revenue)",
      '=SUMIFS(B3:D3,B2:D2,">0.04")',
      "=XLOOKUP(C2,B2:D2,B3:D3)",
      "=INDEX(B3:D3,1,MATCH(C2,B2:D2,0))",
      "=IFERROR(1/0,42)",
      "=LET(rate,B2,rate*100)",
    ]),
    li,
  );
  expect(errors).toEqual([]);
  expect(values["forecast"]).toEqual({
    B3: 105000,
    C3: 109200,
    D3: 115752,
    A4: 329952,
    A5: 220752,
    A6: 109200,
    A7: 109200,
    A8: 42,
    A9: 5,
  });
});

test("names the cell and the fault of each formula it can't calculate", async () => {
  const { errors } = await calculate(
    forecast(['=QUERY(B3:D3,"select *")', "=Missing!A1", "=1/0", "=B3+"]),
    li,
  );
  expect(errors.toSorted()).toEqual([
    "Forecast!A4 #NAME?",
    "Forecast!A5 #NAME?",
    "Forecast!A6 #DIV/0!",
    "Forecast!A7 #VALUE!",
  ]);
});
