/** A Lucide icon's name, such as shopping-cart. */
export const ICON_NAME = "^[a-z0-9]+(-[a-z0-9]+)*$";

const ICON = new RegExp(ICON_NAME);

/** Whether a word can be a Lucide icon's name. */
export const isIconName = (name: string): boolean => ICON.test(name);
