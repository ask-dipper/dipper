import { describe, expect, it } from "bun:test";
import { main } from "./cli.ts";

async function runCli(...args: string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await main(args, {
    out: (line) => stdout.push(line),
    err: (line) => stderr.push(line),
  });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

describe("CLI dipper help app.edit (#178)", () => {
  it("prints a concise overview by default and supports drill-down flags", async () => {
    const overview = await runCli("help", "app.edit");
    expect(overview.code).toBe(0);
    expect(overview.stdout.split("\n").length).toBeLessThanOrEqual(150);
    expect(overview.stdout).toContain("--component <type>");
    expect(overview.stdout).toContain("percent: true");

    const tree = await runCli("help", "app.edit", "--component", "driver_tree");
    expect(tree.code).toBe(0);
    expect(tree.stdout).toContain("app.edit component: driver_tree");
    expect(tree.stdout).toContain("up to 6 levels deep");
    expect(tree.stdout.split("Unique node identifier within this tree.").length - 1).toBe(1);

    const op = await runCli("help", "app.edit", "--op", "dataset.update");
    expect(op.code).toBe(0);
    expect(op.stdout).toContain("app.edit op: dataset.update");

    const dataset = await runCli("help", "app.edit", "--dataset", "derived");
    expect(dataset.code).toBe(0);
    expect(dataset.stdout).toContain("app.edit dataset source: derived");

    const input = await runCli("help", "app.edit", "--input", "date_range");
    expect(input.code).toBe(0);
    expect(input.stdout).toContain("app.edit input type: date_range");

    const schema = await runCli("help", "app.edit", "--schema");
    expect(schema.code).toBe(0);
    expect(schema.stdout).toContain("Input schema:");

    const wrongCmd = await runCli("help", "query.run", "--component", "kpi");
    expect(wrongCmd.code).toBe(1);
    expect(wrongCmd.stderr).toContain("only for app.edit help");
  });
});
