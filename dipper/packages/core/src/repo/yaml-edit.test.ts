import { expect, test } from "bun:test";
import { parse, parseDocument } from "yaml";
import { quoted, withValues } from "./yaml-edit.ts";

test("An updated client setting keeps both its comment and its text type.", () => {
  const yaml = "table: orders # unchanged\nheader: Name # from the tab\n";
  const result = withValues(yaml, "client.yaml", new Map([["header", "No"]]));
  expect(result).toBe(yaml.replace("Name", '"No"'));
  expect(parse(result, { version: "1.1" })).toEqual({ table: "orders", header: "No" });
});

test("Only values in the new block are quoted for YAML 1.1 readers.", () => {
  const doc = parseDocument("old: on # untouched\n");
  const block = {
    header_aliases: { Off: "10:20" },
    exclude_columns: ["Yes"],
    required_column: "No",
  };
  doc.set("added", quoted(doc, block));
  expect(doc.toString()).toStartWith("old: on # untouched\n");
  expect(parse(doc.toString(), { version: "1.1" })).toMatchObject({ added: block });
});
