// source.key.check: whether a saved key works for the data someone wants from it
// (concept/connectors.md#the-key), before a source is turned on with it. Dipper Connectors tests it
// in a job of its own, since Dipper never reads a key back. Which job, and what can be asked of it,
// come from the steps to the key in the contract.
import Type from "typebox";
import { Value } from "typebox/value";
import { defineCommand } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { said } from "../failure-words.ts";
import { actor } from "../loads/guard.ts";
import { runEnded, withWaiting } from "../loads/waiting.ts";
import { keyStatus } from "../sources/keys.ts";
import { waitForLookup } from "../sources/look-up.ts";
import { KeyChecked, KeyChecks } from "../sources/schemas.ts";
import { sourcesOf } from "../sources/setup.ts";
import { readLibrary, unknownSource } from "../toolkit/library.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const ENTRY = "checks";

export const sourceKeyCheck = defineCommand({
  name: "source.key.check",
  description:
    "Tests whether a source's saved key works for the data someone wants from it, for developers and admins, where Dipper Connectors has a test for the tool, such as Shopify. It starts the test in Dagster as you and waits up to a minute for it. The test signs in to the tool, checks the permissions the data needs, and may read one record, which it never reports. It loads and changes nothing, and works before any source is on. Returns each thing it checked, passed or failed, with what to do about a failure, or the run alone while it is still queued or running. Refused for a tool without a test, and when the key isn't saved.",
  guidance:
    "Use once a person has saved a key whose form has setup, before source.add, and when a load fails because the tool refused the key. Pass the ids of the setup's choices they want. Say in plain words what failed and what fixes it. When it returns no checks yet, run it again with the run it gave.",
  input: Type.Object(
    {
      source: Type.String({ description: "The source's name, as source.list gives it." }),
      choices: Type.Array(Type.String(), {
        minItems: 1,
        uniqueItems: true,
        description: "The data the key should reach: ids of the choices in the key form's setup.",
      }),
      run: Type.Optional(
        Type.String({
          description: "A test already started, to wait for instead of starting one.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: KeyChecked,
  effects: "write",
  starts: "run",
  unasked: true,
  ...FOR_DEVELOPERS,
  orAdmin: true,
  run: async ({ source, choices, run: earlier }, context) => {
    const setup = sourcesOf(context);
    const all = await readLibrary(setup);
    const preset = all.find((each) => each.source === source) ?? unknownSource(all, source);
    const guide = preset.form?.setup;
    if (guide === undefined) {
      throw new CommandError("not_found", `Dipper Connectors has no test for ${source}'s key.`);
    }
    const known = guide.choices.map(({ id }) => id);
    const unknown = choices.filter((id) => !known.includes(id));
    if (unknown.length > 0) {
      throw new CommandError(
        "invalid_input",
        `${source}'s key has no choice named ${unknown.join(", ")}. It has ${known.join(", ")}.`,
      );
    }
    if (!(await keyStatus(setup.settingsDir, preset.file)).set) {
      throw new CommandError(
        "not_found",
        `${source} has no key saved. source.key.form gives the person the form to save it in.`,
      );
    }
    const port = required(context.lookups, said("noLookups"));
    const started =
      earlier === undefined
        ? await port.start(
            guide.check,
            { choices: choices.join(",") },
            actor(context),
            context.signal,
          )
        : { id: earlier, status: "queued" as const };
    const looked = await waitForLookup(context, started, ENTRY);
    const run = await withWaiting(context, looked.run);
    if (!runEnded(run)) {
      return { result: { source, run } };
    }
    if (!Value.Check(KeyChecks, looked.found)) {
      throw new CommandError(
        "upstream",
        `The test of ${source}'s key didn't finish (run ${run.id}). ${looked.reason ?? `Its run ${run.status}.`}`,
      );
    }
    return { result: { source, run, checks: looked.found } };
  },
});
