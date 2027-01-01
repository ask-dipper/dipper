// What compiling a custom component's code returns, which the web app reads.
import Type, { type Static } from "typebox";
import { ComponentOptions } from "@dipper/contracts";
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
