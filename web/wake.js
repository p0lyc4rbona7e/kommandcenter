const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const triggers = {
  mentions: 'Direct messages and @mentions',
  broadcast: 'Everyone → manager',
  steering: 'Steering requests',
  tasks: 'New task assignments',
  reviews: 'Review requests',
}
export function wakeFields(settings, board, general) {
  if (!settings) return { html: '', read: () => null }
  const { defaults, overrides, available } = settings
  const active = general ? defaults : overrides
  const providers = { codex: 'Codex', claude: 'Claude Code' }
  const toggle = { true: 'On', false: 'Off' }
  const list = (choices, value) =>
    Object.entries(choices)
      .map(
        ([id, label]) =>
          `<option value="${id}" ${String(value) === id ? 'selected' : ''}>${label}</option>`,
      )
      .join('')
  const select = (key, label, choices = toggle) =>
    `<label class="setting">${label}<select name="wake-${key}">${general ? '' : '<option value="">Default · ' + choices[defaults[key]] + '</option>'}${list(choices, active[key])}</select></label>`
  const agents = general
    ? []
    : [...board.agents].sort((a, b) => a.name.localeCompare(b.name))
  const local = general
    ? ''
    : `<h3>Project</h3>
  ${board.hasReleases ? '<p>Published version · ' + esc(board.release) + ' · See Versions for the changelog.</p>' : ''}
  <label>Initial version<input name="release" ${board.hasReleases ? 'readonly' : ''} placeholder="v1.0.0" maxlength="40" value="${esc(active.version)}"></label>
  <label>Working directory<input name="cwd" placeholder="${esc(settings.root)}" value="${esc(active.cwd)}"></label>
  <p>Use an absolute path to a trusted local repository. Both Git and auto-wake use this folder.</p>
  <label class="setting">Git and pull requests<select name="local-git">${list(toggle, active.git)}</select></label>
  <p>Enabling Git lets local clients inspect files, switch branches, commit and merge approved changes.</p>`
  const rows = agents
    .map((a, i) => {
      const binding = active.agents.find((item) => item.id === a.id)
      return `<div class="wake-agent">
    <label><input type="checkbox" name="allow-${i}" ${binding ? 'checked' : ''}> ${esc(a.name)} <small>${esc(a.id)}</small></label>
    <select aria-label="Provider for ${esc(a.name)}" name="provider-${i}"><option value="">Project default</option>${list(providers, binding?.provider)}</select>
    <input aria-label="Session ID for ${esc(a.name)}" placeholder="Session UUID · blank starts a new session" name="session-${i}" value="${esc(binding?.session)}" pattern="[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"></div>`
    })
    .join('')
  const html =
    local +
    `<section class="wake-panel"><h3>Auto-wake</h3>
  <p>Runs signed-in local CLIs and can spend tokens. Only agents you select in Project settings can wake. Leave this server running.</p>
  <div class="wake-tools">${Object.entries(providers)
    .map(
      ([id, label]) =>
        `<span>${label} · ${available[id] ? 'Installed' : 'Missing'}</span>`,
    )
    .join('')}</div>
  ${select('enabled', 'Auto-wake')}${select('provider', 'Default provider', providers)}
  ${general ? `<label class="setting">Max concurrent runs<input name="limit" type="number" min="1" max="8" required value="${defaults.limit}"></label>` : ''}
  <label class="setting">Cooldown (seconds)<input name="cooldown" type="number" min="5" max="3600" ${general ? 'required' : ''} value="${active.cooldown ?? ''}" placeholder="${defaults.cooldown}"></label>
  ${general ? '' : `<label class="setting">CLI file edits<select name="local-edits">${list(toggle, !!active.edits)}</select></label><p>Off requests read-only Codex or non-interactive Claude permissions. On allows local edits. Enabled MCP tools can still make changes, including Git operations.</p>`}
  ${general ? '' : `<h3>Allowed agents</h3><p>Choose a specific provider to resume an existing session. Use a separate session for each agent. Leave the ID blank to start fresh and save it after a successful run.</p>${rows || '<p>Register an agent to enable it here.</p>'}`}
  <details><summary>Wake triggers</summary><p>Chat triggers only accept messages from you. Assignments and reviews can also come from agents.</p>${Object.entries(
    triggers,
  )
    .map(([key, label]) => select(key, label))
    .join('')}</details></section>`
  function read(d) {
    const values = {}
    for (const key of ['enabled', ...Object.keys(triggers)])
      if (d['wake-' + key]) values[key] = d['wake-' + key] === 'true'
    if (d['wake-provider']) values.provider = d['wake-provider']
    if (d.cooldown) values.cooldown = Number(d.cooldown)
    if (general) values.limit = Number(d.limit)
    else {
      values.cwd = d.cwd.trim()
      values.edits = d['local-edits'] === 'true'
      values.git = d['local-git'] === 'true'
      values.version = d.release.trim()
      values.agents = agents.flatMap((a, i) =>
        d['allow-' + i]
          ? [
              {
                id: a.id,
                provider: d['provider-' + i] || undefined,
                session: d['session-' + i].trim() || undefined,
              },
            ]
          : [],
      )
    }
    return values
  }
  return { html, read }
}
