# packages/contracts

The app file and edit operation schemas and the pure helpers they use. The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too.

## Where things are

- `src/index.ts` is the entry point for core. The browser continues to use `@dipper/core/browser`.
- `src/apps/` holds the app file, its component kinds, edit operation schemas, and their
  validation and layout helpers.
- `src/cube/` and `src/dates/` hold the query and calendar vocabulary the app contract uses.
- Client repo reads, permission checks, command execution, and draft persistence live in core.
  Contracts are usable in the browser and depend on no other Dipper packages.
