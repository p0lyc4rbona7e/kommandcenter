import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-events-'))
  let w = workspace(dir)
  t.after(() => {
    w.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (k, args = {}) => w.run(k, { project: 'Orbit', ...args })
  run('create_project')
  run('create_project', { project: 'Moon' })
  return {
    run,
    reopen() {
      w.close()
      w = workspace(dir)
    },
  }
}
const blocked = {
  id: 't1',
  owner: 'dev',
  title: 'Render preview',
  status: 'blocked',
}
const rule = {
  title: 'Request review',
  enabled: true,
  trigger: 'progress',
  threshold: 70,
  action: 'post',
  text: 'Review {project} at {progress}%',
}
test('timeline retains frames across reopen, paginates and excludes raw content and reads', (t) => {
  const { run, reopen } = setup(t)
  run('progress', { progress: 12 })
  run('save', {
    category: 'file',
    path: 'mock.txt',
    content: 'private bytes',
    revision: 0,
  })
  run('message', { from: 'human', to: 'all', text: 'private chat' })
  run('progress', { progress: 80 })
  reopen()
  const first = run('timeline', { limit: 2 })
  assert.equal(first.items[0].frame.progress, 80)
  const second = run('timeline', { before: first.next })
  assert.equal(second.items[0].frame.progress, 12)
  assert.equal(second.next, null)
  assert.doesNotMatch(JSON.stringify([first, second]), /private/)
  assert.equal(run('timeline').items.length, 5)
  assert.equal(run('timeline', { project: 'Moon' }).items.length, 1)
})
test('cross-project read cutoff preserves newer notices and ignores repeated blocked status', (t) => {
  const { run } = setup(t)
  run('task', blocked)
  run('task', { ...blocked, detail: 'still blocked' })
  const id = run('notifications').items[0].id
  run('task', { ...blocked, project: 'Moon' })
  run('task', { ...blocked, status: 'active' })
  run('task', blocked)
  const all = { project: undefined }
  assert.equal(run('notifications', all).unread, 3)
  assert.equal(run('read_notifications', { ...all, through: id }).changed, 1)
  assert.equal(run('notifications', { unread: true }).items.length, 1)
  assert.equal(run('notifications', { project: 'Moon' }).unread, 1)
  assert.throws(() => run('read_notifications', {}))
})
test('threshold crossings update a single post and respect pause, project scope and deletion', (t) => {
  const { run } = setup(t)
  const { id } = run('set_rule', rule)
  const progress = (n) => run('progress', { progress: n })
  for (const n of [60, 70, 82, 63, 75]) progress(n)
  assert.equal(run('automation_rules').rules[0].runs, 2)
  assert.deepEqual(
    run('board').posts.map((x) => x.text),
    ['Review Orbit at 75%'],
  )
  assert.throws(() => run('delete_rule', { project: 'Moon', id }))
  run('set_rule', { ...rule, id, enabled: false })
  progress(50)
  progress(90)
  assert.equal(run('automation_rules').rules[0].runs, 2)
  run('delete_rule', { id })
  assert.equal(run('automation_rules').rules.length, 0)
})
test('follow-ups never recurse or replace existing work, failed writes leave no event', (t) => {
  const { run } = setup(t)
  const r = {
    ...rule,
    trigger: 'task.blocked',
    contains: 'preview',
    actor: 'dev',
  }
  for (const action of ['card', 'followup', 'notify'])
    run('set_rule', { ...r, action })
  run('task', blocked)
  run('task', { ...blocked, id: 't2' })
  const b = run('board')
  assert.equal(b.tasks.length, 3)
  assert.equal(b.cards.length, 1)
  assert.equal(run('notifications').unread, 4)
  const before = run('timeline')
  assert.equal(before.items[0].frame.total, 3)
  assert.equal(before.items[0].actions.length, 3)
  assert.throws(() => run('set_rule', { ...rule, threshold: undefined }))
  assert.deepEqual(run('timeline'), before)
})
test('budget warnings enter the inbox once when the limit is reached', (t) => {
  const { run } = setup(t)
  run('join_team', { agent: 'dev', name: 'Dev' })
  run('budget_configure', { ...run('budget_status').config, tokenLimit: 100 })
  for (const id of ['one', 'two'])
    run('budget_record', {
      id,
      agent: 'dev',
      provider: 'codex',
      input: 100,
      output: 10,
    })
  assert.deepEqual(
    run('notifications').items.map((n) => n.type),
    ['budget.warning'],
  )
})
