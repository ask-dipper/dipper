// Spatial comment contracts for slide decks (concept/slides.md#comments-and-collaboration).
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { AppId } from "./id.ts";
import { ElementId, SLIDE_HEIGHT, SLIDE_WIDTH, SlideId, type SlideElement } from "./slides.ts";

export const CommentRegion = Type.Object(
  {
    x: Type.Number({ minimum: 0, maximum: SLIDE_WIDTH }),
    y: Type.Number({ minimum: 0, maximum: SLIDE_HEIGHT }),
    w: Type.Number({ minimum: 8, maximum: SLIDE_WIDTH }),
    h: Type.Number({ minimum: 8, maximum: SLIDE_HEIGHT }),
  },
  strict,
);
export type CommentRegion = Static<typeof CommentRegion>;

export const ElementCommentAnchor = Type.Object(
  {
    kind: Type.Literal("element"),
    slideId: SlideId,
    elementId: ElementId,
  },
  strict,
);
export type ElementCommentAnchor = Static<typeof ElementCommentAnchor>;

export const RegionCommentAnchor = Type.Object(
  {
    kind: Type.Literal("region"),
    slideId: SlideId,
    box: CommentRegion,
    elementIds: Type.Array(ElementId),
  },
  strict,
);
export type RegionCommentAnchor = Static<typeof RegionCommentAnchor>;

export const CommentAnchor = Type.Union([ElementCommentAnchor, RegionCommentAnchor]);
export type CommentAnchor = Static<typeof CommentAnchor>;

export const CommentMessage = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 64 }),
    author: Type.String({ minLength: 1, maxLength: 160 }),
    role: Type.Enum(["person", "dipper"]),
    text: Type.String({ minLength: 1, maxLength: 4000 }),
    at: Type.String({ minLength: 1, maxLength: 64 }),
    changedElementIds: Type.Optional(Type.Array(ElementId)),
  },
  strict,
);
export type CommentMessage = Static<typeof CommentMessage>;

export const SlideCommentThread = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 64 }),
    appId: AppId,
    anchor: CommentAnchor,
    status: Type.Enum(["open", "resolved"]),
    aimedAtDipper: Type.Optional(Type.Boolean()),
    messages: Type.Array(CommentMessage, { minItems: 1 }),
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
    resolvedBy: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
    resolvedAt: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  },
  strict,
);
export type SlideCommentThread = Static<typeof SlideCommentThread>;

/** Returns IDs of every element whose bounding box intersects a dragged comment region. */
export function intersectingElementIds(
  box: CommentRegion,
  elements: readonly SlideElement[],
): string[] {
  return elements
    .filter((item) => {
      const x = Math.min(box.x + box.w, item.at.x + item.at.w) - Math.max(box.x, item.at.x);
      const y = Math.min(box.y + box.h, item.at.y + item.at.h) - Math.max(box.y, item.at.y);
      return x > 0 && y > 0;
    })
    .map((item) => item.id);
}
