import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { workspace } from './workspace.js'
import { delegationView, delegationAction } from './web/delegation.js'

function fixture(t, workers) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-delegate-'))
  const db = workspace(dir, workers)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (key, args = {}) => db.run(key, { project: 'App', ...args })
  run('create_project')
  for (const [agent, specialty, role] of [
    ['lead', 'Manager', 'manager'],
    ['api', 'SQL', 'member'],
    ['web', 'CSS', 'member'],
    ['peer', 'CSS', 'reviewer'],
  ])
    run('join_team', { agent, name: agent, role, specialty })
  const pulse = (agent, available = true) =>
    run('heartbeat', { agent, available })
  const task = (id, title, owner = 'unassigned', status = 'todo') =>
    run('task', { id, title, owner, status, detail: 'Complete checks' })
  const get = (id) => run('board').tasks.find((t) => t.id === id)
  const offer = (data = {}) =>
    run('offer_handoff', {
      agent: 'api',
      task: 'X',
      to: 'web',
      summary: 'Fetched data',
      next: 'Style output',
      checks: 'Passing',
      files: ['a.js'],
      risks: 'Mobile layout',
      ...data,
    })
  const resolve = (id, agent = 'web', decision = 'accept') =>
    run('resolve_handoff', { id, agent, decision })
  return { run, pulse, task, get, offer, resolve }
}

test('opt-in dispatch respects online membership, specialty, capacity, and immutable owners', (t) => {
  const events = []
  const { run, pulse, task, get } = fixture(t, {
    status: () => null,
    profile: () => ({}),
    notify: (e) => events.push(e),
  })
  for (const a of ['lead', 'api', 'web', 'peer']) pulse(a)
  task('T1', 'Style CSS')
  task('T2', 'SQL query')
  task('T3', 'Mobile CSS')
  task('T4', 'Owned', 'lead')
  assert.equal(get('T1').owner, 'unassigned')
  assert.throws(
    () => run('set_delegation', { agent: 'web', enabled: true }),
    /manager/,
  )
  assert.throws(() => run('auto_delegate', { agent: 'web' }), /manager/)
  events.length = 0
  const policy = run('set_delegation', { agent: 'lead', enabled: true })
  assert.deepEqual(
    policy.assignments.map((a) => [a.task, a.to]),
    [
      ['T1', 'web'],
      ['T2', 'api'],
    ],
  )
  assert.deepEqual(events, policy.assignments)
  assert.equal(get('T3').owner, 'unassigned')
  assert.equal(get('T4').owner, 'lead')
  task('T1', 'Style CSS', 'web', 'done')
  assert.equal(get('T3').owner, 'web')
  assert.deepEqual(run('auto_delegate', { agent: 'lead' }).assignments, [])
})

test('manual dispatch runs once, orders ties by load and skips blocked and offline members', (t) => {
  const { run, pulse, task, get } = fixture(t)
  for (const a of ['api', 'web']) pulse(a)
  run('set_delegation', { agent: 'human', enabled: false, capacity: 4 })
  for (const i of ['1', '2', '3']) task(i, 'General')
  run('auto_delegate', { agent: 'human' })
  assert.deepEqual(
    ['1', '2', '3'].map((i) => get(i).owner),
    ['api', 'web', 'api'],
  )
  task('4', 'SQL')
  assert.equal(get('4').owner, 'unassigned')
  pulse('api', false)
  run('agent_status', {
    id: 'web',
    name: 'Web',
    role: 'UI',
    status: 'blocked',
    progress: 50,
  })
  run('set_delegation', { agent: 'lead', enabled: true })
  assert.equal(get('4').owner, 'unassigned')
  pulse('api')
  assert.equal(get('4').owner, 'api')
})

test('observe devices do not claim tasks and a ready device receives a single delivery', (t) => {
  const { run, task, get } = fixture(t)
  const data = {
    agent: 'web',
    device: 'desktop',
    provider: 'codex',
    session: randomUUID(),
    worktree: false,
    action: 'poll',
    mode: 'observe',
  }
  run('set_delegation', { agent: 'lead', enabled: true, capacity: 4 })
  task('A', 'CSS')
  run('device_poll', data)
  assert.equal(get('A').owner, 'unassigned')
  data.mode = 'read'
  run('device_poll', data)
  assert.equal(get('A').owner, 'web')
  const job = run('device_poll', data)
  assert.equal(job.launch, true)
  assert.equal(run('device_poll', data).launch, undefined)
  task('B', 'Next')
  assert.equal(get('B').owner, 'unassigned')
  run('device_poll', { ...data, action: 'failed', job: job.job })
  assert.equal(get('B').owner, 'unassigned')
})

