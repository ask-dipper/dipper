// `pnpm storybook`: starts Storybook on the first free port from 6006, so a second one, such as
// another worktree's, starts beside the first. Storybook's own search misses a port that is
// held on 127.0.0.1 only, which is where Storybook itself listens.
import { spawn } from "node:child_process";
import { onFreePort } from "./server/free-port.ts";

const { port } = new URL(await onFreePort("http://127.0.0.1:6006"));
spawn("storybook", ["dev", "--port", port, "--exact-port", "--no-open"], {
  stdio: "inherit",
}).on("exit", (code) => {
  process.exitCode = code ?? 1;
});
