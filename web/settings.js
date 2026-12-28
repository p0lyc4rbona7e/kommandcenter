import { wakeFields } from './wake.js'
import { avatar } from './team.js'
export const hosted = location.protocol === 'https:'

export function connectionGuide({ origin, protocol }) {
  const url = origin + '/mcp'
  const codex = 'codex mcp add kommandcenter --url ' + url
  const endpoint = ['Streamable HTTP', url]
  if (protocol !== 'https:')
    return {
      intro:
        'Keep this server running. Run the command for your client once in a separate terminal.',
      snippets: [
        endpoint,
        ['Codex', codex],
        [
          'Claude Code',
          'claude mcp add --transport http --scope user kommandcenter ' + url,
        ],
      ],
    }
  const config = {
    mcpServers: {
      kommandcenter: {
        type: 'http',
        url,
        headers: { Authorization: 'Bearer ${KC_TOKEN}' },
      },
    },
  }
  return {
    intro:
      'Set KC_TOKEN in the environment that launches your client. Use one device token from KC_MCP_TOKENS. Keep the token and dashboard password out of code and chat.',
    snippets: [
      endpoint,
      [
        'Codex',
        codex + ' --bearer-token-env-var KC_TOKEN',
        'Run once in your terminal.',
      ],
      [
        'Claude Code · .mcp.json',
        JSON.stringify(config, null, 2),
        'Add this to .mcp.json at the project root. If the file exists, merge just the kommandcenter entry into mcpServers. Leave the variable reference intact.',
      ],
    ],
    finish:
      'Start a new session and ask the agent to call start_here. Hosted projects rely on connected clients to run tasks.',
  }
}

const labels = {
  chat: 'Team chat and groups',
  posts: 'Message board',
  steering: 'Agent steering',
  cards: 'Custom cards',
  library: 'Shared library and memories',
  tests: 'Test suites',
  skills: 'Agent skills',
}
const themes = ['Ember', 'Lagoon', 'Orchid', 'Glacier', 'Parchment']
const root = document.documentElement
root.dataset.theme = localStorage.getItem('theme') || 'Ember'
root.classList.toggle('compact', localStorage.getItem('compact') === 'true')
export async function settingsDialog(
  { api, modal, project, refresh, board },
  general,
) {
  const scope = general ? {} : { project }
  const config = await api('settings', scope)
  const runner = hosted
    ? null
    : await api('runner-settings', scope).catch(() => null)
  const wake = wakeFields(runner, board, general)
  const human = config.human
  const profile = general
    ? `<label>Display name<input required name="name" maxlength="100"></label>
 <fieldset class="team-portraits"><legend>Your portrait</legend>${Array.from({ length: 16 }, (_, i) => `<label><input type="radio" name="avatar" value="${i}" aria-label="Portrait ${i + 1}" ${human.avatar === i ? 'checked' : ''}>${avatar({ avatar: i })}</label>`).join('')}</fieldset>
 <div class="row"><label>Browser theme<select name="theme">${themes.map((t) => `<option ${root.dataset.theme === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
 <label>Density<select name="density"><option>Comfortable</option><option ${root.classList.contains('compact') ? 'selected' : ''}>Compact</option></select></label></div>
 <h3>Workspace defaults</h3>`
    : ''
  const reviewField = (key, label, choices) => {
    const selected = (general ? config.defaults : config.overrides)[key]
    return `<label class="setting">${label}<select name="${key}">${general ? '' : `<option value="">Default · ${choices[config.defaults[key]]}</option>`}${Object.entries(
      choices,
    )
      .map(
        ([k, v]) =>
          `<option value="${k}" ${selected === k ? 'selected' : ''}>${v}</option>`,
      )
      .join('')}</select></label>`
  }
  const safe = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
  const releases = hosted
    ? ''
    : '<h3>Commits and versions</h3>' +
      reviewField('commitMode', 'Agent commits', {
        verified: 'Verified changes',
        handoff: 'At handoff',
        human: 'Dashboard only',
      }) +
      reviewField('releaseMode', 'Publish releases', {
        milestone: 'Manager at milestones',
        merge: 'After approved merges',
        human: 'Dashboard only',
        off: 'Off',
      }) +
      reviewField('releaseChecks', 'Release checks', {
        reported: 'Check reported runs',
        required: 'Require all suites',
      }) +
      `<label>Release branch<input name="releaseBranch" maxlength="100" ${general ? 'required' : ''} placeholder="Default · ${safe(config.defaults.releaseBranch)}" value="${safe((general ? config.defaults : config.overrides).releaseBranch)}"></label>
  <p>Agents group related work into verified commits. Automatic releases create local tags for fixes and features after an approved merge. Major versions always need your approval in Versions. Require all suites to block untested releases.</p>`
  const review =
    '<h3>Reviews</h3>' +
    reviewField('reviewFrequency', 'When', {
      selective: 'As needed',
      always: 'Every task',
    }) +
    reviewField('reviewMode', 'Reviewer', {
      optional: 'Choose per request',
      manager: 'Manager',
      peer: 'Separate agent',
      self: 'Self-review',
      human: 'Human',
    }) +
    '<p>As needed keeps routine work moving. Reviewer changes reroute pending requests. If no eligible reviewer is available, the request goes to you.</p>'
  const fields = Object.entries(labels)
    .map(([k, label]) => {
      const value = (general ? config.defaults : config.overrides)[k]
      return `<label class="setting">${label}<select name="${k}">${general ? '' : `<option value="">Default · ${config.defaults[k] ? 'On' : 'Off'}</option>`}<option value="true" ${value === true ? 'selected' : ''}>On</option><option value="false" ${value === false ? 'selected' : ''}>Off</option></select></label>`
    })
    .join('')
  modal(
    general ? 'General settings' : 'Project settings',
    profile +
      wake.html +
      releases +
      review +
      '<h3>Features</h3>' +
      '<p>Disabled features are hidden and stop accepting new work. Existing data stays available to agents. ' +
      (general
        ? 'Projects inherit these defaults unless overridden.'
        : 'Choose Default to inherit workspace settings.') +
      '</p>' +
      fields,
    async (data) => {
      if (runner)
        await api('runner-configure', { ...scope, values: wake.read(data) })
      const values = {}
      // configure replaces the entire settings object. Retain hidden Git preferences.
      if (hosted) {
        const previous = general ? config.defaults : config.overrides
        for (const key of [
          'commitMode',
          'releaseMode',
          'releaseChecks',
          'releaseBranch',
        ]) {
          if (previous[key] !== undefined) values[key] = previous[key]
        }
      }
      for (const k in labels) if (data[k]) values[k] = data[k] === 'true'
      for (const k of [
        'reviewMode',
        'reviewFrequency',
        'commitMode',
        'releaseMode',
        'releaseChecks',
        'releaseBranch',
      ])
        if (data[k]) values[k] = data[k]
      if (general) {
        await api('identity', { name: data.name, avatar: Number(data.avatar) })
        localStorage.setItem('theme', data.theme)
        localStorage.setItem('compact', String(data.density === 'Compact'))
        root.dataset.theme = data.theme
        root.classList.toggle('compact', data.density === 'Compact')
      }
      await api('configure', { ...scope, values })
    },
    'Save settings',
  )
  if (general) {
    const previous = root.dataset.theme
    document.querySelector('dialog input[name=name]').value = human.name
    document.querySelector('[name=theme]').onchange = (e) =>
      (root.dataset.theme = e.target.value)
    document
      .querySelector('dialog')
      .addEventListener(
        'close',
        () => (root.dataset.theme = localStorage.getItem('theme') || previous),
        { once: true },
      )
  }
}
