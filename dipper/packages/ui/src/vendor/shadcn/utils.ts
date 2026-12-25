import { clsx, type ClassValue } from "clsx";
import { mergeClasses } from "../../client/theme/merge-classes.ts";

export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs));
}
