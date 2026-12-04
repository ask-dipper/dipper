// Remove a published pipe completely, in the order the agent follows
// (concept/connectors.md#removing-a-source-completely): the cube on its mart, the models that
// read it, the pipe itself, the data it loaded, and its key. Pipelines' drop jobs delete the
// tables, and each step waits for its drop and reads what the job said it deleted.
import { finished, loadNamed } from "./shared.ts";
import { at, listAt, textAt } from "./read.ts";
import { StepFailed, type Kit, type Step } from "./steps.ts";

/** What a published pipe left behind, and the load that runs it. */
export interface Removal {
  readonly pipe: string;
  readonly load: string;
  readonly cube: string;
  /** The pipe's models, those nothing else reads first. */
  readonly models: readonly string[];
}

/** Waits for the drop a command started to succeed, and returns the line it logged. */
async function dropped(kit: Kit, started: unknown, job: string): Promise<string> {
  const id = textAt(started, "drop", "id");
  if (id === undefined) {
    const why = textAt(started, "dropProblem") ?? "no run came back";
    throw new StepFailed(`${job} didn't start: ${why}`);
  }
  await finished(kit, job, id);
  const input = { run: id, lines: 200 };
  const log = await kit.ok({ as: kit.people.developer, command: "run.logs", input });
  const messages = listAt(log, "events").map((event) => textAt(event, "message") ?? "");
  const said = messages.find((message) => message.startsWith("Dropped"));
  if (said === undefined) {
    throw new StepFailed(`Run ${id} of ${job} succeeded without saying what it dropped.`);
  }
  return said;
}

function modelStep(model: string): Step {
  return {
    name: `Remove ${model} and drop its table`,
    run: async (kit) => {
      const input = { model };
      const removed = await kit.ok({ as: kit.people.developer, command: "dbt.remove", input });
      return dropped(kit, removed, "dbt_model_drop");
    },
  };
}

/** Unpublishes the pipe, and sees its load leave Dagster. */
function unpublishStep(pipe: string, load: string): Step {
  return {
    name: "Unpublish the pipe",
    run: async (kit) => {
      const as = kit.people.developer;
      const removed = await kit.ok({ as, command: "source.pipe.remove", input: { pipe } });
      const listed = await loadNamed(kit, load).then(
        () => true,
        () => false,
      );
      if (listed) {
        throw new StepFailed(`load.list still lists ${load}.`);
      }
      const deleted = listAt(removed, "deleted").length;
      return `${load} left load.list, and ${String(deleted)} files left the client repo.`;
    },
  };
}

/** Deletes what the pipe loaded, and sees source_drop drop its raw dataset. */
function dataStep(pipe: string): Step {
  return {
    name: "Delete the data the pipe loaded",
    run: async (kit) => {
      const as = kit.people.developer;
      const removed = await kit.ok({ as, command: "source.data.remove", input: { source: pipe } });
      const said = await dropped(kit, removed, "source_drop");
      if (!said.includes(`raw_${pipe}`)) {
        throw new StepFailed(`source_drop didn't drop raw_${pipe}: ${said}`);
      }
      return said;
    },
  };
}

/** Every step of the removal, in order. */
export function removalSteps({ pipe, load, cube, models }: Removal): Step[] {
  return [
    {
      name: `Remove the cube ${cube}`,
      run: async (kit) => {
        await kit.ok({ as: kit.people.developer, command: "cube.remove", input: { cube } });
        return `${cube} is gone from the model.`;
      },
    },
    ...models.map(modelStep),
    unpublishStep(pipe, load),
    dataStep(pipe),
    {
      name: "Remove the pipe's key",
      run: async (kit) => {
        const as = kit.people.developer;
        const removed = await kit.ok({ as, command: "source.key.remove", input: { source: pipe } });
        if (at(removed, "key", "set") !== false) {
          throw new StepFailed("source.key.remove says the key is still set.");
        }
        return "The key is no longer set.";
      },
    },
  ];
}
