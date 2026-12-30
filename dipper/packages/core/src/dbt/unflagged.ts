// Whether publishing a dbt draft takes a personal-data flag off a column, which a routine always
// asks about (concept/routines.md, "Never auto-allowable"). It reads the files a publish would
// write, so it covers a model, snapshot or seed, and the drafts a model carries along.
import { Value } from "typebox/value";
import Type from "typebox";
import { parse, YAMLError } from "yaml";
import type { Envelope } from "../calls/command.ts";
import { fieldsOf, isRecord } from "../json.ts";

const Files = Type.Object({
  files: Type.Array(
    Type.Object({
      file: Type.String(),
      before: Type.Optional(Type.String()),
      text: Type.String(),
    }),
  ),
});

const YAML = /\.ya?ml$/iu;

const saysPersonal = (meta: unknown): boolean => fieldsOf(meta).get("pii") === true;

/** Every part of the file flagged as personal, by the names down to it, such as fct_orders.email. */
function flaggedIn(node: unknown, names: readonly string[] = []): string[] {
  if (Array.isArray(node)) {
    return node.flatMap((each) => flaggedIn(each, names));
  }
  if (!isRecord(node)) {
    return [];
  }
  const { name, meta, config } = node;
  const path = typeof name === "string" ? [...names, name.toLowerCase()] : names;
  const own = saysPersonal(meta) || saysPersonal(fieldsOf(config).get("meta"));
  return [
    ...(own ? [path.join(".")] : []),
    ...Object.values(node).flatMap((each) => flaggedIn(each, path)),
  ];
}

/** The flags the draft's files take off, or undefined when one can't be read. */
function takenOff({ files }: Type.Static<typeof Files>): string[] | undefined {
  try {
    return files.flatMap(({ file, before, text }) => {
      if (before === undefined || !YAML.test(file)) {
        return [];
      }
      const kept = new Set(flaggedIn(parse(text)));
      return [...new Set(flaggedIn(parse(before)))].filter((name) => !kept.has(name));
    });
  } catch (error) {
    if (error instanceof YAMLError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * What a routine's question says of the personal-data flags the call takes off, or undefined for a
 * call that takes none off. A draft Dipper can't read may take one off, so that says so too.
 */
export async function unflaggedWarning(
  { command, input }: { readonly command: string; readonly input: unknown },
  /** Runs a command that reads, as whoever makes the call. */
  read: (command: string, input: unknown) => Promise<Envelope>,
): Promise<string | undefined> {
  const fields = fieldsOf(input);
  const [kind, name] = [String(fields.get("kind")), fields.get("name")];
  if (command !== "draft.publish" || !/^dbt(?:\.|$)/u.test(kind)) {
    return undefined;
  }
  const reply = await read("draft.preview", { kind, name });
  const off = reply.ok && Value.Check(Files, reply.result) ? takenOff(reply.result) : undefined;
  if (off === undefined) {
    return "Dipper couldn’t check whether this stops marking a column as personal data.";
  }
  return off.length === 0
    ? undefined
    : `Stops marking as personal data: ${off.join(", ")}. New metrics and dimensions could then show it to people who may not see customer details.`;
}
