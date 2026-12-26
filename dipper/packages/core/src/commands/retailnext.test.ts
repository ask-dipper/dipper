import { writeFile } from "node:fs/promises";
import { expect, test } from "bun:test";
import { runCommand } from "../registry.ts";
import { KeyForm } from "../sources/schemas.ts";
import { answer } from "../test/result.ts";
import { NO_SOURCES, setUp } from "../test/sources.ts";

const source = "retailnext";
const file = "retailnext.json";
const values = {
  subscription: "example",
  access_key: "fixture-access",
  secret_key: "fixture-secret",
  time_zone: "Asia/Tokyo",
  open_time: "08:00",
  close_time: "18:30",
};

test("RetailNext needs a published form and confirmation of the subscription host", async () => {
  const { context } = await setUp();
  if (!context.sources) {
    throw new Error("Missing source fixture");
  }
  const form = async () => runCommand("source.key.form", { source }, context);
  expect(await form()).toMatchObject({ ok: false });

  const fields = Object.keys(values).map((name) => ({
    name,
    label: name,
    description: name,
    kind: "text",
    required: true,
    secret: name.endsWith("_key"),
  }));
  const contract = {
    ...NO_SOURCES,
    client_yaml: {
      connectors: { retailnext: source },
      settings: { sources: [source] },
      blocks: { "sources.retailnext": { type: "object", properties: {} } },
    },
    secrets_folder: {
      ...NO_SOURCES.secrets_folder,
      files: { retailnext: file },
      forms: { [file]: { fields, hosts: ["{subscription}.api.retailnext.net"] } },
    },
  };
  await writeFile(context.sources.contract, JSON.stringify(contract));
  expect(answer(KeyForm, await form()).fields).toMatchObject(fields);
  const save = async (host: string) =>
    runCommand("source.key.set", { source, values, confirmed: { file, hosts: [host] } }, context);
  expect(await save("another.api.retailnext.net")).toMatchObject({ ok: false });
  expect(await save("example.api.retailnext.net")).toMatchObject({ ok: true });
});
