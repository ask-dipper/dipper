import { guidePages } from "@dipper/core";
import { expect, it } from "bun:test";
import { navigation } from "./site.tsx";

it("shows every guide page in the menu once", async () => {
  const names = (await guidePages()).map(({ name }) => name);
  expect(navigation.flatMap((section) => section.names).toSorted()).toEqual(names.toSorted());
});
