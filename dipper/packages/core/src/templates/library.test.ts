import { expect, it } from "bun:test";
import { commands } from "../registry.ts";
import type { Person } from "../access/access.ts";
import {
  previewOf,
  readTemplates,
  templateFor,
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
    expect(template.instructions).not.toBe("");
    for (const dark of [false, true]) {
      const { base64 } = await previewOf(template, dark);
      expect(Buffer.from(base64, "base64").toString("latin1", 0, 4)).toBe(WEBP);
    }
  }
});

it("offers notebooks only to people who can make one", async () => {
  const kinds = async (who: Person) => (await templatesFor(who)).map(({ kind }) => kind);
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
    "app.template.get editor",
    "app.template.preview editor",
  ]);
});
