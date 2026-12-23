import { expect, it } from "bun:test";
import { cubesIn } from "../model/model.ts";
import { resolveFields, suggestLocation } from "./location-fields.ts";

function locations(...columns: string[]) {
  const [file] = cubesIn(
    "locations.yml",
    `cubes:
  - name: retailers
    sql_table: lake.sites
    dimensions:
${columns
  .map((pair) => {
    const [name = "", sql = name] = pair.split(":");
    return `      - name: ${name}
        sql: ${sql}
        type: string`;
  })
  .join("\n")}
`,
  );
  if (!file) {
    throw new Error("no retailers cube");
  }
  return file.cube;
}

it("recognizes a common address role on public dimensions, independently of its source names", () => {
  const cube = locations(
    "officeCity:municipality",
    "officeState:territory",
    "officeCountry:nation",
  );
  const suggestion = suggestLocation(cube, undefined, "geo_cities");
  expect(resolveFields(cube, undefined, suggestion)).toEqual({
    state: "territory",
    city: "municipality",
    country: "nation",
  });
});
it("prefers the matching region code and never borrows one from another address", () => {
  const fields = [
    "shipping_country_code",
    "shipping_city",
    "shipping_region_code",
    "shipping_region",
    "shipping_zip",
  ];
  expect(suggestLocation(locations(...fields), undefined, "geo")).toEqual({
    state: "shipping_region_code",
    country: "shipping_country_code",
    city: "shipping_city",
    zip: "shipping_zip",
  });
  expect(() =>
    suggestLocation(
      locations("shipping_region", "billing_region_code", "country"),
      undefined,
      "geo_states",
    ),
  ).toThrow(/Specify us_location/);
});
it("suggests county FIPS without choosing between unrelated states", () => {
  const cube = locations("billing_state", "shipping_state", "country", "county_fips");
  expect(suggestLocation(cube, undefined, "geo_counties")).toEqual({
    country: "country",
    county_fips: "county_fips",
  });
});
it("never picks between shipping and billing, or borrows a state from another address", () => {
  for (const cube of [
    locations("shipping_city", "billing_state", "country"),
    locations("ship_state", "ship_city", "bill_city", "bill_state", "country"),
  ]) {
    expect(() => suggestLocation(cube, undefined, "geo_cities")).toThrow(/Specify us_location/);
  }
});
it("recognizes a dimension alias on a reviewed mart without double counting the source", () => {
  const cube = locations("office_state:territory", "office_country:office_country_code");
  const mart = {
    name: "shops",
    file: "shops.yml",
    layer: "mart" as const,
    columns: ["territory", "office_country_code"].map((name) => ({
      name,
      type: "VARCHAR",
      notNull: false,
      unique: false,
    })),
  };
  expect(resolveFields(cube, mart, suggestLocation(cube, mart, "geo_states"))).toEqual({
    state: "territory",
    country: "office_country_code",
  });
});
