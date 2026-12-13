import Type from "typebox";
import { defineCommand } from "../command.ts";
import { strict } from "../strict.ts";
import { Listing } from "../discover/schema.ts";
import {
  CollectionKey as Key,
  ChangeStep,
  VerifyStep,
  CreateCollection,
  Checklist,
} from "../discover/collection-schema.ts";
import {
  getCollection,
  createCollection,
  startCollection,
  updateChecklist,
  removeChecklist,
} from "../discover/collections.ts";

import { RequestTarget } from "../discover/request-schema.ts";

export const collectionsCommands = [
  defineCommand({
    name: "collection.remove",
    description:
      "Removes a private started checklist and its exclusive notes. Keeps the template, apps, other copies and notes referenced elsewhere. Ask once before removing.",
    input: Type.Object(RequestTarget, strict),
    output: Key,
    role: "viewer",
    mcp: false,
    effects: "write",
    run: async (input, ctx) => ({ result: await removeChecklist(ctx, input) }),
  }),
  defineCommand({
    name: "collection.get",
    description:
      "Shows the definition of done or resumes a started checklist with current permissions, requests, progress and Markdown. Use catalogue.list with a library filter to find started checklists.",
    input: Key,
    output: Checklist,
    role: "viewer",
    mcp: false,
    effects: "read",
    run: async ({ id }, ctx) => ({ result: await getCollection(ctx, id) }),
  }),
  defineCommand({
    name: "collection.create",
    description:
      "Creates a private collection template with one result per accessible Discover item. Include a dependency only if a developer must fulfil it. Require at least one result.",
    input: CreateCollection,
    output: Listing,
    role: "viewer",
    mcp: false,
    effects: "write",
    run: async (input, ctx) => ({ result: await createCollection(ctx, input) }),
  }),
  defineCommand({
    name: "collection.start",
    description:
      "Starts a separate private checklist from a collection template. Runs nothing, copies no approvals and verifies nothing.",
    input: Key,
    output: Checklist,
    role: "viewer",
    mcp: false,
    effects: "write",
    run: async ({ id }, ctx) => ({ result: await startCollection(ctx, id) }),
  }),
  defineCommand({
    name: "collection.change",
    description:
      "Records a choice in a started checklist. Use the supplying item ID as step. Reuse a published app by app ID, skip an optional step, record finished setup, or reset a choice. Changing the choice clears its verification.",
    input: ChangeStep,
    output: Checklist,
    role: "viewer",
    mcp: false,
    effects: "write",
    run: async (input, ctx) => ({ result: await updateChecklist(ctx, input) }),
  }),
  defineCommand({
    name: "collection.verify",
    description:
      "Records the person's explicit verification of one configured result with their observed evidence. Never infer it from setup, fulfilment, note verification or a successful run. Use the supplying item ID as step.",
    input: VerifyStep,
    output: Checklist,
    role: "viewer",
    mcp: false,
    effects: "write",
    run: async (input, ctx) => ({ result: await updateChecklist(ctx, input) }),
  }),
];
