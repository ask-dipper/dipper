import { expect, it } from "bun:test";
import { checkDiscoveryStore } from "../test/discovery-store.ts";
import { memoryDiscovery } from "./store.ts";

it("versions offers, takes one answer, and erases what a no covers", async () => {
  expect(await checkDiscoveryStore(memoryDiscovery())).toEqual([]);
});
