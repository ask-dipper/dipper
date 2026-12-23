# Agent instructions

This repository holds two products, each in a folder with its own guide, commands, checks, changelog
and releases. Before you read or change anything in one, read its guide, and run its commands from
its folder:

- `dipper/`: [dipper/AGENTS.md](dipper/AGENTS.md). *(advice)*
- `pipelines/`: [pipelines/AGENTS.md](pipelines/AGENTS.md). Nothing there may read outside it. *(advice)*

These rules hold for both:

- The root holds only what serves both products, or what a tool reads only here. Anything else goes in a product's folder. *(advice)*
- Review changes in a pull request to `main`. A pull request has no CI and shows no checks: never wait for them. Run local checks before merging. *(advice)*
- Never skip the commit hook (`--no-verify`, `-n`) or change `core.hooksPath`. *(check: `.githooks/`)*
- Secret values never pass through an agent. Don't read `.env` files or print secrets. *(advice)*
- Uncommitted work exists only on this laptop, and `main` on GitHub is shared history. Git commands that destroy work (`reset --hard`, `clean -f`, `checkout -- .`, force-push) are off limits; ask the user to run them. *(advice)*
