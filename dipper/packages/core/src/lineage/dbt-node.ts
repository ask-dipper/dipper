// The lineage node a dbt ID stands for.

/** `model.package.name`, or `seed.` and `snapshot.` likewise, as the graph names its node. */
export function nodeOfDbt(id: string): string {
  const [, , ...name] = id.split(".");
  return `model:${name.join(".")}`;
}
