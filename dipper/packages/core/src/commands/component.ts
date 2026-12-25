// app.component.list and app.component.shared: the components everyone here shares, which any app's card may
// name (concept/custom-components.md#sharing-one). app.component.share and app.component.unshare are beside
// them (component-drafts.ts).
import Type from "typebox";
import { CodePath, ComponentOptions, SharedComponentName } from "@dipper/contracts";
import { bundleShared } from "../apps/components/bundle.ts";
import { codeNotes, declaredOptions } from "../apps/components/review.ts";
import { ComponentBundleResult, type SharedComponent } from "../apps/components/schema.ts";
import { descriptionOf, findComponent, publishedComponents } from "../apps/components/shared.ts";
import { defineCommand, type Command } from "../command.ts";
import { componentUserNames } from "../model-use-names.ts";
import { strict } from "../strict.ts";
import { componentShare, componentUnshare } from "./component-drafts.ts";

const Listed = {
  name: SharedComponentName,
  description: Type.String({ description: "What it draws and when to use it." }),
  options: {
    ...ComponentOptions,
    description:
      "What a card can set under options. One of type field takes a column of the card's main dataset.",
  },
};

function listed(component: SharedComponent) {
  const declared = declaredOptions(component.files);
  return {
    name: component.name,
    description: descriptionOf(component),
    options: "problem" in declared ? {} : declared.options,
  };
}

const componentList = defineCommand({
  name: "app.component.list",
  summary: "Lists the components everyone here can put in an app.",
  description:
    "Lists the components everyone here shares, with what each draws and the options a card sets. Put one in an app with a card of type custom and its name as source.",
  input: Type.Object({}, strict),
  output: Type.Array(Type.Object(Listed, strict)),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({
    result: (await publishedComponents(context.repoDir)).map(listed),
  }),
});

const componentGet = defineCommand({
  name: "app.component.shared",
  summary: "Returns one shared component with its code.",
  description:
    "Returns one shared component: what it draws, its options, its code, the apps that draw it, and notes such as hard-coded colors. draft.get returns a draft of one.",
  input: Type.Object({ name: SharedComponentName }, strict),
  output: Type.Object(
    {
      ...Listed,
      files: Type.Record(CodePath, Type.String()),
      usedBy: Type.Array(Type.String()),
      notes: Type.Array(Type.String()),
    },
    strict,
  ),
  effects: "read",
  mcp: "developer",
  role: "viewer",
  example: { name: "workspace.channel_bubbles" },
  run: async ({ name }, context) => {
    const found = await findComponent(context, name);
    const usedBy = await componentUserNames(context, name);
    const { files } = found;
    return { result: { ...listed(found), files, usedBy, notes: codeNotes(files) } };
  },
});

const componentSharedBundle = defineCommand({
  name: "app.component.shared.bundle",
  summary: "Compiles a shared component for its sandboxed frame.",
  description:
    "Compiles a published shared component, which a chat answer draws outside any app, and returns its hash and the options it declares. With page: true, it also returns the HTML its isolated frame loads.",
  input: Type.Object({ name: SharedComponentName, page: Type.Optional(Type.Boolean()) }, strict),
  output: ComponentBundleResult,
  effects: "read",
  mcp: false,
  agent: false,
  role: "viewer",
  run: async ({ name, page = false }, context) => {
    const { page: html, ...bundle } = await bundleShared(context, name);
    return { result: { ...bundle, ...(page ? { page: html } : {}) } };
  },
});

export const componentCommands: readonly Command[] = [
  componentList,
  componentGet,
  componentShare,
  componentUnshare,
  componentSharedBundle,
];
