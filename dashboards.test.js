import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readLayouts,
  dashboardsView,
  dashboardsAction,
} from './web/dashboards.js'
import { paletteCommands, searchPalette } from './web/palette.js'

function fixture(t) {
  const storage = new Map()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
    },
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  const board = {
    project: t.name,
    settings: {
      chat: true,
      steering: true,
      library: true,
      cards: true,
      tests: true,
      posts: true,
    },
    agents: [
      {
        name: 'Ember',
        role: 'Design',
        id: 'ui',
        status: 'active',
        progress: 50,
      },
    ],
    tasks: [
      { id: 'A-2', title: 'Build UI', status: 'active', owner: 'ui' },
      { id: 'A-1', title: 'Fix API', status: 'done', owner: 'ui' },
    ],
    entries: [
      { path: 'guide.md', category: 'memory', revision: 1 },
      { path: 'guide.md', category: 'file', revision: 2 },
    ],
    runs: [],
    posts: [],
    requests: [],
    presence: [],
  }
  const action = (key, data) => {
    let submit
    dashboardsAction('dash-' + key, {
      board,
      project: board.project,
      modal: (heading, html, cb) => {
        submit = cb
      },
      redraw: () => {},
    })
    if (submit) submit(data)
  }
  const state = () => readLayouts(board.project)
  const layout = () => state().layouts[state().active]
  return { storage, board, action, state, layout }
}

test('named dashboard changes persist only in this browser project', (t) => {
  const { action, board, state, layout } = fixture(t)
  const original = layout()
  action('new', { name: 'Triage' })
  action('add-requests')
  action('up-requests')
  action('size-tasks')
  action('hide-progress')
  assert.deepEqual(layout(), {
    name: 'Triage',
    items: ['requests', 'tasks'],
    wide: ['tasks'],
  })
  assert.equal(state().layouts.length, 2)
  assert.deepEqual(readLayouts('Elsewhere').layouts, [original])
  action('copy', { name: 'Triage copy' })
  action('add-team')
  action('rename', { name: 'Support' })
  assert.throws(() => action('new', { name: ' support ' }), /unique/)
  action('switch-1')
  assert.equal(layout().name, 'Triage')
  assert.ok(!layout().items.includes('team'))
  action('delete')
  assert.equal(layout().name, 'Support')
  action('switch-0')
  assert.deepEqual(layout(), original)
  assert.match(
    dashboardsView(board, () => '<p>Cards</p>'),
    /Support/,
  )
})

test('disabled widgets and invalid browser storage preserve a usable layout', (t) => {
  const { board, action, storage, layout } = fixture(t)
  let cards = 0
  const view = () =>
    dashboardsView(board, () => {
      cards++
      return '<p>Filtered cards</p>'
    })
  assert.match(view(), /Filtered cards/)
  board.settings.cards = false
  board.settings.tests = false
  action('edit')
  assert.doesNotMatch(view(), /Filtered cards|Recent test runs/)
  assert.equal(cards, 1)
  assert.ok(layout().items.includes('cards'))
  action('size-team')
  const key = [...storage.keys()][0]
  storage.set(key, '{broken')
  assert.equal(layout().name, 'Focus')
  storage.set(
    key,
    JSON.stringify({
      active: 0,
      layouts: [
        { name: '<img>', items: ['toString', 'tasks', 'tasks'], wide: [] },
      ],
    }),
  )
  assert.deepEqual(layout().items, ['tasks'])
  assert.doesNotMatch(view(), /<img>/)
  assert.match(view(), /&#60;img&#62;/)
})

test('dashboard widgets link the correct board rows and escape untrusted text', (t) => {
  const { board, action } = fixture(t)
  board.tasks.unshift({ id: 'C', title: 'Done first', status: 'done' })
  board.tasks[1].title = '<script>bad()</script>'
  action('add-files')
  action('add-requests')
  board.requests.push({ seq: 44, text: '<img>' })
  const view = dashboardsView(board, () => '')
  assert.match(view, /data-action="edit-1"/)
  assert.match(view, /data-action="assign-44"/)
  assert.match(view, /data-action="lib-open-1"/)
  assert.doesNotMatch(view, /<script>|<img>/)
})

test('palette search offers only visible project features and handles top-level navigation', (t) => {
  const { board } = fixture(t)
  const all = paletteCommands(null, [], [{ project: 'Notes' }])
  assert.deepEqual(searchPalette(all, 'Notes')[0].action(), {
    project: 'Notes',
  })
  assert.equal(searchPalette(all, 'New task').length, 0)
  const items = paletteCommands(
    board,
    ['Tasks', 'Dashboard', 'Replay'],
    [{ project: 'One' }, { project: board.project }],
  )
  assert.equal(searchPalette(items, 'replay')[0].action(), 'Replay')
  assert.equal(searchPalette(items, 'task a-2')[0].action(board), 'edit-0')
  assert.equal(
    searchPalette(items, 'message ember')[0].action(board),
    'team-dm-0',
  )
  assert.equal(
    searchPalette(items, 'library file guide')[0].action(board),
    'lib-open-1',
  )
  assert.equal(searchPalette(items, 'go to chat').length, 0)
  board.settings.library = false
  board.settings.chat = false
  const limited = paletteCommands(board, ['Tasks'], [])
  assert.equal(searchPalette(limited, 'library').length, 0)
  assert.equal(searchPalette(limited, 'message ember').length, 0)
  assert.equal(
    searchPalette(limited, 'steer ember')[0].action(board),
    'team-steer-0',
  )
})

test('palette targets stable task, agent and Library identities through live reordering', (t) => {
  const { board } = fixture(t)
  const items = paletteCommands(board, ['Tasks'], [])
  const task = searchPalette(items, 'task a-2')[0]
  const file = searchPalette(items, 'file guide')[0]
  const message = searchPalette(items, 'message ember')[0]
  board.tasks.reverse()
  board.entries.reverse()
  board.agents.unshift({ name: 'Nova', id: 'nova' })
  assert.equal(task.action(board), 'edit-1')
  assert.equal(file.action(board), 'lib-open-0')
  assert.equal(message.action(board), 'team-dm-1')
  board.tasks.pop()
  board.settings.chat = false
  board.settings.library = false
  assert.equal(task.action(board), undefined)
  assert.equal(file.action(board), undefined)
  assert.equal(message.action(board), undefined)
})
