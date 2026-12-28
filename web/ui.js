import { budgetView, budgetAction } from './budgets.js'
import { officeView, officeAction } from './office.js'
import { compareView, compareAction } from './compare.js'
import { dashboardsView, dashboardsAction } from './dashboards.js'
import { installPalette } from './palette.js'
import { notificationCenter, ruleView, ruleAction, replay } from './studio.js'
import { deviceView, deviceAction } from './devices.js'
import { delegationView, delegationAction } from './delegation.js'
import { versionsView, versionAction } from './versions.js'
import { gitView, gitAction } from './git.js'
import { switcher, reveal } from './sidebar.js'
import { hiringView, hiringAction } from './hiring.js'
import { skillsView, skillsAction } from './skills.js'
import { testsView, testsAction } from './tests.js'
import { cardsView, cardsAction } from './cards.js'
import { graphView, graphFocus, graphAction } from './graph.js'
import { memories } from './memories.js'
import {
  stopReading,
  avatar,
  teamView,
  teamAction,
  selectEveryone,
} from './team.js'
import { libraryView, libraryAction } from './library.js'
import { settingsDialog, hosted, connectionGuide } from './settings.js'
import { landscape, paintBanners } from './forest.js'
const $ = (s) => document.querySelector(s)
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const button = (action, label, classes = '') =>
  `<button class="${classes}" data-action="${action}">${label}</button>`
const row = (a, b) => `<div class="row">${a}${b}</div>`
const small = (s) => `<small>${esc(s)}</small>`
const text = (s) => (s ? `<p>${esc(s)}</p>` : '')
const title = (s) => `<h3>${esc(s)}</h3>`
const grid = (items) => `<div class="grid">${items.join('')}</div>`
const section = (name, items) => `<h2>${name}</h2>` + grid(items)
const empty = (heading, copy, cta = '') =>
  `<div class="empty">${title(heading)}${text(copy)}${cta}</div>`
const meter = (n, label = 'Progress') =>
  n == null
    ? ''
    : `<div>${row(text(label), '<strong>' + n + '%</strong>')}<progress max="100" value="${n}"></progress></div>`
const when = (t) => `<time>${new Date(t).toLocaleString()}</time>`
const dialog = $('dialog')
$('#deployment').textContent = hosted ? 'HOSTED' : 'LOCAL'
let destination
let project,
  tab,
  board,
  last,
  serial = 0
let lastDeviceRead = 0
let version,
  taskFilter = 'all'
