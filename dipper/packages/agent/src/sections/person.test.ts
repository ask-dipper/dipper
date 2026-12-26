import type { Person } from "@dipper/core";
import { expect, it } from "bun:test";
import { personSection } from "./person.ts";

const person = (role: Person["role"]): Person => ({
  ...{ email: "sam@acme.com", role, admin: false, support: false },
  groups: ["everyone"],
});

it("keeps what the person may do apart from how technical the words are", () => {
  const plainDeveloper = personSection(person("developer"), "plain");
  expect(plainDeveloper).toContain("They build:");
  expect(plainDeveloper).toContain("fix it and check again");
  expect(plainDeveloper).toContain("no Dagster, dlt, dbt");
  expect(plainDeveloper).not.toContain("Write for a data engineer");

  const technicalViewer = personSection(person("viewer"), "engineer");
  expect(technicalViewer).toContain("They don't build:");
  expect(technicalViewer).toContain("Write for a data engineer");
  expect(technicalViewer).not.toContain("Never name what sits underneath");
});

it("explains a metric to someone who isn't technical, and not to someone good with data", () => {
  const metric = "- metric: A number with one agreed definition";
  expect(personSection(person("viewer"), "plain")).toContain(metric);
  const data = personSection(person("viewer"), "data");
  expect(data).not.toContain(metric);
  expect(data).toContain('- dbt model, mart, staging: say "table"');
});
