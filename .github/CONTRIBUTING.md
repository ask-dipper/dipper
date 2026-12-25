# Contributing to Dipper

> [!NOTE]
> Dipper isn't accepting outside contributions right now, so we close pull requests from
> people outside the team without review. You're welcome to
> [open an issue](https://github.com/ask-dipper/dipper/issues/new/choose) to report a bug or
> suggest a feature. The rest of this guide is for the team.

The [roadmap](https://github.com/orgs/ask-dipper/projects/1/views/1) shows features.
Open a card to discuss the goal and follow its sub-issues. The
[developer table](https://github.com/orgs/ask-dipper/projects/1/views/2) shows open
tasks, their parent issues, assignees, labels and linked pull requests.

## Pick up a task

1. You can start without an issue. To pick up a tracked task, see [unassigned ready issues](https://github.com/ask-dipper/dipper/issues?q=is%3Aissue+is%3Aopen+label%3Aready+-label%3Ablocked+-label%3Aneeds-design+no%3Aassignee).
   Check the parent, dependencies, recent comments and linked PRs. Comment with your plan
   before starting so others know who's working on it.
2. Read [AGENTS.md](../dipper/AGENTS.md), the guide for each folder you touch and the relevant
   [spec](../dipper/CONCEPT.md). For loading and staging, follow [the Dipper Connectors guide](../connectors/CONTRIBUTING.md)
   instead. For the rest, follow the [setup instructions](../dipper/DEVELOPMENT.md#run-it). Use made-up
   examples. Keep client details, data and secrets out of issues, branches, code and PRs.
3. For a behavior change, write a failing test first. Run the
   [applicable checks](../dipper/DEVELOPMENT.md#check-it) and follow the [release policy](../dipper/docs/release-policy.md).
4. Open a PR against `main`. For a tracked task, use `Closes #123`. Keep its parent open
   until the feature ships. Explain how you verified each acceptance criterion and what
   still needs checking.

## Maintain the roadmap

Every feature helps with one job: bringing data in, shaping it or sending it out. Say which step
it improves, and answer the [three questions](../dipper/CONCEPT.md#three-questions-before-you-build).

Use the [issue forms](https://github.com/ask-dipper/dipper/issues/new/choose) for a feature
or a task. Check that the feature has the `epic` label and belongs to the project. Link
each task as a GitHub sub-issue so the project adds it and tracks progress on the parent.
If a task is missing, add it from the developer table. Adding it from the roadmap board
applies that view's `epic` label. For an example, see
[#261](https://github.com/ask-dipper/dipper/issues/261).

Move a feature from **Exploring** to **Planned** when the team agrees to build it, then
to **Building** when work begins. Move it to **Shipped** and link the release when people
can use it. If plans change, remove the card from the board and close the issue as
not planned.

Mark a task `ready` when the scope, design and acceptance checks are clear and someone
can start. Remove `ready` if a decision is open (`needs-design`) or a dependency prevents
work (`blocked`). Link blocking issues in GitHub. Use `help wanted` to invite contributors
and `good first issue` for tasks that need little prior knowledge of Dipper.
