// Run a load, make dbt and Cube models from what it wrote, and read a fixture value through Cube.
import { readConfig } from "@dipper/core";
import { catalog } from "./config.ts";
import { at, entryWith, listAt, numberAt, textAt } from "./read.ts";
import { need, StepFailed, type Kit, type Step } from "./steps.ts";

/** Waits for a run of a load to end, and fails the step unless it succeeded. */
export async function finished(kit: Kit, load: string, id: string): Promise<void> {
  await kit.until(`run ${id} of ${load} to end`, async () => {
    // A sensor can start another run of the same job before the next check.
    const run = await kit.ok({ command: "run.get", input: { run: id } });
    const status = textAt(run, "status");
    if (status === "failed" || status === "canceled") {
      throw new StepFailed(
        `Run ${id} of ${load} ${status}: ${textAt(run, "reason") ?? "no reason given"}.`,
      );
    }
    return status === "succeeded" ? status : undefined;
  });
}

/** The load in load.list, or a failed step that names the loads there are. */
export async function loadNamed(kit: Kit, load: string): Promise<unknown> {
  const loads = listAt(await kit.ok({ command: "load.list" }), "loads");
  const found = entryWith(loads, "name", load);
  if (found === undefined) {
    const names = loads.map((each) => textAt(each, "name") ?? "?").join(", ");
    throw new StepFailed(`load.list has no load named ${load}. It lists: ${names}.`);
  }
  return found;
}

/** Starts a load by hand, waits for the run to succeed, and returns its id. */
export async function runLoad(kit: Kit, load: string): Promise<string> {
  const started = await kit.ok({ command: "load.start", input: { load } });
  const id = need(textAt(started, "run", "id"), `a run of ${load}`);
  await finished(kit, load, id);
  return id;
}

export const loadOnce = (load: string): Step => ({
  name: `Run ${load} once`,
  run: async (kit) => {
    await loadNamed(kit, load);
    return `Run ${await runLoad(kit, load)} succeeded.`;
  },
});

/** A dbt model as dbt.draft takes it. */
export interface Model {
  readonly model: string;
  /** The folder a model outside marts goes in, such as staging/e2e_petstore. */
  readonly folder?: string;
  readonly description: string;
  readonly sql: string;
  /** The columns that name one row, which Dipper Connectors' check asks every model to declare. */
  readonly key: readonly string[];
  readonly columns: readonly Readonly<Record<string, unknown>>[];
}

/** Checks a draft's version, waits for the check to end, and returns it if it passed. */
export async function checked(
  kit: Kit,
  { kind, name, version }: { kind: string; name: string; version: number },
): Promise<unknown> {
  await kit.ok({ command: "draft.check", input: { kind, name, version } });
  return kit.until(`the check of ${name} to end`, async () => {
    const got = await kit.ok({ command: "draft.check.get", input: { kind, name } });
    const check = at(got, "check");
    const status = textAt(check, "run", "status");
    if (at(check, "current") !== true || status === "queued" || status === "running") {
      return undefined;
    }
    if (status !== "succeeded") {
      const nodes = at(check, "nodes");
      const detail = nodes === undefined ? "" : `. Nodes: ${JSON.stringify(nodes)}`;
      throw new StepFailed(
        `The check of ${name} ${status ?? "is missing"}: ${textAt(check, "reason") ?? "no reason given"}${detail}`,
      );
    }
    return check;
  });
}

