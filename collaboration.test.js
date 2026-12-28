import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kc-team-'))
  const db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  function project(name) {
    db.run('create_project', { project: name })
    return (method, args = {}) => db.run(method, { project: name, ...args })
  }
  return { db, main: project('main'), other: project('other') }
}

const agent = {
  id: 'dev',
  name: 'Developer',
  role: 'worker',
  status: 'active',
  progress: 10,
}

test('workspace defaults and per-project overrides can be changed and reset', (t) => {
  const { db, main, other } = fixture(t)
  db.run('configure', { values: { posts: false, chat: false } })
  main('configure', { values: { chat: true } })
  const message = { from: 'lead', to: 'all', text: 'Check requirements' }
  main('message', message)
  assert.throws(() => other('message', message), /disabled/)
  assert.equal(main('board').settings.posts, false)
  db.run('configure', { values: { chat: false } })
  assert.equal(main('settings').effective.posts, true)
  assert.equal(main('settings').effective.chat, true)
  main('configure', { values: {} })
  assert.deepEqual(main('settings').effective, db.run('settings', {}).effective)
  assert.throws(() => main('message', message), /disabled/)
})

test('group inbox includes direct and broadcast messages in cursor order', (t) => {
  const { main, other } = fixture(t)
  main('agent_status', agent)
  main('group', { id: 'build', name: 'Build', members: ['dev', 'dev'] })
  assert.deepEqual(main('board').groups[0].members, ['dev'])
  const send = (to, text) => main('message', { from: 'lead', to, text })
  send('dev', 'one')
  send('someone', 'unrelated')
  send('#build', 'two')
  send('all', 'three')
  const first = main('inbox', { agent: 'dev', limit: 2 })
  assert.deepEqual(
    first.events.map((e) => e.text),
    ['one', 'two'],
  )
  const second = main('inbox', { agent: 'dev', after: first.next })
  assert.deepEqual(
    second.events.map((e) => e.text),
    ['three'],
  )
  const last = main('inbox', { agent: 'dev', after: second.next })
  assert.deepEqual(last.events, [])
  assert.equal(last.next, second.next)
  assert.deepEqual(
    main('inbox', { agent: 'observer' }).events.map((e) => e.text),
    ['three'],
  )
  assert.deepEqual(other('inbox', { agent: 'dev' }).events, [])
  assert.throws(
    () => other('message', { from: 'lead', to: '#build', text: 'two' }),
    /Unknown group/,
  )
})

test('mentions deliver one event per recipient even with overlapping targets', (t) => {
  const { main } = fixture(t)
  main('agent_status', agent)
  main('message', {
    from: 'lead',
    to: 'qa',
    text: 'Also check this',
    mentions: ['dev'],
  })
  main('message', {
    from: 'lead',
    to: 'all',
    text: 'For everyone',
    mentions: ['dev'],
  })
  assert.deepEqual(
    main('inbox', { agent: 'dev' }).events.map((e) => e.text),
    ['Also check this', 'For everyone'],
  )
  assert.deepEqual(main('board').events[0].mentions, ['dev'])
})

test('task claims respect assigned owners and prevent duplicate work', (t) => {
  const { main, other } = fixture(t)
  main('agent_status', agent)
  for (const owner of ['unassigned', 'dev', 'someone']) {
    main('task', { id: owner, title: 'Check build', owner, status: 'todo' })
  }
  const open = main('claim_task', { agent: 'dev', id: 'unassigned' })
  assert.equal(open.owner, 'dev')
  assert.equal(open.status, 'active')
  assert.throws(
    () => main('claim_task', { agent: 'someone', id: 'unassigned' }),
    /not available/,
  )
  assert.throws(
    () => main('claim_task', { agent: 'dev', id: 'someone' }),
    /not available/,
  )
  main('claim_task', { agent: 'dev', id: 'dev' })
  assert.equal(main('inbox', { agent: 'dev' }).tasks.length, 2)
  assert.deepEqual(other('inbox', { agent: 'dev' }).tasks, [])
})

test('library search matches paths and text, skips binary payloads and scopes results', (t) => {
  const { main, other } = fixture(t)
  main('save', {
    category: 'memory',
    path: 'design',
    content: 'Use the BLUE theme',
  })
  main('save', {
    category: 'file',
    path: 'blue.png',
    content: 'YWJj',
    encoding: 'base64',
  })
  main('save', { category: 'skill', path: 'theme', content: 'Pick blue' })
  const first = main('search_library', { query: 'blue', limit: 1 })
  assert.equal(first.matches.length, 1)
  assert.equal(first.matches[0].snippet, 'Use the BLUE theme')
  const next = main('search_library', { query: 'blue', after: first.next })
  assert.deepEqual(
    next.matches.map((m) => m.path),
    ['blue.png', 'theme'],
  )
  assert.equal(next.matches[0].snippet, '')
  assert.deepEqual(main('search_library', { query: 'YWJj' }).matches, [])
  assert.equal(
    main('search_library', { query: 'blue', category: 'skill' }).matches.length,
    1,
  )
  assert.deepEqual(other('search_library', { query: 'blue' }).matches, [])
})

test('steering is addressed, project-specific, and acknowledged once', (t) => {
  const { main, other } = fixture(t)
  main('agent_status', agent)
  other('agent_status', agent)
  main('profile', { id: 'dev', avatar: 5, name: 'Echo' })
  main('agent_status', { ...agent, progress: 50 })
  assert.equal(main('board').agents[0].name, 'Echo')
  assert.equal(main('board').agents[0].avatar, 5)
  assert.equal(other('board').agents[0].name, agent.name)
  const { id } = main('steer', { to: 'dev', text: 'Prioritize documentation' })
  assert.equal(main('inbox', { agent: 'dev' }).directives[0].id, id)
  assert.deepEqual(main('inbox', { agent: 'qa' }).directives, [])
  const ack = { agent: 'dev', id, reply: 'Writing docs now' }
  assert.throws(() => other('acknowledge', ack), /pending/)
  assert.throws(() => main('acknowledge', { ...ack, agent: 'qa' }), /pending/)
  main('acknowledge', ack)
  assert.throws(() => main('acknowledge', ack), /pending/)
  assert.deepEqual(main('inbox', { agent: 'dev' }).directives, [])
  assert.equal(main('board').directives[0].reply, ack.reply)
  assert.equal(main('board').directives[0].status, 'acknowledged')
})

test('seen receipts are scoped, idempotent and leave human requests open', (t) => {
  const { main, other } = fixture(t)
  main('agent_status', agent)
  main('message', { from: 'human', to: 'dev', text: 'Check the layout' })
  const seq = main('inbox', { agent: 'dev' }).events[0].seq
  const data = { agent: 'dev', seqs: [seq, seq] }
  assert.equal(main('mark_seen', data).count, 1)
  const version = main('board').version
  assert.equal(main('mark_seen', data).count, 0)
  const board = main('board')
  assert.equal(board.version, version)
  assert.deepEqual(board.events[0].seenBy, ['dev'])
  assert.equal(board.requests.length, 1)
  assert.throws(
    () => other('mark_seen', { agent: 'human', seqs: [seq] }),
    /Unknown message/,
  )
  main('message', { from: 'human', to: 'other', text: 'Not for dev' })
  assert.throws(
    () =>
      main('mark_seen', { agent: 'dev', seqs: [main('board').events[0].seq] }),
    /outside/,
  )
  main('message', { from: 'dev', to: 'human', text: 'Checking now' })
  main('mark_seen', { agent: 'human', seqs: [main('board').events[0].seq] })
  assert.deepEqual(main('board').events[0].seenBy, ['human'])
})
