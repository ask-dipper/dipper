# Publish Dipper safely

Dipper is public. Keep real client names and credentials out of commits, paths, branches, tags,
issues, and releases. Use made-up examples in this repo and keep client work in private systems.

## Set up a publisher's clone

Run `pnpm install` to activate the project's Git hooks. Install Gitleaks if it is not already on
your machine. Open a private file named `blocked-names` inside the directory printed by
`git rev-parse --path-format=absolute --git-common-dir`. This is Git's metadata directory, not
the working tree. Use owner-only permissions. Get the list from a repo maintainer through a
private channel, and put one literal term per line in the file. Do not commit the list or copy
it into a command, issue, or workflow log.

A Claude Code cloud session has no such file. Store the list in the cloud environment's
`DIPPER_BLOCKED_NAMES` variable, as one quoted line of comma-separated terms, and
`bash scripts/install-blocked-names.sh` (which `scripts/cloud-setup.sh` runs) writes the file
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

The `check` workflow uses a standard GitHub-hosted Ubuntu picker. It prefers Blacksmith, then Avrea,
then standard GitHub-hosted Ubuntu. A failed billing lookup skips that provider. The picker leaves
100 Blacksmith billing minutes or 50 Avrea cents in reserve because other runs can use credit
between the lookup and the jobs starting. This is not a spending cap. On a private repository,
the GitHub-hosted picker and fallback jobs use the organization's GitHub Actions allowance.

Store `BLACKSMITH_USAGE_TOKEN` and `AVREA_BILLING_TOKEN` in the `runner-billing` GitHub Actions
environment and allow only the `main` branch to use it. Only the picker uses these secrets, and it
never runs on pull requests. The Blacksmith lookup uses the organization's 3,000-minute plan
allowance and billing usage since the first of the UTC month. If the Avrea organization slug
isn't the same as the GitHub owner, set `AVREA_ORG_ID` in the environment's variables. Use a
credential with billing access; a token without that access does not confirm free credit.

If a selected runner cannot start, run `check` manually on `main` and choose another provider.
The manual Docker stack test uses GitHub-hosted Ubuntu and doesn't need billing credentials.

## If something is already public

Removing a mention from the current files does not remove old commits, tags, issues, forks, or
cached copies. A repo admin should review those separately. Revoke or rotate any exposed
credentials before coordinating a [history cleanup][cleanup]. Don't rewrite shared history or
force-push as part of a normal change.

[custom-patterns]: https://docs.github.com/en/code-security/how-tos/secure-your-secrets/customize-leak-detection/define-custom-patterns
[pattern-reference]: https://docs.github.com/en/code-security/reference/secret-security/custom-patterns
[limits]: https://docs.github.com/en/code-security/reference/secret-security/secret-scanning-scope
[cleanup]: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository
