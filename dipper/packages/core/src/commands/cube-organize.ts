import { changeRepoFile } from "../model/change-repo.ts";
import { defineCommand } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { CubeOrganization, CubeOrganizationEdit } from "../cubes/listed.ts";
import {
  checkSections,
  mergeSections,
  organized,
  parseSections,
  SECTION_FILE,
} from "../cubes/organization.ts";
import { CommandError } from "../errors.ts";

export const cubeOrganize = defineCommand({
  name: "cube.organize",
  description:
    "Organizes the workspace’s cubes into ordered sections for everyone. Send all visible sections in order, with each cube name at most once. Manual uses the supplied order; alphabetical uses cube titles. Omitted cubes go under Other. An empty list restores the flat list.",
  guidance:
    "Read cube.list first. Use originalIndex from the visible list for each existing section, especially when renaming. Keep sections not being changed and pass sectionVersion as version, or initial if absent. This changes navigation, never access or the model.",
  role: "developer",
  mcp: "developer",
  effects: "write",
  input: CubeOrganizationEdit,
  output: CubeOrganization,
  run: async (input, context) => ({
    result: await changeRepoFile(context, SECTION_FILE, async (before) => {
      const saved = parseSections(before);
      const meta = await visibleMeta(context);
      const items = meta.cubes.filter((cube) => cube.dimensions.length + cube.measures.length > 0);
      const visible = new Set(items.map((item) => item.name));
      if (organized(items, saved).version !== input.version) {
        throw new CommandError(
          "conflict",
          "The cube sections changed. Reload the list before saving.",
        );
      }
      const next = input.sections.map((section) => ({ ...section, title: section.title.trim() }));
      checkSections(next);
      if (next.some((section) => section.cubes.some((name) => !visible.has(name)))) {
        throw new CommandError("invalid_input", "Choose only cubes shown by cube.list.");
      }
      const merged = mergeSections(saved, next, visible);
      const { sections, version } = organized(items, merged);
      return {
        message: "Organize cube sections",
        requireClean: true,
        text: merged.length ? `${JSON.stringify(merged, null, 2)}\n` : undefined,
        result: { sections, version },
      };
    }),
  }),
});
