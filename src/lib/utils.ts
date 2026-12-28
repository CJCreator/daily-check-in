import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * tailwind-merge does not know the utilities defined in styles.css. Without this it reads
 * `text-meta` as a text colour and drops it whenever a real colour follows.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": ["text-meta", "text-section", "text-page-title"],
      z: ["layer-header", "layer-tabbar", "layer-overlay", "layer-skip-link"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
