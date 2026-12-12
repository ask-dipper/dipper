// What Dipper asks before a change to access.yaml, in its own words.
import { describe, expect, it } from "bun:test";
import { wordingOf as accessWording } from "./wordings.ts";

const COMMITS = "Dipper commits the change to access.yaml as you. Takes effect straight away.";

describe("accessWording", () => {
  it.each([
    [
      "access.group.create",
      { group: "brand", description: "Brand team" },
      "Add the group brand?",
      `For "Brand team". With nobody in it yet. ${COMMITS}`,
    ],
    [
      "access.group.describe",
      { group: "brand", description: "Campaigns" },
      "Change what the group brand is for?",
      `To "Campaigns". ${COMMITS}`,
    ],
    [
      "access.group.add_people",
      { group: "brand", people: ["a@acme.com", "b@acme.com", "c@acme.com"] },
      "Add a@acme.com, b@acme.com, and c@acme.com to the group brand?",
      COMMITS,
    ],
    [
      "access.scope.create",
      { scope: "wholesale", description: "Wholesale prices", people: ["a@acme.com"] },
      "Add the scope wholesale?",
      `For "Wholesale prices". Given to a@acme.com. It hides nothing until a cube's access policy names it. ${COMMITS}`,
    ],
    [
      "access.scope.create",
      { scope: "wholesale", description: "Wholesale prices" },
      "Add the scope wholesale?",
      `For "Wholesale prices". With nobody holding it yet. It hides nothing until a cube's access policy names it. ${COMMITS}`,
    ],
    [
      "access.scope.describe",
      { scope: "wholesale", description: "Wholesale prices and terms" },
      "Change what the scope wholesale is for?",
      `To "Wholesale prices and terms". ${COMMITS}`,
    ],
    [
      "access.scope.give",
      { scope: "pii", people: ["a@acme.com", "b@acme.com"] },
      "Give pii to a@acme.com and b@acme.com?",
      `They will see customer names and emails everywhere in Dipper. ${COMMITS}`,
    ],
    [
      "access.scope.give",
      { scope: "profitability", people: ["a@acme.com"], groups: ["finance"] },
      "Give profitability to a@acme.com and the group finance?",
      `Everyone in a group that carries it holds it. ${COMMITS}`,
    ],
    [
      "access.scope.take",
      { scope: "pii", groups: ["finance"] },
      "Take pii from the group finance?",
      `Someone who also holds it through a group keeps it. ${COMMITS}`,
    ],
    [
      "access.group.remove_people",
      { group: "brand", people: ["a@acme.com"] },
      "Remove a@acme.com from the group brand?",
      COMMITS,
    ],
    [
      "access.group.rename",
      { group: "brand", to: "growth" },
      "Rename the group brand to growth?",
      `Every app, hub, event, skill, and cube access policy that names it changes with it, in one commit. ${COMMITS}`,
    ],
    [
      "access.group.remove",
      { group: "brand" },
      "Remove the group brand?",
      `Everyone in it leaves it. Apps, hubs, events, and skills stop naming it, and each cube's access policy line for brand goes, in one commit. People who saw something only through brand no longer see it. ${COMMITS}`,
    ],
    [
      "access.scope.rename",
      { scope: "profitability", to: "margins" },
      "Rename the scope profitability to margins?",
      `Everyone who holds it keeps it under the new name, and each cube access policy that names it changes with it, in one commit. ${COMMITS}`,
    ],
    [
      "access.scope.remove",
      { scope: "profitability" },
      "Remove the scope profitability?",
      `Nobody holds profitability any more, and it comes out of access.yaml, in one commit. ${COMMITS}`,
    ],
    [
      "access.person.add",
      {
        email: "zoe@acme.com",
        role: "editor",
        admin: true,
        groups: ["brand", "growth"],
        scopes: ["pii"],
      },
      "Let zoe@acme.com sign in to Dipper as an editor and an admin?",
      `In the groups brand and growth. With the scopes pii. They will see customer names and emails everywhere in Dipper. ${COMMITS}`,
    ],
    [
      "access.person.change",
      { email: "zoe@acme.com", role: "viewer", admin: false },
      "Make zoe@acme.com a viewer, and take admin from zoe@acme.com?",
      COMMITS,
    ],
    [
      "access.person.change",
      { email: "zoe@acme.com", admin: true },
      "Make zoe@acme.com an admin?",
      COMMITS,
    ],
    [
      "access.person.remove",
      { email: "zoe@acme.com" },
      "Remove zoe@acme.com from Dipper?",
      `They can't sign in any more, and their API tokens stop working. ${COMMITS}`,
    ],
  ])("words %s", (name, input, question, allowing) => {
    const ops = [{ op: name.replace(/^access\./u, ""), ...input }];
    const wording =
      name === "access.person.invite"
        ? accessWording(name, input)
        : accessWording("access.edit", { ops });
    expect(wording).toEqual({ question, allowing });
  });

  it("asks once about several ops, naming each, since they commit together", () => {
    const ops = [
      { op: "group.create", group: "brand", description: "Brand team" },
      { op: "scope.give", scope: "pii", groups: ["brand"] },
    ];
    expect(accessWording("access.edit", { ops })).toEqual({
      question: "Make these 2 changes to who can sign in and what they see?",
      allowing: `Add the group brand. Give pii to the group brand. All of them happen, or none does. ${COMMITS}`,
    });
  });
});
