// Loads non-system Google Fonts and custom fonts that slides name from Dipper's
// same-origin /api/fonts.css endpoint, and reports when the browser has finished loading them.
import { useEffect, useMemo, useState } from "react";
import { customFontsFrom, primaryFontFamily } from "@dipper/core/browser";

/**
 * The family as a CSS font-family value. Any name but a single word is quoted, since CSS drops a
 * bare one with a number in it, such as Source Sans 3. A generic family only works bare.
 */
export function cssFontFamily(spec: string): string {
  const family = primaryFontFamily(spec);
  return /^-?[a-z_][\w-]*$/iu.test(family) ? family : JSON.stringify(family);
}

function fontsHref(families: readonly string[]): string {
  const params = new URLSearchParams();
  for (const family of families) {
    params.append("family", family);
  }
  return `/api/fonts.css?${params.toString()}`;
}

/**
 * Mounts a <link rel="stylesheet"> for any of the fonts a computer doesn't have and returns whether
 * they have finished loading (true immediately when there are none).
 */
export function useSlideFonts(names: readonly string[]): boolean {
  const key = useMemo(() => customFontsFrom(names).join("\0"), [names]);
  const [loadedKey, setLoadedKey] = useState("");

  useEffect(() => {
    if (key === "" || typeof document === "undefined") {
      return undefined;
    }
    let active = true;
    const href = fontsHref(key.split("\0"));
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.dataset["dipperFonts"] = key.split("\0").join(",");
    const finish = (): void => {
      const fontSet: unknown = Reflect.get(document, "fonts");
      const ready =
        typeof fontSet === "object" &&
        fontSet !== null &&
        "ready" in fontSet &&
        fontSet.ready instanceof Promise
          ? fontSet.ready
          : Promise.resolve();
      void ready.finally(() => {
        if (active) {
          setLoadedKey(key);
        }
      });
    };
    link.addEventListener("load", finish);
    link.addEventListener("error", finish);
    document.head.append(link);
    return () => {
      active = false;
      link.removeEventListener("load", finish);
      link.removeEventListener("error", finish);
      link.remove();
    };
  }, [key]);

  return key === "" || loadedKey === key;
}
