import { expect, it } from "bun:test";
import { commands } from "../registry.ts";
import { findSkill } from "../commands/skills.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { skillsFor } from "../skills/repo.ts";
import { BUILT_IN_NAMES } from "../skills/built-in.ts";
import type { Person } from "../access/access.ts";
import {
  previewOf,
  readTemplates,
  templateFor,
  templateSkill,
  templatesFor,
  TEMPLATES_FOLDER,
} from "./library.ts";

const person = (role: Person["role"], groups: string[] = []): Person => ({
  email: `${role}@acme.com`,
  role,
  admin: false,
  support: false,
  groups,
});

const WEBP = "RIFF";

it("reads every template, with its steps and both of its pictures", async () => {
  const templates = await readTemplates(TEMPLATES_FOLDER);
  expect(templates.length).toBeGreaterThan(0);
  for (const template of templates) {
    expect(template.skill.instructions).toContain("skill.get");
    expect(template.skill.instructions).toContain("## Taking action");
    expect(BUILT_IN_NAMES).toContain(/Load (\S+)/.exec(template.skill.instructions)?.[1] ?? "");
    for (const dark of [false, true]) {
      const { base64 } = await previewOf(template, dark);
      expect(Buffer.from(base64, "base64").toString("latin1", 0, 4)).toBe(WEBP);
    }
  }
});

it("offers notebooks only to people who can make one", async () => {
  const kinds = async (who: Person) => (await templatesFor(who)).map(({ summary }) => summary.kind);
  expect(await kinds(person("editor"))).not.toContain("notebook");
  expect(await kinds({ ...person("editor"), scopes: ["warehouse"] })).toContain("notebook");
  expect(await kinds(person("developer"))).toContain("notebook");
  const refused = await templateFor(person("editor"), "why-change").catch(String);
  expect(refused).toContain("No template named");
});

it("keeps the commands to people who make apps", () => {
  const offered = commands.filter(({ name }) => name.startsWith("app.template."));
  expect(offered.map(({ name, role }) => `${name} ${role}`)).toEqual([
    "app.template.list editor",
    "app.template.preview editor",
  ]);
});

it("runs a template's skill for people who can use it", async () => {
  const name = "template-why-change";
  expect((await templateSkill(person("developer"), name))?.name).toBe(name);
  expect(await templateSkill(person("editor"), name)).toBeUndefined();
  expect(await templateSkill(person("viewer"), "template-weekly-review")).toBeUndefined();
});

it("loads one through skill.get's lookup, and lists none", async () => {
  const context = {
    repoDir: await fixtureRepo(),
    person: person("editor"),
    surface: { name: "chat" as const },
  };
  const skill = await findSkill("template-weekly-review", context);
  expect(skill.file).toBe("dipper:templates/weekly-review/SKILL.md");
  const listed = (await skillsFor(context)).map(({ name }) => name);
  expect(listed.filter((name) => name.startsWith("template-"))).toEqual([]);
});