test('handoffs require acceptance and keep evidence, scope and progress visible across sessions', (t) => {
  const { run, get, offer, resolve } = fixture(t)
  run('work_update', {
    agent: 'api',
    task: 'X',
    title: 'Data',
    criteria: 'Render rows',
    status: 'active',
    detail: 'Fetching',
    progress: 45,
  })
  assert.throws(() => offer({ agent: 'peer' }), /owner/)
  assert.throws(() => offer({ to: 'api' }), /another/)
  assert.throws(() => offer({ to: 'ghost' }), /another/)
  const h = offer()
  assert.throws(() => offer(), /existing/)
  assert.equal(get('X').owner, 'api')
  assert.equal(run('inbox', { agent: 'web' }).handoffs[0].checks, 'Passing')
  assert.throws(() => resolve(h.id, 'lead'), /recipient/)
  assert.throws(() => resolve(h.id, 'human'), /recipient/)
  const accepted = resolve(h.id)
  assert.equal(accepted.status, 'accepted')
  const next = get('X')
  assert.equal(next.status, 'todo')
  assert.equal(next.owner, 'web')
  assert.equal(next.detail, 'Render rows')
  assert.equal(next.progress, 45)
  assert.throws(() => resolve(h.id), /pending/)
  run('claim_task', { agent: 'web', id: 'X' })
  assert.deepEqual(run('inbox', { agent: 'web' }).handoffs[0].files, ['a.js'])
  assert.equal(run('board').handoffs[0].status, 'accepted')
})

test('edited scopes invalidate offers, declined and cancelled offers preserve ownership, reviews are protected', (t) => {
  const { run, get, task, offer, resolve } = fixture(t)
  task('X', 'Fix', 'api', 'active')
  const old = offer()
  task('X', 'Fix again', 'api', 'active')
  assert.throws(() => resolve(old.id), /pending|changed/)
  assert.equal(run('board').handoffs[0].status, 'stale')
  const declined = offer({ agent: 'lead' })
  assert.equal(resolve(declined.id, 'web', 'decline').status, 'declined')
  const cancelled = offer()
  assert.throws(() => resolve(cancelled.id, 'peer', 'cancel'), /manager/)
  assert.equal(resolve(cancelled.id, 'human', 'cancel').status, 'cancelled')
  assert.equal(get('X').owner, 'api')
  const h = offer()
  run('review', {
    from: 'api',
    task: 'X',
    decision: 'request',
    to: 'peer',
    text: 'Tests passed',
  })
  assert.throws(() => resolve(h.id), /pending|changed/)
  assert.throws(() => offer(), /review/)
  run('review', {
    from: 'peer',
    task: 'X',
    decision: 'approve',
    to: 'api',
    text: 'Verified',
  })
  assert.throws(() => offer(), /review/)
  assert.equal(get('X').review, 'approve')
})

test('retiring a recipient cancels the pending offer without removing task history', (t) => {
  const { run, task, get, offer } = fixture(t)
  task('X', 'API', 'api')
  offer()
  run('remove_agent', { agent: 'lead', member: 'web' })
  assert.equal(run('board').handoffs[0].status, 'cancelled')
  assert.equal(get('X').owner, 'api')
  assert.equal(run('inbox', { agent: 'api' }).handoffs.length, 0)
})

