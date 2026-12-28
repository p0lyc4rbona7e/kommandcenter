// Resolve against the latest board at activation. Row indexes can change on every poll.
export function paletteCommands(b, tabs, projects) {
  const items = []
  function command(group, label, action, detail = '', keywords = '') {
    items.push({
      group,
      label,
      action,
      detail,
      search: [group, label, detail, keywords].join(' ').toLowerCase(),
    })
  }
  if (b) {
    for (const tab of tabs) command('Go to', tab, () => tab)
    command('Create', 'New task', () => 'task')
    command('Edit', 'Project progress', () => 'progress')
    if (b.settings?.posts)
      command('Create', 'New Board post', () => 'team-post')
    if (b.settings?.chat)
      command('Create', 'Message everyone', () => 'team-send-all')
    if (b.settings?.library) {
      command('Create', 'New memory', () => 'remember')
      command('Create', 'Upload a file', () => 'lib-upload')
    }
    if (b.settings?.tests)
      command('Create', 'New test suite', () => 'tests-new')
    if (b.settings) command('Settings', 'Project settings', () => 'settings')
  }
  command('Create', 'New project', () => 'new')
  command('Settings', 'General settings', () => 'general')
  command('Settings', 'Connect MCP', () => 'connect', 'Codex · Claude Code')
  if (b) command('Go to', 'All projects', () => ({ project: '' }))
  for (const p of projects) {
    if (p.project === b?.project) continue
    command(
      'Project',
      p.project,
      () => ({ project: p.project }),
      p.progress == null ? '' : p.progress + '%',
    )
  }
  if (!b) return items
  function target(rows, match, prefix, feature) {
    return (current) => {
      if (
        current?.project !== b.project ||
        (feature && !current.settings?.[feature])
      )
        return
      const index = current[rows].findIndex(match)
      if (index >= 0) return prefix + index
    }
  }
  const names = new Map(b.agents.map((a) => [a.id, a.name]))
  for (const t of b.tasks) {
    command(
      'Task',
      t.title,
      target('tasks', (row) => row.id === t.id, 'edit-'),
      t.id + ' · ' + t.status + ' · ' + (names.get(t.owner) ?? t.owner),
      'edit ' + (t.detail ?? '').slice(0, 500),
    )
  }
  for (const a of b.agents) {
    const agent = (op, feature) =>
      target('agents', (row) => row.id === a.id, 'team-' + op + '-', feature)
    command('Agent', a.name, agent('profile'), 'Profile · ' + a.role, a.id)
    if (b.settings?.chat)
      command('Agent', 'Message ' + a.name, agent('dm', 'chat'), a.status, a.id)
    if (b.settings?.steering)
      command(
        'Agent',
        'Steer ' + a.name,
        agent('steer', 'steering'),
        a.status,
        a.id,
      )
  }
  if (b.settings?.library)
    for (const entry of b.entries) {
      command(
        'Library',
        entry.path,
        target(
          'entries',
          (e) => e.category === entry.category && e.path === entry.path,
          'lib-open-',
          'library',
        ),
        entry.category + ' · r' + entry.revision,
      )
    }
  return items
}

export function searchPalette(items, term) {
  const query = term.toLowerCase().trim()
  if (!query) return items.slice(0, 60)
  const parts = query.split(/\s+/)
  const score = (item) => {
    const text = item.label.toLowerCase()
    return text === query
      ? 0
      : text.startsWith(query)
        ? 1
        : text.includes(query)
          ? 2
          : 3
  }
  return items
    .filter((item) => parts.every((token) => item.search.includes(token)))
    .sort((a, b) => score(a) - score(b))
    .slice(0, 60)
}

