import { linkedQuestions } from "./question-gallery.ts";
import { examplePresets } from "./example-presets.ts";
import { basename } from "node:path";
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMeta } from "../cube/client.ts";
import { titleOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import { cubesIn, type ModelCube } from "../model/model.ts";
import { builtInSkills } from "../skills/built-in.ts";
import type { Subject } from "../skills/delivered.ts";
import type { ModelView } from "./model-schema.ts";

type Members = ModelView["metrics"];
function members(cubes: ModelCube[], key: "measures" | "dimensions"): Members {
  return cubes.flatMap((cube) =>
    (cube[key] ?? [])
      .filter((m) => m.public !== false && m.primary_key !== true)
      .map((m) => ({
        name: `${cube.name}.${m.name}`,
        title: m.title ?? m.name,
        definition: m.description ?? "",
      })),
  );
}

/** Read the usual answers from the shipped method, never from a workspace’s free-form instructions. */
async function interview(model: Subject): Promise<ModelView["questions"]> {
  const skill = (await builtInSkills()).find((s) => s.name === model.reference.name);
  const section = skill?.instructions.split("## The questions")[1]?.split("\n## ")[0] ?? "";
  return section.split(/^\d+\. /mu).flatMap((block) => {
    const [heading, body] = block.replaceAll(/\s+/gu, " ").split("** Usual: ");
    if (heading === undefined || body === undefined) {
      return [];
    }
    const [usual] = body.split(" Look first");
    return [{ question: heading.replaceAll("**", "").trim(), usual: usual?.trim() ?? "" }];
  });
}

/** Show the standard recipe separately. Only live, group-scoped Cube metadata can describe this workspace. */
async function accessible(ctx: Context, model: Subject, standard: Members): Promise<Members> {
  if (!model.installed) {
    return [];
  }
  const names = new Set(standard.map((x) => x.name));
  try {
    const { cubes } = await loadMeta(ctx.cube, policyNamesOf(ctx.person), ctx.signal);
    return cubes.flatMap((c) =>
      c.measures
        .filter((m) => names.has(m.name))
        .map((m) => ({ name: m.name, title: titleOf(m), definition: m.description ?? "" })),
    );
  } catch (error) {
    if (
      error instanceof CommandError &&
      error.code === "upstream" &&
      ctx.signal?.aborted !== true
    ) {
      return [];
    }
    throw error;
  }
}

function links(metrics: Members, splits: Members): ModelView["enables"] {
  const names = new Set([...metrics, ...splits].map((x) => x.name));
  const matching = examplePresets.filter(({ draft }) =>
    draft.category === "Routines"
      ? draft.requires.every((n) => names.has(n))
      : names.has(draft.condition.measure),
  );
  return [...linkedQuestions(names), ...matching.map((p) => ({ id: p.id, title: p.draft.title }))];
}
type Description = Pick<
  ModelView,
  "metrics" | "splits" | "outputs" | "questions" | "current" | "enables"
>;
export async function describeModel(ctx: Context, model: Subject): Promise<Description> {
  const cubes = model.reference.cubes.flatMap((f) =>
    cubesIn(f.path, f.text).map(({ cube }) => cube),
  );
  const metrics = members(cubes, "measures");
  const [questions, current] = await Promise.all([
    interview(model),
    accessible(ctx, model, metrics),
  ]);
  const splits = members(cubes, "dimensions");
  return {
    metrics,
    enables: links(metrics, splits),
    splits,
    questions,
    current,
    outputs: model.models.map((path) => basename(path, ".sql")),
  };
}
