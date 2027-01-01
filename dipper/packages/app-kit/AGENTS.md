# packages/app-kit

Browser code that runs inside the sandboxed frame of a custom app or component
([concept/custom-code.md](../../concept/custom-code.md)). The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too.

## Where things are

- `src/sdk.ts` is `@dipper/sdk`, what custom code imports from Dipper: the types of its props, `setInput`, `offerDownload`, `holdReady` and `dipper`.
- `src/kit.tsx` is `@dipper/kit`, and `src/kit/` its parts: tooltip, legend, change, empty state,
  slider, readable text colors, and line and bar charts.
- `src/types.ts` holds the props the code receives and the message the page sends the frame.
- `src/frame.ts` is the frame's side of the messages. The page's side is
  `packages/ui/src/client/custom-code/frame-messages.ts`. Change both together.
- `src/dipper.ts` is what the code asks Dipper for: data, records, preferences, functions and
  actions. `packages/ui/src/client/custom-code/bridge.ts` answers it.
- `src/mount.tsx` draws a component and says when it has drawn, and `src/mount-app.tsx` draws an app.
  `src/start.tsx` is what they share. `src/plain-errors.ts` puts its errors
  in plain words, and `src/loop-guard.ts` is what the compiler adds to loops.
- `packages/server/src/custom-packages.ts` hands these files to the compiler, and
  `custom-types.ts` checks code against them. No other package imports them.

Everything here ships inside the bundles of custom code, next to code Dipper didn't write. Keep it
small, give it no secrets, and import nothing of Dipper's but `@dipper/contracts`.
