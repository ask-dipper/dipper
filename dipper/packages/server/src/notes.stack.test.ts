// Notes through the web server as it is hosted: real sign-in, and the stores it opens for itself.
import { afterAll, expect, it, onTestFinished } from "bun:test";
import { fixtureRepo, readTestStack, type Config } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { closeServers as closeSignIn, signInAs, start } from "../test/sign-in-harness.ts";
import { listedIn } from "./sign-in.ts";
import { openStores } from "./usage.ts";

const Written = Type.Object({
  result: Type.Object({ id: Type.String(), revision: Type.String() }),
});

afterAll(async () => {
  await closeServers();
  closeSignIn();
});

/** Runs commands on a new server, as whoever the headers say. */
async function serve(config: Config, options: Parameters<typeof startTestServer>[0]) {
  const stores = await openStores(config);
  onTestFinished(stores.close);
  const { port } = await startTestServer({ ...options, stores }, config);
  return async (cookie: string, name: string, input: object): Promise<unknown> => {
    const reply = await call(port, `/api/commands/${name}`, {
      body: input,
      headers: { cookie, origin: `http://127.0.0.1:${String(port)}` },
    });
    const envelope: unknown = JSON.parse(reply.body);
    return envelope;
  };
}

it("keeps what a signed-in viewer publishes across a restart, and refuses a picked person", async () => {
  const copy = await fixtureRepo();
  // Its workspace is new, so the database it shares with other tests holds none of its notes.
  const { databaseUrl } = readTestStack();
  const auth = { secret: "a-test-secret-that-is-at-least-32-characters" };
  const config = testConfig({ repoDir: copy, databaseUrl, auth });
  const site = await start({ isListed: listedIn(copy) });
  const [maya, sam, priya] = [
    await signInAs(site, "maya@acme.com"),
    await signInAs(site, "sam@acme.com"),
    await signInAs(site, "priya@acme.com"),
  ];
  const before = await serve(config, { signIn: site.signIn });
  expect(
    await before(sam, "note.create", { title: "Too early", text: "Too early." }),
  ).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  expect(await before(maya, "subject.initialize", {})).toMatchObject({ ok: true });
  const text = "We moved the drop to Thursdays because the warehouse is closed on Fridays.";
  const draft = await before(sam, "note.create", { title: "Why we drop on Thursdays", text });
  expect(draft).toMatchObject({ ok: true, result: { state: "draft", author: "sam@acme.com" } });
  const { id, revision } = Value.Parse(Written, draft).result;
  expect(await before(priya, "note.get", { id })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await before(sam, "note.publish", { id, revision })).toMatchObject({ ok: true });

  const after = await serve(config, { signIn: site.signIn });
  expect(await after(priya, "note.get", { id })).toMatchObject({
    ok: true,
    result: { text, state: "published", author: "sam@acme.com" },
  });
  // The picker works on this machine beside sign-in, and proves nothing about who is there.
  for (const name of ["note.list", "note.get"]) {
    const input = name === "note.get" ? { id } : {};
    expect(await after("dipper_as=sam@acme.com", name, input)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  }

  const { auth: _none, ...open } = config;
  const withoutSignIn = await serve(open, {});
  expect(await withoutSignIn("dipper_as=sam@acme.com", "note.list", {})).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
}, 60_000);
