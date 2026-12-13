import Type, { type Static } from "typebox";
import { App, AppId, Title } from "@dipper/contracts";
import { strict } from "../strict.ts";
import { ListingId } from "./schema.ts";

export const CreateTemplate = Type.Object(
  {
    title: Title,
    from: Type.Optional(AppId),
    metrics: Type.Optional(Type.Array(Title, { minItems: 1, maxItems: 3 })),
    description: Type.Optional(Type.String({ maxLength: 500 })),
  },
  strict,
);
export type CreateTemplate = Static<typeof CreateTemplate>;
export const TemplateDays = Type.Enum([7, 28, 90] as const);
export type TemplateDays = Static<typeof TemplateDays>;
export const Template = Type.Object(
  {
    id: ListingId,
    title: Title,
    description: Type.String(),
    author: Type.String(),
    shared: Type.Boolean(),
    version: Type.Integer({ minimum: 1 }),
    layout: App.properties.layout,
    requirements: Type.Array(Type.String()),
  },
  strict,
);
export type Template = Static<typeof Template>;
export const TemplateView = Type.Object(
  { ...Template.properties, canUse: Type.Boolean(), canShare: Type.Boolean() },
  strict,
);
export type TemplateView = Static<typeof TemplateView>;
export const ShareTemplate = Type.Object(
  { id: ListingId, version: Template.properties.version, shared: Type.Boolean() },
  strict,
);
export type ShareTemplate = Static<typeof ShareTemplate>;
