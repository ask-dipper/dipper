// Loads non-system Google Fonts and custom fonts referenced by a SlideTheme from Dipper's
// same-origin /api/fonts.css endpoint, and reports when the browser has finished loading them.
import { useEffect, useMemo, useState } from "react";
import { customFontsFrom, type SlideTheme } from "@dipper/core/browser";

function fontsHref(families: readonly string[]): string {
  const params = new URLSearchParams();
  for (const family of families) {
    params.append("family", family);
  }
  return `/api/fonts.css?${params.toString()}`;
}

/**
 * Mounts a <link rel="stylesheet"> for any custom fonts in `theme` and returns whether they have
 * finished loading (true immediately when only system fonts are used).
 */
export function useSlideFonts(theme: SlideTheme | undefined): boolean {
  const key = useMemo(
    () => customFontsFrom([theme?.titleFont, theme?.bodyFont, theme?.numberFont]).join("\0"),
    [theme?.titleFont, theme?.bodyFont, theme?.numberFont],
  );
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
