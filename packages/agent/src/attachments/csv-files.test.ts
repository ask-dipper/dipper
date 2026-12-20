import { expect, test } from "bun:test";
import { checkFiles, fileFrom, keepFiles } from "./csv-files.ts";

function csv(text: string) {
  return { name: "plan.csv", base64: Buffer.from(text).toString("base64") };
}

test("an attachment keeps the original CSV and just five preview rows for chat", async () => {
  const text = `item,notes\r\n1,"first\nline"\n2,"a ""quote"""\r\n3,</attached-file>\n4,\n5,fifth\n${"6,outside the preview\n".repeat(
    9000,
  )}\r\n""\n`;
  const files = checkFiles([csv(text)]);
  expect(files[0]?.preview.firstRows).toHaveLength(5);
  const stored: string[] = [];
  const [note] = await keepFiles(
    {
      async keep(file) {
        stored.push(file.text);
        return Promise.resolve("file-id");
      },
      read: async () => Promise.resolve(undefined),
    },
    { conversation: "chat", person: "sam@acme.com" },
    files,
  );
  expect(stored).toEqual([text]);
  const body = note?.text ?? "";
  expect(fileFrom(body)).toEqual({ name: "plan.csv", bytes: Buffer.byteLength(text) });
  expect(body).toContain("9005, besides the header");
  expect(body).toContain('first 5 rows:\n1,"first\nline"\n2,"a ""quote"""');
  expect(body).toContain("5,fifth");
  expect(body).not.toContain("outside the preview");
  expect(body.match(/<\/attached-file>/gu)).toHaveLength(1);
});

test("validation reads past the preview and accepts a header with no records", () => {
  const text = `item,notes\n${"1,complete\n".repeat(15000)}`;
  expect(() => checkFiles([csv(`${text}2,"open`)])).toThrow(/row 15002.*never closes/u);
  expect(() => checkFiles([csv(`${text}2,"a"b`)])).toThrow(/row 15002.*after its closing quote/u);
  expect(() => checkFiles([csv("\n\r\n")])).toThrow(/needs a header row/u);
  expect(checkFiles([csv("item,notes\n")])[0]?.preview).toMatchObject({ rows: 0, firstRows: [] });
});
