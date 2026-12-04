// Personal API tokens, kept by sign-in in an in-memory SQLite database instead of Postgres.
import { afterEach, describe, expect, it, vi } from "vitest";
import { call, closeServers, signInAs, start } from "../../test/server/sign-in-harness.ts";

afterEach(closeServers);

const DAY_MS = 24 * 60 * 60 * 1000;

/** Starts sign-in with Sam and Maya listed, and signs both in, as the Tokens page needs. */
async function startWithPeople() {
  const started = await start();
  started.listed.add("maya@acme.com");
  const sam = await signInAs(started, "sam@acme.com");
  await signInAs(started, "maya@acme.com");
  return { ...started, sam };
}

describe("personal API tokens", () => {
  it("lists no tokens without doing an owner lookup", async () => {
    const { signIn, database } = await start();
    const prepare = vi.spyOn(database, "prepare");
    await expect(signIn.tokens.list()).resolves.toEqual([]);
    expect(prepare.mock.calls.flat()).not.toContainEqual(expect.stringContaining('from "user"'));
  });

  it("looks up the owner once even if they own several tokens", async () => {
    const { signIn, database } = await startWithPeople();
    await signIn.tokens.create("sam@acme.com", "One", 7);
    await signIn.tokens.create("sam@acme.com", "Two", 7);
    const prepare = vi.spyOn(database, "prepare");
    expect((await signIn.tokens.list()).map(({ owner }) => owner)).toEqual([
      "sam@acme.com",
      "sam@acme.com",
    ]);
    expect(prepare.mock.calls.flat()).toContainEqual(expect.stringContaining('"user"."id" in (?)'));
  });

  it("make a token that reads as its owner, on /mcp too, for the days picked", async () => {
    const { signIn } = await startWithPeople();
    const made = await signIn.tokens.create("sam@acme.com", "Claude Code", 30);
    expect(made).toMatchObject({ name: "Claude Code", owner: "sam@acme.com", lastUsedAt: null });
    expect(made.token).toMatch(/^dipper_[A-Za-z]{64}$/);
    expect(made.start).toBe(made.token.slice(0, 11));
    const lasts = Date.parse(made.expiresAt) - Date.parse(made.createdAt);
    expect(Math.round(lasts / DAY_MS)).toBe(30);

    await expect(signIn.tokenEmailOf(`Bearer ${made.token}`)).resolves.toBe("sam@acme.com");
    await expect(signIn.mcpPersonOf(`Bearer ${made.token}`)).resolves.toEqual({
      email: "sam@acme.com",
      scope: "read",
      via: "token",
    });
  });

  it("list without the token itself, and record when a token was last used", async () => {
    const { signIn } = await startWithPeople();
    const made = await signIn.tokens.create("sam@acme.com", "Script", 7);
    await signIn.tokens.create("maya@acme.com", "Maya's", 90);
    await signIn.tokenEmailOf(`Bearer ${made.token}`);

    const sams = await signIn.tokens.list("sam@acme.com");
    const { token: secret, ...info } = made;
    expect(sams).toEqual([{ ...info, lastUsedAt: sams[0]?.lastUsedAt }]);
    expect(Date.parse(sams[0]?.lastUsedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(made.createdAt),
    );
    expect(JSON.stringify(sams)).not.toContain(secret);
    expect((await signIn.tokens.list()).map((token) => token.owner)).toEqual([
      "sam@acme.com",
      "maya@acme.com",
    ]);
  });

  it("revoke only the owner's token, or any token without an owner, which stops it working", async () => {
    const { signIn } = await startWithPeople();
    const sams = await signIn.tokens.create("sam@acme.com", "Script", 7);
    const mayas = await signIn.tokens.create("maya@acme.com", "Maya's", 7);

    await expect(signIn.tokens.revoke(mayas.id, "sam@acme.com")).resolves.toBe(false);
    await expect(signIn.tokens.revoke(sams.id, "sam@acme.com")).resolves.toBe(true);
    await expect(signIn.tokens.revoke(mayas.id)).resolves.toBe(true);
    await expect(signIn.tokens.revoke(mayas.id)).resolves.toBe(false);
    await expect(signIn.tokenEmailOf(`Bearer ${sams.token}`)).resolves.toBeUndefined();
    await expect(signIn.tokens.list()).resolves.toEqual([]);
  });

  it("stop working once access.yaml no longer lists the owner", async () => {
    const { signIn, listed } = await startWithPeople();
    const made = await signIn.tokens.create("sam@acme.com", "Script", 7);
    listed.delete("sam@acme.com");
    await expect(signIn.tokenEmailOf(`Bearer ${made.token}`)).resolves.toBeUndefined();
    await expect(signIn.mcpPersonOf(`Bearer ${made.token}`)).resolves.toBeUndefined();
  });

  it("stay refused when a removed owner is listed again, by a command or by a hand edit", async () => {
    const { signIn, listed } = await startWithPeople();
    const byCommand = await signIn.tokens.create("sam@acme.com", "Laptop", 90);
    const mayas = await signIn.tokens.create("maya@acme.com", "Maya's", 90);
    // person.remove takes Sam off and revokes his tokens; person.add lists him again.
    listed.delete("sam@acme.com");
    await expect(signIn.tokens.revokeAll("sam@acme.com")).resolves.toBe(1);
    listed.add("sam@acme.com");
    await expect(signIn.tokenEmailOf(`Bearer ${byCommand.token}`)).resolves.toBeUndefined();
    await expect(signIn.mcpPersonOf(`Bearer ${byCommand.token}`)).resolves.toBeUndefined();

    // A hand edit takes Maya off: her token is refused, and that deletes it for good.
    listed.delete("maya@acme.com");
    await expect(signIn.mcpPersonOf(`Bearer ${mayas.token}`)).resolves.toBeUndefined();
    listed.add("maya@acme.com");
    await expect(signIn.mcpPersonOf(`Bearer ${mayas.token}`)).resolves.toBeUndefined();
    await expect(signIn.tokenEmailOf(`Bearer ${mayas.token}`)).resolves.toBeUndefined();
    await expect(signIn.tokens.list()).resolves.toEqual([]);
  });

  it("leave out of everyone's list the tokens of someone access.yaml no longer lists", async () => {
    const { signIn, listed } = await startWithPeople();
    await signIn.tokens.create("sam@acme.com", "Laptop", 90);
    await signIn.tokens.create("maya@acme.com", "Maya's", 90);
    listed.delete("sam@acme.com");
    expect((await signIn.tokens.list()).map(({ owner }) => owner)).toEqual(["maya@acme.com"]);
  });

  it("revoke nothing for an email with no account", async () => {
    const { signIn } = await startWithPeople();
    await expect(signIn.tokens.revokeAll("zoe@acme.com")).resolves.toBe(0);
  });

  it("read no one from a missing, unknown, or altered token", async () => {
    const { signIn } = await startWithPeople();
    const made = await signIn.tokens.create("sam@acme.com", "Script", 7);
    // A different last letter, even when the token already ends in b.
    const altered = made.token.slice(0, -1) + (made.token.endsWith("b") ? "c" : "b");
    for (const authorization of [
      undefined,
      made.token,
      `Bearer dipper_${"a".repeat(64)}`,
      `Bearer ${altered}`,
      "Bearer not-a-token",
    ]) {
      await expect(signIn.tokenEmailOf(authorization)).resolves.toBeUndefined();
    }
  });

  it("keep Better Auth's own token routes closed, so nobody skips Dipper's rules", async () => {
    const { port, sam } = await startWithPeople();
    const create = { name: "Forever", expiresIn: 365 * 24 * 60 * 60 };
    for (const [path, body] of [
      ["/api/auth/api-key/create", create],
      ["/api/auth/api-key/update", { keyId: "x", expiresIn: 1 }],
      ["/api/auth/api-key/delete", { keyId: "x" }],
      ["/api/auth/api-key/list", undefined],
      ["/api/auth/api-key/get?id=x", undefined],
    ] as const) {
      const reply = await call(port, path, body, { cookie: sam, origin: "http://127.0.0.1" });
      expect({ path, status: reply.status }).toEqual({ path, status: 404 });
    }
  });
});
