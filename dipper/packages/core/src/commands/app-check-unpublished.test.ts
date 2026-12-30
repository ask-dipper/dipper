// app.check on an app that was never published: whoever can read its draft learns how to check it,
// and anyone else hears what they'd hear of an app that doesn't exist.
import { beforeEach, expect, it } from "bun:test";
import { failed } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

const NONE = failed("not_found", "There is no app launch.");

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  const created = await repo.run("li@acme.com", "app.create", { app: "launch", title: "Launch" });
  if (!created.ok) {
    throw new Error(created.error.message);
  }
});

const check = async (email: string, app = "launch", draft?: boolean) =>
  repo.run(email, "app.check", { app, ...(draft === undefined ? {} : { draft }) });

it("points its owner to the draft", async () => {
  expect(await check("li@acme.com")).toEqual(
    failed("not_found", "launch isn't published yet. Pass draft: true to check its draft."),
  );
  expect(await check("li@acme.com", "launch", true)).toMatchObject({ ok: true });
});

it("doesn't tell anyone who can't read the draft that there is one", async () => {
  // Omar edits apps but this one is private to li, and sam only views.
  expect(await check("omar@acme.com")).toEqual(NONE);
  expect(await check("sam@acme.com")).toEqual(NONE);
});

it("still says so when there is no such app or a published one is hidden", async () => {
  expect(await check("li@acme.com", "nowhere")).toEqual(
    failed("not_found", "There is no app nowhere."),
  );
  expect(await check("ana@acme.com", "sales")).toEqual(
    failed("not_found", "There is no app sales."),
  );
});
