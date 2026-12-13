// source.key.set and source.key.remove: a source's key (concept/connectors.md#the-key). Only the
// form on the web sets one, so a key never passes through a conversation. Setting a key for a
// source client.yaml turns on has Dagster load the code location again, so the source's load
// appears. Removing one carries no key, so the chat may ask to, while no source client.yaml turns on
// reads the file: Dagster refuses to load a client whose source has no key. A pipe's key outlives
// the pipe, so it can be removed once source.pipe.remove has unpublished it.
import { changeConnectors } from "../notes/connector-change.ts";
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { signedIn } from "../surface.ts";
import { withWriteLock } from "../repo/lock.ts";
import type { Load } from "../loads/runner.ts";
import { readClientYaml } from "../loads/current.ts";
import { reloadEach } from "../loads/reload.ts";
import { clientBlocks } from "../sources/client-yaml.ts";
import { removeKey, writeKey, type Writer } from "../sources/keys.ts";
import { Connection, KeySet, KeyStatus } from "../sources/schemas.ts";
import { findPresetOrPipe, leftPipeKey, pipeReading, protectPublishedKey } from "../pipes/keys.ts";
import { readLibrary, unknownSource } from "../sources/library.ts";
import { placementOf, type Placement } from "../sources/placement.ts";
import { credentialDirectory, sourcesOf } from "../sources/setup.ts";

const SourceName = Type.String({ description: "The source's name, as source.list gives it." });

/** What a key command acts on. */
interface Keyed {
  /** The source, or one of its connections. */
  readonly placement: Placement;
  /** Every source that reads the same file. */
  readonly sharing: Placement[];
  /** Whether the source is Pipelines' library's, not the client's own pipe. */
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
  const preset = await findPresetOrPipe(context, all, source);
  if (preset === undefined) {
    const left = action === "remove" ? await leftPipeKey(context, all, source) : undefined;
    const placement = placementOf(left ?? unknownSource(all, source), connection);
    return { placement, sharing: [placement], library: false };
  }
  const placement = placementOf(preset, connection);
  // A custom pipe has no load until Pipelines loads published pipes, so nothing reloads for one.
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
      `${placement.file} stays: client.yaml lists the pipe ${pipe}, which reads it. source.pipe.remove unpublishes it first.`,
    );
  }
  const on = sharing.filter((each) => blocks.has(each.path)).map((each) => each.label);
  if (on.length > 0) {
    const [reads, them] = on.length === 1 ? ["reads", "it"] : ["read", "them"];
    throw new CommandError(
      "conflict",
      `${placement.file} stays: client.yaml turns on ${on.join(", ")}, which ${reads} it, and Dagster refuses to load the client while a source it turns on has no key. source.remove turns ${them} off first.`,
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
      `${placement.file} is the key of the pipe ${pipe}, which client.yaml lists. source.pipe.remove unpublishes it first.`,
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
  const jobs = placements.filter((each) => blocks.has(each.path)).flatMap((each) => each.loads);
  if (runner === undefined || jobs.length === 0) {
    return false;
  }
  const locations = await runner.locations(context.signal);
  const settled = (loads: readonly Load[]) => loads.some((each) => jobs.includes(each.name));
  return (await reloadEach(runner, { locations, settled }, context.signal)).ok;
}

export const sourceKeySet = defineCommand({
  name: "source.key.set",
  webSession: true,
  description:
    "Writes a source's key to Pipelines' settings folder from its form, for developers. Only the form on the web sends it. Returns whether the key is set and whether Dagster loaded the sources that read it, never the key.",
  input: Type.Object(
    {
      source: SourceName,
      connection: Type.Optional(Connection),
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
  run: async ({ source, connection, values, confirmed }, context) => {
    if (!signedIn(context.surface)) {
      throw new CommandError(
        "forbidden",
        "Sign in to Dipper’s web app and enter the key in its form.",
      );
    }
    // Keep a save and its host confirmation together with the draft and client.yaml
    // they were checked against. Release the lock before waiting for Dagster.
    const { key, sharing } = await withWriteLock(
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
        changeConnectors(
          context,
          target.sharing.map((s) => s.preset),
        );
        return { key: saved, sharing: target.sharing };
      },
      { signal: context.signal },
    );
    const reloaded = await reloadFor(context, sharing);
    return {
      result: { source, ...(connection === undefined ? {} : { connection }), key, reloaded },
    };
  },
});

export const sourceKeyRemove = defineCommand({
  name: "source.key.remove",
  description:
    "Deletes a source's key from Pipelines' settings folder, for developers: the settings file that every source reading it shares, and Dipper's note of who set it. It can't be undone; entering the key again takes its form. A client's own pipe's key stays after source.pipe.remove, and this deletes it too. Refused while client.yaml turns on a source that reads the file, since Dagster refuses to load a client whose source has no key, or lists the pipe that reads it. Returns that the key is no longer set.",
  guidance:
    "Use when a developer asks to remove or forget a source's key, such as the last step of removing a source completely, once they confirm. When it's refused, offer source.remove for the sources it names first, or source.pipe.remove for a pipe.",
  input: Type.Object(
    { source: SourceName, connection: Type.Optional(Connection) },
    { additionalProperties: false },
  ),
  output: Type.Object({ source: Type.String(), key: KeyStatus }),
  effects: "write",
  mcp: "developer",
  role: "developer",
  run: async ({ source, connection }, context) => {
    await withWriteLock(
      context.repoDir,
      async () => {
        const { placement, sharing } = await keyed(context, source, connection, "remove");
        await mustBeUnread(context, placement, sharing);
        await removeKey(await credentialDirectory(context), placement.file);
        changeConnectors(
          context,
          sharing.map((s) => s.preset),
        );
      },
      { signal: context.signal },
    );
    return { result: { source, key: { set: false } } };
  },
});
