import { expect, it } from "bun:test";
import { declaredOptions } from "../apps/components/review.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { builtInSkills } from "./built-in.ts";
import { skillsFor } from "./repo.ts";

const repoDir = await fixtureRepo();

const person = (role: "viewer" | "editor" | "developer") => ({
  repoDir,
  person: { email: `${role}@acme.com`, role, admin: false, support: false as const, groups: [] },
  surface: { name: "chat" as const },
});

it("gives editors a built-in skill for each kind of app they can build", async () => {
  const names = (await skillsFor(person("editor"))).map(({ name }) => name);
  for (const skill of [
    "build-a-custom-app",
    "build-a-custom-component",
    "build-a-dashboard",
    "build-a-deck",
    "build-a-driver-tree",
    "build-a-spreadsheet",
    "import-a-deck",
    "pyramid-principle",
    "rebuild-a-tool",
    "review-a-deck",
  ]) {
    expect(names).toContain(skill);
  }
  const forViewers = (await skillsFor(person("viewer"))).map(({ name }) => name);
  expect(forViewers).not.toContain("build-a-dashboard");
  expect(forViewers).not.toContain("build-a-custom-app");
  expect(forViewers).not.toContain("rebuild-a-tool");
});

it("offers build-a-custom-app over MCP only on the developer profile", async () => {
  const over = async (profile: "analyst" | "developer"): Promise<string[]> => {
    const surface = { name: "mcp" as const, profile, scope: "write" as const };
    const skills = await skillsFor({ ...person("developer"), surface });
    return skills.map(({ name }) => name);
  };
  expect(await over("analyst")).toContain("build-a-dashboard");
  expect(await over("analyst")).not.toContain("build-a-custom-app");
  expect(await over("analyst")).not.toContain("rebuild-a-tool");
  expect(await over("developer")).toContain("build-a-custom-app");
  expect(await over("developer")).toContain("rebuild-a-tool");
  expect(await over("developer")).not.toContain("build-a-pipeline");
});

it("shows a custom component's settings as the check takes them", async () => {
  const skills = await builtInSkills();
  const component =
    skills.find(({ name }) => name === "build-a-custom-component")?.instructions ?? "";
  const settings = /## Settings[\s\S]*?```json\n([\s\S]*?)```/u.exec(component)?.[1] ?? "";
  expect(declaredOptions({ "options.json": settings })).toHaveProperty("options.target");
});

it("gates workspace-dependent built-in skills on configured integrations", async () => {
  const plain = (await skillsFor(person("developer"))).map(({ name }) => name);
  expect(plain).toContain("automate-a-workflow");
  expect(plain).toContain("create-a-skill");
  expect(plain).not.toContain("build-a-function");
  expect(plain).not.toContain("debug-a-load");

  const viewer = (await skillsFor(person("viewer"))).map(({ name }) => name);
  expect(viewer).toContain("automate-a-workflow");
  expect(viewer).toContain("create-a-skill");
});
