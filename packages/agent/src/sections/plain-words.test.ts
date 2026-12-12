// The plain words rule: every conversation reads it, and someone who doesn't build also gets
// core's list of words, so the agent explains a load, a cube, or a publish the same way.
import { PLAIN_WORDS, type Person } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { personSection } from "./person.ts";
import { sharedRules } from "./sets.ts";

const person = (role: Person["role"]): Person => ({
  email: "someone@acme.com",
  role,
  admin: false,
  support: false,
  groups: ["everyone"],
});

describe("the plain words rule", () => {
  it("is read by every conversation, whichever command sets it lists", () => {
    expect(sharedRules()).toContain("\n\nPlain words: ");
    expect(sharedRules()).toContain("Say what the person gets, not what the system does");
  });

  it("says what each of core's words means to someone who doesn't build", () => {
    const text = personSection(person("viewer"));
    for (const { word, means } of PLAIN_WORDS) {
      expect(text).toContain(`- ${word}: `);
      expect(text).toContain(means);
    }
    expect(text).toContain("Never name what sits underneath");
  });

  it("leaves the list out for someone who builds, who gets the working words on top", () => {
    const text = personSection(person("developer"));
    expect(text).not.toContain("- publish: ");
    expect(text).toContain("Plain words still come first");
    expect(sharedRules()).not.toContain("- publish: ");
  });
});
