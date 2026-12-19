import { createHash } from "node:crypto";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { CubeOrganization, type CubeSection } from "./listed.ts";

export const SECTION_FILE = "cube-sections.json";

export function parseSections(text: string | undefined): CubeSection[] {
  if (text === undefined) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(text);
    if (Value.Check(CubeOrganization.properties.sections, value)) {
      checkSections(value);
      return value;
    }
  } catch {
    throw new CommandError(
      "invalid_file",
      "Check the section names and cubes in cube-sections.json.",
    );
  }
  throw new CommandError("invalid_file", "Expected a list of sections in cube-sections.json.");
}

export async function readSections(repoDir: string): Promise<CubeSection[]> {
  return parseSections(await repoText(repoDir, SECTION_FILE));
}

export function checkSections(sections: CubeSection[]): void {
  const titles = new Set(["other"]);
  const names = new Set<string>();
  for (const section of sections) {
    const title = section.title.trim().toLowerCase();
    if (!title || titles.has(title) || /[\r\n]/u.test(title)) {
      throw new CommandError(
        "invalid_input",
        "Give each section a different name. Other is reserved for unassigned cubes.",
      );
    }
    titles.add(title);
    for (const name of section.cubes) {
      if (names.has(name)) {
        throw new CommandError("invalid_input", "A cube can appear only once.");
      }
      names.add(name);
    }
  }
}

interface Named {
  name: string;
  title?: string | undefined;
}

function visibleSection(section: CubeSection, titles: Map<string, string>): CubeSection[] {
  const cubes = section.cubes.filter((name) => titles.has(name));
  if (section.sort === "alphabetical") {
    cubes.sort((a, b) =>
      (titles.get(a) ?? a).localeCompare(titles.get(b) ?? b, "en", {
        sensitivity: "base",
        numeric: true,
      }),
    );
  }
  return cubes.length ? [{ ...section, cubes }] : [];
}

/** Only project the caller's cubes. Never publish empty sections or fingerprint hidden names. */
export function organized<T extends Named>(
  items: T[],
  saved: CubeSection[],
): { cubes: T[]; sections: CubeSection[]; version: string } {
  const titles = new Map(items.map((item) => [item.name, item.title ?? item.name]));
  const sections = saved.flatMap((section) => visibleSection(section, titles));
  const names = sections.flatMap((section) => section.cubes);
  const rank = new Map(names.map((name, i) => [name, i]));
  const position = (item: T) => rank.get(item.name) ?? names.length;
  const cubes = names.length ? items.toSorted((a, b) => position(a) - position(b)) : items;
  const version = names.length
    ? createHash("sha256").update(JSON.stringify(sections)).digest("hex")
    : "initial";
  return { cubes, sections, version };
}

/** Keep hidden members in their original slots and hidden-only sections out of the editor. */
export function mergeSections(
  saved: CubeSection[],
  next: (CubeSection & { originalIndex?: number })[],
  visible: Set<string>,
): CubeSection[] {
  const remaining = new Map(saved.map((section) => [section.title, section]));
  const shown = saved.filter((section) => section.cubes.some((name) => visible.has(name)));
  const result = next.map(({ originalIndex, ...section }) => {
    const title = originalIndex === undefined ? section.title : shown[originalIndex]?.title;
    if (title === undefined || (originalIndex !== undefined && !remaining.has(title))) {
      throw new CommandError(
        "invalid_input",
        "Use each original section index at most once, from cube.list.",
      );
    }
    const old = remaining.get(title);
    if (old && old.cubes.every((name) => !visible.has(name))) {
      throw new CommandError(
        "invalid_input",
        "That section name is unavailable. Choose a different name.",
      );
    }
    remaining.delete(title);
    const pending = [...section.cubes];
    const slots =
      old?.cubes.flatMap((name) => (visible.has(name) ? pending.splice(0, 1) : [name])) ?? [];
    return { ...section, cubes: [...slots, ...pending] };
  });
  let removed = 0;
  for (const section of remaining.values()) {
    const cubes = section.cubes.filter((name) => !visible.has(name));
    if (cubes.length) {
      result.splice(saved.indexOf(section) - removed, 0, { ...section, cubes });
    } else {
      removed++;
    }
  }
  checkSections(result);
  return result;
}
