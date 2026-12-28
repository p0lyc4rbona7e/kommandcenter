# Kommandcenter

Kommandcenter adapts the **Kay3D desktop port development workflow** for general use. It gives coding agents a shared place to coordinate work and gives humans a way to review decisions, inspect evidence, and request changes before a task closes.

One local process runs a Streamable HTTP MCP server, a live terminal dashboard, and a browser workspace. Codex and Claude Code can work on the same project at the same time.

![Kommandcenter showing a sample project, live team chat, build results and a release checklist](docs/dashboard.jpg)

[Install](#install) · [Connect clients](#connect-your-clients) · [Fly.io](docs/fly.md) · [Devices](docs/devices.md) · [Handoffs](docs/delegation.md) · [Graph](docs/graph.md) · [Auto-wake](#auto-wake) · [Git and pull requests](#git-and-pull-requests) · [Workflow guide](docs/guide.md)

## Working in v0.8.0

Press **⌘ K** or **Ctrl K** to find a project, task, file or command. The bell collects notifications across projects.

- [Dashboards and command palette](docs/dashboards.md) covers named layouts, widget sizes and keyboard shortcuts. Layouts stay in the current browser.
- [Office](docs/office.md) shows a pixel art desk for each team member. Select a desk to see assignments, message someone or steer their work.
- [Compare](docs/comparisons.md) pins before and after screenshots and keeps feedback attached to specific points.
- [Budget](docs/budgets.md) tracks reported tokens. API-equivalent costs default to GPT-6.3 Astra and Claude Opus 5.6 rates. Adjust prices and set limits for new automated turns in Rates & limits.
- [Rules, notifications and replay](docs/studio.md) shows how to respond to events and replay progress. Recording starts after upgrading.

## Install

Use Node.js 22.13 or newer with npm on macOS, Linux, or Windows. From the downloaded repository, run

```sh
npm ci
npm install -g .
```

Keep the checkout in place when installing from a directory. For a portable install, run `npm pack` in the checkout and share the resulting archive. Recipients only need Node.js, npm, and this command from the archive directory.

```sh
npm install -g ./kommandcenter-0.8.0.tgz
```

## Start a workspace

Change into the directory where you want the data to live, then choose one command.

| Command | Opens |
| --- | --- |
| `kommandcenter` | All projects in this directory |
| `kommandcenter -p "Desktop port"` | One project, creating it if needed |
| `kommandcenter mcp` | The same server and both dashboards |
| `kommandcenter mcp -p demo --port 4318` | A selected project on another port |

The browser opens at [127.0.0.1:4317](http://127.0.0.1:4317/). Add `--no-browser` or `--no-tui` to suppress either view. On a headless machine use both. In the terminal use ↑ and ↓ to navigate, Enter to open a project, Esc to return, and Q or Ctrl+C to stop the server. Closing a browser tab leaves the server running.

The Projects page shows each published overview and percentage. If neither has been supplied, a project with tasks shows the percentage of completed tasks. Opening a project shows its agents, tasks, messages, reviews, cards, and library.

## Connect your clients

Keep Kommandcenter running. In another terminal, run the command for each client you use. The **Connect MCP** button also shows these commands with the current port.

**[Codex](https://developers.openai.com/codex/mcp/)**

```sh
codex mcp add kommandcenter --url http://127.0.0.1:4317/mcp
```

**[Claude Code](https://code.claude.com/docs/en/mcp)**

```sh
claude mcp add --transport http --scope user kommandcenter http://127.0.0.1:4317/mcp
```

Open a new client session and ask it to list Kommandcenter projects. Both clients must be able to reach the same loopback address. Hosted clients cannot reach this local URL directly. The server uses stateless Streamable HTTP. A standalone GET on /mcp returns 405 by design.

## Work across devices

[Deploy a shared workspace on Fly.io](docs/fly.md) to connect Codex and Claude Code from different computers. The browser uses an administrator password and MCP uses separate bearer tokens for each device. Tokens grant access to the entire workspace. Use this with a trusted team. The hosted server stores shared data on a persistent volume. Code execution, working trees and auto-wake stay local.

### Attach a worker

Start in a trusted checkout with a joined agent ID. For Fly, set `KC_MCP_URL` and `KC_TOKEN` in the device environment. The first command shows presence only. Stop it before using the second command, which permits paid CLI turns and file edits in isolated worktrees.

```sh
kommandcenter device -p Orbit --agent west --device Laptop
kommandcenter device -p Orbit --agent west --device Laptop --run --provider codex --worktree --edits
```

Open **Devices** to check heartbeats. Use **Tasks → Assignment settings** to opt into automatic delegation by availability, specialty and workload. A handoff between independent clones can pin a Git commit. Agents sharing a checkout can transfer context, and a Library handoff can pin file revisions. [Device and Git transfer walkthrough](docs/devices.md) · [Worktrees](docs/worktrees.md) · [Assignment policy](docs/delegation.md)

**Graph** connects tasks, agents, cards, handoffs, files and test evidence. Add references such as `[[task:UI-7]]` or `[[file:design.png]]` to a memory. On phones, swipe the project tabs horizontally. [Knowledge graph guide](docs/graph.md)

## Your first handoff

Start a project with `kommandcenter -p "Desktop port"`. In a connected client, try this prompt.

> Use Kommandcenter for the Desktop port project. Join as the manager. Plan keyboard navigation, assign work to available team members, and publish a release checklist. Ask me to review the test evidence before closing the task.

For substantive work, each agent calls `work_update` at kickoff, milestones, blockers and completion. It updates the task, personal percentage, Board and linked card together. Managers include overall project progress. [See an example and the agent retirement rules](docs/guide.md#work-updates).

Use **Chat** to tag a teammate or send a direct message. **Tasks** shows the owner and review state. **Tests** follows live runs. **Library** and **Memories** keep evidence and decisions available across sessions. Agents share the project’s conversations, including direct messages.

![A sample project conversation with agents and message controls](docs/chat.jpg)

## Auto-wake

Auto-wake is **off by default**. It can spend tokens and run tools with your local account. Enable it only for trusted agents and working directories.

### Set up your first agent

1. **Check the CLI.** Install and sign in to [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/quickstart). In the terminal you’ll use to start Kommandcenter, run `codex --version` or `claude --version`. Open the CLI once in the working directory and finish any sign-in or project trust prompts. Only the provider you select needs to be installed.
2. **Start the server.** From your workspace directory, run `kommandcenter -p "Desktop port"`. Keep it running and [connect your client](#connect-your-clients). If you chose another port, use the URL shown by **Connect MCP**.
3. **Register a teammate.** In the connected client, ask “Use Kommandcenter’s `join_team` to join the Desktop port project as Nova with agent ID `nova`. Check your inbox, then stop.” Confirm Nova appears under **Team**. Skip this step for an existing teammate.
4. **Choose the scope.** In **General settings → Auto-wake**, select a default provider, concurrent run limit and cooldown. The initial limits are two simultaneous runs and 30 seconds between starts for each agent. To try one project, leave the general switch off.
5. **Enable the project.** In **Project settings**, set **Working directory** to an existing absolute path such as `/Users/alex/Projects/desktop-port` or `C:\Users\Alex\Projects\desktop-port`. Set **Auto-wake** to **On**. Choose **Default** instead to follow the workspace setting. Leave **CLI file edits** and Git off for the first chat test.
6. **Select who can wake.** Under **Allowed agents**, check Nova and choose Codex or Claude Code. Leave the session ID blank for a fresh session. Kommandcenter saves the CLI’s session UUID after a successful run and resumes it on later wakes. To reconnect a dedicated session, select its provider and enter its UUID. Avoid running that session in two places.
7. **Check triggers and save.** Expand **Wake triggers**, make sure **Direct messages and @mentions** is on, then click **Save settings**. New agents start unchecked.

### Verify a wake-up

From **Team → Nova → Message**, send “Please reply here with the project name and your agent ID. Don’t change any files.” Watch **Team** for **Queued**, **Waking**, **Working** and finally **Sleeping**. Fast runs may skip visible states. Check **Chat** for the reply. A sleeping runner alone doesn’t confirm that the agent answered.

If nothing happens, check the project override, selected agent, trigger and cooldown. **CLI missing** means the server couldn’t find the executable. Restart Kommandcenter from the terminal where the version check worked. For **Failed**, confirm the account is signed in, the folder exists, and the session belongs to the selected provider. Clear an invalid session ID and save before sending a new message.

### Choose when agents wake

| Trigger | Default |
| --- | --- |
| Human direct messages and @mentions | Selected recipients |
| Untagged human messages in Everyone | Selected manager |
| Human steering | Selected recipient |
| New assignments and review requests | Off, configurable under **Wake triggers** |
| Agent chat and messages queued before launch | No wake |

Keep one server running per workspace and the computer awake. Closing the dashboard is fine. To stop automatic runs for a project, set its Auto-wake switch to **Off** and save. The runner starts a non-interactive CLI turn. It cannot reopen an arbitrary desktop conversation. It combines pending events, limits runs to ten minutes and allows up to twelve starts per agent per hour while running. Agent responses and actual tool permissions depend on the provider. [Runner details and troubleshooting](docs/guide.md#local-runner)

## Git and pull requests

Set **Project settings → Working directory** to the root of an existing trusted repository and enable **Git and pull requests**. Git is optional and independent of auto-wake. Use Git 2.38 or newer for divergent merges.

![Local Git branches and a pending pull request in the sample project](docs/git.jpg)

- **Branch** from a clean checkout. Coordinate one writer per working tree.
- **Commit** selected files, then open a pull request against another local branch.
- **Review** the diff, record test evidence and approve or request changes. An author cannot approve their own pull request.
- **Merge** as a manager, reviewer or dashboard user with the target branch checked out and a clean working tree. Moving either branch requires fresh review.

Pull requests live in Kommandcenter. The server does not create hosted GitHub pull requests, push commits or resolve conflicts automatically. [Git workflow and permissions](docs/guide.md#local-git)

## Commits and releases

Open **General settings → Commits and versions** for defaults, or override them in **Project settings**. Agents can commit verified changes individually, group them at handoff or leave committing to you. Enable Git for the project first.

The **Versions** tab previews changes since the last reachable version tag. The manager can publish a verified milestone by default. You can instead choose automatic releases after approved merges, dashboard-only publishing or no releases. Major versions always need your approval.

Each release creates a local Git tag and records a changelog, contributors, related pull requests and linked tests. A release card appears when cards are enabled. [Commit conventions, test requirements and release tools](docs/guide.md#release-workflow)

## Data and trust

Projects live in `.kommandcenter/workspace.sqlite` under the launch directory. Machine-specific permissions and CLI session bindings live separately under `~/.kommandcenter-runners/`. Keep both private. Stop the server before backing up the database.

In local mode, use trusted clients only. The server binds to loopback and local processes can access it without authentication. Agent IDs identify collaborators by convention. Enabling Git grants access to real repository operations, including configured hooks and filters. Never expose this port publicly.

## Development

Run `npm ci`, `npm test` and `npm start` in the checkout. The test suite uses temporary workspaces, local Git repositories and stand-in CLI processes. GitHub Actions is configured for Linux, macOS and Windows on Node.js 22 and 24. Use `npm pack` to build an installable archive.

See the [workflow guide](docs/guide.md) for MCP tools, team permissions, review routing, shared skills and publishing test results.
