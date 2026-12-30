// Who may use an MCP server follows changes to people and groups, so nobody gets a server from
// whoever had their address or their group's name before (concept/mcp-servers.md#who-may-use-one).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import { identityIn } from "../access/access.ts";
import { parseMcpFile, serversIn } from "../mcp/file.ts";
import { mcpServersFor } from "../mcp/users.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
const MAYA = "maya@acme.com";
const SAM = "sam@acme.com";
const ANA = "ana@acme.com";
const NOTE = "# The helpdesk team asked for this one.";

let dir: string;

const inRepo = async (file: string) => readFile(join(dir, file), "utf8");
const edit = async (op: object) => {
  const { person, principalId } = identityIn(await inRepo("access.yaml"), MAYA);
  const context = { ...fake.as(MAYA, dir), person, principalId };
  expect(await runCommand("access.edit", { ops: [op] }, context)).toMatchObject({ ok: true });
};
const users = async () => serversIn(parseMcpFile(await inRepo("mcp.yaml")))[0]?.users;
const uses = async (email: string): Promise<boolean> => {
  const { person } = identityIn(await inRepo("access.yaml"), email);
  return (await mcpServersFor(dir, person)).length > 0;
};
const keepTo = async (people: string[], groups: string[]) =>
  writeFile(
    join(dir, "mcp.yaml"),
    `helpdesk:
  ${NOTE}
  title: Helpdesk
  url: https://mcp.helpdesk.example/mcp
  sign_in: key
  users:
    people: [${people.join(", ")}]
    groups: [${groups.join(", ")}]
`,
  );
const create = async (group: string, people: string[]) =>
  edit({ op: "group.create", group, description: "New", people });

beforeEach(async () => {
  dir = await clientRepo(true);
  await create("brand", [SAM]);
  await keepTo([], ["brand", "finance"]);
});

it("keeps a renamed group's members, and gives a new group of the old name nothing", async () => {
  expect(await uses(SAM)).toBe(true);
  await edit({ op: "group.rename", group: "brand", to: "studio" });
  expect(await uses(SAM)).toBe(true);
  expect(await users()).toEqual({ people: [], groups: ["studio", "finance"] });
  expect(await inRepo("mcp.yaml")).toContain(NOTE);
  await create("brand", [ANA]);
  expect(await uses(ANA)).toBe(false);
});

it("takes a removed group out, and leaves a server only for it to developers and admins", async () => {
  await keepTo([], ["brand"]);
  await edit({ op: "group.remove", group: "brand" });
  expect(await users()).toEqual({ people: [], groups: [] });
  expect(await uses(SAM)).toBe(false);
  expect(await uses("omar@acme.com")).toBe(true);
  await create("brand", [ANA]);
  expect(await uses(ANA)).toBe(false);
});

it("clears a name that was removed by hand in Git before a group gets it", async () => {
  await keepTo([], ["studio", "brand", "gone"]);
  await create("gone", [ANA]);
  expect(await uses(ANA)).toBe(false);
  await edit({ op: "group.rename", group: "brand", to: "studio" });
  expect(await users()).toEqual({ people: [], groups: ["studio"] });
  await keepTo([], ["studio"]);
  await edit({ op: "group.rename", group: "gone", to: "next" });
  expect(await uses(ANA)).toBe(false);
  await edit({ op: "group.remove", group: "studio" });
  await keepTo([], ["studio"]);
  await edit({ op: "group.rename", group: "next", to: "studio" });
  expect(await uses(ANA)).toBe(false);
});

it("takes a removed person out, and starts whoever has the address next afresh", async () => {
  await keepTo([ANA, SAM], []);
  await edit({ op: "person.remove", email: ANA });
  expect(await users()).toEqual({ people: [SAM], groups: [] });
  await edit({ op: "person.add", email: ANA, role: "viewer" });
  expect(await uses(ANA)).toBe(false);
  // Taken off by hand in Git, so only adding the address again can clear it.
  await keepTo(["zoe@acme.com"], []);
  await edit({ op: "person.add", email: "Zoe@Acme.com", role: "viewer" });
  expect(await uses("zoe@acme.com")).toBe(false);
});
