import { describe, expect, it } from "bun:test";
import { warehouseSettings } from "./warehouse-settings.ts";

describe("warehouseSettings", () => {
  it("leaves out a database that isn't a plain name", () => {
    expect(
      warehouseSettings({ CUBEJS_DB_TYPE: "snowflake", CUBEJS_DB_NAME: "dev?password=synthetic" }),
    ).toEqual({ kind: "snowflake" });
  });
});
