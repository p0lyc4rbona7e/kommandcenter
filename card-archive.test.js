import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kc-card-'))
  let db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const run = (key, data = {}) => db.run(key, { project: 'Demo', ...data })
  run('create_project')
  for (const agent of ['lead', 'dev', 'peer'])
    run('join_team', { agent, name: agent })
  return {
    run,
    reopen() {
      db.close()
      db = workspace(root)
    },
  }
}
const card = {
  id: 'widget',
  title: 'Dashboard',
  content: 'First',
  agents: ['peer'],
}
test('joined authors retain ownership across manager and dashboard edits', (t) => {
  const { run, reopen } = fixture(t)
  const owner = { agent: 'dev', id: card.id }
  const peer = { ...owner, agent: 'peer' }
  assert.throws(
    () => run('publish_card', { ...card, agent: 'unknown' }),
    /Join/,
  )
  run('publish_card', { ...card, ...owner })
  assert.throws(() => run('publish_card', card), /author/)
  assert.throws(() => run('publish_card', { ...card, ...peer }), /author/)
  assert.throws(() => run('remove_card', peer), /author/)
  run('publish_card', { ...card, agent: 'lead' })
  run('publish_card', { ...card, agent: 'human' })
  assert.equal(run('board').cards[0].agent, 'dev')
  const version = run('board').version
  run('remove_card', owner)
  reopen()
  const board = run('board')
  assert.notEqual(version, board.version)
  assert.deepEqual(board.cards, [])
  assert.equal(board.archivedCards[0].archivedBy, 'dev')
  assert.equal(board.archivedCards[0].content, undefined)
  assert.throws(() => run('restore_card', peer), /author/)
  run('publish_card', { ...card, ...owner, content: 'Latest' })
  assert.deepEqual(run('board').cards, [])
  run('restore_card', owner)
  assert.equal(run('board').cards[0].content, 'Latest')
  assert.deepEqual(run('board').archivedCards, [])
})
test('legacy and dashboard cards require management, scoped by project', (t) => {
  const { run } = fixture(t)
  run('create_project', { project: 'Other' })
  run('publish_card', { project: 'Other', ...card })
  run('publish_card', card)
  const id = card.id
  assert.throws(() => run('publish_card', { ...card, agent: 'peer' }), /author/)
  assert.throws(() => run('remove_card', { agent: 'peer', id }), /author/)
  assert.throws(
    () => run('remove_card', { agent: 'lead', id: 'unknown' }),
    /Unknown/,
  )
  run('remove_card', { agent: 'lead', id })
  assert.equal(run('board', { project: 'Other' }).cards.length, 1)
  run('restore_card', { agent: 'human', id })
  assert.equal(run('board').cards.length, 1)
  run('publish_card', { ...card, id: 'other', agent: 'human' })
  run('remove_card', { agent: 'human', id: 'other' })
  run('restore_card', { agent: 'lead', id: 'other' })
  assert.equal(run('board').cards.length, 2)
})
test('archived task cards stay hidden through automatic progress updates and handoffs', (t) => {
  const { run } = fixture(t)
  const update = {
    agent: 'dev',
    task: 'A',
    title: 'Design',
    criteria: 'Ready',
    progress: 5,
    status: 'active',
    detail: 'Started',
  }
  const { card: id } = run('work_update', update)
  run('remove_card', { id, agent: 'dev' })
  run('work_update', { ...update, progress: 40, detail: 'Mobile controls' })
  assert.equal(run('board').cards.length, 0)
  assert.equal(run('board').tasks[0].progress, 40)
  run('task', {
    id: 'A',
    title: 'Design',
    owner: 'peer',
    status: 'todo',
    detail: 'Ready',
  })
  run('work_update', {
    ...update,
    agent: 'peer',
    progress: 80,
    detail: 'Improved',
  })
  assert.equal(run('board').cards.length, 0)
  assert.throws(() => run('restore_card', { agent: 'dev', id }), /author/)
  run('restore_card', { agent: 'peer', id })
  assert.equal(run('board').cards[0].content, 'Improved')
})
test('test results survive removing their metrics card', (t) => {
  const { run } = fixture(t)
  run('save_suite', { id: 'ci', title: 'CI', command: 'npm test' })
  const report = (status) =>
    run('test_results', {
      id: 'ci',
      revision: 1,
      agent: 'dev',
      results: [{ name: 'Render', status }],
    })
  report('failed')
  const { id } = run('board').cards[0]
  run('remove_card', { agent: 'lead', id })
  report('passed')
  const hidden = run('board')
  assert.deepEqual(hidden.cards, [])
  assert.equal(hidden.runs.length, 2)
  assert.equal(hidden.runs[0].passed, 1)
  run('restore_card', { agent: 'lead', id })
  assert.equal(run('board').cards[0].content.Passed, 1)
})
test('dashboard offers removal by stable ID and restoration with no active cards', async (t) => {
  const { run } = fixture(t)
  global.document = { addEventListener() {} }
  global.localStorage = {
    getItem() {
      return null
    },
  }
  t.after(() => {
    delete global.document
    delete global.localStorage
  })
  const { cardsView, cardsAction } = await import('./web/cards.js')
  run('publish_card', { ...card, title: '<script>' })
  let submit
  function render() {
    const board = run('board')
    const ctx = {
      board,
      project: board.project,
      api: run,
      modal: (title, fields, fn) => {
        assert(!fields.includes('<script>'))
        submit = fn
      },
    }
    return { html: cardsView(board), ctx }
  }
  const view = render()
  assert.match(view.html, /cards-remove-0/)
  cardsAction('cards-remove-0', view.ctx)
  assert.equal(run('board').cards.length, 1)
  submit()
  const hidden = render()
  assert.match(hidden.html, /cards-restore-0/)
  assert(!hidden.html.includes('<script>'))
  cardsAction('cards-restore-0', hidden.ctx)
  submit()
  assert.equal(run('board').cards[0].id, card.id)
})
