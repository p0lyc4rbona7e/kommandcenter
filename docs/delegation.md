# Automatic delegation and handoffs

## Assign waiting work

Automatic assignment starts **off** in every project. In **Tasks → Assignment settings** the dashboard administrator can enable it and choose a capacity of 1–8 open tasks per member. Start with one. Enabling assignment immediately processes the queue. With manual assignment, **Assign once** processes just the current queue. Either action may wake a configured runner.

For MCP clients, the project manager calls `set_delegation` with a payload like this. Use `auto_delegate` with only `project` and `agent` to assign once without changing the policy.

```json
{ "project": "Desktop", "agent": "lead", "enabled": true, "capacity": 1 }
```

1. Have each actual worker call `join_team` with role `member` and a descriptive `specialty`, such as “CSS accessibility”. A device runner handles its own presence. Interactive workers call `heartbeat` with `available: true` at least every two minutes while ready and `available: false` on leaving.
2. Create independent tasks with `task`, `owner: "unassigned"`, `status: "todo"` and clear acceptance criteria in `detail`. Include relevant specialty words in the title or criteria. Assign specific owners manually for sensitive tasks or prerequisites.
3. Inspect the returned `assignments` from either manager command or refresh `board`. Confirm that recipients start work via `work_update`. An assignment alone does not prove a process started.

The queue processes unowned todos without prior reviews in database order. It considers only online members with room under the cap. Each open task consumes one slot. Managers, dedicated reviewers, blocked or reviewing agents, observers, runners with active jobs and failed or interrupted runners are excluded. The ranking favors specialty words shared with the title and the first 4,000 characters of the criteria, then lighter workloads, then alphabetical agent ID. A specialty is a preference. An available generalist may receive unmatched work.

New tasks, work updates, availability changes and device polls trigger another pass while enabled. Unmatched tasks stay unassigned if nobody has capacity. Turning assignment off leaves existing ownership intact. An offline agent retains its assignments. Check the previous worker has stopped editing before a handoff.

## Transfer an owned task

The owner or manager calls `offer_handoff` after pausing edits. The dashboard administrator can instead use **Tasks → Offer handoff**. Select a different joined recipient. Choose how the recipient will access the work. Keep secrets out of all fields.

```json
{
  "project": "Desktop",
  "agent": "web",
  "task": "UI-7",
  "to": "laptop",
  "strategy": "shared",
  "summary": "Implemented the keyboard menu. The focus ring needs a mobile pass.",
  "files": ["web/menu.js", "web/menu.css"],
  "checks": "Keyboard tests passed. Mobile checks pending.",
  "risks": "Narrow screens may clip the focus ring.",
  "next": "Check at 360px and attach a screenshot."
}
```

### Choose how to share the work

- **Shared checkout** (`shared`) assumes both workers can already access the same files. It transfers context and ownership only. This is the default for existing callers. When both agents are online on differently named devices, an explicit strategy is required. If their devices changed since an implicit offer, cancel it and offer again with an explicit strategy.
- **Git commit** (`git`) pins a published commit. Add `remote` (an alias like `origin` or a repository label), `branch` and `commit` (the full 40- or 64-character SHA). Never include credentials or Git URLs. Each recipient checks the branch and commit in a trusted local repository before accepting. The CLI example below verifies the local remote-tracking branch. When calling MCP directly, pass the matching full SHA as `verifiedCommit` with the acceptance. This is a recipient attestation. The server checks equality and cannot inspect a remote device’s checkout.
- **Library revisions** (`library`) references up to 50 saved files or memories. Add a `manifest` such as `[{"category":"file","path":"web/menu.js","revision":3},{"category":"memory","path":"focus-rules","revision":1}]`. The dashboard lets you check entries by path and revision. Each entry must exist in this project at that exact revision at both offer and acceptance. If the content changes, cancel and reissue the handoff. The optional `files` field is just a note. It cannot replace a manifest.

### Git handoff from a terminal

Use the same project and server on both devices. Make sure the sender’s working tree is clean and the commit is published with the user’s permission. In that repository, run

```sh
kommandcenter handoff -p Desktop --agent web --task UI-7 --to laptop --summary "Implemented keyboard navigation" --next "Check narrow screens"
```

Fetch the branch separately on the recipient’s machine, inspect the code and use the returned offer ID. Set `--remote NAME` when the local alias differs from `origin`.

```sh
kommandcenter handoff -p Desktop --agent laptop
kommandcenter handoff -p Desktop --agent laptop --accept OFFER_ID
```

The CLI does not push, fetch, switch branches or merge. Use a device runner with `--worktree` for Git transfers. Local auto-wake is suppressed for Git handoffs to avoid launching in the wrong checkout.

### Accept or decline

The recipient reads `inbox.handoffs`, inspects the referenced files and calls `resolve_handoff` with the returned offer ID. Here is an acceptance for the shared checkout example.

```json
{ "project": "Desktop", "agent": "laptop", "id": "OFFER_ID", "decision": "accept" }
```

- Only the recipient accepts or declines. The sender, owner, manager or dashboard administrator can cancel. An optional `note` records why.
- Acceptance changes the same task to an owned todo, preserving its scope and percentage. Use `work_update` with the existing ID to resume. The accepted context remains available through the recipient’s inbox while the task is open. Inspect `task.transfer` for the accepted offer ID, strategy and agreed Git metadata or Library manifest. Use `read` to inspect Library content and verify revisions before using it. Uncommitted changes and working directories must be transferred separately.
- Wait for the source runner to finish before accepting. A live job blocks acceptance. If heartbeat data is stale, confirm the previous process stopped before editing.
- Editing a task invalidates its pending offer. Retiring a participant cancels pending offers. A pending or approved review blocks transfer. Declining or cancelling leaves ownership unchanged.
- **Tasks → Handoffs** shows pending offers and the 20 most recently resolved offers. Stored notes are shared project context. Verify all instructions and evidence independently.
