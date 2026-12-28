import { describe, expect, it } from "bun:test";
import {
  accessNames,
  describeGroups,
  findPerson,
  hasRole,
  identityIn,
  listGroups,
  listHolders,
  listPeople,
  modelAccess,
  parseAccess,
  policyNamesOf,
} from "./access.ts";
import { CommandError } from "../errors.ts";
import { managersIn } from "./file.ts";

const ACCESS = `
people:
  - { email: Maya@acme.com, role: editor, admin: true, groups: [finance] }
  - { email: sam@acme.com, role: viewer }
groups:
  finance: Margins and COGS
`;

describe("parseAccess", () => {
  it("keeps the support flag on each person alongside their role and admin flag", () => {
    const access = ACCESS.replace(
      "\ngroups:",
      "\n  - { email: support@dipper.dev, role: developer, support: true }\ngroups:",
    );
    expect(parseAccess(access)).toEqual({
      people: [
        {
          email: "Maya@acme.com",
          role: "editor",
          admin: true,
          support: false,
          groups: ["everyone", "finance"],
          scopes: [],
          ownScopes: [],
        },
        {
          email: "sam@acme.com",
          role: "viewer",
          admin: false,
          support: false,
          groups: ["everyone"],
          scopes: [],
          ownScopes: [],
        },
        {
          email: "support@dipper.dev",
          role: "developer",
          admin: false,
          support: true,
          groups: ["everyone"],
          scopes: [],
          ownScopes: [],
        },
      ],
      routines: [],
      groups: [
        { name: "everyone", scopes: [] },
        { name: "finance", description: "Margins and COGS", scopes: [] },
      ],
      scopes: [
        { name: "pii", description: "Customer names and emails" },
        {
          name: "warehouse",
          description: "Every warehouse table, with customer details and numbers that metrics hide",
        },
      ],
    });
  });

  it("refuses a support account that is an admin", () => {
    const access = ACCESS.replace(
      "\ngroups:",
      "\n  - { email: support@dipper.dev, role: developer, admin: true, support: true }\ngroups:",
    );
    expect(() => listPeople(access)).toThrow(
      "access.yaml makes the support account support@dipper.dev an admin. A support account can't be an admin.",
    );
  });
});

