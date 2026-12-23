// metric.set_wording (concept/metrics.md#metrics-page). Admins, developers, and Dipper's support
// account change a metric's title, description, icon, and the other words people use for it. Nothing
// about how it is calculated changes, so no number moves and Cube isn't asked to run it.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { titleOf } from "../cube/wording.ts";
import { CommandError } from "../errors.ts";
import { readModel } from "../model/model.ts";
import { MetricWording } from "../metrics/result.ts";
import { rewordingWarnings } from "../model/wording-check.ts";
import { setWording, type MeasureRef, type Wording } from "../model/wording-edit.ts";
import { changeRepoFile } from "../change-repo.ts";
import { ICON_NAME } from "@dipper/contracts";

const Description = Type.String({
  minLength: 1,
  maxLength: 1000,
  description: "What the number means, in the brand's words, for hover cards and the Metrics page.",
});

const Aliases = Type.Array(Type.String({ minLength: 1, maxLength: 80 }), {
  maxItems: 30,
  description:
    "Every other word people use for it, such as sales for net revenue. They replace the ones it has, and none removes them all.",
});

const Title = Type.String({ minLength: 1, maxLength: 80, description: "The name people see." });

const Icon = Type.String({
  pattern: ICON_NAME,
  maxLength: 60,
  description: "A Lucide icon's name, such as shopping-cart. Left out, the icon stays as it is.",
});

const Unlisted = Type.Boolean({
  description:
    "When true, hides the metric by default from the Metrics page, search, Home picker, and discover. False shows it again; left out, it stays as it is.",
});

export const metricSetWording = defineCommand({
  name: "metric.set_wording",
  description:
    "Sets the title, description, aliases, icon, and whether a metric is unlisted in the Cube model, and commits the change as the person. Developers and Dipper's support account only. It changes nothing about how the metric is calculated, and the metric's name in queries stays as it is. Give the title, description, and aliases in full: they replace what is there. Another metric's title is refused.",
  input: Type.Object(
    {
      name: Type.String({ description: "The metric's name in queries, such as orders.count." }),
      title: Title,
      description: Description,
      aliases: Aliases,
      icon: Type.Optional(Icon),
      unlisted: Type.Optional(Unlisted),
    },
    { additionalProperties: false },
  ),
  output: MetricWording,
  effects: "write",
  role: "developer",
  orSupport: true,
  mcp: false,
  agent: false,
  run: async ({ name, ...asked }, context) => {
    const wording = tidy(asked);
    const title = await titleFor(context, name);
    const warnings = await rewordingWarnings(context, { name, ...wording });
    const { file, ref } = await placeOf(context, name);
    await changeRepoFile(context, file, (before) => {
      if (before === undefined) {
        throw missing(name);
      }
      return {
        text: setWording(before, ref, wording),
        message: `Edit wording of "${title}"`,
        result: undefined,
      };
    });
    const { icon, unlisted, ...words } = wording;
    return {
      result: {
        name,
        file,
        ...words,
        aliases: [...words.aliases],
        ...(icon === undefined ? {} : { icon }),
        ...(unlisted === undefined ? {} : { unlisted }),
        warnings,
      },
    };
  },
});

/** The wording with no space at either end and each alias once. */
function tidy({ title, description, aliases, icon, unlisted }: Wording): Wording {
  const trimmed = {
    title: title.trim(),
    description: description.trim(),
    aliases: aliases.map((alias) => alias.trim()),
  };
  if ([trimmed.title, trimmed.description, ...trimmed.aliases].includes("")) {
    throw new CommandError(
      "invalid_input",
      "A title, a description, and an alias each need some words.",
    );
  }
  return {
    ...trimmed,
    aliases: [...new Set(trimmed.aliases)],
    ...(icon === undefined ? {} : { icon }),
    ...(unlisted === undefined ? {} : { unlisted }),
  };
}

/** The metric's title. Throws not_found when the person's groups can't query the metric. */
async function titleFor(context: Context, name: string): Promise<string> {
  const meta = await visibleMeta(context);
  const measure = meta.cubes.flatMap((cube) => cube.measures).find((one) => one.name === name);
  if (measure === undefined) {
    throw missing(name);
  }
  return titleOf(measure);
}

/** The cube file that writes the metric. Throws when none does, as for one a cube inherits. */
async function placeOf(
  context: Context,
  name: string,
): Promise<{ readonly file: string; readonly ref: MeasureRef }> {
  const dot = name.indexOf(".");
  const ref = { cube: name.slice(0, dot), measure: name.slice(dot + 1) };
  const model = await readModel(context.repoDir);
  const found = model.find(
    ({ cube }) =>
      cube.name === ref.cube && (cube.measures ?? []).some((one) => one.name === ref.measure),
  );
  if (found === undefined) {
    throw new CommandError(
      "invalid_file",
      `No file in the Cube model writes ${name} as a metric of its own cube, so Dipper can't edit its wording alone. Where another cube's file writes it, change it there with cube.edit.`,
    );
  }
  return { file: found.file, ref };
}

function missing(name: string): CommandError {
  return new CommandError("not_found", `There is no metric ${name}.`);
}
