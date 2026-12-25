import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Dipper's own names (client/tailwind-theme.css). Without them a size such as text-label reads as a
// color, and a color after it drops it.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["display", "headline", "title", "lead", "body", "label", "caption", "badge"],
      radius: ["card", "control", "chip", "mark"],
      shadow: ["card", "pop", "panel"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
