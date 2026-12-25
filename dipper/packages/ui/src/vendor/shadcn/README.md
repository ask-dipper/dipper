# shadcn/ui components

UI primitives copied from [shadcn/ui](https://ui.shadcn.com/) (MIT licensed).

These files follow upstream shadcn/ui structure, with only the minimal adjustments needed for
Dipper's TypeScript, theme tokens, and shadow rules:

- Relative imports include `.ts` / `.tsx` extensions for `nodenext` resolution.
- Colors, type sizes, corners and shadows use Dipper's `--theme-*` tokens (checked by
  `pnpm check:tokens`).
- `popover.tsx` takes the control's 12px corner, `rounded-control`, as DESIGN.md gives popovers
  (checked by `src/popover-corners.test.ts`).
- Popups open without upstream's `animate-in` classes, which need a plugin Dipper doesn't load.
- Parts nothing in Dipper uses are left out. Copy one back from upstream when a screen needs it.
- `utils.ts` provides the shared `cn()` helper built on `clsx` and `tailwind-merge`, which
  `src/client/theme/merge-classes.ts` tells the names of Dipper's sizes, corners and shadows.
