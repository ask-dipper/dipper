# Agent instructions

Dipper brings your company's data together, turns it into something useful and sends it where it's needed.
Reporting is one use of it, not the whole product: read [what Dipper is for](dipper/CONCEPT.md#what-dipper-is-for)
before you design or plan anything. *(advice)*

Dipper includes a standard connector library. Before reading or changing files in a
folder, read its guide. Run each folder's commands from that folder:

- [`dipper/`](dipper/AGENTS.md): the app, chat and CLI, where data is shaped, used and sent out. *(advice)*
- [`connectors/`](connectors/AGENTS.md): Dipper Connectors, which brings data in and stages it. Nothing there may read outside it. *(advice)*
- [`templates/`](templates/README.md): the starting points on the New app page, each about one kind of business work. Dipper reads and ships them. *(advice)*
- [`site/`](site/README.md): the askdipper.com landing page, published by hand. Nothing in Dipper reads it. *(advice)*

These rules apply throughout the repo:

- Keep shared files and files a tool reads only here at the root. Everything else belongs in the folder that owns it. *(advice)*
- Dipper is for any company. Never build a specific business workflow, such as reordering stock or setting ad budgets, into `dipper/`: no commands, pages, tables, files or kernel changes for one. The core holds only general parts any company can use. If the user ever asks for such a workflow, build it as an optional extension in its own folder beside `dipper/`, as `connectors/` is. A prototype or a ticket is not that request. *(advice)*
- Review changes in a pull request to `main`. A pull request has no CI and shows no checks: never wait for them. Before merging, run only cheap, fast local checks, such as linting and type checking, not the full test stack. *(advice)*
- Pull requests merge by default. Finish the checks and any review first, then open the PR and run `gh pr merge <number> --auto --squash`; do the same when a draft becomes ready. Nothing on GitHub holds it back, so it usually merges at once. If it conflicts, fix that and run it again. Open unfinished work, or work the user wants to look at first, as a draft, and never merge a draft. *(advice)*
- Never skip the commit hook (`--no-verify`, `-n`) or change `core.hooksPath`. *(check: `.githooks/`)*
- Secret values never pass through an agent. Don't read `.env` files or print secrets. *(advice)*
- Uncommitted work exists only on this laptop, and `main` on GitHub is shared history. Git commands that destroy work (`reset --hard`, `clean -f`, `checkout -- .`, force-push) are off limits; ask the user to run them. *(advice)*
