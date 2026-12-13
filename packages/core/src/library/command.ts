import { itemCommandsByKind, ItemKey, Share, Versioned } from "../discover/share-schema.ts";
import type { Static, TSchema } from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";

type LibraryCommand = <const I extends TSchema, const O extends TSchema>(
  name: string,
  description: string,
  input: I,
  output: O,
  action: (context: Context, input: Static<I>) => Promise<Static<O>> | Static<O>,
) => Command;

// Shared entry point for the caller's reusable items. The item still enforces
// ownership, access to the underlying data and the version the caller saw.
function registration(effects: "read" | "write"): LibraryCommand {
  return (name, description, input, output, action) =>
    defineCommand({
      name,
      description,
      input,
      output,
      effects,
      role: "viewer",
      mcp: false,
      run: async (payload, ctx) => ({ result: await action(ctx, payload) }),
    });
}

export const readItem = registration("read");
export const writeItem = registration("write");

type Step<I, O> = [description: string, run: (ctx: Context, input: I) => Promise<O> | O];

/** Reusable items always read by ID and require the reviewed version to share or delete.
 * Register the common commands here. Running or editing an item is specific to its kind. */
export function itemCommands<const I extends TSchema, const O extends TSchema>(
  kind: keyof typeof itemCommandsByKind,
  input: I,
  output: O,
  steps: {
    inspect: Step<string, Static<O>>;
    create: Step<Static<I>, Static<O>>;
    share: Step<Share, Static<O>>;
    remove: Step<Versioned, { id: string }>;
  },
): Command[] {
  const names = itemCommandsByKind[kind];
  const {
    inspect: [readAbout, inspect],
    create: [createAbout, create],
    share: [shareAbout, share],
    remove: [removeAbout, remove],
  } = steps;
  return [
    readItem(names.inspect, readAbout, ItemKey, output, async (ctx, { id }) => inspect(ctx, id)),
    writeItem(names.create, createAbout, input, output, create),
    writeItem(names.share, shareAbout, Share, output, share),
    writeItem(names.remove, removeAbout, Versioned, ItemKey, remove),
  ];
}
