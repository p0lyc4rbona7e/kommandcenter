# Devices and distributed work

A device runs an outbound MCP client in a local checkout. The server holds assignments and evidence. It cannot choose the device's directory, provider or permission flags. Use it with trusted collaborators and repositories. Device names are labels, and agent IDs remain cooperative identities. Each Fly token grants access to the whole workspace.

## Connect a computer

1. Install Kommandcenter on each computer and run a single server. Use [Fly.io](fly.md) between computers. For local testing, start `kommandcenter` in another terminal on this computer.
2. On Fly, provide `KC_MCP_URL` (for example `https://YOUR-APP.fly.dev/mcp`) and that device's `KC_TOKEN` through a trusted environment. Alternatively pass the URL with `--server`. The local default is `http://127.0.0.1:4317/mcp`. Tokens are never sent to HTTP loopback. Only use an HTTPS server you trust.
3. In the project, have the manager join first. Use a connected MCP client to call `join_team` for the device's worker. Choose a separate ID per simultaneous worker and describe its specialty. For example, use `{"project":"Orbit","agent":"west","name":"Ember","role":"member","specialty":"CSS accessibility"}`. Finish the interactive session before starting the runner with that ID. Disconnect local auto-wake for that ID.
4. In a trusted checkout, choose **one** command. Use the first to check connectivity without launching a provider.

```sh
kommandcenter device -p Orbit --agent west --device Laptop
kommandcenter device -p Orbit --agent west --device Laptop --run --provider codex
kommandcenter device -p Orbit --agent west --device Laptop --run --provider claude --worktree --edits
```

The first command observes only. The second requests read-only turns in this directory. The third allows edits in a separate [Git worktree](worktrees.md) per task. Both providers support either mode. Use `--worktree` for read-only Git transfers too. Install the selected CLI, complete sign-in and check its permissions locally. Running turns can consume tokens and access files and tools under your account. A worktree separates edits and shares Git history. It is not a security sandbox.

Open **Devices** to see online sessions, running jobs and branches. Use **Tasks → Assignment settings** to [automatically delegate](delegation.md), or assign a todo directly to the worker. Existing assigned todos can launch immediately. Each runner processes one task at a time. Chat alone does not start a device turn. **Ctrl+C** stops the runner. Disconnecting does not remove files, revoke a token or close a task.

## Heartbeats and recovery

- Runners poll about every ten seconds. An expired one-minute lease marks the device offline. Another runner using the same agent ID cannot take an active session. Interactive agents can call `heartbeat` with project, agent, device and `available: true` every two minutes while available. They expire after three minutes or can send `available: false` on exit.
- A delivery is recorded before the CLI starts. A restart does not replay the same task revision. A lost connection can leave an undelivered or interrupted job. Check the worktree, stop the old process and verify the assignment before using **Devices → Retry** or calling `retry_device` as manager. Expiry alone does not prove a computer stopped working.
- A turn ends after ten minutes. A runner stops after reaching twelve starts within one hour. A process exit is distinct from task completion. Look for `work_update`, test evidence and review decisions.
- Each turn uses a temporary loopback MCP endpoint scoped to its project, agent and task. The CLI receives a subset of collaboration tools. The device strips KC and Git environment overrides from the provider process. Existing provider credentials, other integrations and local permissions still apply.

## Move code between two offices

Use **shared** when both participants already have the required context or checkout. Use **Library** for exact revisions of project files and memories. Use **Git** for independent clones. A handoff transfers responsibility only when the recipient accepts it. Never assume another device can see uncommitted changes.

### Sender

Pause work and review the diff. Commit the intended changes, run checks and publish your branch through your authorized Git workflow. Fetch or update the tracking reference. From the clean repository or task worktree, send the offer.

```sh
kommandcenter handoff -p Orbit --agent east --task UI-7 --to west --summary "Keyboard navigation implemented" --next "Check the layout on mobile" --checks "Unit tests passed" --risks "iOS untested"
```

The command compares HEAD to the local remote-tracking branch and sends the branch, full commit ID and notes. It cannot tell whether cached refs are current. It never pushes or fetches. Use `--remote NAME` to choose a configured local remote instead of origin. The source agent retains ownership until acceptance.

### Recipient

List incoming offers, verify who sent the change and confirm that the local remote refers to the agreed repository. Fetch through your trusted Git configuration. Review the change and checks, then substitute the actual offer ID.

```sh
kommandcenter handoff -p Orbit --agent west
git fetch origin
kommandcenter handoff -p Orbit --agent west --accept OFFER_ID
```

Acceptance checks that the exact commit is available locally and reachable from the fetched branch. The local remote name is selected on this computer. No address supplied by the sender is used. A newer tip cannot silently replace the agreed commit. The command leaves the current checkout unchanged.

An attached runner with `--run --worktree` can now start from the agreed commit. On another device, fetch the commit there first. An interactive worker must open a separate checkout at the agreed revision before editing. The local auto-wake path is suppressed for Git handoff notifications. A direct MCP acceptance uses the recipient's `verifiedCommit` attestation. The server cannot inspect a remote computer. A device runner independently checks the local commit before launching the provider. Report the new branch and checks back to the team and review or integrate it through your normal Git workflow.
