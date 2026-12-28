import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-chat-'))
  const db = workspace(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function project(project) {
    db.run('create_project', { project })
    return (key, data = {}) => db.run(key, { project, ...data })
  }
  const main = project('main'),
    other = project('other')
  main('message', { from: 'lead', to: 'all', text: 'Review please' })
  const seq = main('board').events[0].seq
  return { main, other, seq }
}

test('replies point to a project message and reject review or cross-project references', (t) => {
  const { main, other, seq } = fixture(t)
  const reply = { from: 'dev', to: 'lead', text: 'On it', replyTo: seq }
  main('message', reply)
  assert.equal(main('inbox', { agent: 'lead' }).events.at(-1).replyTo, seq)
  assert.throws(() => other('message', reply))
  assert.throws(() => main('message', { ...reply, replyTo: seq + 0.1 }))
  main('task', { id: 'task', owner: 'dev', title: 'Review', status: 'active' })
  main('review', {
    task: 'task',
    from: 'dev',
    to: 'lead',
    decision: 'request',
    text: 'Ready',
  })
  const review = main('board').events[0]
  assert.equal(review.kind, 'review')
  assert.throws(() => main('message', { ...reply, replyTo: review.seq }))
  assert.throws(() =>
    main('react', { agent: 'dev', seq: review.seq, emoji: '✅' }),
  )
})

test('reaction toggles are independent and visible on the board and in the inbox', (t) => {
  const { main, other, seq } = fixture(t)
  const action = { agent: 'dev', seq, emoji: '👍' }
  assert.throws(() => other('react', action))
  assert.throws(() => main('react', { ...action, emoji: 'unknown' }))
  assert.equal(main('react', action).active, true)
  main('react', { ...action, agent: 'lead' })
  main('react', { ...action, emoji: '❤️' })
  assert.deepEqual(main('inbox', { agent: 'dev' }).events[0].reactions, {
    '👍': ['dev', 'lead'],
    '❤️': ['dev'],
  })
  assert.equal(main('react', action).active, false)
  main('react', { ...action, agent: 'lead' })
  assert.deepEqual(main('board').events[0].reactions, { '❤️': ['dev'] })
  main('react', { ...action, emoji: '❤️' })
  assert.deepEqual(main('board').events[0].reactions, {})
})

test('typing follows the current conversation, clears on send, and expires after seven seconds', (t) => {
  const { main, other } = fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const start = { from: 'dev', to: 'all', active: true }
  main('typing', start)
  assert.deepEqual(main('board').typing, [
    { from: 'dev', to: 'all', updated: now },
  ])
  assert.deepEqual(other('board').typing, [])
  now += 7000
  assert.deepEqual(main('board').typing, [])
  main('typing', start)
  main('typing', { ...start, to: 'lead' })
  main('typing', { ...start, active: false })
  assert.equal(main('board').typing[0].to, 'lead')
  main('message', { from: 'dev', to: 'lead', text: 'Done' })
  assert.deepEqual(main('board').typing, [])
  main('typing', start)
  main('typing', { ...start, active: false })
  assert.deepEqual(main('board').typing, [])
})

test('disabled chat blocks new typing indicators and reactions', (t) => {
  const { main, seq } = fixture(t)
  main('configure', { values: { chat: false } })
  assert.throws(
    () => main('typing', { from: 'dev', to: 'all', active: true }),
    /disabled/,
  )
  assert.throws(
    () => main('react', { agent: 'dev', seq, emoji: '✅' }),
    /disabled/,
  )
})
