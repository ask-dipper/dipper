// `pnpm eval:timeline <timeline> <method> <commit>` replays a timeline twice
// offline and prints its report, for archiving as a baseline. With --model it plays once on a real
// AI model instead, which costs money (docs/eval-experiments.md#replay-a-timeline).
import { isDeepStrictEqual, parseArgs } from "node:util";
import { openAgent } from "@dipper/agent";
import { acmeConfig } from "./attempt.ts";
import { gradingDecider } from "./grading.ts";
import { loadTimeline, type Prepared } from "./timeline.ts";
import { baselineOf, replay, type PlayOptions } from "./timeline-replay.ts";

const USAGE =
  "Usage: pnpm eval:timeline <timeline> <method> <full commit> [--model provider/model [--grade]]";

/** The model alone decides what to look up: the method's script is only for the offline replay. */
const liveOn =
  (model: string): NonNullable<PlayOptions["live"]> =>
  async (world, onCommand) => {
    const { piAuthFile } = acmeConfig();
    const config = { ...world.config, ...(piAuthFile === undefined ? {} : { piAuthFile }) };
    const { chat: contextOf, now } = world;
    return openAgent(config, { model, installedModelsOnly: true, contextOf, now, onCommand });
  };

async function offline(plan: Prepared, revision: string): Promise<number> {
  const first = await replay(plan);
  const second = await replay(plan);
  if (!isDeepStrictEqual(first.steps, second.steps)) {
    console.error("Two replays from a clean start differ, so there is no baseline.");
    return 1;
  }
  console.log(JSON.stringify(baselineOf(plan, revision, first), null, 2));
  return 0;
}

async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { model: { type: "string" }, grade: { type: "boolean" } },
  });
  const [name, method, revision = ""] = positionals;
  if (name === undefined || method === undefined || !/^[0-9a-f]{40}$/u.test(revision)) {
    console.error(USAGE);
    return 2;
  }
  const plan = await loadTimeline(name, method);
  const { model } = values;
  if (model === undefined) {
    return offline(plan, revision);
  }
  const played = await replay(plan, {
    live: liveOn(model),
    ...(values.grade === true ? { grader: gradingDecider() } : {}),
  });
  const { measured } = played;
  console.log(JSON.stringify({ model, ...baselineOf(plan, revision, played), measured }, null, 2));
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
