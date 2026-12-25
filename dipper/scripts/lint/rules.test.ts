import { execFileSync, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { tempFolder } from "../test/temp-folder.ts";

const RULES = [
  "no-swallowed-errors",
  "no-hand-built-links",
  "no-git-calls",
  "no-native-date-inputs",
  "no-hand-built-fields",
  "no-fixed-element-ids",
  "no-browser-time-zone-dates",
  "capital-dipper",
];

/** The Dipper rules oxlint reports in this code, as rule(line). */
async function reported(code: string, file = "code.ts"): Promise<string[]> {
  const folder = await tempFolder();
  const config = {
    categories: { correctness: "off" },
    jsPlugins: [join(import.meta.dirname, "rules.ts")],
    rules: Object.fromEntries(RULES.map((rule) => [`dipper/${rule}`, "error"])),
  };
  await writeFile(join(folder, ".oxlintrc.json"), JSON.stringify(config));
  await writeFile(join(folder, file), code);
  let output: string;
  try {
    output = execFileSync("oxlint", ["-f", "unix", file], { cwd: folder, encoding: "utf8" });
  } catch (error) {
    // oxlint exits with 1 when it reports a problem, and prints the problems all the same.
    if (!(error instanceof Error && "stdout" in error && typeof error.stdout === "string")) {
      throw error;
    }
    output = error.stdout;
  }
  return [...output.matchAll(/^code\.tsx?:(\d+):\d+: .*dipper\(([a-z-]+)\)/gm)].map(
    ([, line, rule]) => `${rule ?? ""}(${line ?? ""})`,
  );
}

test("reports a swallowed error, a hand-built address, and a direct git call", async () => {
  const code = [
    "try { run(); } catch {",
    "  // ignored",
    "}",
    "const link = `/apps/${name}`;",
    'execFile("git", ["status"]);',
  ].join("\n");
  expect(await reported(code)).toEqual([
    "no-swallowed-errors(1)",
    "no-hand-built-links(4)",
    "no-git-calls(5)",
  ]);
});

test("reports a browser's own date and time pickers", async () => {
  const code = [
    'const a = <input type="date" />;',
    'const b = <Input type="datetime-local" />;',
    'const c = <Input type={"time"} />;',
    'const d = <Input type="month" />;',
    'const e = <Input type="week" />;',
    'const f = <Input type="number" />;',
  ].join("\n");
  expect(await reported(code, "code.tsx")).toEqual([
    "no-native-date-inputs(1)",
    "no-native-date-inputs(2)",
    "no-native-date-inputs(3)",
    "no-native-date-inputs(4)",
    "no-native-date-inputs(5)",
  ]);
});

test("reports a text box or a dropdown built by hand", async () => {
  const code = ["const a = <textarea />;", "const b = <select />;", "const c = <TextArea />;"];
  expect(await reported(code.join("\n"), "code.tsx")).toEqual([
    "no-hand-built-fields(1)",
    "no-hand-built-fields(2)",
  ]);
});

test("reports an element id that is written out, and a reference to one", async () => {
  const code = [
    'const a = <input id="title" />;',
    'const b = <input id={"notes"} />;',
    'const c = <Label htmlFor="title">Title</Label>;',
    'const d = <label htmlFor={"title"}>Title</label>;',
    'const e = <div aria-labelledby="heading" />;',
    'const f = <Input aria-describedby="hint" />;',
  ].join("\n");
  expect(await reported(code, "code.tsx")).toEqual([
    "no-fixed-element-ids(1)",
    "no-fixed-element-ids(2)",
    "no-fixed-element-ids(3)",
    "no-fixed-element-ids(4)",
    "no-fixed-element-ids(5)",
    "no-fixed-element-ids(6)",
  ]);
});

test("accepts an id from useId, a component's own id, and attributes that name no element", async () => {
  const code = [
    "const id = useId();",
    "const a = <input id={id} />;",
    "const b = <input id={`${id}-title`} />;",
    "const c = <Label htmlFor={`${id}-title`}>Title</Label>;",
    'const d = <Chart id="by_week" />;',
    'const e = <div aria-label="Title" data-id="title" />;',
  ].join("\n");
  expect(await reported(code, "code.tsx")).toEqual([]);
});

test("accepts a handled error, other addresses, and other commands", async () => {
  const code = [
    "try { run(); } catch (error) {",
    "  report(error);",
    "}",
    "const link = `/data/${name}`;",
    'execFile("uv", ["run"]);',
  ].join("\n");
  expect(await reported(code)).toEqual([]);
});

test("reports a date written in the machine's own time zone", async () => {
  const code = [
    "const a = new Date(at).toLocaleDateString();",
    "const b = new Date(at).toLocaleString();",
    'const c = when.toLocaleTimeString("en-US");',
    "const d = day.toLocaleDateString();",
  ].join("\n");
  expect(await reported(code)).toEqual([
    "no-browser-time-zone-dates(1)",
    "no-browser-time-zone-dates(2)",
    "no-browser-time-zone-dates(3)",
    "no-browser-time-zone-dates(4)",
  ]);
});

test("accepts numbers written with toLocaleString, and dates written with a time zone", async () => {
  const code = [
    'const a = count.toLocaleString("en-US");',
    'const b = (1234).toLocaleString("en-US");',
    "const c = formatAsOf(at, clock);",
    'const d = new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(new Date(at));',
  ].join("\n");
  expect(await reported(code)).toEqual([]);
});

// A plugin which recognizes only Jest's own imports silently accepts mistakes here.
test("the repo lint rules recognize tests imported from bun:test", async () => {
  const folder = await tempFolder();
  const file = join(folder, "example.test.ts");
  await writeFile(
    file,
    [
      'import { it as check, test, expect, mock } from "bun:test";',
      'import { test as other } from "node:test";',
      'check.only("focused", () => { expect(true).toBe(true); });',
      'check.skip("disabled", () => { expect(true).toBe(true); });',
      'check("missing assertion", () => { Math.random(); });',
      'check.concurrent("snapshot", () => { expect(1).toMatchSnapshot(); });',
      'test("two assertions", () => { const f = mock(); expect(f).toHaveBeenCalledOnce(); expect(f).toHaveBeenCalledWith(1); });',
    ].join("\n"),
  );
  const result = spawnSync("oxlint", ["-f", "unix", file], { encoding: "utf8" });
  expect(result.status).toBe(1);
  expect(result.stdout).toContain("bun-test(no-focused-tests)");
  expect(result.stdout).toContain("bun-test(no-disabled-tests)");
  expect(result.stdout).toContain("bun-test(expect-expect)");
  expect(result.stdout).toContain("no-import-node-test");
  expect(result.stdout).toContain("prefer-called-exactly-once-with");
  expect(result.stdout).toContain("no-concurrent-snapshots");
});

test("reports the product's name written without its capital", async () => {
  const code = [
    'const a = "Ask dipper or search…";',
    "const b = <span>Ask dipper:</span>;",
    'const c = <span>{asking ? "ask dipper" : "open"}</span>;',
    "const d = `Ask dipper about ${name}`;",
    "const e = <a>dipper</a>;",
    'const f = <input placeholder="Tell dipper what changed." />;',
  ].join("\n");
  expect(await reported(code, "code.tsx")).toEqual([
    "capital-dipper(1)",
    "capital-dipper(2)",
    "capital-dipper(3)",
    "capital-dipper(4)",
    "capital-dipper(5)",
    "capital-dipper(6)",
  ]);
});

test("accepts Dipper with its capital, and dipper as a name in code or a command", async () => {
  const code = [
    'const a = "Ask Dipper or search…";',
    'const b = { type: "dipper", event: "dipper:request", group: "dipper" };',
    'import { dipper } from "@dipper/app-sdk";',
    "const c = `claude mcp add --transport http dipper ${origin}/mcp`;",
    'const d = "Run dipper --help.";',
    'const e = { label: "Ask Dipper", keywords: "ask dipper chart table ai" };',
    'const f = "Files live in ~/.dipper/acme and stack/cube/dipper.js";',
    "const g = <span>Ask Dipper:</span>;",
    "const h = `MODULE {\\n  dipper: {\\n    query: fn(1)`;",
  ].join("\n");
  expect(await reported(code, "code.tsx")).toEqual([]);
});
