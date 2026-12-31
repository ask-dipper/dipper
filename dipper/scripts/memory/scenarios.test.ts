import { expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoFiles, ROOT } from "../checks/files.ts";
import { growthOf, momentOf, report, type Measurement } from "./report.ts";
import { processName } from "./sampler.ts";
import { EXCUSED, SCENARIOS } from "./scenarios.ts";

const STARTS = /\bnew Worker\(|\b(?:fork|spawn|spawnSync|execFile|execFileSync)\(|\.launch\(/u;

it("measures or excuses every file that starts a process or a worker", () => {
  const starting = repoFiles().filter(
    (file) =>
      /^packages\/(?:agent|core|server)\/src\/.*\.ts$/u.test(file) &&
      !/\.test\.ts$|\/test\//u.test(file) &&
      STARTS.test(readFileSync(join(ROOT, file), "utf8")),
  );
  const measured = SCENARIOS.flatMap(({ starts = [] }) => starts);
  expect([...measured, ...Object.keys(EXCUSED)].toSorted()).toEqual(starting.toSorted());
});

const moment = (minute: number, cube: number): Measurement["moments"][number] =>
  momentOf({
    t: minute * 60_000,
    rows: [
      { name: "web server", held: 300e6, file: 90e6 },
      { name: "cube", held: cube * 1e6, file: 0 },
    ],
  });

it("adds up every process and container, and finds what grows", () => {
  const moments = Array.from({ length: 60 }, (_, minute) => moment(minute, 200 + 2 * minute));
  expect(growthOf(moments, "cube")).toBeCloseTo(120);
  expect(growthOf(moments, "web server")).toBeCloseTo(0);
  const phase = { scenario: "exports", phase: "work", start: 0, end: 59 * 60_000 };
  expect(report([{ moments, phases: [phase] }])).toContain(
    "| exports | - | 618 | - | - | cube 318, web server 300 |",
  );
});

it("names a process by what it runs", () => {
  expect(processName("node\0packages/server/src/main.ts\0", true)).toBe("web server");
  expect(
    processName("/usr/bin/node\0--no-warnings\0/app/node_modules/typescript/lib/tsc.js\0", false),
  ).toBe("node tsc.js");
  expect(processName("/home/a/chrome-headless-shell\0--type=gpu-process\0", false)).toBe("browser");
});
