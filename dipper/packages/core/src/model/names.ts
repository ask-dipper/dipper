// How the model's names are written, in one place, so a draft, a change, and a check all take
// exactly the same names. The patterns are strings, as a command's input schema holds them.

/** A cube's, a member's, or a dbt model's own name, such as orders or net_revenue. */
export const MODEL_NAME = "^[a-z][a-z0-9_]*$";

/** A member by its full name: its cube, a dot, and its own name, such as orders.net_revenue. */
export const MEMBER_NAME = "^[a-z][a-z0-9_]*[.][a-z][a-z0-9_]*$";

/** A source a cube reads, such as shopify_orders or veracore.main. */
export const SOURCE_NAME = "^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)*$";

/** A column's name as SQL takes it with no quotes, so it is safe inside Cube's SQL. */
export const COLUMN_NAME = "^[A-Za-z_][A-Za-z0-9_]*$";

/** A table's name with what comes before it, such as lake.marts.dim_products. */
export const TABLE_NAME = "^[A-Za-z_][A-Za-z0-9_]*([.][A-Za-z_][A-Za-z0-9_]*)*$";

const NAME = new RegExp(MODEL_NAME);
const COLUMN = new RegExp(COLUMN_NAME);

/** Whether a word can be a cube's, a member's, or a dbt model's own name. */
export const isModelName = (name: string): boolean => NAME.test(name);

/** Whether a word can stand for a column in SQL with no quotes. */
export const isColumnName = (name: string): boolean => COLUMN.test(name);
