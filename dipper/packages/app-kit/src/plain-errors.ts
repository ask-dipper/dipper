// Says in plain words what React's build for production says only as a number.

const MISTAKES: Readonly<Record<string, string>> = {
  31: "The component draws an object. Draw one of its fields instead, or join them as text.",
  130: "The component uses a tag that isn't a component. Check that each import names one its package has.",
  185: "The component sets its state again and again without end. Give the effect that sets it a list of what it depends on.",
  300: "The component calls a hook only some of the time. Call every hook before any return or condition.",
  301: "The component sets its state while it draws, which never ends. Set it in an event or an effect.",
  310: "The component calls a hook only some of the time. Call every hook before any return or condition.",
  482: "The component is an async function, which can't be drawn. Remove async, and read the data from its props.",
};

/** What went wrong, in words the author can act on. */
export function plainError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = /^Minified React error #(\d+)/u.exec(message)?.[1];
  return (code === undefined ? undefined : MISTAKES[code]) ?? message;
}
