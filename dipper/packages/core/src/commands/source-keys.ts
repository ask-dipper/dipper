// source.key.list, source.key.set and source.key.remove: a source's key
// (concept/connectors.md#the-key), for developers and for admins, whatever their role. Only the
// form on the web and the CLI set one, so a key never passes through a conversation. The CLI reads
// the values from a hidden prompt, a file, or standard input (packages/cli/src/key-input.ts).
// Setting a key for a
// source client.yaml turns on has Dagster load the code location again, so the source's load
// appears. Removing one carries no key, so the chat may ask to, while no source client.yaml turns on
// reads the file: Dagster refuses to load a client whose source has no key. A pipe's key outlives
// the pipe, so it can be removed once source.pipe.remove has unpublished it.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { signedIn } from "../surface.ts";
import { withWriteLock } from "../repo/lock.ts";
import type { Load } from "../loads/runner.ts";
import { readClientYaml } from "../loads/current.ts";
import { sourceLoads } from "../loads/load-owner.ts";
import { reloadEach } from "../loads/reload.ts";
import { clientBlocks } from "../toolkit/client-yaml.ts";
import { listKeys } from "../pipes/key-list.ts";
import { removeKey, writeKey, type Writer } from "../sources/keys.ts";
import { KeySet, KeyStatus, SourceKeyList } from "../sources/schemas.ts";
import { findKeyed, leftPipeKey, pipeReading, protectPublishedKey } from "../pipes/keys.ts";
import { readLibrary, unknownSource } from "../toolkit/library.ts";
import { hasPerTableLoads, placementOf, type Placement } from "../toolkit/placement.ts";
import { credentialDirectory, sourcesOf } from "../sources/setup.ts";
import { NamedSource } from "./sources.ts";

/** What a key command acts on. */
interface Keyed {
  /** The source, or one of its connections. */
  readonly placement: Placement;
  /** Every source that reads the same file. */
  readonly sharing: Placement[];
  /** Whether the source is from the standard library, not the client's own pipe. */
  readonly library: boolean;
}

/** The source, or one of its connections, with every source that reads the same file. */
async function keyed(
  context: Context,
  source: string,
  connection: string | undefined,
  action: "set" | "remove",
): Promise<Keyed> {
  const all = await readLibrary(sourcesOf(context), { forKeyWrite: action === "set" });
  const preset = await findKeyed(context, all, source);
  if (preset === undefined) {
    const left = action === "remove" ? await leftPipeKey(context, all, source) : undefined;
    const placement = placementOf(left ?? unknownSource(all, source), connection);
    return { placement, sharing: [placement], library: false };
  }
  const placement = placementOf(preset, connection);
  // A custom pipe has no load until Dipper Connectors loads published pipes, so nothing reloads for one.
  const sharing = all
    .filter((each) => each.file === placement.preset.file)
    .map((each) => placementOf(each, connection));
  return { placement, sharing, library: all.includes(preset) };
}

/**
 * Refuses while client.yaml turns on a source that reads the key's file, since Dagster refuses to
 * load a client whose source has no key, and every load beside it would stop. Refuses too while it
 * lists the client's own pipe that reads it, by the file's name, whose loads would fail without it.
 */
async function mustBeUnread(
  context: Context,
  placement: Placement,
  sharing: readonly Placement[],
): Promise<void> {
  const blocks = clientBlocks(await readClientYaml(context));
  const pipe = pipeReading(placement.file);
  if (blocks.has(["pipes", pipe])) {
    throw new CommandError(
      "conflict",
      `${placement.file} stays: client.yaml lists the pipe ${pipe}, which reads it. A developer unpublishes it first, with source.pipe.remove.`,
    );
  }
  const on = sharing.filter((each) => blocks.has(each.path)).map((each) => each.label);
  if (on.length > 0) {
    const [reads, them] = on.length === 1 ? ["reads", "it"] : ["read", "them"];
    throw new CommandError(
      "conflict",
      `${placement.file} stays: client.yaml turns on ${on.join(", ")}, which ${reads} it, and Dagster refuses to load the client while a source it turns on has no key. A developer turns ${them} off first, with source.remove.`,
    );
  }
}

/**
 * Keep published pipe keys usable. Refuse to set a library source's key over a pipe whose file is the
 * same, such as bigquery_vendor's for bigquery's connection vendor, or a klaviyo pipe published
 * before the library had klaviyo, so the pipe keeps its own.
 */
async function checkPublishedPipe(context: Context, { placement, library }: Keyed): Promise<void> {
  if (!library) {
    await protectPublishedKey(context, placement.preset);
    return;
  }
  const pipe = pipeReading(placement.file);
  if (clientBlocks(await readClientYaml(context)).has(["pipes", pipe])) {
    throw new CommandError(
      "conflict",
      `${placement.file} is the key of the pipe ${pipe}, which client.yaml lists. A developer unpublishes it first, with source.pipe.remove.`,
    );
  }
}

/**
 * Has Dagster load the code location again when client.yaml turns on a source that reads the
 * file, until its load shows. Says whether it did; the key stays set either way.
 */