const setLandscape = landscape($('canvas'), $('#shuffle'))
async function api(key, args = {}, poll = false, since = version) {
  const r = await fetch('/api/' + key, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(poll && since ? { 'X-Workspace-Version': since } : {}),
    },
    body: JSON.stringify(args),
  })
  if (r.status === 204) return null
  const data = await r.json()
  if (!r.ok || data.error) throw Error(data.error || 'Request failed')
  return poll ? { data, revision: r.headers.get('X-Workspace-Version') } : data
}
const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
const folder =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 6Q3 4 5 4H10L13 7H19Q21 7 21 9V18Q21 20 19 20H5Q3 20 3 18Z"/><path d="M3 10H21"/></svg>'
function projects(data) {
  document.body.classList.remove('chat-open')
  $('#crumb').textContent = hosted
    ? '◈  HOSTED WORKSPACE'
    : '◈  LOCAL WORKSPACE'
  $('h1').textContent = 'Projects'
  $('#summary').textContent =
    data.length +
    ' project' +
    (data.length === 1 ? '' : 's') +
    '  /  ' +
    count(
      data.reduce((n, p) => n + p.agents, 0),
      'agent',
    )
  $('nav').innerHTML =
    '<h2>All projects</h2>' + button('new', '＋ New project', 'primary push')
  $('#view').innerHTML = data.length
    ? grid(
        data.map((p) => {
          const percent =
            p.progress ??
            (!p.overview && p.tasks
              ? Math.round((p.done / p.tasks) * 100)
              : null)
          return `<a class="project ${percent === 100 ? 'green' : ''}" href="#${encodeURIComponent(p.project)}">
    <canvas aria-hidden="true" data-landscape="${esc(p.project)}"></canvas>
    ${row('<div class="project-name">' + folder + title(p.project + (!hosted && p.release ? ' · ' + p.release : '')) + '</div>', small('↗'))}${text(p.overview || p.goal)}
    <div class="metrics">${meter(percent, p.progress == null ? 'Tasks complete' : 'Overall progress')}
    ${row(text(count(p.agents, 'agent') + ' · ' + count(p.tasks, 'task')), '<time title="' + new Date(p.updated).toLocaleString() + '">' + new Date(p.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + '</time>')}</div></a>`
        }),
      )
    : empty(
        'No projects yet',
        'Create a project here or ask a connected agent to start one in this workspace.',
        button('new', 'Create first project', 'primary'),
      )
  paintBanners($('#view'))
}
function display(b, id) {
  if (id === 'human') return b.human?.name ?? 'You'
  if (id === 'all') return 'Everyone'
  if (id === 'unassigned') return 'Unassigned'
  if (id?.startsWith('#'))
    return (
      '#' + (b.groups?.find((g) => g.id === id.slice(1))?.name ?? id.slice(1))
    )
  return '@' + (b.agents.find((a) => a.id === id)?.name ?? id)
}
function ownerPicker(
  b,
  current = 'unassigned',
  key = 'owner',
  label = 'Owner',
) {
  const ids = new Set([
    current,
    'unassigned',
    'human',
    ...b.agents.map((a) => a.id),
  ])
  return `<label>${label}<select name="${key}">${[...ids].map((id) => `<option value="${esc(id)}">${esc(display(b, id))}</option>`).join('')}</select></label>`
}
function render(b) {
  const graphCursor = tab === 'Graph' ? graphFocus() : null
  stopReading()
  $('#crumb').textContent = '← ALL PROJECTS'
  $('h1').textContent = project
  if (!hosted && b.release) {
    const label = document.createElement('span')
    label.className = 'release'
    label.textContent = b.release
    $('h1').append(label)
  }
  $('#summary').textContent = [
    b.progress?.progress != null ? b.progress.progress + '% complete' : null,
    count(b.agents.length, 'agent'),
    count(b.tasks.length, 'task'),
  ]
    .filter(Boolean)
    .join('  /  ')
  const legacy = !b.settings
  b.settings ??= { cards: true, library: true }
  const tabs = [
    'Overview',
    'Dashboard',
    'Office',
    'Tasks',
    !legacy && 'Team',
    b.presence && 'Devices',
    !legacy && 'Graph',
    b.settings.chat && 'Chat',
    b.settings.posts && 'Board',
    b.settings.library && !legacy && 'Memories',
    b.settings.library && 'Library',
    b.settings.tests && 'Tests',
    b.settings.library && b.comparisons && 'Compare',
    b.budget && 'Budget',
    b.automations && 'Rules',
    b.automations && 'Replay',
    b.settings.skills && 'Skills',
    !hosted && b.gitEnabled && 'Git',
    !hosted && !legacy && 'Versions',
    'Activity',
  ].filter(Boolean)
  if (!tabs.includes(tab)) tab = 'Overview'
  document.body.classList.toggle('chat-open', tab === 'Chat')
  const cta = {
    Overview: ['progress', 'Update progress'],
    Tasks: ['task', '＋ Task'],
    Memories: ['remember', '＋ New memory'],
    Tests: ['tests-new', '＋ Test suite'],
    Library: ['lib-new', '＋ Entry'],
  }[tab]
  $('nav').innerHTML =
    tabs.map((t) => button(t, t, t === tab ? 'active' : '')).join('') +
    (!legacy ? button('settings', 'Project settings', 'push') : '') +
    (cta ? button(...cta, 'primary') : '')
  const events = b.events
    .filter((e) => legacy || b.settings.chat || e.kind === 'review')
    .map(
      (e) =>
        `<article>${row(small(display(b, e.from) + ' → ' + display(b, e.to)), when(e.updated))}${e.decision ? title(e.task + ' / ' + e.decision) : ''}<pre>${esc(e.text)}</pre></article>`,
    )
  const tasks = b.tasks.map(
    (
      t,
      i,
    ) => `<article class="task ${t.status}">${row(small(t.id + ' · ' + t.status), text(display(b, t.owner)))}${title(t.title)}${text(t.detail)}${meter(t.progress)}
 ${t.transfer ? row(small(t.transfer.strategy === 'git' ? t.transfer.branch + ' · ' + t.transfer.commit.slice(0, 10) : t.transfer.strategy === 'library' ? 'Library · ' + t.transfer.manifest.length + ' items' : 'Shared checkout'), button('delegate-history', 'Handoffs')) : ''}
 ${t.review ? text({ request: 'In review', approve: 'Approved', changes: 'Changes requested' }[t.review] + (t.reviewer ? ' · ' + display(b, t.reviewer) : '')) : ''}
 ${row(button('edit-' + i, 'Edit task'), t.review === 'request' && t.reviewer !== 'human' ? text('Awaiting ' + display(b, t.reviewer)) : button('review-' + i, t.review === 'request' ? 'Respond to review' : 'Request review'))}</article>`,
  )
  const agents = b.agents.map(
    (a, i) =>
      `<article class="${a.status === 'blocked' ? 'red' : 'green'}">${row(small(a.role), '<strong>● ' + a.status + '</strong>')}${row('<div class="team-author">' + avatar(a) + title(a.name) + '</div>', small(display(b, a.id)))}${a.wake ? small(a.wake.provider + ' · ' + a.wake.state) : ''}${text(a.detail)}${meter(a.progress)}<div class="team-controls">${b.settings.chat ? button('team-dm-' + i, 'Message') : ''}${b.settings.steering ? button('team-steer-' + i, 'Steer') : ''}</div></article>`,
  )
  const filters = ['all', 'todo', 'active', 'review', 'blocked', 'done']
  const filtered = tasks.filter(
    (_, i) => taskFilter === 'all' || b.tasks[i].status === taskFilter,
  )
  const filterBar =
    '<div class="filters">' +
    filters
      .map((k) =>
        button(
          'filter-' + k,
          k +
            ' · ' +
            (k === 'all'
              ? tasks.length
              : b.tasks.filter((t) => t.status === k).length),
          taskFilter === k ? 'selected' : '',
        ),
      )
      .join('') +
    '</div>'
  const pending =
    b.settings.chat && b.requests?.length
      ? section(
          'Needs attention · ' + b.requests.length,
          b.requests.map(
            (e) =>
              `<article>${row(small(display(b, 'human') + ' → ' + display(b, e.to)), when(e.updated))}${text(e.text)}${row(button('dismiss-' + e.seq, 'Mark handled'), button('assign-' + e.seq, 'Create task', 'primary'))}</article>`,
          ),
        )
      : ''
  const overview = [
    pending,
    b.goal || b.progress
      ? `<article>${title('Overall progress')}${text(b.goal)}${text(b.progress?.detail)}${meter(b.progress?.progress)}</article>`
      : '',
    tab === 'Overview' && b.settings.cards ? cardsView(b) : '',
    '<div class="columns"><div class="stack">',
    agents.length
      ? section('Agents', agents)
      : empty(
          'Waiting for agents',
          'Connect Codex or Claude Code and ask it to register on this project.',
          button('connect', 'Connect MCP'),
        ),
    '</div><div class="stack">',
    tasks.length
      ? section('Tasks', tasks.slice(0, 4)) +
        (tasks.length > 4
          ? button('Tasks', 'View all ' + tasks.length + ' tasks')
          : '')
      : empty(
          'No assignments',
          'Give the team a task to get started.',
          button('task', '＋ Add task'),
        ),
    '</div></div>',
    events.length &&
    !b.cards.some((c) => b.settings.cards && c.layout === 'chat')
      ? section('Recent messages & reviews', events.slice(0, 3))
      : '',
  ].join('')
  $('#view').innerHTML =
    '<div class="stack">' +
    {
      Overview: overview,
      Dashboard: tab === 'Dashboard' ? dashboardsView(b, cardsView) : '',
      Office: tab === 'Office' ? officeView(b) : '',
      Budget: tab === 'Budget' ? budgetView(b) : '',
      Compare:
        tab === 'Compare'
          ? compareView(b, { api, modal, refresh, project, board: b })
          : '',
      Rules: tab === 'Rules' ? ruleView(b) : '',
      Replay: '<section id="replay" class="stack"></section>',
      Devices: tab === 'Devices' ? deviceView(b) : '',
      Tasks:
        (tab === 'Tasks' ? delegationView(b) : '') +
        pending +
        filterBar +
        (filtered.length
          ? grid(filtered)
          : empty('No matching tasks', 'Change the filter or add a task.')),
      Activity:
        events.join('') ||
        empty('No activity', 'Messages and reviews appear here.'),
      Graph: '<section class="stack" id="knowledge"></section>',
      Memories: '<section id="memories" class="stack"></section>',
      Versions: tab === 'Versions' ? versionsView(b, api) : '',
      Git: tab === 'Git' ? gitView(b, { api, refresh }) : '',
      Skills: tab === 'Skills' ? skillsView(b) : '',
      Tests: tab === 'Tests' ? testsView(b) : '',
      Library: tab === 'Library' ? libraryView(b) : '',
      ...(['Chat', 'Board', 'Team'].includes(tab)
        ? {
            [tab]:
              teamView(tab, b, { api, refresh }) +
              (tab === 'Team' && b.hires ? hiringView(b) : ''),
          }
        : {}),
    }[tab] +
    '</div>'
  if (tab === 'Replay') replay(b, api)
  if (tab === 'Graph') graphView(b, api, graphCursor)
  if (tab === 'Memories') memories({ board: b, project, api })
}
async function refresh() {
  const request = ++serial
  try {
    const renew = tab === 'Devices' && Date.now() - lastDeviceRead >= 15000
    const response = project
      ? await api('board', { project }, true, renew ? null : version)
      : await api('projects', {}, true)
    if (request !== serial) return
    $('#status').textContent = 'Online'
    if (!response) return
    const { data, revision } = response
    version = revision
    const key = revision || JSON.stringify([tab, data])
    if (last === key && !renew) return
    if (tab === 'Devices') lastDeviceRead = Date.now()
    if (project) {
      board = data
      render(data)
    } else projects(data)
    if (last === null) reveal()
    last = key
  } catch (e) {
    $('#status').textContent = 'Offline'
    console.error(e)
  }
}
const sidebar = switcher(api)
function route() {
  stopReading()
  const previous = project
  dialog.close()
  try {
    project = decodeURIComponent(location.hash.slice(1))
  } catch {
    project = ''
  }
  setLandscape(project)
  taskFilter = 'all'
  board = null
  version = null
  $('nav').innerHTML = ''
  $('#view').innerHTML = ''
  if (!previous || !project) tab = 'Overview'
  if (destination?.p === project) tab = destination.target
  destination = null
  sidebar(project)
  window.scrollTo(0, 0)
  last = null
  refresh()
}
function modal(heading, fields, submit, save = 'Save') {
  $('dialog h2').textContent = heading
  $('dialog section').innerHTML =
    fields + (submit ? '<button class="primary">' + save + '</button>' : '')
  $('#error').textContent = ''
  $('form').onsubmit = async (e) => {
    e.preventDefault()
    try {
      const data = Object.fromEntries(new FormData(e.target))
      await submit(data)
      dialog.close()
      refresh()
    } catch (e) {
      $('#error').textContent = e.message
    }
  }
  dialog.showModal()
}
const field = (k, label, value = '', type = 'input', optional = false) =>
  `<label>${label}<${type} name="${k}" ${optional ? '' : 'required'} ${type === 'input' ? 'maxlength="100" value="' + esc(value) + '">' : '>' + esc(value) + '</textarea>'}</label>`
