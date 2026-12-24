# Agent instructions

Dipper includes a standard connector library. Before reading or changing files in either
folder, read its guide. Run each folder's commands from that folder:

- [`dipper/`](dipper/AGENTS.md): the app, chat, CLI and reporting. *(advice)*
- [`connectors/`](connectors/AGENTS.md): Dipper Connectors, for loading and staging data. Nothing there may read outside it. *(advice)*

These rules apply throughout the repo:

- Keep shared files and files a tool reads only here at the root. Everything else belongs in the folder that owns it. *(advice)*
- Review changes in a pull request to `main`. A pull request has no CI and shows no checks: never wait for them. Before merging, run only cheap, fast local checks, such as linting and type checking, not the full test stack. *(advice)*
- Never skip the commit hook (`--no-verify`, `-n`) or change `core.hooksPath`. *(check: `.githooks/`)*
- Secret values never pass through an agent. Don't read `.env` files or print secrets. *(advice)*
- Uncommitted work exists only on this laptop, and `main` on GitHub is shared history. Git commands that destroy work (`reset --hard`, `clean -f`, `checkout -- .`, force-push) are off limits; ask the user to run them. *(advice)*
