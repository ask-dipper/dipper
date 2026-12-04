// access.person.invite: emails a listed person that they can sign in, and access.list says who
// hasn't signed in yet.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import type { Invite, Invites } from "../access/invites.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, failed } from "./client-repo.ts";

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

/** Invites that keep what was sent. `allows` false stands for one sent within the hour. */
function invitesWith(allows = true): { invites: Invites; sent: Invite[] } {
  const sent: Invite[] = [];
  const invites: Invites = {
    send: async (invite) => {
      if (allows) {
        sent.push(invite);
      }
      return Promise.resolve(allows);
    },
    signedIn: async () => Promise.resolve(new Set(["maya@acme.com"])),
  };
  return { invites, sent };
}

async function run(email: string, command: string, input: unknown, invites?: Invites) {
  const dir = await clientRepo(false);
  return runCommand(command, input, { ...contextIn(dir, email, fake.cube), invites });
}

describe("access.person.invite", () => {
  it("emails a listed person, as access.yaml spells them, from whoever asked", async () => {
    const { invites, sent } = invitesWith();
    const answer = await run(
      "omar@acme.com",
      "access.person.invite",
      { email: "SAM@acme.com" },
      invites,
    );
    expect(answer).toEqual({ ok: true, result: { email: "sam@acme.com", sent: true } });
    expect(sent).toEqual([{ to: "sam@acme.com", from: "omar@acme.com" }]);
  });

  it("refuses someone access.yaml doesn't list, a second invite within the hour, and a viewer", async () => {
    const { invites, sent } = invitesWith();
    await expect(
      run("omar@acme.com", "access.person.invite", { email: "zoe@acme.com" }, invites),
    ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });
    await expect(
      run("sam@acme.com", "access.person.invite", { email: "li@acme.com" }, invites),
    ).resolves.toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(sent).toEqual([]);
    await expect(
      run(
        "omar@acme.com",
        "access.person.invite",
        { email: "sam@acme.com" },
        invitesWith(false).invites,
      ),
    ).resolves.toEqual(
      failed("invalid_input", "An invite went to sam@acme.com in the last hour. Try again later."),
    );
  });

  it("says so where this Dipper sends no email", async () => {
    await expect(
      run("omar@acme.com", "access.person.invite", { email: "sam@acme.com" }),
    ).resolves.toEqual(
      failed(
        "not_set_up",
        "This Dipper sends no email, so tell them yourself that they can sign in.",
      ),
    );
  });
});

describe("access.list", () => {
  it("says who has signed in only where people sign in", async () => {
    const { invites } = invitesWith();
    const withSignIn = await run("omar@acme.com", "access.list", {}, invites);
    expect(withSignIn).toMatchObject({ ok: true, result: { invites: true } });
    expect(withSignIn).toHaveProperty("result.people.0.signedIn", true);
    expect(withSignIn).toHaveProperty("result.people.1.signedIn", false);
    const without = await run("omar@acme.com", "access.list", {});
    expect(without).toMatchObject({ ok: true, result: { invites: false } });
    expect(without).not.toHaveProperty("result.people.0.signedIn");
  });
});
