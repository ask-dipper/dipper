// How a join's YAML says the two cubes' rows match, in Cube's current words.

/** How many of the other cube's rows each of a cube's rows matches. */
export type Relationship = "one_to_one" | "one_to_many" | "many_to_one";

/** Cube's older names for a relationship, and the name each stands for. */
const RELATIONSHIPS: Readonly<Record<string, Relationship>> = {
  one_to_one: "one_to_one",
  one_to_many: "one_to_many",
  many_to_one: "many_to_one",
  has_one: "one_to_one",
  has_many: "one_to_many",
  belongs_to: "many_to_one",
  hasOne: "one_to_one",
  hasMany: "one_to_many",
  belongsTo: "many_to_one",
};

/** The relationship a join's YAML names, in Cube's current words, or undefined for one Cube wouldn't read. */
export function relationshipOf(relationship: string | undefined): Relationship | undefined {
  return RELATIONSHIPS[relationship ?? ""];
}