const choice = (k, label, options, v) =>
  `<label>${label}<select name="${k}">${options.map((o) => '<option ' + (o === v ? 'selected' : '') + '>' + o + '</option>').join('')}</select></label>`
function connect() {
  const guide = connectionGuide(location)
  const sections = guide.snippets.map(
    ([label, value, hint]) =>
      '<div class="mcp-snippet">' +
      small(label) +
      text(hint) +
      '<div class="mcp-copy"><code>' +
      esc(value) +
      '</code>' +
      button('copy', 'Copy') +
      '</div></div>',
  )
  modal(
    'Connect MCP',
    '<div class="mcp-guide">' +
      text(guide.intro) +
      sections.join('') +
      text(guide.finish) +
      '</div>',
  )
}
$('#connect').onclick = connect
$('#close').onclick = () => dialog.close()
document.addEventListener('click', async (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action
  if (!action) return
  e.preventDefault()
  if (action === 'enlarge') {
    const { url, path } = e.target.closest('[data-action]').dataset
    return modal(
      path,
      '<img class="zoom" alt="' + esc(path) + '" src="' + esc(url) + '">',
    )
  }
  if (action === 'copy') {
    try {
      await navigator.clipboard.writeText(
        e.target.previousElementSibling.textContent,
      )
      e.target.textContent = 'Copied'
    } catch {
      e.target.textContent = 'Select text'
    }
    return
  }
  if (action === 'open-chat') {
    selectEveryone(project)
    tab = 'Chat'
    render(board)
    reveal()
    window.scrollTo(0, 0)
    return
  }
  if (action === 'connect') return connect()
  const ctx = { api, board, modal, project, refresh }
  if (action === 'settings' || action === 'general') {
    try {
      await settingsDialog(ctx, action === 'general')
    } catch (err) {
      modal(
        'Settings unavailable',
        text(
          hosted
            ? 'Check your connection and reload the dashboard.'
            : 'Restart Kommandcenter to load the upgraded server.',
        ),
      )
    }
    return
  }
  if (action.startsWith('rule-')) return ruleAction(action, ctx)
  if (action.startsWith('dash-'))
    return dashboardsAction(action, { ...ctx, redraw: () => render(board) })
  if (action.startsWith('budget-')) return budgetAction(action, ctx)
  if (action.startsWith('office-')) return officeAction(action, ctx)
  if (action.startsWith('compare-')) return compareAction(action, ctx)
  if (action.startsWith('device-')) return deviceAction(action, ctx)
  if (action.startsWith('delegate-')) return delegationAction(action, ctx)
  if (action.startsWith('version-')) return versionAction(action, ctx)
  if (action.startsWith('git-')) return gitAction(action, ctx)
  if (action.startsWith('hire-')) return hiringAction(action, ctx)
  if (action.startsWith('skills-')) return skillsAction(action, ctx)
  if (action.startsWith('tests-')) return testsAction(action, ctx)
  if (action.startsWith('graph-')) return graphAction(action, ctx)
  if (action.startsWith('cards-')) return cardsAction(action, ctx)
  if (action.startsWith('team-')) return teamAction(action, ctx)
  if (action === 'remember')
    return modal(
      'New memory',
      field('path', 'Name') +
        field('content', 'What should agents remember?', '', 'textarea'),
      (data) =>
        api('save', {
          project,
          category: 'memory',
          encoding: 'text',
          revision: 0,
          ...data,
        }),
      'Save memory',
    )
  if (action.startsWith('lib-')) return libraryAction(action, ctx)
  if (action.startsWith('filter-')) {
    taskFilter = action.slice(7)
    render(board)
    return
  }
  if (
    [
      'Overview',
      'Dashboard',
      'Office',
      'Compare',
      'Budget',
      'Rules',
      'Replay',
      'Tasks',
      'Team',
      'Devices',
      'Chat',
      'Board',
      'Git',
      'Versions',
      'Activity',
      'Graph',
      'Memories',
      'Library',
      'Tests',
      'Skills',
    ].includes(action)
  ) {
    tab = action
    render(board)
    reveal()
    window.scrollTo(0, 0)
    return
  }
  const [key, i] = action.split('-')
  if (key === 'assign' || key === 'dismiss') {
    const msg = board.requests?.find((r) => r.seq === Number(i))
    if (!msg)
      return modal(
        'Already handled',
        text('Check the task list for existing assignments.'),
      )
    const target = board.agents.find(
      (a) => a.id === msg.to || msg.mentions?.includes(a.id),
    )
    const assign = key === 'assign'
    return modal(
      assign ? 'Create task from message' : 'Mark handled',
      text(msg.text) +
        (assign
          ? field(
              'title',
              'Task title',
              msg.text.trim().replace(/\s+/g, ' ').slice(0, 100),
            ) +
            ownerPicker(board, target?.id) +
            field('detail', 'Acceptance criteria', msg.text, 'textarea')
          : field('detail', 'Resolution', '', 'textarea')),
      (data) =>
        api('triage', {
          project,
          seq: msg.seq,
          agent: 'human',
          action: assign ? 'assign' : 'handled',
          ...data,
        }),
      assign ? 'Create task' : 'Mark handled',
    )
  }
  const t = board?.tasks[i]
  const send = (method) => (data) => api(method, { project, ...data })
  const note = field('text', 'Message or evidence', '', 'textarea')
  if (key === 'new')
    modal(
      'New project',
      field('project', 'Project name') +
        field('goal', 'Goal (optional)', '', 'textarea', true),
      async (d) => {
        if (!d.goal) delete d.goal
        const result = await api('create_project', d)
        location.hash = encodeURIComponent(result.project)
      },
      'Open project',
    )
  if (key === 'progress')
    modal(
      'Overall progress',
      '<label>Percent<input name="progress" type="number" min="0" max="100" value="' +
        (board.progress?.progress ?? '') +
        '"></label>' +
        field(
          'detail',
          'Published overview',
          board.progress?.detail,
          'textarea',
          true,
        ),
      (d) => {
        if (d.progress === '') delete d.progress
        else d.progress = Number(d.progress)
        if (!d.detail) delete d.detail
        return send('progress')(d)
      },
    )
  if (key === 'task' || key === 'edit')
    modal(
      t ? 'Edit task' : 'New task',
      (t ? '' : field('id', 'Task ID')) +
        field('title', 'Title', t?.title) +
        ownerPicker(board, t?.owner) +
        choice(
          'status',
          'Status',
          t?.status === 'review'
            ? ['review', 'active', 'done']
            : ['todo', 'active', 'blocked', 'done'],
          t?.status,
        ) +
        field('detail', 'Acceptance criteria', t?.detail, 'textarea', true),
      (d) => {
        if (!d.detail) delete d.detail
        return send('task')({ id: t?.id, ...d })
      },
    )
  if (key === 'review') {
    const pending = t.review === 'request'
    modal(
      'Review ' + t.id,
      (pending
        ? choice('decision', 'Decision', ['changes', 'approve']) +
          text('Assigned reviewer: ' + display(board, t.reviewer))
        : board.settings.reviewMode && board.settings.reviewMode !== 'optional'
          ? text('Route using ' + board.settings.reviewMode + ' review.')
          : ownerPicker(board, 'human', 'to', 'Reviewer')) + note,
      (d) =>
        send('review')(
          pending
            ? { ...d, task: t.id, from: 'human', to: t.owner }
            : {
                to: 'auto',
                ...d,
                task: t.id,
                from: t.owner,
                decision: 'request',
              },
        ),
    )
  }
})
$('#general').dataset.action = 'general'
installPalette({ api, getBoard: () => board })
notificationCenter({
  api,
  modal,
  open: (p, target) => {
    dialog.close()
    if (project === p && board) {
      tab = target
      render(board)
      window.scrollTo(0, 0)
    } else {
      destination = { p, target }
      location.hash = encodeURIComponent(p)
    }
  },
})
window.onhashchange = route
route()
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh()
})
setInterval(() => {
  if (!document.hidden) refresh()
}, 1500)