test('Tasks controls escape stored notes and only allow cancellation for dashboard offers', (t) => {
  const { run, task, offer } = fixture(t)
  task('X', 'API', 'api')
  const h = offer({ summary: '<img src=x onerror=oops>' })
  const board = run('board')
  assert.match(delegationView(board), /Awaiting acceptance/)
  let dialog
  delegationAction('delegate-view-' + h.id, {
    board,
    modal: (...args) => {
      dialog = args
    },
  })
  assert.match(dialog[1], /&#60;img/)
  assert.doesNotMatch(dialog[1], /<img/)
  assert.equal(dialog[3], 'Cancel handoff')
})

test('Git handoffs require a safe alias, branch, full commit and verified recipient checkout', (t) => {
  const { run, task, get, offer, resolve } = fixture(t)
  task('X', 'Git work', 'api')
  const git = {
    strategy: 'git',
    remote: 'origin',
    branch: 'feature/desktop',
    commit: 'a'.repeat(40),
  }
  for (const invalid of [
    { remote: 'https://test:secret@example.test/repo' },
    { remote: 'git@host:repo' },
    { branch: '--unsafe' },
    { commit: 'abcdef' },
    { remote: undefined },
    { branch: undefined },
    { commit: undefined },
  ]) {
    assert.throws(() => offer({ ...git, ...invalid }))
  }
  const h = offer(git)
  assert.throws(() => resolve(h.id), /verifiedCommit/)
  const accept = { agent: 'web', id: h.id, decision: 'accept' }
  assert.throws(
    () => run('resolve_handoff', { ...accept, verifiedCommit: 'f'.repeat(40) }),
    /verifiedCommit/,
  )
  assert.equal(get('X').owner, 'api')
  const accepted = run('resolve_handoff', {
    ...accept,
    verifiedCommit: git.commit.toUpperCase(),
  })
  assert.equal(accepted.verifiedCommit, git.commit)
  assert.deepEqual(get('X').transfer, { id: h.id, ...git })
})

test('Library handoffs verify distinct file and memory revisions on offer and acceptance', (t) => {
  const { run, task, get, offer, resolve } = fixture(t)
  task('X', 'Files', 'api')
  const file = { category: 'file', path: 'notes.md', revision: 1 }
  const memory = { category: 'memory', path: 'notes.md', revision: 1 }
  const library = { strategy: 'library', manifest: [file, memory] }
  assert.throws(() => offer({ strategy: 'library' }), /manifest/)
  assert.throws(() => offer(library), /revision/)
  for (const entry of library.manifest)
    run('save', { ...entry, content: 'Draft', revision: 0 })
  assert.throws(
    () => offer({ ...library, manifest: [file, file] }),
    /Duplicate/,
  )
  assert.throws(() =>
    offer({ ...library, manifest: [{ ...file, category: 'skill' }] }),
  )
  const first = offer(library)
  run('save', { ...file, content: 'Updated' })
  assert.throws(() => resolve(first.id), /revision/)
  assert.equal(get('X').owner, 'api')
  resolve(first.id, 'api', 'cancel')
  file.revision = 2
  const second = offer(library)
  resolve(second.id)
  assert.deepEqual(get('X').transfer, { id: second.id, ...library })
})

test('distinct active devices require explicit strategy and an implicit offer is rechecked on acceptance', (t) => {
  const { run, task, get, offer, resolve } = fixture(t)
  task('X', 'Checkout', 'api')
  const implicit = offer()
  for (const agent of ['api', 'web'])
    run('heartbeat', { agent, device: 'laptop-' + agent, available: true })
  assert.throws(() => resolve(implicit.id), /explicit/)
  resolve(implicit.id, 'web', 'decline')
  assert.throws(() => offer(), /explicit/)
  const h = offer({ strategy: 'shared' })
  resolve(h.id)
  assert.deepEqual(get('X').transfer, { id: h.id, strategy: 'shared' })
})

test('the source runner must finish its active job before ownership transfers', (t) => {
  const { run, task, get, offer, resolve } = fixture(t)
  task('X', 'Running', 'api')
  const data = {
    agent: 'api',
    device: 'desktop',
    provider: 'codex',
    session: randomUUID(),
    worktree: false,
    action: 'poll',
    mode: 'read',
  }
  const { job } = run('device_poll', data)
  assert.ok(job)
  const h = offer({ strategy: 'shared' })
  assert.throws(() => resolve(h.id), /source runner/)
  assert.equal(get('X').owner, 'api')
  run('device_poll', { ...data, action: 'finished', job })
  resolve(h.id)
  assert.equal(get('X').owner, 'web')
})

test('dashboard transfer form distinguishes device labels and submits only selected revisions', async (t) => {
  const { run, task } = fixture(t)
  task('X', 'Files', 'api')
  run('save', { category: 'file', path: '<safe>.md', content: 'test' })
  for (const agent of ['api', 'web'])
    run('heartbeat', { agent, device: 'computer-' + agent, available: true })
  const controls = new Map()
  const prior = globalThis.document
  globalThis.document = {
    querySelector: (selector) => {
      if (!controls.has(selector))
        controls.set(selector, {
          value: 'web',
          selectedIndex: 0,
          addEventListener() {},
          querySelectorAll: () => [],
        })
      return controls.get(selector)
    },
  }
  t.after(() => {
    if (prior) globalThis.document = prior
    else delete globalThis.document
  })
  let send
  delegationAction('delegate-offer', {
    board: run('board'),
    project: 'App',
    api: run,
    modal: (title, html, submit) => {
      assert.match(html, /&#60;safe&#62;/)
      send = submit
    },
  })
  assert.match(controls.get('#transfer-hint').textContent, /Different devices/)
  assert.equal(controls.get('dialog select[name="strategy"]').value, '')
  const h = await send({
    task: 'X',
    to: 'web',
    summary: 'Done',
    next: 'Inspect',
    files: '',
    checks: '',
    risks: '',
    strategy: 'library',
    'entry-0': 'on',
    remote: 'origin',
  })
  assert.deepEqual(h.manifest, [
    { category: 'file', path: '<safe>.md', revision: 1 },
  ])
  assert.equal(h.remote, undefined)
})