/** Drafts a dbt model, checks it in Dipper Connectors, previews it, publishes it, and waits for the build. */
export function modelSteps(draft: Model): Step[] {
  const { model } = draft;
  let version = 0;
  return [
    {
      name: `Draft the dbt model ${model}`,
      run: async (kit) => {
        const input = { ...draft, key: [...draft.key], columns: [...draft.columns] };
        const saved = await kit.ok({ command: "dbt.draft", input });
        version = numberAt(saved, "version") ?? 0;
        const files = listAt(saved, "files").map((each) => textAt(each, "file") ?? "?");
        return `Version ${String(version)} would write ${files.join(" and ")}.`;
      },
    },
    {
      name: `Check ${model} in a scratch build`,
      run: async (kit) => {
        const check = await checked(kit, { kind: "dbt", name: model, version });
        const built = listAt(check, "nodes").length;
        return `The check passed in ${textAt(check, "namespace") ?? "its namespace"}, ${String(built)} nodes.`;
      },
    },
    {
      name: `Preview and publish ${model}`,
      run: async (kit) => {
        const preview = await kit.ok({
          command: "draft.preview",
          input: { kind: "dbt", name: model },
        });
        if (at(preview, "check", "current") !== true) {
          throw new StepFailed("draft.preview doesn't show the check of this version.");
        }
        const published = await kit.ok({
          command: "draft.publish",
          input: { kind: "dbt", name: model, version },
        });
        const id = textAt(published, "build", "id");
        if (id === undefined) {
          const why = textAt(published, "buildProblem") ?? "no reason given";
          throw new StepFailed(`draft.publish committed ${model} but started no build: ${why}`);
        }
        await finished(kit, "dbt_build", id);
        return `Published, and dbt_build run ${id} succeeded.`;
      },
    },
  ];
}

/** A cube as cube.draft takes it, and the metric that proves it reads rows. */
export interface Cube {
  readonly draft: Readonly<Record<string, unknown>> & {
    readonly name: string;
    readonly mart: string;
  };
  /** The metric and exact value the synthetic fixture should produce. */
  readonly metric: string;
  readonly expected: number;
}

/** The cube's preview. A MotherDuck read scaling token may see a new table some minutes late. */
async function previewed(kit: Kit, cube: string): Promise<unknown> {
  const call = { command: "draft.preview", input: { kind: "cube", name: cube } };
  if (readConfig().warehouse?.kind !== "motherduck") {
    return kit.ok(call);
  }
  return kit.until(`the preview of ${cube}`, async () => {
    const reply = await kit.call(call);
    return reply.ok ? reply.result : undefined;
  });
}

/** Reads the mart, drafts a cube on it, previews it, publishes it, and reads its metric. */
export function cubeSteps({ draft, metric, expected }: Cube): Step[] {
  const { name: cube, mart } = draft;
  let version = 0;
  return [
    {
      name: `Draft the cube ${cube} on ${mart}`,
      run: async (kit) => {
        const read = await kit.ok({ command: "mart.get", input: { name: mart } });
        const input = { ...draft, table: `${catalog()}.development_marts.${mart}` };
        const saved = await kit.ok({ command: "cube.draft", input });
        version = numberAt(saved, "version") ?? 0;
        return `mart.get describes ${String(listAt(read, "columns").length)} columns. Draft version ${String(version)} saved.`;
      },
    },
    {
      name: `Preview and publish ${cube}`,
      run: async (kit) => {
        const preview = await previewed(kit, cube);
        await kit.ok({ command: "draft.publish", input: { kind: "cube", name: cube, version } });
        return `Previewed (${String(JSON.stringify(preview).length)} characters of numbers) and published.`;
      },
    },
    {
      name: `Read ${metric} through Cube`,
      run: async (kit) => {
        const input = { measures: [metric] };
        // Cube compiles the model again after the publish, so the first asks may not know the cube.
        const value = await kit.until(`${metric} to answer`, async () => {
          const reply = await kit.call({ command: "query.run", input });
          return reply.ok ? (numberAt(listAt(reply.result, "rows")[0], metric) ?? 0) : undefined;
        });
        if (value <= 0) {
          throw new StepFailed(`${metric} is ${String(value)}: the cube reads no rows.`);
        }
        if (value !== expected) {
          throw new StepFailed(
            `${metric} is ${String(value)}, expected ${String(expected)} from the fixture.`,
          );
        }
        return `${metric} is ${String(value)}.`;
      },
    },
  ];
}
