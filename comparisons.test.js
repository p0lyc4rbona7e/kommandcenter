import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'
import { officeView, officeAction } from './web/office.js'
import { compareView, compareAction } from './web/compare.js'

const content = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
const pair = {
  id: 'change',
  agent: 'ember',
  title: 'Review <panel>',
  before: 'left.gif',
  after: 'right.gif',
}
const note = {
  id: pair.id,
  agent: 'human',
  side: 'after',
  x: 0,
  y: 1,
  text: '<script>x</script>',
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kc-visual-'))
  let db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const run = (key, data = {}) => db.run(key, { project: 'Demo', ...data })
  run('create_project')
  run('join_team', { agent: 'ember', name: 'Ember' })
  const save = (path, bytes = content) =>
    run('save', { category: 'file', path, encoding: 'base64', content: bytes })
  save(pair.before)
  save(pair.after)
  return {
    run,
    save,
    reopen() {
      db.close()
      db = workspace(root)
    },
  }
}
test('comparisons pin binary data independently of library revisions and persist across restart', (t) => {
  const { run, save, reopen } = fixture(t)
  run('compare_images', pair)
  save(pair.after, 'YQ==')
  const before = run('board')
  assert.equal(before.comparisons[0].after.revision, 1)
  assert.ok(!JSON.stringify(before).includes(content))
  reopen()
  assert.deepEqual(run('comparison_image', { id: pair.id, side: 'after' }), {
    path: pair.after,
    revision: 1,
    mime: 'image/gif',
    content,
  })
  assert.equal(run('board').version, before.version)
  run('create_project', { project: 'Other' })
  assert.throws(
    () =>
      run('comparison_image', { id: pair.id, side: 'after', project: 'Other' }),
    /Unknown comparison/,
  )
  assert.throws(() => run('compare_images', pair), /new comparison/)
})
test('invalid inputs, stale selections and disabled Library leave no comparison', (t) => {
  const { run, save } = fixture(t)
  assert.throws(
    () => run('compare_images', { ...pair, agent: 'stranger' }),
    /Join/,
  )
  assert.throws(
    () => run('compare_images', { ...pair, after: pair.before }),
    /different/,
  )
  assert.throws(
    () => run('compare_images', { ...pair, afterRevision: 2 }),
    /version/,
  )
  save('text', 'YQ==')
  assert.deepEqual(
    run('comparison_sources').map((e) => e.path),
    [pair.after, pair.before],
  )
  assert.throws(
    () => run('compare_images', { ...pair, after: 'text' }),
    /raster/,
  )
  run('configure', { values: { library: false } })
  assert.throws(() => run('compare_images', pair), /disabled/)
  assert.deepEqual(run('board').comparisons, [])
})
test('normalized points support durable discussion, resolution and reopening', async (t) => {
  const { run, reopen } = fixture(t)
  run('compare_images', pair)
  assert.throws(() => run('annotate_image', { ...note, x: 1.1 }))
  const annotation = run('annotate_image', note).id
  const args = { agent: 'ember', id: pair.id, annotation, resolved: true }
  assert.throws(
    () => run('resolve_annotation', { ...args, annotation: 'unknown' }),
    /Unknown annotation/,
  )
  run('resolve_annotation', args)
  reopen()
  const board = run('board')
  const html = compareView(board)
  assert.match(html, /compare-jump-0/)
  assert.doesNotMatch(html, /<script>|<panel>/)
  assert.match(html, /Reopen/)
  let form
  await compareAction('compare-new-note', {
    board,
    modal: (title, body) => (form = body),
  })
  assert.match(form, /name="X"/)
  assert.match(form, /name="text"/)
  await compareAction('compare-resolve-0', {
    board,
    api: run,
    refresh: () => {},
    project: 'Demo',
  })
  const updated = run('board').comparisons[0].annotations[0]
  assert.equal(updated.updatedBy, 'human')
  assert.equal(updated.resolved, false)
  assert.equal(updated.x, 0)
  assert.equal(updated.y, 1)
})
test('desks track running tests, escaped details and open tasks by stable member ID', () => {
  const board = {
    agents: [
      {
        name: '<Ember>',
        id: 'dev',
        status: 'done',
        detail: '<code>',
        progress: 100,
      },
    ],
    tasks: [{ id: 'id', owner: 'dev', status: 'active', title: 'Test' }],
    runs: [{ agent: 'dev', status: 'running', completed: 2, total: 3 }],
    settings: { chat: true },
  }
  const html = officeView(board)
  assert.match(html, /Testing 2\/3/)
  assert.doesNotMatch(html, /<Ember>/)
  assert.match(html, /office-desk-dev/)
  board.runs = []
  assert.match(officeView(board), /of-done/)
  board.agents[0].wake = { state: 'Working' }
  assert.match(officeView(board), /of-working/)
  let detail
  officeAction('office-desk-dev', {
    board,
    modal: (_, body) => (detail = body),
  })
  assert.match(detail, /Test/)
  assert.doesNotMatch(detail, /<code>/)
  assert.match(detail, /team-dm-0/)
  assert.doesNotMatch(detail, /team-steer/)
})

test('dashboard selects verified revisions, rejects late changes and keeps reads out of replay', async (t) => {
  const { run, save } = fixture(t)
  save('not-an-image.png', 'dGV4dA==')
  let submit, fields
  const open = () =>
    compareAction('compare-new', {
      board: run('board'),
      project: 'Demo',
      api: run,
      modal: (_, body, fn) => {
        fields = body
        submit = fn
      },
    })
  const timeline = run('timeline')
  await open()
  assert.deepEqual(run('timeline'), timeline)
  assert.doesNotMatch(fields, /not-an-image.png/)
  save(pair.after)
  const form = { title: 'Test', before: '1', after: '0' }
  await assert.rejects(submit(form), /version/)
  await open()
  await submit(form)
  const item = run('board').comparisons[0]
  assert.equal(item.after.revision, 2)
  const after = run('timeline')
  run('comparison_image', { id: item.id, side: 'before' })
  assert.deepEqual(run('timeline'), after)
})