export function installPalette({ api, getBoard }) {
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.id = 'palette-trigger'
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
  trigger.title = 'Search and commands (' + shortcut + ')'
  trigger.setAttribute('aria-label', trigger.title)
  trigger.setAttribute('aria-keyshortcuts', 'Meta+K Control+K')
  trigger.innerHTML =
    '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 7 7"/></svg><kbd>' +
    shortcut +
    '</kbd>'
  document.querySelector('#general').before(trigger)
  const dialog = document.createElement('dialog')
  dialog.id = 'palette'
  dialog.setAttribute('aria-label', 'Search and commands')
  dialog.innerHTML = `<div class="palette-head"><input type="text" role="combobox" autocomplete="off" spellcheck="false" aria-label="Find commands, projects and work" aria-controls="palette-list" aria-expanded="true" placeholder="Find commands, projects and work…" maxlength="160"><button type="button" aria-label="Close palette">Esc</button></div>
  <div id="palette-list" role="listbox" aria-label="Matches"></div>
  <div class="palette-foot"><span role="status"></span><span>↑ ↓ Move · Enter Open</span></div>`
  document.body.append(dialog)
  const input = dialog.querySelector('input')
  const list = dialog.querySelector('#palette-list')
  const status = dialog.querySelector('[role=status]')
  let commands = [],
    results = [],
    selected = 0,
    request = 0
  function select(index) {
    if (!results.length) return
    list.children[selected]?.setAttribute('aria-selected', 'false')
    selected = (index + results.length) % results.length
    const active = list.children[selected]
    active.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', active.id)
    active.scrollIntoView({ block: 'nearest' })
  }
  function render() {
    results = searchPalette(commands, input.value)
    selected = 0
    input.removeAttribute('aria-activedescendant')
    list.replaceChildren(
      ...results.map((item, index) => {
        const option = document.createElement('button')
        option.id = 'palette-' + index
        option.type = 'button'
        option.tabIndex = -1
        option.setAttribute('role', 'option')
        option.setAttribute('aria-selected', 'false')
        const group = document.createElement('small')
        group.textContent = item.group
        const label = document.createElement('strong')
        label.textContent = item.label
        const detail = document.createElement('span')
        detail.textContent = item.detail
        option.append(group, label, detail)
        option.onclick = () => {
          const destination = item.action(getBoard())
          if (!destination) {
            status.textContent = 'Item changed. Reopen search.'
            return
          }
          dialog.close()
          if (typeof destination === 'object')
            location.hash = encodeURIComponent(destination.project)
          // The existing document click handler routes this same event.
          else option.dataset.action = destination
        }
        return option
      }),
    )
    status.textContent =
      results.length === 60
        ? 'First 60 matches'
        : results.length + ' match' + (results.length === 1 ? '' : 'es')
    if (!results.length) {
      const empty = document.createElement('p')
      empty.textContent =
        'No matches. Try a project, task ID, agent or file path.'
      list.append(empty)
    } else select(0)
  }
  async function open() {
    if (document.querySelector('dialog[open]')) return
    const shade = document.querySelector('#shade')
    if (shade && !shade.hidden) shade.click()
    const token = ++request
    const tabs = [...document.querySelectorAll('main nav button[data-action]')]
      .filter((b) => b.dataset.action === b.textContent.trim())
      .map((b) => b.dataset.action)
    commands = paletteCommands(getBoard(), tabs, [])
    input.value = ''
    dialog.showModal()
    input.focus()
    render()
    try {
      const projects = await api('projects')
      if (token !== request || !dialog.open) return
      const active = results[selected]
      const dynamic = paletteCommands(
        null,
        [],
        projects.filter((p) => p.project !== getBoard()?.project),
      ).filter((i) => i.group === 'Project')
      commands.push(...dynamic)
      render()
      if (active && results.includes(active)) select(results.indexOf(active))
    } catch {
      if (token === request && dialog.open)
        status.textContent = 'Projects unavailable'
    }
  }
  trigger.onclick = open
  input.oninput = render
  dialog.querySelector('button').onclick = () => dialog.close()
  dialog.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      input.focus()
      select(selected + (event.key === 'ArrowDown' ? 1 : -1))
    } else if (event.key === 'Enter' && event.target === input) {
      event.preventDefault()
      if (results.length) list.children[selected].click()
    }
  })
  window.addEventListener('hashchange', () => dialog.close())
  document.addEventListener('keydown', (event) => {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      event.key.toLowerCase() !== 'k' ||
      event.isComposing
    )
      return
    if (!dialog.open && document.querySelector('dialog[open]')) return
    event.preventDefault()
    if (event.repeat) return
    if (dialog.open) dialog.close()
    else open()
  })
}
