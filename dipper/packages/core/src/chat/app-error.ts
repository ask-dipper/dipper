import Type, { type Static } from "typebox";

/** The most characters of a custom app's error the chat is sent. */
export const MOST_ERROR_CHARACTERS = 8000;

/**
 * An error a custom app or component showed, as the browser sends it to the chat. The code writes
 * the message and editors write the title, so neither is the person's own words.
 */
export const CustomAppError = Type.Object(
  {
    /** The app's title, or the component's when `component` is given. */
    title: Type.String({ maxLength: 300 }),
    component: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
    failed: Type.Union([Type.Literal("build"), Type.Literal("runtime")]),
    message: Type.String({ maxLength: MOST_ERROR_CHARACTERS }),
  },
  { additionalProperties: false },
);
export type CustomAppError = Readonly<Static<typeof CustomAppError>>;
