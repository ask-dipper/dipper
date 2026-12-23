// Changes the spending limits in dipper.config.yaml's `usage` block, keeping the rest of the file
// and its comments, while holding the client repo's write lock.
import { isMap, isScalar, parseDocument, type Document } from "yaml";
import { listPeople } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { changeRepoFile } from "../change-repo.ts";
import { checkConfig, CONFIG_FILE } from "../client-config.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { personKey } from "./ledger.ts";
import type { UsageLimitsInput } from "./status.ts";

/** Sets the amount at the path, or removes it for null. True when that changed anything. */
function setAmount(doc: Document, path: readonly string[], usd: number | null): boolean {
  if (usd === null) {
    // Without a usage block there is nothing to take away, and deleteIn throws.
    return doc.hasIn(path) && doc.deleteIn(path);
  }
  if (doc.getIn(path) === usd) {
    return false;
  }
  doc.setIn(path, usd);
  return true;
}

/** The emails the file's usage.people names, as the file writes them. */
function namedIn(doc: Document): string[] {
  const people = doc.getIn(["usage", "people"]);
  return isMap(people)
    ? people.items.map(({ key }) => String(isScalar(key) ? key.value : key))
    : [];
}

/** Gives the person their own limit under the name the file already has for them, or their email. */
function setPerson(doc: Document, email: string, usd: number | null): boolean {
  const key = personKey(email);
  const [kept = key, ...repeats] = namedIn(doc).filter((name) => personKey(name) === key);
  const dropped = repeats.map((name) => setAmount(doc, ["usage", "people", name], null));
  return setAmount(doc, ["usage", "people", kept], usd) || dropped.length > 0;
}

/** Refuses a person access.yaml doesn't list, or one named twice. */
function checkPeople(
  people: NonNullable<UsageLimitsInput["people"]>,
  known: ReadonlySet<string>,
): void {
  const keys = people.map(({ email }) => personKey(email));
  const strangers = keys.filter((key) => !known.has(key));
  if (strangers.length > 0) {
    throw new CommandError(
      "invalid_input",
      `access.yaml doesn't list ${listed(strangers)}. Add them there first.`,
    );
  }
  if (new Set(keys).size < keys.length) {
    throw new CommandError("invalid_input", "Name each person once.");
  }
}

/** Whether the change altered the document. It also forgets the limits of people who left. */
function applyLimits(
  doc: Document,
  { workspaceUsd, personUsd, people = [] }: UsageLimitsInput,
  known: ReadonlySet<string>,
): boolean {
  const gone = namedIn(doc).filter((name) => !known.has(personKey(name)));
  const changed = [
    workspaceUsd !== undefined && setAmount(doc, ["usage", "ceiling"], workspaceUsd),
    personUsd !== undefined && setAmount(doc, ["usage", "per_person"], personUsd),
    ...people.map(({ email, usd }) => setPerson(doc, email, usd)),
    ...gone.map((name) => setAmount(doc, ["usage", "people", name], null)),
  ].includes(true);
  if (changed && doc.hasIn(["usage", "people"]) && namedIn(doc).length === 0) {
    doc.deleteIn(["usage", "people"]);
  }
  return changed;
}

/** Saves the limits, committed as the person. A field left out stays as it is. */
export async function setLimits(context: Context, input: UsageLimitsInput): Promise<void> {
  await changeRepoFile(context, CONFIG_FILE, async (before = "") => {
    await checkConfig(context.repoDir, before, `Fix ${CONFIG_FILE} first.`);
    const known = new Set(listPeople(await readAccessFile(context.repoDir)).map(personKey));
    checkPeople(input.people ?? [], known);
    const doc = parseDocument(before);
    const message = "Change AI spending limits";
    if (!applyLimits(doc, input, known)) {
      return { text: before, message, result: undefined };
    }
    const text = printYaml(doc);
    await checkConfig(context.repoDir, text, "These limits can't be saved.");
    return { text, message, result: undefined };
  });
}
