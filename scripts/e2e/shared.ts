// Run a load, make dbt and Cube models from what it wrote, and read a fixture value through Cube.
import { at, entryWith, listAt, numberAt, textAt } from "./read.ts";
import { StepFailed, type Kit, type Step } from "./steps.ts";

/** Waits for a run of a load to end, and fails the step unless it succeeded. */
export async function finished(kit: Kit, load: string, id: string): Promise<void> {
  await kit.until(`run ${id} of ${load} to end`, async () => {
    // A sensor can start another run of the same job before the next check.
    const run = await kit.ok({ as: kit.people.developer, command: "run.get", input: { run: id } });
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
  const loads = listAt(await kit.ok({ as: kit.people.developer, command: "load.list" }), "loads");
  const found = entryWith(loads, "name", load);
  if (found === undefined) {
    const names = loads.map((each) => textAt(each, "name") ?? "?").join(", ");
    throw new StepFailed(`load.list has no load named ${load}. It lists: ${names}.`);
  }
  return found;
}

/** Starts a load by hand, as a developer, and waits for the run to succeed. */
export const loadOnce = (load: string): Step => ({
  name: `Run ${load} once`,
  run: async (kit) => {
    await loadNamed(kit, load);
    const started = await kit.ok({
      as: kit.people.developer,
      command: "load.start",
      input: { load },
    });
    const id = textAt(started, "run", "id");
    if (id === undefined) {
      throw new StepFailed("load.start returned no run.");
    }
    await finished(kit, load, id);
    return `Run ${id} succeeded.`;
  },
});

/** A dbt model as dbt.draft takes it. */
export interface Model {
  readonly model: string;
  /** The folder a model outside marts goes in, such as staging/e2e_petstore. */
  readonly folder?: string;
  readonly description: string;
  readonly sql: string;
  /** The columns that name one row, which Pipelines' check asks every model to declare. */
  readonly key: readonly string[];
  readonly columns: readonly Readonly<Record<string, unknown>>[];
}

/** The check of a draft once it has ended, or undefined while it waits or runs. */
async function endedCheck(kit: Kit, model: string): Promise<unknown> {
  const got = await kit.ok({
    as: kit.people.developer,
    command: "draft.check.get",
    input: { kind: "dbt", name: model },
  });
  const check = at(got, "check");
  const status = textAt(check, "run", "status");
  if (at(check, "current") !== true || status === "queued" || status === "running") {
    return undefined;
  }
  if (status !== "succeeded") {
    const nodes = JSON.stringify(at(check, "nodes"));
    throw new StepFailed(
      `The check of ${model} ${status ?? "is missing"}: ${textAt(check, "reason") ?? "no reason given"}. Nodes: ${nodes}`,
    );
  }
  return check;
}

/** Drafts a dbt model, checks it in Pipelines, previews it, publishes it, and waits for the build. */
export function modelSteps(draft: Model): Step[] {
  const { model } = draft;
  let version = 0;
  return [
    {
      name: `Draft the dbt model ${model}`,
      run: async (kit) => {
        const input = { ...draft, key: [...draft.key], columns: [...draft.columns] };
        const saved = await kit.ok({ as: kit.people.developer, command: "dbt.draft", input });
        version = numberAt(saved, "version") ?? 0;
        const files = listAt(saved, "files").map((each) => textAt(each, "file") ?? "?");
        return `Version ${String(version)} would write ${files.join(" and ")}.`;
      },
    },
    {
      name: `Check ${model} in a scratch build`,
      run: async (kit) => {
        const input = { kind: "dbt", name: model, version };
        await kit.ok({ as: kit.people.developer, command: "draft.check", input });
        const check = await kit.until(`the check of ${model} to end`, async () =>
          endedCheck(kit, model),
        );
        const built = listAt(check, "nodes").length;
        return `The check passed in ${textAt(check, "namespace") ?? "its namespace"}, ${String(built)} nodes.`;
      },
    },
    {
      name: `Preview and publish ${model}`,
      run: async (kit) => {
        const as = kit.people.developer;
        const preview = await kit.ok({
          as,
          command: "draft.preview",
          input: { kind: "dbt", name: model },
        });
        if (at(preview, "check", "current") !== true) {
          throw new StepFailed("draft.preview doesn't show the check of this version.");
        }
        const published = await kit.ok({
          as,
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

/** Reads the mart, drafts a cube on it, previews it, publishes it, and reads its metric. */
export function cubeSteps({ draft, metric, expected }: Cube): Step[] {
  const { name: cube, mart } = draft;
  let version = 0;
  return [
    {
      name: `Draft the cube ${cube} on ${mart}`,
      run: async (kit) => {
        const as = kit.people.developer;
        const read = await kit.ok({ as, command: "mart.get", input: { name: mart } });
        const input = { ...draft, table: `${kit.marts}.${mart}` };
        const saved = await kit.ok({ as, command: "cube.draft", input });
        version = numberAt(saved, "version") ?? 0;
        return `mart.get describes ${String(listAt(read, "columns").length)} columns. Draft version ${String(version)} saved.`;
      },
    },
    {
      name: `Preview and publish ${cube}`,
      run: async (kit) => {
        const as = kit.people.developer;
        const preview = await kit.ok({
          as,
          command: "draft.preview",
          input: { kind: "cube", name: cube },
        });
        await kit.ok({
          as,
          command: "draft.publish",
          input: { kind: "cube", name: cube, version },
        });
        return `Previewed (${String(JSON.stringify(preview).length)} characters of numbers) and published.`;
      },
    },
    {
      name: `Read ${metric} through Cube`,
      run: async (kit) => {
        const input = { measures: [metric] };
        // Cube compiles the model again after the publish, so the first asks may not know the cube.
        const value = await kit.until(`${metric} to answer`, async () => {
          const reply = await kit.call({ as: kit.people.developer, command: "query.run", input });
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
