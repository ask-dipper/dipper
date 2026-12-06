// Files that contribute colors and shadows to the web client and its charts.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PACKAGES = fileURLToPath(new URL("../../..", import.meta.url));

export function styleSources(): string[] {
  return ["ui/src", "charts/src"]
    .flatMap((folder) =>
      readdirSync(`${PACKAGES}/${folder}`, { recursive: true, encoding: "utf8" })
        .map((file) => `${folder}/${file.replaceAll("\\", "/")}`)
        .filter((file) => /\.(?:ts|tsx|css)$/.test(file) && !/\.test\.tsx?$/.test(file)),
    )
    .toSorted();
}

export const readStyleSource = (file: string): string =>
  readFileSync(`${PACKAGES}/${file}`, "utf8");
