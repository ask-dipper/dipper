// What compiling a custom component's code returns, which the web app reads, and a component everyone
// here shares.
import Type, { type Static } from "typebox";
import { CodePath, ComponentOptions, SharedComponentName } from "@dipper/contracts";
import { draftBody } from "../../drafts/schemas.ts";
import { strict } from "../../strict.ts";

export const ComponentBundleResult = Type.Object(
  {
    hash: Type.String({ description: "Changes when the code does." }),
    options: ComponentOptions,
    page: Type.Optional(Type.Object({ scriptHash: Type.String(), html: Type.String() }, strict)),
  },
  strict,
);
export type ComponentBundleResult = Static<typeof ComponentBundleResult>;

/** A component everyone here shares: its name and its files, by their paths in its folder. */
export const SharedComponent = Type.Object(
  { name: SharedComponentName, files: Type.Record(CodePath, Type.String(), strict) },
  strict,
);
export type SharedComponent = Static<typeof SharedComponent>;

export const SharedComponentBody = draftBody(SharedComponent);
export type SharedComponentBody = Static<typeof SharedComponentBody>;
