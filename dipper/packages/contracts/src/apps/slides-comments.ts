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

const ElementCommentAnchor = Type.Object(
  {
    kind: Type.Literal("element"),
    slideId: SlideId,
    elementId: ElementId,
  },
  strict,
);
type ElementCommentAnchor = Static<typeof ElementCommentAnchor>;

const RegionCommentAnchor = Type.Object(
  {
    kind: Type.Literal("region"),
    slideId: SlideId,
    box: CommentRegion,
    elementIds: Type.Array(ElementId),
  },
  strict,
);
type RegionCommentAnchor = Static<typeof RegionCommentAnchor>;

export const CommentAnchor = Type.Union([ElementCommentAnchor, RegionCommentAnchor]);
export type CommentAnchor = Static<typeof CommentAnchor>;

const CommentMessage = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 64 }),
    author: Type.String({ minLength: 1, maxLength: 160 }),
    role: Type.Enum(["person", "dipper"]),
    text: Type.String({ minLength: 1, maxLength: 4000 }),
    at: Type.String({ minLength: 1, maxLength: 64 }),
    /** What Dipper changed in answer to the thread, for the page to point at. */
    changedElementIds: Type.Optional(Type.Array(ElementId, { maxItems: 100 })),
    /** The emails of the people the text names as `@email`. */
    mentions: Type.Optional(Type.Array(Type.String({ maxLength: 320 }))),
    editedAt: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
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

/** Someone else with the deck open, and where they are in it. */
export const DeckVisitor = Type.Object(
  {
    email: Type.String(),
    slide: SlideId,
    /** What they have selected on the slide. */
    element: Type.Optional(ElementId),
  },
  strict,
);
export type DeckVisitor = Static<typeof DeckVisitor>;

const Ids = (description: string) => Type.Array(Type.String(), { description });

/** What someone sees of a deck's comments, and what they may do with them. */
export const SlideComments = Type.Object(
  {
    threads: Type.Array(SlideCommentThread),
    unread: Ids("The ids of the open threads with something the caller hasn't seen."),
    editable: Ids("The ids of the comments whose words the caller may change."),
    deletable: Ids("The ids of the comments the caller may delete."),
    canComment: Type.Boolean(),
  },
  strict,
);
export type SlideComments = Static<typeof SlideComments>;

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
