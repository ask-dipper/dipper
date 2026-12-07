// Names and text as the warehouse's SQL takes them, for the SQL Dipper writes itself. Everything
// that puts a name or a value into such SQL goes through these, so none can end its own quotes.

/** A name inside double quotes, with any inside doubled, as Snowflake and DuckDB both take one. */
export const quotedName = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** Text as a literal inside single quotes, with any inside doubled. */
export const textLiteral = (text: string): string => `'${text.replaceAll("'", "''")}'`;
