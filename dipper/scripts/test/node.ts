// Subprocess tests exercise the same Node binary that runs Dipper. process.execPath is Bun here.
const node = Bun.which("node");
if (node === null) {
  throw new Error("Dipper tests require Node 24 on PATH.");
}

export const NODE = node;
