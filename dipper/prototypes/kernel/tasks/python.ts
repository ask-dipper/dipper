// Runs a saved Python function on rows. Dipper runs these in a sealed container. This prototype
// only runs the files in python/, so it starts them as a plain process.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import Type, { type Static } from "typebox";
import { Refused, type Task } from "../kernel/types.ts";

const HERE = new URL("../python/", import.meta.url).pathname;
const DIPPER = new URL("../../../", import.meta.url).pathname;
const TIMEOUT_MS = 60_000;

const Input = Type.Object({
  name: Type.String({ pattern: "^[a-z][a-z0-9_]*$" }),
  rows: Type.Array(Type.Record(Type.String(), Type.Unknown())),
  params: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

export const python: Task = {
  name: "python.run",
  about: "Runs a saved Python function on rows",
  input: Input,
  output: Type.Record(Type.String(), Type.Unknown()),
  changes: false,
  async run({ name, rows, params = {} }: Static<typeof Input>) {
    if (name === "run" || !existsSync(`${HERE}${name}.py`)) throw new Refused(`There is no function called ${name}.`);
    const own = `${DIPPER}.venv/bin/python`;
    const child = spawn(process.env["PYTHON"] ?? (existsSync(own) ? own : "python3"), [`${HERE}run.py`], {
      // Nothing from this process's settings, so no key reaches the function.
      env: { PATH: process.env["PATH"], HOME: process.env["HOME"], PYTHONDONTWRITEBYTECODE: "1" },
      timeout: TIMEOUT_MS,
    });
    const [out, err]: [Buffer[], Buffer[]] = [[], []];
    child.stdout.on("data", (part: Buffer) => out.push(part));
    child.stderr.on("data", (part: Buffer) => err.push(part));
    child.stdin.on("error", () => undefined); // It ended before reading everything. Its exit says why.
    child.stdin.end(JSON.stringify({ name, rows, params }));
    const code = await new Promise<number | null>((resolve, reject) => child.on("error", reject).on("close", resolve));
    if (code !== 0) {
      const last = Buffer.concat(err).toString().trim().split("\n").at(-1);
      throw new Refused(`${name} ${code === null ? "took too long" : "failed"}. ${last ?? ""}`);
    }
    const answer = JSON.parse(Buffer.concat(out).toString()) as { problem?: string; result?: unknown };
    if (answer.problem !== undefined) throw new Refused(answer.problem);
    return { result: answer.result };
  },
};
