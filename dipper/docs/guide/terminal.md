---
title: Use Dipper from your terminal or an agent
for: everyone
commands: [command.list, command.describe, query.run, app.list, app.edit, app.publish, export.dataset, warehouse.export, view.screenshot, source.key.set, ai.key.set, mcp.secret.set, mcp.call]
---

# Use Dipper from your terminal or an agent

Everything you can do in Dipper is a command, and the `dipper` command runs it from
your own computer. An agent there, such as Claude Code, can use it too, to look up
numbers, change a dashboard or load data as you. It works on the same Dipper your
team opens in the browser.

**Who can do this:** Anyone who can [sign in to Dipper](sign-in.md). You need Node
24.11 or newer. You can do what your [role and access](access.md) allow and no more.

## Install it and sign in

These examples use `https://dipper.example`. Put your own Dipper address in its place.

1. Install the command. It goes in `~/.local/bin`:

   ```sh
   curl -fsS https://dipper.example/cli/install.sh | sh
   ```

   If your terminal can’t find `dipper` yet, the installer prints one line that fixes it.
   Copy that line and run it once.

2. Sign in:

   ```sh
   dipper login https://dipper.example
   ```

   Dipper opens a page in your browser. Check that it shows the same code as your
   terminal, then [allow it](sign-in.md#allow-the-dipper-cli). On a computer with no browser, open the address it
   prints on another one.

3. Try it:

   ```sh
   dipper status
   dipper app.list
   dipper query.run '{"measures":["orders.count"]}'
   ```

Run the installer again after your Dipper is updated to get its newest command.

## Find a command

`dipper help` lists what you can do on your Dipper, `dipper help app` lists one group,
and `dipper app.publish --help` shows one command’s input. The list comes from your
Dipper, so it always matches what it can do.

`app.edit` makes many kinds of change. `dipper help app.edit --op component.add` shows one,
and `dipper help app.edit --component line` shows what a line chart can set.

- For a long input, use `--input-file input.json`, or `--input-file -` to pipe it in.
- `--out sales.csv` saves the file a command returns, such as a CSV, a picture or a PDF.
- `--wait` waits for a load or a check to finish, and says how it ended.
- In a script, add `--json`. A command that fails exits with an error.

```sh
dipper export.dataset '{"app":"weekly-sales","dataset":"daily"}' --out daily.csv
```

If you’re a developer or have the [warehouse scope](access.md#let-an-analyst-query-the-warehouse),
you can also save your own query of the warehouse, up to 1,000,000 rows with their text whole.
Add `"pastLimit": true` to either one for a file with more rows, which can take up to an hour:

```sh
dipper warehouse.export '{"sql":"SELECT sku, title FROM lake.marts.dim_products"}' --out products.csv
```

The file holds the values as the warehouse has them, customer details included, so check it
before you share it.

## Let an agent use it

Once you’re signed in, an agent on your computer can run `dipper` as you. Tell it to
start with `dipper help`. Anything it changes is changed as you, and commands it runs
take effect straight away, so keep your agent’s own approval on for `dipper`.

To let it look without changing anything, sign in for reading only:

```sh
dipper login https://dipper.example --read-only
```

If your agent works better with MCP tools, `dipper mcp` connects it with the same
sign-in. In Claude Code:

```sh
claude mcp add dipper -- dipper mcp
```

What Dipper returns goes to the agent’s AI provider, including customer details if
you’re allowed to see them.

For an outside tool set to **Ask first**, check the server, tool, and arguments
before you repeat `dipper mcp.call` with `--confirm`. This allows just that call.
It can’t override **Never allow**.

## Use it in CI

Make a token under **Settings**, then **Tokens**, and keep it in your CI’s secrets.
A token only reads.

```sh
export DIPPER_HOST_URL=https://dipper.example
export DIPPER_TOKEN="$YOUR_CI_SECRET"
dipper query.run '{"measures":["orders.count"]}' --json
```

## Use more than one Dipper

Give each a short name as you sign in, with `--name`. Commands go to the last one you
signed in to.

```sh
dipper login https://dipper.example --name acme
dipper hosts list
dipper hosts use acme
dipper --host acme app.list
```

`dipper logout` ends your sign-in and removes it from your computer. Do this before you
give a computer away. A sign-in you don’t use for seven days ends by itself.

## Give Dipper a key

You can add a key without it showing on the screen. Developers add a source’s key,
admins an AI provider’s, and either adds one for an outside MCP server:

```sh
dipper source.key.set '{"source":"shopify"}'
dipper ai.key.set '{"provider":"openai"}'
dipper mcp.secret.set '{"server":"slack"}'
```

Dipper asks for each part, shows where the key will go, and asks you to confirm. Do
this yourself, not through an agent, and don’t put a key in the command, because your
terminal keeps a history.

## Troubleshooting

- **“dipper: command not found”:** Run the installer again, then run the line it prints. On
  a Mac that line is usually:

  ```sh
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
  ```

- **“Your sign-in has ended”:** Run `dipper login` with your address again.
- **A command you expect isn’t listed:** It needs a role you don’t have, or your
  sign-in only reads. `dipper status` says which kind it is.
