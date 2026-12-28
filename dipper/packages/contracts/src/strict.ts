// Schema parts every part of core shares, kept apart so any module can import them.
import Type from "typebox";

/** For an object schema that refuses keys it doesn't name. */
export const strict = { additionalProperties: false } as const;

/** The input of a command that takes none. */
export const NOTHING = Type.Object({}, strict);

/**
 * The keyword on a schema that another command's input describes, naming that command, such as
 * a check's query in routine.create, which is query.run's input. command.describe shows a pointer in its place,
 * and everything else, checks included, reads the schema whole.
 */
export const SAME_AS = "x-same-as";
