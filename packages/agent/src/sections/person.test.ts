// The person section: the agent reads the person's role, so it offers a developer the dbt and
// cube work a question needs instead of sending them to the Dipper team.
import type { Person } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { personSection } from "./person.ts";
import { ASK_DESCRIPTION } from "../tools/ask.ts";
import { GAP_DESCRIPTION } from "../tools/gap.ts";
import { sharedRules } from "./sets.ts";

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
    expect(text).toContain("Never tell them to ask a developer or the Dipper team");
    expect(text).toContain("quote the error as dbt or the check said it");
    expect(text).toContain("Never say a log gave no cause");
  });

  it("says a developer does it for someone who doesn't build, an admin included", () => {
    const text = personSection(person({ role: "editor", admin: true }));
    expect(text).toContain("The person has the editor role.");
    expect(text).toContain("workspace admin");
    expect(text).toContain("They don't build");
    expect(text).not.toContain("offer to do it now");
    expect(text).not.toContain("working words");
  });

  it("lets Dipper's support account build", () => {
    const text = personSection(person({ role: "developer", support: true }));
    expect(text).toContain("support account");
    expect(text).toContain("offer to do it now");
  });
});

describe("the rule for a question the data can't answer", () => {
  it("is said once, with the tool, and keeps the Dipper team for people who don't build", () => {
    expect(GAP_DESCRIPTION).toContain(
      "Don't use it when the person is a developer or Dipper's support account",
    );
    expect(sharedRules()).not.toContain("report_gap");
  });
});

describe("how the agent works", () => {
  it("tells every conversation to assume and say so, check further, and say what it notices", () => {
    const rules = sharedRules();
    expect(rules).toContain("Take the likely reading and go.");
    expect(rules).toContain("say what you assumed in a few words");
    expect(rules).toContain("Do the next check yourself.");
    expect(rules).toContain("Say what you notice.");
    expect(rules).toContain("Offer one next step only when you found something specific");
    expect(rules).not.toContain("When to ask (with the ask tool, often)");
    expect(ASK_DESCRIPTION).toContain(
      "Otherwise take the likely reading and say what you assumed.",
    );
  });

  it("asks what to build when the person leaves it open, and builds what they name", () => {
    const rules = sharedRules();
    expect(rules).toContain("Ask what to build when it is left open.");
    expect(rules).toContain("When they name what they want, build it without asking, unless");
    expect(rules).toContain("ask only for that.");
    expect(rules).toContain("A kind's own rules still say what else to ask");
    expect(ASK_DESCRIPTION).toContain("when the person asks you to make something");
    expect(ASK_DESCRIPTION).toContain("such as the cutoff for big orders");
  });
});
