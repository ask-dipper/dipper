// Which terms a new metric takes the place of, for the person publishing it.
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { termsFor } from "../terms/file.ts";
import type { Term } from "../terms/term.ts";
import { inPlaceOf, termsReplacedBy } from "./retire.ts";

const fake = salesCube();
const TERM: Term = { id: "falcon", title: "Falcon", description: "The deal." };
const FINANCE = { groups: ["finance"] };

it("leaves a restricted or always-on term for an explicit removal, even for admins", async () => {
  const repoDir = await clientRepo(true);
  const replaced = async (email: string) =>
    (await termsReplacedBy(fake.as(email, repoDir), { title: "Falcon" })).map(({ id }) => id);
  const publish = async (term: object) =>
    runCommand(
      "term.publish",
      {
        ...TERM,
        ...term,
        revision: (await termsFor(fake.as("maya@acme.com", repoDir)))[0]?.revision,
      },
      fake.as("maya@acme.com", repoDir),
    );

  await publish({});
  expect(await replaced("omar@acme.com")).toEqual(["falcon"]);
  await publish({ activation: "always" });
  expect(await replaced("maya@acme.com")).toEqual([]);
  expect(await replaced("omar@acme.com")).toEqual([]);
  await publish({ activation: "on_demand", audience: FINANCE });
  expect(await replaced("omar@acme.com")).toEqual([]);
  expect(await replaced("maya@acme.com")).toEqual([]);
  // An admin outside its audience isn't told of it either.
  expect(await replaced("nia@acme.com")).toEqual([]);
});

it("names no restricted term in the commit", () => {
  const locked = { ...TERM, title: "Osprey", audience: FINANCE };
  expect(inPlaceOf([])).toBe("");
  expect(inPlaceOf([TERM, locked])).toBe(', in place of the term "Falcon", a restricted term');
});
