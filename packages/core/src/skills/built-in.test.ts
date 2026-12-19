// The built-in skills ship with Dipper and work on any brand's Cube model, so each passes the
// checks a client skill does and names no cube, metric, or dimension (concept/skills.md). A plugin
// names those its own reference cubes define, which reference.test.ts checks.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Type from "typebox";
import { describe, expect, it } from "bun:test";
import { agentGuidesFor } from "../guide/agent.ts";
import { clientRepo, contextIn } from "../commands/client-repo.ts";
import { parseYaml } from "../parse.ts";
import { commands } from "../registry.ts";
import { BUILT_IN_NAMES, builtInSkills, readBuiltIn, skillHandoff } from "./built-in.ts";
import { checkSkill, type Skill } from "./file.ts";
import { referenceOf } from "./reference.ts";

const ACME_CUBES = fileURLToPath(
  new URL("../../../../fixtures/client/model/cubes", import.meta.url),
);

const Members = Type.Array(Type.Object({ name: Type.String() }));
const CubeFile = Type.Object({
  cubes: Type.Array(
    Type.Object({
      name: Type.String(),
      measures: Type.Optional(Members),
      dimensions: Type.Optional(Members),
      segments: Type.Optional(Members),
    }),
  ),
});

/** A model's names: each cube, and each member as cube.member. */
interface Model {
  readonly cubes: readonly string[];
  readonly members: readonly string[];
}

/** Acme's Cube model, as fixtures/client/model names it. */
async function acmeModel(): Promise<Model> {
  const files = (await readdir(ACME_CUBES)).filter((file) => file.endsWith(".yml"));
  const cubes = await Promise.all(
    files.map(async (file) => {
      const text = await readFile(join(ACME_CUBES, file), "utf8");
      return parseYaml(CubeFile, text, file).cubes;
    }),
  );
  const flat = cubes.flat();
  return {
    cubes: flat.map(({ name }) => name),
    members: flat.flatMap(({ name, measures = [], dimensions = [], segments = [] }) =>
      [...measures, ...dimensions, ...segments].map((member) => `${name}.${member.name}`),
    ),
  };
}

/** A made-up beekeeper's model that shares no name with Acme's. */
const APIARY: Model = {
  cubes: ["harvests", "hives", "jars"],
  members: [
    "harvests.kilograms",
    "harvests.harvested_on",
    "hives.colony_count",
    "hives.apiary",
    "jars.filled",
    "jars.flavour",
  ],
};

/** The names in the model the text mentions as whole words. */
function named(text: string, { cubes, members }: Model): string[] {
  const lower = text.toLowerCase();
  return [...cubes, ...members].filter((name) =>
    new RegExp(`(?<![\\w.])${name.replace(".", "\\.")}(?![\\w])`).test(lower),
  );
}

/** The built-in skills that bring no reference files, which may name no member of any model. */
async function methods(): Promise<Skill[]> {
  const skills = await builtInSkills();
  const references = await Promise.all(skills.map(async ({ name }) => referenceOf(name)));
  return skills.filter((_skill, index) => references[index] === undefined);
}

describe("the built-in skills", () => {
  it("ships the Context review skill", () => {
    expect(BUILT_IN_NAMES).toContain("review-context");
  });

  it("gives a reference folder the same developer and model-building rules", async () => {
    const root = await mkdtemp(join(tmpdir(), "dipper-built-in-"));
    try {
      const folder = join(root, "returns-analysis");
      await mkdir(join(folder, "reference"), { recursive: true });
      await writeFile(
        join(folder, "SKILL.md"),
        "---\nname: returns-analysis\ndescription: Set up returns.\n---\nBuild models.\n",
      );
      const skill = await readBuiltIn(folder);
      expect(skill).toMatchObject({
        name: "returns-analysis",
        audience: "developers",
        builds: true,
      });
      const surface = { name: "mcp", scope: "write" } as const;
      expect(skillHandoff(skill, surface)).toContain("models and cubes");
      expect(skillHandoff(skill, { ...surface, profile: "developer" })).toBeUndefined();
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it("mark the methods that build something even without a reference folder", async () => {
    const builds = (await methods()).filter((skill) => skill.builds === true);
    expect(builds.map(({ name }) => name)).toEqual(["set-up-dipper"]);
  });

  it("pass a client skill's checks with no warnings", async () => {
    const reports = (await builtInSkills()).map(({ name, text }) => {
      const { problems, warnings } = checkSkill(name, text);
      return { name, problems, warnings };
    });
    expect(reports).toEqual(BUILT_IN_NAMES.map((name) => ({ name, problems: [], warnings: [] })));
  });

  it("name no cube, metric, or dimension of Acme's model or a made-up one", async () => {
    const acme = await acmeModel();
    expect(named("Query orders.count by orders.order_id.", acme)).toEqual([
      "orders",
      "orders.count",
      "orders.order_id",
    ]);
    expect(named(APIARY.members.join(" "), acme)).toEqual([]);
    const skills = await methods();
    const found = skills.map(({ name, text }) => ({
      name,
      acme: named(text, acme),
      apiary: named(text, APIARY),
    }));
    expect(found).toEqual(skills.map(({ name }) => ({ name, acme: [], apiary: [] })));
  });

  it("keeps agent guides model-independent and resolves their commands and guide references", async () => {
    const context = contextIn(await clientRepo(false), "omar@acme.com", {
      apiUrl: "http://127.0.0.1:1",
      secret: "test",
    });
    const guides = await agentGuidesFor(context);
    const acme = await acmeModel();
    const known = new Set(commands.map(({ name }) => name));
    for (const guide of guides) {
      const { name, description, instructions } = guide;
      expect(instructions.length).toBeGreaterThan(0);
      for (const model of [acme, APIARY]) {
        expect(named(`${description} ${instructions}`, model), name).toEqual([]);
      }
      const quoted = [...instructions.matchAll(/`([^`]+)`/g)].map(([, code = ""]) => code);
      expect(
        [...guide.commands, ...quoted].filter((code) => !known.has(code)),
        name,
      ).toEqual([]);
      for (const [, reference] of instructions.matchAll(/\bname ([a-z]+(?:-[a-z]+)+)\b/g)) {
        expect(
          guides.some((other) => other.name === reference),
          name,
        ).toBe(true);
      }
    }
  });

  it("name only Dipper's commands in code, never a member", async () => {
    const known = new Set(commands.map(({ name }) => name));
    const skills = await methods();
    const unknown = skills.map(({ name, instructions }) => {
      const quoted = [...instructions.matchAll(/`([^`]+)`/g)].map(([, code = ""]) => code);
      return { name, unknown: quoted.filter((code) => !known.has(code)) };
    });
    expect(unknown).toEqual(skills.map(({ name }) => ({ name, unknown: [] })));
  });
});
