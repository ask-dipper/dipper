// `pnpm setup:native` gets the optional library that reads large files faster, prebuilt or, where
// Rust is installed, built here. --build only builds. --prebuilt only downloads.
import { parseArgs } from "node:util";
import { setupNative } from "@dipper/core/native";

const { values } = parseArgs({
  options: { build: { type: "boolean" }, prebuilt: { type: "boolean" } },
});
if (values.build === true && values.prebuilt === true) {
  throw new Error("Use --build or --prebuilt, not both.");
}
await setupNative(
  values.build === true ? "build" : values.prebuilt === true ? "prebuilt" : undefined,
  (line) => {
    console.log(line);
  },
);
// A connection that setup gave up on would keep this running, and pnpm client:restart waiting.
process.exit();
