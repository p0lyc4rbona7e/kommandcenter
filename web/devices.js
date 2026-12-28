const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
function card(b, p, i) {
  const agent = b.agents.find((a) => a.id === p.agent)
  const task = b.tasks.find((t) => t.id === p.task && t.owner === p.agent)
  const running = p.online && p.state === 'running'
  const retry =
    task &&
    ['todo', 'active'].includes(task.status) &&
    !running &&
    p.mode !== 'interactive'
  const mode = {
    interactive: 'Interactive',
    observe: 'Observer',
    edit: 'Edits allowed',
    read: 'Read only',
  }[p.mode]
  const status = !p.online
    ? 'Offline'
    : running
      ? 'Working'
      : p.state === 'failed'
        ? 'Turn failed'
        : 'Online'
  return `<article class="device ${!p.online ? 'away' : running ? 'busy' : 'here'}">
 <div class="row"><small>${esc(p.provider || 'Session')} · ${mode}</small><strong>● ${status}</strong></div>
 <h3>${esc(p.device)}</h3><p>@${esc(agent?.name || p.agent)} · ${esc(p.agent)}</p>
 ${p.task ? `<div class="device-job"><small>${esc(p.task)} · ${!p.online && p.job ? 'Check interruption' : esc(p.state)}</small><p>${esc(task?.title ?? 'Previous assignment')}</p></div>` : ''}
 ${p.branch ? '<code>' + esc(p.branch) + '</code>' : p.worktree ? '<small>Isolated checkout</small>' : ''}
 <div class="row"><time>Last seen ${new Date(p.lastSeen).toLocaleString()}</time>${retry ? '<button data-action="device-retry-' + i + '">Retry</button>' : ''}</div>
 </article>`
}
export function deviceView(b) {
  const live = b.presence.filter((p) => p.online)
  return `<div class="row"><h2>Devices</h2><small>${live.length} online · ${live.filter((p) => p.state === 'running').length} working</small></div>
 ${b.presence.length ? '<div class="grid">' + b.presence.map((p, i) => card(b, p, i)).join('') + '</div>' : ''}
 <article><div class="row"><h3>Connect a computer</h3><button data-action="device-setup">Setup</button></div>
 <p>Run Codex or Claude Code in a trusted checkout on the computer you choose. Each device needs a separate joined agent. Execution and edits are opt-in.</p>
 <p>Manage automatic assignment in <button data-action="Tasks">Tasks</button>. A disconnected runner may still have unfinished work. Confirm it stopped before retrying.</p></article>`
}
export function deviceAction(action, { project, board: b, modal, api }) {
  if (action === 'device-setup')
    return modal(
      'Connect a device',
      `<p>In your local repository, replace PROJECT and AGENT with the project name and joined agent ID. Use a separate ID per device.</p>
 <small>Project</small><p>${esc(project)}</p>
 <small>Joined agents</small><p>${b.members.map((m) => esc(m.agent)).join(' · ') || 'Call join_team first.'}</p>
 ${location.protocol === 'https:' ? '<p>Set KC_TOKEN privately on the device using its own workspace token.</p>' : ''}
 <pre class="data">kommandcenter device --server ${esc(location.origin)}/mcp -p "PROJECT" --agent "AGENT"</pre>
 <p>This starts an observer. Add <code>--run --provider codex</code> or <code>--run --provider claude</code> for read-only turns on assigned todos. Add <code>--worktree --edits</code> for isolated edits.</p><p>Runs can cost money. Ctrl+C disconnects. Use only with trusted collaborators.</p>`,
    )
  const p = b.presence[Number(action.slice('device-retry-'.length))]
  if (p)
    return modal(
      'Retry assignment',
      `<p>Confirm the previous turn on ${esc(p.device)} has stopped. Retrying ${esc(p.task)} can spend tokens and run tools with the device's configured permissions.</p>`,
      () => api('retry_device', { project, agent: 'human', task: p.task }),
      'Queue retry',
    )
}
