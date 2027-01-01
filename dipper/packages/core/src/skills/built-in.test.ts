import { expect, it } from "bun:test";
import { declaredOptions } from "../apps/components/review.ts";
import { builtInSkills } from "./built-in.ts";

it("shows a custom component's settings as the check takes them", async () => {
  const skills = await builtInSkills();
  const component =
    skills.find(({ name }) => name === "build-a-custom-component")?.instructions ?? "";
  const settings = /## Settings[\s\S]*?```json\n([\s\S]*?)```/u.exec(component)?.[1] ?? "";
  expect(declaredOptions({ "options.json": settings })).toHaveProperty("options.target");
});