async function reloadFor(context: Context, placements: readonly Placement[]): Promise<boolean> {
  const runner = context.loads;
  const blocks = clientBlocks(await readClientYaml(context));
  const readers = placements.filter((each) => blocks.has(each.path) && each.loads.length > 0);
  if (runner === undefined || readers.length === 0) {
    return false;
  }
  const owners = readers.map((each) => sourceLoads(each, blocks));
  const readsKey = (load: Load) => owners.some(({ owns }) => owns(load.name));
  // A global listing can still show the old job after a different server restarts.
  const [first] = readers;
  const only =
    readers.length === 1 && first?.loads.length === 1 && !hasPerTableLoads(first)
      ? first.loads[0]
      : undefined;
  const current = (await runner.list(undefined, only)).find(readsKey);
  if (current !== undefined) {
    const { location, name } = current;
    const settled = (loads: readonly Load[]) =>
      loads.some((load) => load.location === location && load.name === name);
    return (await runner.reload({ location, only: name, settled })).ok;
  }
  const locations = await runner.locations();
  const settled = (loads: readonly Load[]) => loads.some(readsKey);
  return (await reloadEach(runner, { locations, settled })).ok;
}

export const sourceKeyList = defineCommand({
  name: "source.key.list",
  description:
    "Lists the keys the client's sources sign in with, for developers and admins: each one a source or a custom pipe in client.yaml reads, and each one that is set, with who set it, when, and the hosts it goes to, never the key. Also names the library's other sources a key can be entered for.",
  guidance:
    "Use when someone asks which keys are set or missing, or who entered one. source.key.form then shows the form for one.",
  input: Type.Object({}, { additionalProperties: false }),
  output: SourceKeyList,
  effects: "read",
  mcp: "developer",
  role: "developer",
  orAdmin: true,
  run: async (_input, context) => ({ result: await listKeys(context) }),
});

export const sourceKeySet = defineCommand({
  name: "source.key.set",
  webSession: true,
  description:
    "Writes a source's key to Dipper Connectors' settings folder from its form, for developers and admins. The form on the web sends it, and on the CLI it asks for each value without showing it, or reads them all from --input-file. It never comes from an AI model. Never put a key in the command itself. A field takes the forms of a value its tool's setup knows, such as a store's admin address. Returns whether the key is set and whether Dagster loaded the sources that read it, never the key.",
  input: Type.Object(
    {
      ...NamedSource.properties,
      confirmed: Type.Object(
        { file: Type.String(), hosts: Type.Array(Type.String()) },
        {
          additionalProperties: false,
          description: "The settings file and hosts shown when the person saves the form.",
        },
      ),
      values: Type.Record(Type.String(), Type.String(), {
        description: "Each field's value by name, as the form has them.",
      }),
    },
    { additionalProperties: false },
  ),
  output: KeySet,
  effects: "write",
  mcp: false,
  agent: false,
  role: "developer",
  orAdmin: true,
  run: async ({ source, connection, values, confirmed }, context) => {
    if (!signedIn(context.surface)) {
      throw new CommandError(
        "forbidden",
        "Sign in to Dipper’s web app and enter the key in its form, or set it from the CLI.",
      );
    }
    // Keep the host confirmation and save together with the draft and client.yaml
    // they were checked against. Two changes must not restart one server at once.
    const { key, reloaded } = await withWriteLock(
      context.repoDir,
      async () => {
        const target = await keyed(context, source, connection, "set");
        await checkPublishedPipe(context, target);
        const writer: Writer = {
          target: target.library ? "library" : "pipe",
          email: context.person.email,
          at: context.now(),
          confirmed,
        };
        const folder = await credentialDirectory(context);
        const saved = await writeKey(folder, target.placement, values, writer);
        return { key: saved, reloaded: await reloadFor(context, target.sharing) };
      },
      { signal: context.signal },
    );
    return {
      result: { source, ...(connection === undefined ? {} : { connection }), key, reloaded },
    };
  },
});

export const sourceKeyRemove = defineCommand({
  name: "source.key.remove",
  description:
    "Deletes a source's key from Dipper Connectors' settings folder, for developers and admins: the settings file that every source reading it shares, and Dipper's note of who set it. It can't be undone; entering the key again takes its form. A client's own pipe's key stays after source.pipe.remove, and this deletes it too. Refused while client.yaml turns on a source that reads the file, since Dagster refuses to load a client whose source has no key, or lists the pipe that reads it. Returns that the key is no longer set.",
  guidance:
    "Use when a developer or an admin asks to remove or forget a source's key, such as the last step of removing a source completely, once they confirm. When it's refused, offer source.remove for the sources it names first, or source.pipe.remove for a pipe. Only a developer can run those.",
  input: NamedSource,
  output: Type.Object({ source: Type.String(), key: KeyStatus }),
  effects: "write",
  mcp: "developer",
  role: "developer",
  orAdmin: true,
  run: async ({ source, connection }, context) => {
    await withWriteLock(
      context.repoDir,
      async () => {
        const { placement, sharing } = await keyed(context, source, connection, "remove");
        await mustBeUnread(context, placement, sharing);
        await removeKey(await credentialDirectory(context), placement.file);
      },
      { signal: context.signal },
    );
    return { result: { source, key: { set: false } } };
  },
});
