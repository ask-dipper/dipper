// How the model's names are written, in one place, so a draft, a change, and a check all take
// exactly the same names. The patterns are strings, as a command's input schema holds them.

/** A cube's, a member's, or a dbt model's own name, such as orders or net_revenue. */
export const MODEL_NAME = "^[a-z][a-z0-9_]*$";

/** A member by its full name: its cube, a dot, and its own name, such as orders.net_revenue. */
export const MEMBER_NAME = "^[a-z][a-z0-9_]*[.][a-z][a-z0-9_]*$";

/** A source a cube reads, such as shopify or shopify.orders. */
export const SOURCE_NAME = "^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)*$";

/** A Lucide icon's name, such as shopping-cart. */
export const ICON_NAME = "^[a-z0-9]+(-[a-z0-9]+)*$";

const NAME = new RegExp(MODEL_NAME);
const ICON = new RegExp(ICON_NAME);

/** Whether a word can be a cube's, a member's, or a dbt model's own name. */
export const isModelName = (name: string): boolean => NAME.test(name);

/** Whether a word can be a Lucide icon's name. */
export const isIconName = (name: string): boolean => ICON.test(name);
