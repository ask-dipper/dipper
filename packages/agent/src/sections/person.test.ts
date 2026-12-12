// The person section: the agent reads the person's role, so it offers a developer the dbt and
// cube work a question needs instead of sending them to the Dipper team.
import { PLAIN_WORDS, type Person } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { personSection } from "./person.ts";

const person = (over: Partial<Person>): Person => ({
  email: "someone@acme.com",
  role: "viewer",
  admin: false,
  support: false,
  groups: ["everyone"],
  ...over,
});

describe("the person section", () => {
  it("tells the agent a developer builds, and to offer the work", () => {
    const text = personSection(person({ role: "developer", admin: true }));
    expect(text).toContain("The person has the developer role.");
    expect(text).toContain("workspace admin");
    expect(text).toContain("dbt models, cubes");
    expect(text).toContain("offer to do it now");
    expect(text).not.toContain("- publish: ");
  });

  it("says a developer does it for someone who doesn't build, an admin included", () => {
    const text = personSection(person({ role: "editor", admin: true }));
    expect(text).toContain("The person has the editor role.");
    expect(text).toContain("workspace admin");
    expect(text).toContain("They don't build");
    expect(text).not.toContain("offer to do it now");
    for (const { word, means } of PLAIN_WORDS) {
      expect(text).toContain(`- ${word}: `);
      expect(text).toContain(means);
    }
  });

  it("lets Dipper's support account build", () => {
    const text = personSection(person({ role: "viewer", support: true }));
    expect(text).toContain("support account");
    expect(text).toContain("offer to do it now");
  });
});
