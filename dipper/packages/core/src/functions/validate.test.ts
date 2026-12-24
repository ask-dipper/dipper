import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { clientRepo } from "../commands/client-repo.ts";
import { validateFunctions } from "./validate.ts";

it("says which saved functions have no docstring or run, or use one that isn't there", async () => {
  const repoDir = await clientRepo(true);
  await mkdir(join(repoDir, "functions"), { recursive: true });
  const files = {
    good: '"""Fine."""\nimport dipper\nt = dipper.function("builtins.stats.trend")\n\ndef run(data):\n    return t(data)\n',
    lost: '"""Lost."""\nimport dipper\nt = dipper.function("workspace.gone")\n\ndef run():\n    return t()\n',
    empty: "x = 1\n",
  };
  for (const [name, source] of Object.entries(files)) {
    await writeFile(join(repoDir, "functions", `${name}.py`), source);
  }
  const reports = await validateFunctions(repoDir);
  const problems = Object.fromEntries(reports.map((each) => [each.file, each.problems]));
  expect(problems["functions/good.py"]).toEqual([]);
  expect(problems["functions/lost.py"]).toEqual([
    "It uses workspace.gone, which isn't a function everyone here shares.",
  ]);
  expect(problems["functions/empty.py"]).not.toEqual([]);
});
