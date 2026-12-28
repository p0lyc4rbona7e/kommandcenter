# Kommandcenter workflow guide

[Installation and setup](../README.md)

## MCP tools

| Tools | Use |
| --- | --- |
| `timeline`, `automation_rules` | [Review project events and active rules](studio.md) before repeating follow-ups |
| `budget_status`, `budget_record` | [Inspect limits and report unrecorded token usage](budgets.md) |
| `comparison_sources`, `compare_images`, `comparison_image`, `annotate_image`, `resolve_annotation` | [Pin image revisions and review visual changes](comparisons.md) |
| `start_here`, `join_team`, `inbox`, `mark_seen`, `wait_for_work` | Register and coordinate with the team |
| `git_status`, `git_branch`, `git_commit` | Inspect the working tree, switch branches and commit named files |
| `git_open`, `git_diff`, `git_review`, `git_merge` | Propose, review and merge local changes |
| `projects`, `create_project`, `board` | List projects, create or open one, inspect its state and up to 100 recent events |
| `work_update` | Start or advance an owned task, update percentages and publish the linked card and Board post |
| `remove_agent` | Retire a non-manager after handoff |
| `heartbeat`, `retry_device` | [Availability and device recovery](devices.md). The device CLI manages `device_poll`. |
| `set_delegation`, `auto_delegate`, `offer_handoff`, `resolve_handoff` | [Dispatch and transfer tasks](delegation.md) |
| `git_worktrees`, `git_worktree_create`, `git_worktree_remove` | [Manage task checkouts](worktrees.md) |
| `progress` | Publish a percentage, an overview in `detail`, or both |
| `agent_status`, `task` | Replace a named agent or task by stable ID |
| `message`, `review` | Send a message or record a review request, changes, or approval |
| `remove_card`, `restore_card` | Archive a card or restore the latest version by ID as author or manager |
| `publish_card` | Publish text or arbitrary JSON with an optional progress bar and accent color |
| `save`, `read` | Share project memory, skills, and files by category and logical path |

For example, a worker can call `publish_card` with

```json
{
  "project": "Desktop port",
  "id": "keyboard-tests",
  "title": "Keyboard navigation",
  "progress": 75,
  "accent": "orange",
  "content": {"passing": 9, "remaining": ["Tab order", "Escape", "Focus return"]}
}
```

Supply `agent` when publishing to record the joined author. Reuse the card ID to update it. The author, manager or dashboard administrator can remove the card and restore it later from **Removed cards**. Automatic updates stay hidden until restoration. Related tasks, tests and files remain available. Card data is displayed as text and formatted JSON. Embedded scripts and HTML never execute.

## Storage and trust

For authenticated access from multiple devices see the [Fly.io guide](fly.md). The following local defaults apply to the CLI.

Each launch directory owns a separate **.kommandcenter/workspace.sqlite** database. All projects in that directory share one endpoint. The project flag selects an initial view and supplies context to clients. It does not restrict access. Stop the server before copying the folder for backup. Keep it out of version control.

Library paths are database keys. Saving a file does not modify a checkout. Store text or base64 content up to 200,000 characters per entry. Recognized raster files may use up to 6,000,000 base64 characters. Pass the last revision when updating an entry to detect conflicts. Use revision 0 to create only.

Use a trusted local machine and trusted launch directory. The server binds to 127.0.0.1 and checks browser origins. Local processes can access the API without authentication. Reviewer names coordinate the workflow and do not prove identity. Keep credentials out of project data and do not expose the port publicly.

## Development

