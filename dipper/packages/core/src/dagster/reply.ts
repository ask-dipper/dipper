// The pieces of Dagster's replies that several files read.
import Type, { type Static, type TNull, type TOptional, type TSchema, type TUnion } from "typebox";

/** A field Dagster may leave out or send as null. */
export const Nullable = <T extends TSchema>(type: T): TOptional<TUnion<[T, TNull]>> =>
  Type.Optional(Type.Union([type, Type.Null()]));

/** The tags Dagster puts on a job, a run, or a schedule. */
export const Tags = Type.Array(Type.Object({ key: Type.String(), value: Type.String() }));

export function tagValue(tags: Static<typeof Tags> = [], key: string): string | undefined {
  return tags.find((tag) => tag.key === key)?.value;
}

/** Tags as Dagster takes them. */
export const tagList = (tags: Readonly<Record<string, string>>): Static<typeof Tags> =>
  Object.entries(tags).map(([key, value]) => ({ key, value }));

export const LocationResult = Nullable(
  Type.Object({
    __typename: Type.String(),
    message: Type.Optional(Type.String()),
    causes: Type.Optional(Type.Array(Type.Object({ message: Type.String() }))),
  }),
);

/**
 * Why a reload failed, in one line: the error the definitions raised, such as a client.yaml
 * setting Dipper Connectors refused, or else the first line of Dagster's message. Never a stack trace.
 */
export function reasonOf(
  message: string | undefined,
  causes: readonly { message: string }[] = [],
): string {
  const firstLine = (text: string | undefined) =>
    text
      ?.split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "");
  return firstLine(causes.at(-1)?.message) ?? firstLine(message) ?? "Dagster gave no reason.";
}
