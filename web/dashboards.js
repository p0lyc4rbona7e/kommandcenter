// Layouts are browser preferences. Only names, widget identifiers and widths are persisted.
const widgets = {
  progress: ['Project progress', 'Overview'],
  tasks: ['Open work', 'Tasks'],
  team: ['Team', 'Team'],
  tests: ['Recent test runs', 'Tests', 'tests'],
  reviews: ['Pending reviews', 'Tasks'],
  devices: ['Devices', 'Devices'],
  requests: ['Needs attention', 'Tasks', 'chat'],
  posts: ['Announcements', 'Board', 'posts'],
  files: ['Recent entries', 'Library', 'library'],
  cards: ['Cards', 'Overview', 'cards'],
}
const defaults = () => ({
  active: 0,
  layouts: [
    {
      name: 'Focus',
      items: ['progress', 'tasks', 'team', 'tests', 'cards'],
      wide: ['cards'],
    },
  ],
})
const escape = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const button = (action, label, extra = '') =>
  `<button type="button" data-action="${action}" ${extra}>${label}</button>`
const control = (action, label, extra) => button('dash-' + action, label, extra)
const storageKey = (project) => 'kc:dashboards:1:' + project
const editing = new Set()
const enabled = (b, key) =>
  key === 'devices'
    ? !!b.presence
    : !widgets[key][2] || b.settings?.[widgets[key][2]]
const list = (items, render, empty) =>
  items.length ? items.slice(0, 6).map(render).join('') : `<p>${empty}</p>`
const line = (action, label, detail) =>
  button(
    action,
    `<span>${escape(label)}</span><small>${escape(detail)}</small>`,
    'class="dash-line"',
  )
const identity = (b, id) => b.agents.find((a) => a.id === id)?.name ?? id

export function readLayouts(project) {
  try {
    const state = JSON.parse(localStorage.getItem(storageKey(project)))
    if (
      !Array.isArray(state?.layouts) ||
      !state.layouts.length ||
      !Number.isInteger(state.active) ||
      !state.layouts[state.active]
    )
      return defaults()
    const layouts = state.layouts.map(({ name, items, wide }) => {
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 50 ||
        !Array.isArray(items) ||
        !Array.isArray(wide)
      )
        throw Error('Invalid layout')
      const keys = (values) => [
        ...new Set(
          values.filter(
            (id) => typeof id === 'string' && Object.hasOwn(widgets, id),
          ),
        ),
      ]
      return { name, items: keys(items), wide: keys(wide) }
    })
    return { active: state.active, layouts }
  } catch {
    return defaults()
  }
}
function renderWidget(b, key, cardsView) {
  const tasks = b.tasks
  switch (key) {
    case 'progress': {
      const done = tasks.filter((t) => t.status === 'done').length
      const percent =
        b.progress?.progress ??
        (tasks.length ? Math.round((100 * done) / tasks.length) : null)
      return `<div class="dash-score"><strong>${percent == null ? '—' : escape(percent) + '%'}</strong><span>${done} of ${tasks.length} tasks complete</span></div>
      ${percent == null ? '' : `<progress value="${escape(percent)}" max="100" aria-label="Project completion"></progress>`}
      <p>${escape(b.progress?.detail || b.goal || 'Set the project focus and progress.')}</p>${button('progress', 'Update progress')}`
    }
    case 'tasks':
      return (
        list(
          tasks.filter((t) => t.status !== 'done'),
          (t) =>
            line(
              'edit-' + tasks.indexOf(t),
              t.title,
              t.status + ' · ' + identity(b, t.owner),
            ),
          'No open tasks.',
        ) + button('task', '＋ New task')
      )
    case 'team':
      return list(
        b.agents,
        (a, i) =>
          line(
            (b.settings.chat ? 'team-dm-' : 'team-profile-') + i,
            a.name,
            a.status + ' · ' + a.progress + '%',
          ),
        'Waiting for agents to join.',
      )
    case 'reviews':
      return list(
        tasks.filter((t) => t.review === 'request'),
        (t) =>
          line(
            t.reviewer === 'human' ? 'review-' + tasks.indexOf(t) : 'Tasks',
            t.title,
            'Awaiting ' + identity(b, t.reviewer),
          ),
        'No pending reviews.',
      )
    case 'requests':
      return list(
        b.requests ?? [],
        (m) => line('assign-' + m.seq, m.text.slice(0, 140), 'Create task'),
        'No pending requests.',
      )
    case 'devices':
      return list(
        b.presence,
        (p) =>
          line(
            'Devices',
            p.device,
            identity(b, p.agent) + ' · ' + (p.online ? 'online' : 'offline'),
          ),
        'No registered devices.',
      )
    case 'tests':
      return list(
        b.runs ?? [],
        (r, i) =>
          line(
            'tests-run-' + i,
            r.title,
            r.status === 'running'
              ? 'Running · ' + r.completed + '/' + r.total
              : r.passed + ' passed · ' + r.failed + ' failed',
          ),
        'No test reports yet.',
      )
    case 'posts':
      return list(
        b.posts ?? [],
        (p) => line('Board', p.title, identity(b, p.from)),
        'No announcements yet.',
      )
    case 'files':
      return list(
        b.entries,
        (entry, i) =>
          line(
            'lib-open-' + i,
            entry.path,
            entry.category + ' · r' + entry.revision,
          ),
        'No library entries yet.',
      )
    case 'cards':
      return cardsView(b)
  }
}
export function dashboardsView(b, cardsView) {
  const { active, layouts } = readLayouts(b.project)
  const current = layouts[active]
  const edit = editing.has(b.project)
  const visible = current.items.filter((key) => enabled(b, key))
  const picker = layouts
    .map((l, i) =>
      control('switch-' + i, escape(l.name), `aria-pressed="${i === active}"`),
    )
    .join('')
  const hidden = Object.keys(widgets).filter(
    (key) => enabled(b, key) && !visible.includes(key),
  )
  const tiles = visible
    .map((key, i) => {
      const [title, tab] = widgets[key]
      const wide = current.wide.includes(key)
      const controls = edit
        ? `<div class="dash-tools" aria-label="Arrange ${title}">
      ${control('up-' + key, '↑', `aria-label="Move ${title} earlier" ${i === 0 ? 'disabled' : ''}`)}
      ${control('down-' + key, '↓', `aria-label="Move ${title} later" ${i === visible.length - 1 ? 'disabled' : ''}`)}
      ${control('size-' + key, wide ? 'Half width' : 'Full width')}
      ${control('hide-' + key, 'Hide')}</div>`
        : ''
      return `<article class="dash-widget ${wide ? 'dash-wide' : ''}" aria-label="${title}">
      ${key === 'cards' ? '' : `<div class="row"><h3>${title}</h3>${button(tab, '↗', `aria-label="Open ${tab}"`)}</div>`}
      ${controls}${renderWidget(b, key, cardsView)}</article>`
    })
    .join('')
  return `<div class="dash-bar"><div class="dash-tools" role="group" aria-label="Saved dashboards">${picker}${control('new', '＋ New layout')}</div>${control('edit', edit ? 'Done' : 'Customize', 'class="primary"')}</div>
    ${
      edit
        ? `<article class="dash-config">
      <div class="dash-bar"><small>Saved in this browser · ${escape(current.name)}</small>
      <div class="dash-tools">${control('rename', 'Rename')}${control('copy', 'Duplicate')}${layouts.length > 1 ? control('delete', 'Delete') : ''}</div></div>
      ${hidden.length ? `<div class="dash-tools">${hidden.map((key) => control('add-' + key, '＋ ' + widgets[key][0])).join('')}</div>` : ''}</article>`
        : ''
    }
    ${tiles ? `<section class="dash-grid">${tiles}</section>` : '<p>No widgets visible. Choose Customize to add widgets.</p>'}`
}

