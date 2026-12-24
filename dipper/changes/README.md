# Changelog entries

Each change a person would notice adds one file here, in the same pull request. Two pull requests
then never edit the same lines, so an entry can't conflict. A stable release moves every entry to
[CHANGELOG.md](../CHANGELOG.md), breaking ones first, and deletes the files.

Name the file after the change, in lowercase with hyphens, such as `faster-charts.md`. It holds one
bullet, or a few when one pull request makes several changes:

```markdown
- Charts on a long page load as you reach them. Upgrade step: none.
```

- Say what changed for the person, then end with `Upgrade step:` and the step, or `Upgrade step: none.`
- Start a [breaking change](../docs/release-policy.md#versions) with `Breaking:`.
- Write a link from this folder, such as `../docs/new-client.md`. The release corrects its path.
- Indent a wrapped line, and add no headings or other text. To fix an entry that isn't released yet, edit its file.

`pnpm check:changelog` checks the files. The rules are in the
[release policy](../docs/release-policy.md#the-changelog).
