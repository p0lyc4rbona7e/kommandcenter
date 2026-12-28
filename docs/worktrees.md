# Local task worktrees

Use a separate checkout when agents need to edit the same repository concurrently. Each checkout has its own working files, index and branch. Git history and repository configuration are shared. A worktree is not a security sandbox. Only enable Git for trusted repositories.

## Dashboard workflow

1. Enable local Git and choose the project repository root. Make sure it has a commit and the repository's parent directory is writable.
2. Assign an open task to a joined member. In **Git → Task worktrees → New worktree**, select the task and create its checkout.
3. Give the worker the displayed path. Start its editor, tests and shell there. The checkout starts at the current committed HEAD and does not include edits in the original directory.
4. Use **Inspect files** for local changes. Commit the intended files on the task branch and open a local pull request into the integration branch. Review and merge through the normal project flow.
5. Stop the worker and finish the task. Refresh Git, confirm the branch and commit, then choose **Remove checkout**. This operation keeps the branch and its commits.

## MCP calls

| Tool | Arguments beyond project |
| --- | --- |
| `git_worktrees` | None. Lists managed checkouts for this project and checkout root. |
| `git_worktree_create` | Manager agent ID and task ID, supplied as `agent` and `task`. Reuses the existing checkout for the same owner. |
| `git_status` | Supply `agent` and `task` to inspect the linked checkout. |
| `git_commit` | Supply `agent`, `task`, `paths` and `message` to commit explicit files in the linked checkout, subject to commit policy. |
| `git_worktree_remove` | Manager `agent`, completed `task`, and exact `head` from a fresh listing. |

Without a task, status and commit target the main configured directory. Branch switching, pull requests and merges use the configured root. The manager or local dashboard controls creation and removal. The task owner or manager can inspect and commit in a managed checkout. As elsewhere in the local workspace, role checks rely on trusted participant IDs.

## Storage and recovery

Checkout folders and ownership records live in a private sibling directory named `.kc-worktrees-<hash>`. IDs are hashed before use in paths. Branch names begin with `kc/`. Do not move the main repository, edit the records, or rename a managed branch during a task.

Removal checks the current branch, repository identity, reviewed HEAD, staged files, local edits, untracked files and ignored files. Git worktree removal runs without force. Preserve any remaining files before retrying. If a path, branch or lock has changed, inspect `git worktree list --porcelain` and coordinate recovery with the owner. A retained branch can be checked out again through normal Git commands.

## Handoffs between devices

A Git handoff can carry the full source commit ID. The recipient needs a checkout with that exact commit and its files already available locally. Arrange repository synchronization separately with an authorized workflow. Kommandcenter never pushes, fetches or falls back to another commit when a transfer is specified.

On a new task checkout, the device and **New worktree** both use the transferred commit instead of the recipient’s current HEAD. A resumed handoff requires a clean working tree at that exact commit, or a clean descendant on the same managed branch created from that base. A stale checkout, edited file or missing object stops the handoff. Preserve the previous work and inspect the branch before retrying.

Linked checkouts of one repository share a single managed location beside the primary checkout for each project and task. A second owner cannot silently take over an existing task checkout. Coordinate a separate checkout on the receiving device or finish and clean up the original assignment before reusing the location.
