// Who a routine's email leaves the details out for, and that Run now emails as the schedule does.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { Mail } from "../email.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { routineEmail } from "./mailing.ts";
import { RoutineView } from "./schema.ts";

const fake = salesCube();

it("reads whether the owner sees personal data from access.yaml", async () => {
  const repoDir = await clientRepo(false);
  const access = `people:
  - { email: sam@acme.com, role: viewer }
  - { email: maya@acme.com, role: viewer, groups: [care] }
groups: { care: { about: Customer care, scopes: [pii] } }
`;
  await writeFile(join(repoDir, "access.yaml"), access);
  const email = routineEmail(async () => Promise.resolve(), { repoDir, pagesUrl: undefined });
  expect(await email?.seesPersonal("sam@acme.com")).toBe(false);
  expect(await email?.seesPersonal("maya@acme.com")).toBe(true);
  expect(await email?.seesPersonal("gone@acme.com").catch(String)).toContain("isn't listed");
  expect(routineEmail(undefined, { repoDir, pagesUrl: undefined })).toBeUndefined();
});

it("emails the result of a routine run by hand", async () => {
  const sent: Mail[] = [];
  const context = {
    ...fake.as("sam@acme.com", await clientRepo(false)),
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    signsIn: true,
    pagesUrl: "https://acme.dipper.app",
    inboxMail: async (mail: Mail) => {
      sent.push(mail);
      return Promise.resolve();
    },
  };
  const task = { name: "command:metric.list", input: {} };
  const input = { name: "Metrics", schedule: "0 9 * * 1", channel: "email", task };
  const { id } = answer(RoutineView, await runCommand("routine.create", input, context));
  expect(await runCommand("routine.run", { id }, context)).toMatchObject({ ok: true });
  expect(sent).toMatchObject([{ to: "sam@acme.com", subject: "Metrics" }]);
  expect(sent[0]?.text).toContain(`https://acme.dipper.app/routines/${id}`);
});