export function dashboardsAction(action, { board: b, project, modal, redraw }) {
  const state = readLayouts(project)
  const { layouts, active } = state
  const current = layouts[active]
  const [, key, id] = action.split('-')
  const save = () => {
    try {
      localStorage.setItem(storageKey(project), JSON.stringify(state))
    } catch {
      throw Error('Cannot save this layout. Check browser storage permissions.')
    }
    redraw()
  }
  if (key === 'edit') {
    if (editing.has(project)) editing.delete(project)
    else editing.add(project)
    return redraw()
  }
  if (['new', 'copy', 'rename'].includes(key)) {
    const start =
      key === 'rename'
        ? current.name
        : key === 'copy'
          ? current.name.slice(0, 45) + ' copy'
          : ''
    return modal(
      key === 'rename'
        ? 'Rename layout'
        : key === 'copy'
          ? 'Duplicate layout'
          : 'New dashboard layout',
      `<label>Layout name<input name="name" required maxlength="50" value="${escape(start)}" placeholder="e.g. Design review"></label><p>Layouts are saved for this project in this browser.</p>`,
      ({ name }) => {
        name = name.trim()
        if (!name) throw Error('Enter a layout name.')
        if (
          layouts.some(
            (l, i) =>
              (key !== 'rename' || i !== active) &&
              l.name.toLowerCase() === name.toLowerCase(),
          )
        )
          throw Error('Choose a unique layout name.')
        if (key === 'rename') current.name = name
        else {
          const source =
            key === 'copy'
              ? current
              : { items: ['progress', 'tasks'], wide: [] }
          state.active = layouts.push({ ...source, name }) - 1
          editing.add(project)
        }
        save()
      },
      key === 'rename' ? 'Save name' : 'Create layout',
    )
  }
  if (key === 'delete' && layouts.length > 1)
    return modal(
      'Delete layout?',
      `<p>Remove “${escape(current.name)}” from this browser? Project data will be kept.</p>`,
      () => {
        layouts.splice(active, 1)
        state.active = Math.min(active, layouts.length - 1)
        save()
      },
      'Delete layout',
    )
  if (key === 'switch' && Number.isInteger(Number(id)) && layouts[Number(id)])
    state.active = Number(id)
  else if (Object.hasOwn(widgets, id) && enabled(b, id)) {
    const { items, wide } = current
    const i = items.indexOf(id)
    if (key === 'add' && i < 0) items.push(id)
    else if (i < 0) return
    else if (key === 'hide') items.splice(i, 1)
    else if (key === 'size')
      current.wide = wide.includes(id)
        ? wide.filter((w) => w !== id)
        : wide.concat(id)
    else if (key === 'up' || key === 'down') {
      const step = key === 'up' ? -1 : 1
      let j = i + step
      while (items[j] && !enabled(b, items[j])) j += step
      if (!items[j]) return
      ;[items[i], items[j]] = [items[j], items[i]]
    } else return
  } else return
  try {
    save()
  } catch (error) {
    modal('Layout unavailable', `<p>${escape(error.message)}</p>`)
  }
}
