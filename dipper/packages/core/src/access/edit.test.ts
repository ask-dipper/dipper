// Changes to access.yaml's text keep every line they don't touch, and never leave a file that
// access.yaml's own checks refuse.
import { describe, expect, it } from "bun:test";
import {
  addGroup,
  addPeople,
  addPerson,
  changePerson,
  describeGroup,
  removePeople,
  removePerson,
  removeRoutineEntry,
  setRoutine,
} from "./edit.ts";

const FILE = `# Who can use Acme's Dipper.
people:
  - { email: maya@acme.com, role: editor, admin: true, groups: [finance], scopes: [pii] }
  - { email: sam@acme.com, role: viewer, groups: [marketing] }
  # Dipper's own support account.
  - email: support@dipper.dev
    role: developer
    support: true
    groups: [finance]
  - { email: li@acme.com, role: developer }
groups:
  finance: Margins and COGS
  marketing: Ad spend and email
`;

const maskId = (text: string) => text.replace(/id: [\da-f-]{36}/, "id: UUID");

describe("addGroup", () => {
  it("adds the group after the others, and puts its first people in it", () => {
    expect(maskId(addGroup(FILE, "brand", "Campaigns", ["sam@acme.com", "li@acme.com"]))).toBe(
      FILE.replace("groups: [marketing] }", "groups: [marketing, brand] }")
        .replace("role: developer }", "role: developer, groups: [brand] }")
        .replace("email\n", "email\n  brand: { about: Campaigns, id: UUID }\n"),
    );
  });

  it("refuses a group the file has", () => {
    expect(() => addGroup(FILE, "finance", "Money")).toThrow(
      "access.yaml already has the group finance.",
    );
  });

  it("makes the groups map when the file has none", () => {
    const bare = "people:\n  - { email: li@acme.com, role: viewer }\n";
    expect(maskId(addGroup(bare, "brand", "Campaigns"))).toBe(
      `${bare}groups:\n  brand: { about: Campaigns, id: UUID }\n`,
    );
  });

  it("refuses someone the file doesn't list", () => {
    expect(() => addGroup(FILE, "brand", "Campaigns", ["ana@acme.com"])).toThrow(
      "ana@acme.com isn't listed in access.yaml.",
    );
  });
});

describe("describeGroup", () => {
  it("changes the description in place", () => {
    expect(describeGroup(FILE, "marketing", "Ads")).toBe(
      FILE.replace("marketing: Ad spend and email", "marketing: Ads"),
    );
  });

  it("refuses a group the file lacks", () => {
    expect(() => describeGroup(FILE, "brand", "Ads")).toThrow("access.yaml has no group brand");
  });
});

describe("addPeople and removePeople", () => {
  it("matches an email in any case, and leaves someone already in the group as they are", () => {
    expect(addPeople(FILE, "finance", ["SAM@acme.com", "maya@acme.com"])).toBe(
      FILE.replace("groups: [marketing] }", "groups: [marketing, finance] }"),
    );
  });

  it("refuses a group the file doesn't declare", () => {
    expect(() => addPeople(FILE, "brand", ["sam@acme.com"])).toThrow(
      "access.yaml gives sam@acme.com groups it doesn't declare: brand.",
    );
  });

  it("takes people out, and drops a groups list left empty", () => {
    expect(removePeople(FILE, "marketing", ["sam@acme.com", "li@acme.com"])).toBe(
      FILE.replace("role: viewer, groups: [marketing] }", "role: viewer }"),
    );
  });
});

describe("addPerson", () => {
  it("lists the person last, wrapping a long entry", () => {
    const person = { email: "ana@acme.com", role: "editor", admin: true, groups: ["marketing"] };
    expect(maskId(addPerson(FILE, { ...person, role: "editor" }))).toBe(
      FILE.replace(
        "role: developer }\n",
        `role: developer }
  - {
      email: ana@acme.com,
      role: editor,
      id: UUID,
      admin: true,
      groups: [marketing]
    }
`,
      ),
    );
  });

  it("refuses someone listed already, in any case", () => {
    expect(() => addPerson(FILE, { email: "Sam@acme.com", role: "viewer" })).toThrow(
      "access.yaml already lists Sam@acme.com.",
    );
  });
});

describe("changePerson", () => {
  it("changes the role, and leaves out an admin flag taken away", () => {
    expect(changePerson(FILE, "maya@acme.com", { role: "developer", admin: false })).toBe(
      FILE.replace("role: editor, admin: true,", "role: developer,"),
    );
  });

  it("adds the admin flag after the other keys", () => {
    expect(changePerson(FILE, "li@acme.com", { admin: true })).toBe(
      FILE.replace("role: developer }", "role: developer, admin: true }"),
    );
  });

  it("refuses an admin flag on a support account, as access.yaml does", () => {
    expect(() => changePerson(FILE, "support@dipper.dev", { admin: true })).toThrow(
      "A support account can't be an admin.",
    );
  });
});

describe("removePerson", () => {
  it("removes the person and the comment above them", () => {
    expect(removePerson(FILE, "support@dipper.dev")).toBe(
      FILE.replace(
        "  # Dipper's own support account.\n  - email: support@dipper.dev\n    role: developer\n    support: true\n    groups: [finance]\n",
        "",
      ),
    );
  });

  it("refuses someone the file doesn't list", () => {
    expect(() => removePerson(FILE, "ana@acme.com")).toThrow(
      "ana@acme.com isn't listed in access.yaml.",
    );
  });
});

describe("setRoutine", () => {
  const id = "3f0c2a4e-7a51-4c9b-9a3e-0c5a4a6f1b2d";
  const ENTRY = {
    id,
    name: "Weekly check",
    role: "viewer",
    groups: ["finance"],
    scopes: [],
  } as const;

  it("lists the routine, replaces its entry, and leaves the file as it was once it is gone", () => {
    const listed = setRoutine(FILE, ENTRY);
    expect(listed).toBe(
      `${FILE}routines:\n  - id: ${id}\n    name: Weekly check\n    role: viewer\n    groups:\n      - finance\n`,
    );
    const changed = setRoutine(listed, { ...ENTRY, role: "editor", groups: [], scopes: ["pii"] });
    expect(changed).toBe(
      `${FILE}routines:\n  - id: ${id}\n    name: Weekly check\n    role: editor\n    scopes:\n      - pii\n`,
    );
    expect(removeRoutineEntry(changed, id)).toBe(FILE);
  });

  it("refuses a group the file doesn't have", () => {
    expect(() => setRoutine(FILE, { ...ENTRY, groups: ["brand"] })).toThrow("brand");
  });
});