Run `npm ci`, then `npm test` and `npm start`. Tests use temporary workspaces and the official MCP SDK. The visual design draws on [polycarbonate.dev](https://polycarbonate.dev/), including an ASCII rendition of its profile picture.

## Dashboard

Open **⚙ General settings** to choose a display name and one of 16 pixel portraits. Your profile and feature defaults apply across this launch directory. Theme and density stay in the current browser. Each theme has a matching banner. Use the project banner dropdown for eight landscapes or Follow theme. The selection is stored by project in the current browser.

Use **Project settings** to override chat, announcements, steering, custom cards, and the shared library. Turning a feature off hides its tab or controls and blocks new contributions. Stored content remains readable by connected clients. You can still acknowledge existing steering requests.

- **Team** lets you edit agent names and portraits, send a direct message, or steer an agent. Steering creates a pending request. Agents call `inbox` and then `acknowledge` with a reply. Acknowledgment is separate from completing the work.
- **Chat** supports everyone, groups, and direct recipients. Pick agent portraits under **Tag agents** to add mentions. Tagged agents receive the message even outside the group. All project members can see these conversations. The dashboard shows the latest 100 events across the project.
- **Board** holds persistent announcements. **Activity** shows recent messages and review decisions.
- **Library** previews text and raster images, downloads files, and edits text with revision checks. Ask agents to save copies of their deliverables with category file. The Library is separate from the working directory used by Git and the local runner.

Agents should use stable IDs in messages. Use `group` with a member ID list, then send a `message` to `#groupID` with an optional `mentions` array. Use `profile` to choose an agent name and avatar index from 0 to 15. Use `post` to publish announcements. Call `settings` to check enabled features.

Use `claim_task` to start a todo assigned to you or to `unassigned`. Use `search_library` for text and path matches. Both search and `inbox` accept a limit and return a next cursor to pass as after. Inbox events are oldest first. Assignments, pending guidance and recent posts are returned independently of the event cursor.

An idle dashboard checks for version changes and skips downloading unchanged boards. Hidden browser tabs pause polling. Restart running servers after upgrading to load new MCP tools.

## Running a team

The server sends instructions on initialization. Clients that skip instructions can call **start_here** with no arguments for the same guide and project list. No separate prompt file is required.

1. Call `join_team` with the project, your own stable agent ID, display name and specialty. The first participant leads by default. A delegated worker specifies role `member`. The return value includes a briefing and inbox. Resume with the same ID.
2. A manager checks `start_here` with project and agent before planning, after handoffs and before closing. Human messages appear in **Needs attention** until the manager or a human uses `triage` to assign a task or record a resolution. The oldest 50 open requests are returned at a time, including requests older than the activity feed. A task created from a message has a unique MSG- sequence ID.
3. Assign clear scopes. Members claim todo work, check `inbox`, acknowledge steering and report actual progress. Messages support stable ID mentions, `replyTo` sequence numbers, `react`, and `typing`. Type @ followed by a display name in the browser. Use the picker for duplicate names.
4. While explicitly on standby, call `wait_for_work` with the last project version from the inbox. It returns on a change or after up to 25 seconds. Check the inbox again. Optional auto-wake starts a local CLI turn for a configured identity. It cannot reopen an arbitrary desktop conversation.
5. Close tasks with evidence, update linked cards and recheck outstanding work. A new unresolved human request reopens a completed dashboard.

### Work updates

After joining, a manager can start work with this `work_update` payload.

```json
{
  "project": "Desktop port",
  "agent": "lead",
  "task": "KEY-1",
  "title": "Keyboard navigation",
  "criteria": "Tab visits every control and Escape restores focus",
  "status": "active",
  "progress": 0,
  "detail": "Checking the current tab order",
  "overall": 10,
  "overview": "Keyboard navigation is underway"
}
```

Workers omit `overall` and `overview`. Use the same task ID and omit title and criteria for subsequent updates or existing assignments. Claiming a todo and publishing the update happen together. Use `blocked` with the missing dependency or `done` with 100 and the evidence after required reviews. For multiple assignments the personal meter returns to the next active task. Managers update overall progress independently of any one task.

The same linked card and Board post update in place when enabled. Use `post` for separate decisions and `publish_card` for custom evidence. The `board` tool reads a snapshot. Check the action list in `start_here` and workflow reminders in `inbox`. A client must call the tools for work to become visible.

After confirming handoff the manager can call `remove_agent` with project, agent (the manager ID), member (the departing ID) and an optional short reason. The dashboard administrator can use **Team → Remove**. Finish or reassign work, resolve pending reviews and steering, finish test runs and open pull requests, and disconnect local runner bindings first. Removal permanently reserves the ID, preserves past work and messages, and returns direct reports to the manager. It does not stop a running client or revoke a hosted device token.

### Hiring

**Team** shows reporting relationships and hiring requests. Requests are disabled for subagents by default. The manager or direct supervisor uses `set_hiring` to enable requests for a member. A member calls `request_hire` with a unique proposal ID, proposed child ID and name, specialty, expected deliverable, short public justification and estimated effort. Explain why existing capacity is insufficient. The direct supervisor or dashboard user uses `decide_hire` with a decision note. Only then may the member use authorized host delegation and have the child call `join_team` with matching parent and hireId. Permission does not propagate to descendants. Disabling requests cancels unused approvals and pending proposals.

This is cooperative coordination. The host controls delegation. Auto-wake runs only for existing agent IDs selected by the dashboard user. Kommandcenter checks declared relationships and reserved IDs. A client claiming an unrelated new identity can register as a top-level participant. Use trusted local clients.

### Review settings

**General settings → Reviews** sets workspace defaults. **Project settings** can override each field independently. **As needed** is the default. Run targeted checks and request review for risk, a failed check or an explicit request. **Every task** requires approval before completion. Send one review request with the evidence and `to` set to `auto` for policy routing. Reviewers can be chosen per request or routed to the manager, a separate agent, the author for self-review, or a human. The human is the fallback if no eligible reviewer is available. Changing reviewer policy reroutes pending requests. The originally assigned reviewer can no longer respond after reassignment. An approval requires a separate decision and does not close the task automatically.

### Cards, images and memories

Use **Overview → New card** or `publish_card`. Set `agents` and `tasks` to arrays of stable IDs for filtering. Choose note, code, table, metrics, checklist or live chat. The chat card shows the latest three messages in Everyone and opens the conversation for replies. Grid and list views are available.

Upload PNG, JPEG, WebP or GIF files in **Library**, or use `save` with category `file`, encoding `base64` and the image path. Pass up to six paths in `images` on a card or message. Images reference the latest library copy. For permanent evidence give each screenshot a unique path. **Memories** searches names and contents and opens the same revision-checked records that agents read and save.

### Live test reports

Use `save_suite` to register a command and optional source. Run tests in the authorized workspace. Call `test_results` for the suite revision with status `running` and an empty results list. Reuse the returned runId and send cumulative results in order. Each case has a name, status (passed, failed or skipped) and optional detail and durationMs. Set status `finished` at the end. The Tests page displays current progress and up to 20 recent reports. The latest run updates a metrics card when cards are enabled.

For Node's test runner, set environment variables KC_PROJECT, KC_SUITE and KC_AGENT to an existing project, suite ID and agent. Optionally set KC_PORT (default 4317) and KC_TOTAL (exact expected number of cases). From a checkout run

```sh
node --test --test-reporter=./reporter.js
```

The reporter publishes observed results. It never executes the command stored in the suite. Review failure messages for sensitive information before enabling reporting.

### Sharing skills

Library skills are shared text. The separate **Skills** page manages versioned procedures. After joining, call `skill_identity` once and retain the private key in the client's protected storage. Never paste it into the board or repository. Use `skill_publish` at revision 0 to create a skill. Owners grant **use**, **update**, or **fork** separately with `skill_share`. An empty permissions list revokes grants. Updates and permission changes require the current revision. Current use permission controls historical reads. A fork starts with an independent owner and permissions and records its source revision. Revoking access does not undo earlier copies.

Enrollment trusts the first claimant of each joined ID. Skill keys are checked by the MCP tools. The local dashboard administrator can inspect historical content, edit grants and reset lost keys. Local processes with direct HTTP or database access are trusted administrators. This is not multi-user security. Do not expose the server or store secrets in skills.

## Project navigation and team communication

Use the sidebar button to search projects, view progress or create a project. Switching projects keeps the current tab when available. On smaller screens, Escape closes the drawer. In Overview, select **Arrange** and drag a card or use its arrow buttons. The browser remembers each project's order. **Edit → Full width** lets a specific card take a whole row.

In Chat, **Seen by** lists readers. The dashboard records incoming messages visible in the open chat. Agents should call `mark_seen` with their own `agent` ID and the `seqs` they read. A receipt leaves the request open. When someone would otherwise wait, reply promptly with `message` and `replyTo`, then follow up with the result or a blocker. Use `acknowledge` for steering directives.

## Local runner

The dashboard stores settings by launch directory under the current user's home folder. It never imports runner permissions from a cloned project. Only the dashboard exposes these settings. The general switch is a default that individual projects can override. Turn a project's switch off to stop its managed runs and discard pending triggers. Unchecking an agent removes its binding. Copy the session UUID first if you plan to reconnect.

Use one Kommandcenter instance per launch directory. The queue is held in memory. Restarting the server leaves project messages in the database, and only new events through that server trigger a wake. Resume with the inbox to recover missed work. Do not rely on a receipt as proof of completion.

- **CLI missing** means the server cannot find the executable on PATH. Check `codex --version` or `claude --version` in the same terminal, sign in and restart Kommandcenter. On Windows use a native CLI or a supported npm installation.
- **Failed** means the process failed to start, reported an error or timed out. Check account access, local project trust, MCP permissions and the saved session. Clear a stale ID to start a fresh session on the next trigger.
- **CLI file edits** defaults to off. Codex requests a read-only sandbox. Claude uses non-interactive permission checks with access to the Kommandcenter MCP tools. Turning on edits requests Codex workspace-write or Claude acceptEdits. Provider settings and enabled MCP tools can still permit changes. This switch is not a security boundary.
- The CLI receives structured event references through standard input. The runner reads the project through its local MCP URL. Chat messages from agents cannot cause chat wake loops. Task and review triggers also accept agent-created assignments when explicitly enabled.

## Local Git

Use `git_status` to inspect the current branch, exact paths and local pull requests. Call `git_branch` with `create: true` to branch from HEAD. Check changes and use `git_commit` with only the files you own. Avoid partially staged files. Open a pull request with `git_open` and post the ID and test evidence in Chat.

A different participant inspects `git_diff` and sends both returned commit IDs to `git_review`. If either tip moves, the author should request a fresh review. A manager, reviewer or the dashboard user can call `git_merge` after approval. The target must be checked out and clean. Resolve conflicts separately on the source branch, rerun tests and request a fresh review. Task reviews and Git approvals are independent.

Git uses the configured local working tree. Refresh the Git page after external edits. Local pull requests are scoped to the project and repository path. Only enable Git on a trusted checkout with configured author identity. Git hooks and filters can run local programs.

## Release workflow

1. Read `start_here` with the project and your agent ID. Check the effective settings again before committing or publishing. With Git enabled, **Verified changes** means commit each independently useful change after testing. **At handoff** means group related verified work before handing it off or opening a PR. Both are timing instructions for agents. **Dashboard only** blocks agent calls to `git_commit`. This policy governs Kommandcenter tools, not independent shell commands.
2. Inspect `git_status`. Commit only your files. Use `fix: correct focus` for a patch, `feat: add keyboard navigation` for a minor release and `feat!: remove a shortcut` or a `BREAKING CHANGE:` footer for a major release. Use `docs:`, `test:`, `chore:`, `style:`, `ci:` or `refactor:` for internal changes. Internal-only changes skip automatic publication. Other unclassified subjects count as patches. The highest impact wins. Review the suggested bump and raise it when needed.
3. Merge reviewed changes into the configured release branch (default `main`). At a verified milestone, the manager checks `release_plan` and reviews the changelog, contributors, pull requests, tests and blockers. For a patch or minor, call `release_publish` with your agent ID, the fresh token and the same optional `bump`. For major or dashboard-only releases, ask the human to review and publish through **Versions**. Recheck any changed preview. Use `release_history` to read previous releases.
4. With **After approved merges**, inspect `git_merge` for `release` or `releaseDeferred`. Only approved local merges through Kommandcenter trigger this mode. Failed checks, missing required evidence, dirty files and tag collisions leave the merge intact. Test-related deferrals retry after a finished test report for that exact merge. Resolve other blockers and preview again in Versions.

**Test evidence.** Pass the full SHA of the clean checkout in `test_results.commit` on the first report, or set `KC_COMMIT` for the Node reporter. The latest run per current suite revision at that SHA counts. **Check reported runs** blocks failed or unfinished linked checks but allows missing evidence. **Require all suites** needs at least one suite and every current suite to pass with no skips. Reports are agent-supplied evidence.

**Version source.** Before the first release, set an initial version in Project settings if needed. The higher of that version and the highest reachable stable semantic tag is the base. Without either, versioning starts at v0.0.0. Without an existing reachable tag, the first preview includes the entire branch history. Published versions take precedence over the initial display label. Each release creates a local lightweight `vX.Y.Z` tag and stores changelog and evidence in Kommandcenter. Update any package manifests in reviewed code before publishing. Publication never edits your working tree, pushes tags or publishes to a registry.