/** What the call throws, or undefined if it returns. */
function thrownBy(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("findPerson", () => {
  it("finds a listed person by email in any case and adds the everyone group", () => {
    expect(findPerson(ACCESS, "maya@ACME.com")).toEqual({
      email: "Maya@acme.com",
      role: "editor",
      admin: true,
      support: false,
      groups: ["everyone", "finance"],
      scopes: [],
      ownScopes: [],
    });
  });

  it("refuses a file that gives someone an undeclared group", () => {
    const text = "people:\n  - { email: sam@acme.com, role: viewer, groups: [finanse] }\n";
    expect(() => findPerson(text, "sam@acme.com")).toThrow("doesn't declare: finanse");
  });

  it("refuses a file that declares Dipper's own group, so no person can read as Dipper", () => {
    const text = `${ACCESS}  dipper: Everything\n`;
    expect(() => findPerson(text, "sam@acme.com")).toThrow("can't declare the dipper group");
  });

  it("refuses a person listed twice, so neither role wins silently", () => {
    const text =
      "people:\n  - { email: sam@acme.com, role: viewer }\n  - { email: SAM@acme.com, role: developer }\n";
    expect(() => findPerson(text, "sam@acme.com")).toThrow(
      "access.yaml lists sam@acme.com more than once.",
    );
  });

  it("refuses a person the file doesn't list as forbidden, apart from a file that is invalid", () => {
    expect(thrownBy(() => findPerson(ACCESS, "eve@acme.com"))).toEqual(
      new CommandError(
        "forbidden",
        "eve@acme.com isn't listed in access.yaml, so they can't use Dipper.",
      ),
    );
    expect(thrownBy(() => findPerson("people: [\n", "sam@acme.com"))).not.toBeInstanceOf(
      CommandError,
    );
  });

  it("refuses an unknown role and names the field", () => {
    const text = "people:\n  - { email: sam@acme.com, role: owner }\n";
    expect(() => findPerson(text, "sam@acme.com")).toThrow(/access\.yaml is invalid: .*role/);
  });
});

describe("hasRole", () => {
  const person = findPerson(ACCESS, "maya@acme.com");

  it("lets a role do what lower roles can", () => {
    expect(hasRole(person, "viewer")).toBe(true);
    expect(hasRole(person, "editor")).toBe(true);
  });

  it("stops a role from doing what a higher role can", () => {
    expect(hasRole(person, "developer")).toBe(false);
  });
});

const SCOPED = `
people:
  - { email: fin@acme.com, role: viewer, groups: [finance] }
  - { email: head@acme.com, role: editor, groups: [growth], scopes: [profitability] }
groups:
  finance: { about: Margins and COGS, scopes: [profitability] }
  growth: Paid channels
scopes:
  pii: Names and emails
  profitability: COGS and margin
`;

describe("scopes", () => {
  it("keeps Dipper's full model access separate from any person's memberships", () => {
    const model = modelAccess(SCOPED);
    expect(model.groups).toEqual(["everyone", "finance", "growth", "dipper"]);
    expect(model.scopes).toEqual(["pii", "warehouse", "profitability"]);
    expect(policyNamesOf(model).toSorted()).toEqual([...listGroups(SCOPED), "dipper"].toSorted());
    expect(policyNamesOf(findPerson(SCOPED, "fin@acme.com"))).toEqual([
      "everyone",
      "finance",
      "profitability",
    ]);
  });

  it("keeps the scopes a group carries private across lookups of the same file", () => {
    const finance = accessNames(SCOPED).carried.get("finance");
    if (finance === undefined) {
      throw new Error("Expected the finance group.");
    }
    Object.assign(finance, { 0: "warehouse" });
    expect(accessNames(SCOPED).carried.get("finance")).toEqual(["profitability"]);
    expect(findPerson(SCOPED, "fin@acme.com").scopes).toEqual(["profitability"]);
  });

  it("keeps group membership separate from direct and carried scopes", () => {
    expect(findPerson(SCOPED, "fin@acme.com")).toMatchObject({
      groups: ["everyone", "finance"],
      scopes: ["profitability"],
      ownScopes: [],
    });
    expect(findPerson(SCOPED, "head@acme.com")).toMatchObject({
      groups: ["everyone", "growth"],
      scopes: ["profitability"],
      ownScopes: ["profitability"],
    });
  });

  it("lists scopes apart from groups, and keeps them out of what an app can name", () => {
    const access = parseAccess(SCOPED);
    expect(access.groups).toEqual([
      { name: "everyone", scopes: [] },
      { name: "finance", description: "Margins and COGS", scopes: ["profitability"] },
      { name: "growth", description: "Paid channels", scopes: [] },
    ]);
    expect(access.scopes).toEqual([
      { name: "pii", description: "Names and emails" },
      {
        name: "warehouse",
        description: "Every warehouse table, with customer details and numbers that metrics hide",
      },
      { name: "profitability", description: "COGS and margin" },
    ]);
    expect(describeGroups(SCOPED).map(({ name }) => name)).toEqual(["finance", "growth"]);
    // Cube can get any of them, so a cube's access policy can name a scope.
    expect(listGroups(SCOPED)).toEqual([
      "everyone",
      "pii",
      "warehouse",
      "profitability",
      "finance",
      "growth",
    ]);
  });

  it.each([
    [
      "a scope the file doesn't declare",
      SCOPED.replace("scopes: [profitability] }\ngroups:", "scopes: [wholesale] }\ngroups:"),
      "access.yaml gives head@acme.com scopes it doesn't declare: wholesale.",
    ],
    [
      "a declared scope among a person's groups",
      SCOPED.replace(
        "groups: [growth], scopes: [profitability]",
        "groups: [growth, profitability]",
      ),
      "access.yaml lists profitability among head@acme.com's groups. It is a scope: list it under scopes.",
    ],
    [
      "pii among a person's groups, as files wrote it before scopes",
      SCOPED.replace("groups: [finance] }", "groups: [finance, pii] }"),
      "access.yaml lists pii among fin@acme.com's groups. It is a scope: list it under scopes.",
    ],
    [
      "warehouse described among the groups, as files wrote it before scopes",
      SCOPED.replace("  growth: Paid channels", "  growth: Paid channels\n  warehouse: Raw tables"),
      "access.yaml describes warehouse under groups. It is a scope: describe it under scopes.",
    ],
    [
      "a group that carries a scope the file doesn't declare",
      SCOPED.replace("scopes: [profitability] }\n  growth", "scopes: [wholesale] }\n  growth"),
      "access.yaml gives the group finance scopes it doesn't declare: wholesale.",
    ],
    [
      "a name that is both a group and a scope",
      SCOPED.replace("  profitability: COGS and margin", "  growth: Growth numbers"),
      "access.yaml declares growth as both a group and a scope.",
    ],
  ])("refuses %s", (_what, text, message) => {
    expect(() => parseAccess(text)).toThrow(message);
  });
});

describe("a routine the workspace owns", () => {
  const id = "3f0c2a4e-7a51-4c9b-9a3e-0c5a4a6f1b2d";
  const key = `routine:${id}`;
  const FILE = `people:
  - { email: omar@acme.com, role: developer, groups: [finance] }
  - { email: maya@acme.com, role: viewer, admin: true, groups: [finance] }
  - { email: li@acme.com, role: editor, groups: [finance] }
  - { email: help@dipper.dev, role: developer, support: true, groups: [finance] }
routines:
  - { id: ${id}, name: Weekly check, role: editor, groups: [finance] }
groups:
  finance: { scopes: [pii] }
`;

  it("has its own access, and is no person", () => {
    const { person, principalId } = identityIn(FILE, key);
    expect(person).toMatchObject({ email: key, routine: "Weekly check", admin: false });
    expect(person.scopes).toEqual(["pii"]);
    expect(principalId).toBe(id);
    expect(() => findPerson(FILE, key)).toThrow();
    expect(listPeople(FILE)).not.toContain(key);
    expect(listHolders(FILE)).toContain(key);
    expect(() => identityIn(FILE, "routine:other")).toThrow("any more");
  });

  it("is looked after by admins and developers who hold at least as much", () => {
    // Maya's role is lower than the routine's, Li is neither, and support looks after nothing.
    expect(managersIn(parseAccess(FILE), key)).toEqual(["omar@acme.com"]);
    const viewer = FILE.replace(
      "role: editor, groups: [finance] }\ngroups",
      "role: viewer }\ngroups",
    );
    expect(managersIn(parseAccess(viewer), key)).toEqual(["omar@acme.com", "maya@acme.com"]);
  });

  it("is listed once", () => {
    const line = `  - { id: ${id}, name: Weekly check, role: editor, groups: [finance] }\n`;
    expect(() => parseAccess(FILE.replace(line, line + line))).toThrow("more than once");
  });
});
