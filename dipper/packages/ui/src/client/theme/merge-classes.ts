// Tailwind's merge, which keeps the last of two classes that set the same thing, told the names of
// Dipper's own sizes, corners and shadows (tailwind-theme.css). Without them it takes a size such as
// text-label for a color, and drops it when a color follows. cn is what components call.
import { extendTailwindMerge } from "tailwind-merge";

export const mergeClasses = extendTailwindMerge({
  extend: {
    theme: {
      text: ["display", "headline", "title", "lead", "body", "label", "caption", "badge"],
      radius: ["card", "control", "chip", "mark"],
      shadow: ["card", "pop", "panel"],
    },
  },
});
