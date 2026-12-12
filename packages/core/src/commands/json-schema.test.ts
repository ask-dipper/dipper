// A TypeBox schema as JSON Schema 2020-12.
import Type from "typebox";
import { describe, expect, it } from "bun:test";
import { draft2020 } from "./json-schema.ts";

describe("a schema as JSON Schema 2020-12", () => {
  it("names a tuple's list prefixItems, nested anywhere a schema goes", () => {
    const pair = Type.Tuple([Type.String(), Type.Number()]);
    const schema = Type.Object({
      pair,
      pairs: Type.Array(pair),
      either: Type.Union([pair, Type.Null()]),
      byKey: Type.Record(Type.String(), pair),
    });
    const converted = { type: "array", prefixItems: [{ type: "string" }, { type: "number" }] };
    expect(draft2020(schema)).toMatchObject({
      properties: {
        pair: converted,
        pairs: { items: converted },
        either: { anyOf: [converted, { type: "null" }] },
        byKey: { patternProperties: { "^.*$": converted } },
      },
    });
    expect(JSON.stringify(draft2020(schema))).not.toContain("additionalItems");
  });

  it("copies data in default, examples, const, and enum as it is", () => {
    const data = { items: [1, 2], additionalItems: false };
    const schema = Type.Object({
      settings: Type.Unknown({ default: data, examples: [data], const: data, enum: [data] }),
    });
    expect(draft2020(schema)).toMatchObject({
      properties: {
        settings: { default: data, examples: [data], const: data, enum: [data] },
      },
    });
  });
});
