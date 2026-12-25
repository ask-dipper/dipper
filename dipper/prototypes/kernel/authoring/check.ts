// What can be seen wrong without running it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { folder } from "../kernel/db.ts";
import { Routine } from "../layers/routine.ts";
import { problemsIn, Workflow } from "../layers/workflow.ts";
import { all, twoWeeks } from "./world.ts";

export function check(at: string): string[] {
  const problems: string[] = [];
  const read = (name: string): unknown => (existsSync(`${at}/${name}`) ? JSON.parse(readFileSync(`${at}/${name}`, "utf8")) : undefined);
  const wrong = (schema: TSchema, value: unknown, name: string): void => {
    for (const { instancePath, message } of Value.Errors(schema, value)) problems.push(`${name}${instancePath}: ${message}`);
  };
  if (!existsSync(`${at}/reply.md`)) problems.push("reply.md is missing.");
  const [flow, routine] = [read("workflow.json"), read("routine.json")];
  if (flow !== undefined) {
    wrong(Workflow, flow, "workflow.json");
    if (problems.length === 0) {
      const names = new Map(all(folder(), twoWeeks(new Date(), 1), () => undefined).map((task) => [task.name, task]));
      problems.push(...problemsIn(flow as Workflow, names));
    }
  }
  if (routine !== undefined) wrong(Routine, routine, "routine.json");
  for (const name of readdirSync(at).filter((each) => each.endsWith(".py"))) {
    const { status, stderr } = spawnSync("python3", ["-c", "import ast,sys; ast.parse(open(sys.argv[1]).read())", `${at}/${name}`]);
    if (status !== 0) problems.push(`${name}: ${stderr.toString().trim().split("\n").at(-1) ?? "it can't be read"}`);
  }
  return problems;
}

if (import.meta.main) {
  const problems = check(process.argv[2] ?? ".");
  console.log(problems.length === 0 ? "No mistakes found." : problems.join("\n"));
  process.exit(problems.length === 0 ? 0 : 1);
}
