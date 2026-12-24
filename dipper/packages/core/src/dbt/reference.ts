/** How another dbt model reads a model by its dbt name, not its warehouse table or schema. */
export const dbtRef = (name: string): string =>
  `{{ ref('${name.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}') }}`;
