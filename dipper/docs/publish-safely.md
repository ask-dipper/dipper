# Publish Dipper safely

Dipper is public. Keep real client names and credentials out of commits, paths, branches, tags,
issues, and releases. Use made-up examples in this repo and keep client work in private systems.

## Set up a publisher's clone

Run `pnpm install` in `dipper/` to activate the project's Git hooks. Install Gitleaks if it is not already on
your machine. Open a private file named `blocked-names` inside the directory printed by
`git rev-parse --path-format=absolute --git-common-dir`. This is Git's metadata directory, not
the working tree. Use owner-only permissions. Get the list from a repo maintainer through a
private channel, and put one literal term per line in the file. Do not commit the list or copy
it into a command, issue, or workflow log.

A Claude Code cloud session has no such file. Store the list in the cloud environment's
`DIPPER_BLOCKED_NAMES` variable, as one quoted line of comma-separated terms, and
`bash dipper/scripts/install-blocked-names.sh` (which `dipper/scripts/cloud-setup.sh` runs) writes the file
from it. The environment's setup script runs before its variables are set, so run it again in the
session before the first push.

The commit hook scans staged changes for credentials. The push hook scans outgoing commits again
with Gitleaks and checks for case-insensitive substrings from the private list. It checks outgoing
Git objects (including file and directory names, contents, commit metadata and annotated tags)
and destination ref names. It reads UTF-8 and looks for UTF-16 file contents, including ordinary
UTF-16 text without an encoding marker. It does not unpack archives or scan Git LFS payloads.
If the list is missing or empty, the scan cannot finish, or a ref does not point to a commit,
the hook blocks the push. A new branch or tag checks
its full reachable history; an update checks what its previous remote tip did not contain. If
Git does not know the previous tip, fetch from the destination before retrying.

One historical message on public `main` has a reviewed name match. Only when creating a
branch, the hook can recognize that single occurrence using the owner-only `reviewed-message`
file beside `blocked-names`. It contains 32 random bytes. The fingerprint in the hook binds
those bytes to the exact commit ID, commit contents and matched term. The commit must still
be in the fetched `origin/main` history. No other message, header, name, path, file, tag, ref
or credential check is exempt. A missing or different file cannot approve a match.
If the old finding blocks a new clone, fetch `origin/main` and ask a maintainer for the file
privately. Never post it, the name or the location of the finding.

After that scan, a push of the checked-out branch that changes `dipper/`, `.githooks/` or `.github/`
runs `pnpm check-fast`, and stops if it fails. That includes two quick tests, `pnpm check:command-words`:
every command and tool in chat has a plain-words label, and the consent page describes every write
command an outside app can use. A push that changes `connectors/` runs [its checks that need no
container](../../connectors/scripts/check-host.sh) and its link check, and has Dipper read `contract.json`, which
fails for a connector with no logo. A pull request has no CI, so
nothing else runs these checks before a merge.

## Set up GitHub before relying on it

A repo admin should enable **Secret scanning** and repository **Push protection** in GitHub's
**Settings → Advanced Security**. Keep Gitleaks enabled locally and in CI. If the settings allow
it, limit bypass approval to designated reviewers and leave no automation exempt.

Use [GitHub's custom secret-scanning patterns][custom-patterns] as the private server-side list.
An Actions secret is not a push filter: Actions runs after GitHub has accepted the push, and the
GitHub API doesn't return Actions secret values to a local hook. Do not give workflows on public
contributions the private list.

Name the custom pattern generically. To match a literal substring in any case, spell the letters
with classes (for example, `[fF][iI][nN][cC][hH]`). The
[default boundaries][pattern-reference] exclude matches next to letters or digits; use
`\A|[\s\S]` before and `\z|[\s\S]` after, and dry-run the pattern on capitalized and embedded
examples. Publish it and enable **Push protection** on the pattern itself. Keep local lists in sync
with the private policy. If the custom pattern settings are unavailable, the local hook is not a
substitute for server-side enforcement.

GitHub can skip large or complex pushes. Neither layer guarantees that every GitHub surface is
covered. Keep real client names out of non-Git content by policy, and review access to write to
the repository. See [GitHub's push protection limits][limits].

## Set up hosted CI

The `Dipper` and `stack` workflows run on GitHub's standard Ubuntu runner, which is free and has no
minute limit while the repository is public. Neither workflow needs runner or billing credentials.
If the repository becomes private again, these runs count against the organization's GitHub
Actions minutes.

## If something is already public

Removing a mention from the current files does not remove old commits, tags, issues, forks, or
cached copies. A repo admin should review those separately. Revoke or rotate any exposed
credentials before coordinating a [history cleanup][cleanup]. Don't rewrite shared history or
force-push as part of a normal change.

[custom-patterns]: https://docs.github.com/en/code-security/how-tos/secure-your-secrets/customize-leak-detection/define-custom-patterns
[pattern-reference]: https://docs.github.com/en/code-security/reference/secret-security/custom-patterns
[limits]: https://docs.github.com/en/code-security/reference/secret-security/secret-scanning-scope
[cleanup]: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository
