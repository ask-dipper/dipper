# packages/app-kit

Browser code that runs inside a custom component's sandboxed frame
([concept/custom-components.md](../../concept/custom-components.md)). The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too.

## Where things are

- `src/component-sdk.ts` is `@dipper/component-sdk`, what a component's code imports from Dipper:
  its types, `setInput`, `offerDownload` and `holdReady`.
- `src/kit.tsx` is `@dipper/kit`: tooltip, legend, change, empty state, and line and bar charts.
- `src/types.ts` holds the props the code receives and the message the page sends the frame.
- `src/frame.ts` is the frame's side of the messages. The page's side is
  `packages/ui/src/client/custom-component/`. Change both together.
- `src/mount.tsx` draws the code and says when it has drawn.
- `packages/server/src/custom-packages.ts` hands these files to the compiler, and
  `custom-types.ts` checks code against them. No other package imports them.

Everything here ships inside every component's bundle, next to code Dipper didn't write. Keep it
small, give it no secrets, and import nothing of Dipper's but `@dipper/contracts`.
