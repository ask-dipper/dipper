// What a timeline's commands made and what each read returned, by the names the timeline gives.
// IDs are random, so a report that can be compared never holds one.
import { isRecord } from "@dipper/core";

export interface Passage {
  /** The timeline's name for the document. */
  readonly name: string;
  /** Which of its revisions this is, counted from 1. */
  readonly revision: number;
  readonly text: string;
  /** Its ID as the reader wrote it. */
  readonly id: string;
}

interface Saved {
  readonly name: string;
  readonly ids: Set<string>;
  readonly revisions: string[];
  latest: Readonly<Record<string, unknown>>;
}

const BLOCK = /<(?<tag>[a-z-]+) (?<attributes>[^>]*)>[^]*?<[/]\k<tag>>/gu;
const ATTRIBUTE = /(?<name>[a-z-]+)="(?<value>[^"]*)"/gu;

/** A record with one of these holds the document itself, not only where it is. */
const WORDS = ["text", "title", "description"];

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const fieldOf = (value: unknown, field: string): unknown => {
  if (Array.isArray(value)) {
    return value[Number(field)];
  }
  return isRecord(value) ? value[field] : undefined;
};

/** Every record in a result, and every string. */
function* within(value: unknown): Generator<string | Readonly<Record<string, unknown>>> {
  if (typeof value === "string") {
    yield value;
  } else if (Array.isArray(value)) {
    for (const each of value) {
      yield* within(each);
    }
  } else if (isRecord(value)) {
    yield value;
    for (const each of Object.values(value)) {
      yield* within(each);
    }
  }
}

function attributesOf(text: string): Map<string, string> {
  return new Map(
    [...text.matchAll(ATTRIBUTE)].map(({ groups }) => [
      groups?.["name"] ?? "",
      groups?.["value"] ?? "",
    ]),
  );
}

export class Documents {
  readonly #saved: Saved[] = [];

  #named(name: string): Saved | undefined {
    return this.#saved.find((each) => each.name === name);
  }

  save(name: string, result: unknown): void {
    if (!isRecord(result)) {
      throw new Error(`${name} saved no document.`);
    }
    const ids = [result["id"], result["subjectId"]].flatMap((id) => textOf(id) ?? []);
    const revision = textOf(result["revision"]) ?? "";
    const before = this.#named(name);
    if (before === undefined) {
      this.#saved.push({ name, ids: new Set(ids), revisions: [revision], latest: result });
      return;
    }
    if (!before.revisions.includes(revision)) {
      before.revisions.push(revision);
    }
    before.latest = result;
  }

  /** The document's current revision. */
  current(name: string): Pick<Passage, "name" | "revision"> {
    const saved = this.#named(name);
    if (saved === undefined) {
      throw new Error(`Nothing saved ${name} yet.`);
    }
    return { name, revision: saved.revisions.length };
  }

  /** The text, or the field it stands for when it is written `$name.field`. */
  #field(value: string): unknown {
    const [, type, name = "", path = ""] =
      /^([a-z]+:)?[$]([a-z0-9-]+)[.]([a-zA-Z0-9.]+)$/u.exec(value) ?? [];
    if (name === "") {
      return value;
    }
    const found = path.split(".").reduce(fieldOf, this.#named(name)?.latest);
    if (found === undefined) {
      throw new Error(`Nothing saved ${value} yet.`);
    }
    if (type === undefined) {
      return found;
    }
    if (typeof found !== "string") {
      throw new Error(`${value} is no ID.`);
    }
    return `${type}${found}`;
  }

  /** The input with each `$name.field` replaced by that field, as last saved. A document type may
   * come first, as in `event:$name.subjectId`. */
  fill(value: unknown): unknown {
    if (typeof value === "string") {
      return this.#field(value);
    }
    if (Array.isArray(value)) {
      return value.map((each) => this.fill(each));
    }
    return isRecord(value)
      ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, this.fill(each)]))
      : value;
  }

  /** The passage for an ID, or nothing for one the timeline didn't name. */
  #passage(id: unknown, revision: unknown, text: string): Passage[] {
    if (typeof id !== "string") {
      return [];
    }
    // A search names a document by its type and ID, such as note:<id>.
    const bare = id.replace(/^[a-z]+:/u, "");
    const saved = this.#saved.find(({ ids }) => ids.has(bare));
    if (saved === undefined) {
      return [];
    }
    const { name, revisions } = saved;
    // A reader that gives no revision, or a document that has none, is at the current one. A
    // revision the timeline never saved is 0, which no step expects.
    const counts = typeof revision === "string" && revisions.some((each) => each !== "");
    const at = counts ? revisions.indexOf(revision) + 1 : revisions.length;
    return [{ name, revision: at, text, id }];
  }

  /** Each document whose words a result holds. A bare reference, such as in a source list, isn't one. */
  read(result: unknown): Passage[] {
    return [...within(result)].flatMap((each) => {
      if (typeof each === "string") {
        return [...each.matchAll(BLOCK)].flatMap((block) => {
          const attributes = attributesOf(block.groups?.["attributes"] ?? "");
          return this.#passage(attributes.get("id"), attributes.get("revision"), block[0]);
        });
      }
      // term.publish names the exact file bytes; context results also name the Git commit.
      const revision = each["termRevision"] ?? each["revision"];
      return WORDS.some((field) => field in each)
        ? this.#passage(each["id"], revision, JSON.stringify(each))
        : [];
    });
  }
}
