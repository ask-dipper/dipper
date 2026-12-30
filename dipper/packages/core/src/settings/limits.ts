// Changes the spending limits in dipper.config.yaml's `usage` block, keeping the rest of the file
// and its comments, while holding the client repo's write lock.
import { isMap, isScalar, parseDocument, type Document } from "yaml";
import { holdLimit, mayRaiseWorkspace } from "../ai/host-key.ts";
import { listPeople } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { checkConfig, CONFIG_FILE } from "../client-config/edit.ts";
import type { Context } from "../command.ts";
import { readClientConfig } from "../client-config/file.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { personKey } from "../access/person.ts";
import { repoText, type RepoChange } from "../repo/files.ts";
import type { UsageLimitsInput } from "../usage/status.ts";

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

/** Drops the map of people's own limits once it names nobody. */
function dropEmptyPeople(doc: Document): void {
  if (doc.hasIn(["usage", "people"]) && namedIn(doc).length === 0) {
    doc.deleteIn(["usage", "people"]);
  }
}

/** dipper.config.yaml without these people's own limits, or nothing when it names none of them. */
export async function clearLimitsOf(
  repoDir: string,
  people: ReadonlySet<string>,
): Promise<RepoChange[]> {
  const doc = parseDocument((await repoText(repoDir, CONFIG_FILE)) ?? "");
  // A file with a mistake in it can't be written back, and that mustn't keep someone's access.
  if (doc.errors.length > 0) {
    return [];
  }
  const named = namedIn(doc).filter((name) => people.has(personKey(name)));
  if (named.length === 0) {
    return [];
  }
  for (const name of named) {
    setAmount(doc, ["usage", "people", name], null);
  }
  dropEmptyPeople(doc);
  return [{ file: CONFIG_FILE, text: printYaml(doc) }];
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

/**
 * Refuses to raise or clear the workspace's limit while it is all that protects the host's key.
 * Run under the write lock, so neither the limit nor the models can change in between.
 */
async function checkRaise(
  context: Context,
  doc: Document,
  workspaceUsd: number | null | undefined,
): Promise<void> {
  const now = doc.getIn(["usage", "ceiling"]);
  const raises =
    workspaceUsd !== undefined &&
    typeof now === "number" &&
    (workspaceUsd === null || workspaceUsd > now);
  if (raises && !(await mayRaiseWorkspace(context, await readClientConfig(context.repoDir)))) {
    throw new CommandError(
      "forbidden",
      "Dipper runs on your host's AI key, so only your host can raise the workspace limit. Add your own key to raise it yourself.",
    );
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
  if (changed) {
    dropEmptyPeople(doc);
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
    await checkRaise(context, doc, input.workspaceUsd);
    const message = "Change AI spending limits";
    if (!applyLimits(doc, input, known)) {
      return { text: before, message, result: undefined };
    }
    const text = printYaml(doc);
    await checkConfig(context.repoDir, text, "These limits can't be saved.");
    if (input.workspaceUsd !== undefined) {
      await holdLimit(context, await readClientConfig(context.repoDir));
    }
    return { text, message, result: undefined };
  });
}
