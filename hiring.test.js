import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kc-hiring-'))
  const db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })

  return function project(name = 'App') {
    const run = (key, args = {}) => db.run(key, { project: name, ...args })
    run('create_project')
    run('join_team', { agent: 'lead', name: 'Nova' })
    run('join_team', { agent: 'worker', name: 'Ember' })
    return {
      run,
      member: (agent) => run('board').members.find((m) => m.agent === agent),
      status: (id) => run('board').hires.find((h) => h.id === id)?.status,
      allow: (allowed, agent = 'lead', member = 'worker') =>
        run('set_hiring', { agent, member, allowed }),
      request: (id, child = 'qa', agent = 'worker') =>
        run('request_hire', {
          id,
          agent,
          child,
          name: child,
          specialty: 'Testing',
          deliverable: 'Write a regression test for the failing case.',
          justification: 'Independent verification of the patch is needed.',
          effort: 'medium',
        }),
      decide: (id, agent = 'lead', decision = 'approve') =>
        run('decide_hire', {
          id,
          agent,
          decision,
          reason: 'Reviewed workload and scope.',
        }),
      join: (hireId, agent = 'qa', parent = 'worker') =>
        run('join_team', { agent, name: agent, parent, hireId }),
    }
  }
}

test('hiring is opt-in and approval binds a specific parent and child', (t) => {
  const { member, status, allow, request, decide, join } = fixture(t)()
  assert.equal(member('worker').parent, 'lead')
  assert.equal(member('worker').canRequest, false)
  assert.throws(() => request('H1'))
  assert.throws(() => allow(true, 'worker'))
  allow(true)
  request('H1')
  assert.equal(status('H1'), 'pending')
  assert.throws(() => decide('H1', 'worker'))
  assert.throws(() => join('H1'))
  assert.equal(member('qa'), undefined)
  decide('H1')
  assert.equal(status('H1'), 'approved')
  assert.throws(() => join('H1', 'other'))
  assert.equal(member('other'), undefined)
  join('H1')
  assert.equal(status('H1'), 'joined')
  assert.equal(member('qa').parent, 'worker')
  assert.equal(member('qa').canRequest, false)
  assert.throws(() => request('H2', 'reviewer', 'qa'))
})

test('rejection prevents joining and a second approval', (t) => {
  const { status, allow, request, decide, join } = fixture(t)()
  allow(true)
  request('H1')
  decide('H1', 'lead', 'reject')
  assert.equal(status('H1'), 'rejected')
  assert.throws(() => decide('H1'))
  assert.throws(() => join('H1'))
  assert.equal(status('H1'), 'rejected')
})

test('disabling hiring cancels pending and approved requests permanently', (t) => {
  const { status, allow, request, decide, join, member } = fixture(t)()
  allow(true)
  request('H1')
  decide('H1')
  request('H2', 'reviewer')
  allow(false)
  assert.equal(member('worker').canRequest, false)
  assert.equal(status('H1'), 'cancelled')
  assert.equal(status('H2'), 'cancelled')
  allow(true)
  assert.throws(() => join('H1'))
  assert.throws(() => decide('H2'))
})

test('requests, permissions and approvals stay in their project', (t) => {
  const project = fixture(t)
  const app = project(),
    docs = project('Docs')
  app.allow(true)
  app.request('H1')
  assert.throws(() => docs.request('H1'))
  assert.throws(() => docs.decide('H1'))
  docs.allow(true)
  docs.request('H1')
  app.decide('H1')
  assert.throws(() => docs.join('H1'))
  assert.equal(docs.status('H1'), 'pending')
  app.join('H1')
  assert.equal(docs.member('qa'), undefined)
  assert.equal(app.status('H1'), 'joined')
})

test('a nested request goes to the direct supervisor', (t) => {
  const { allow, request, decide, join, member, status } = fixture(t)()
  allow(true)
  request('H1')
  decide('H1')
  join('H1')
  allow(true, 'worker', 'qa')
  request('H2', 'reviewer', 'qa')
  assert.throws(() => decide('H2', 'lead'))
  decide('H2', 'worker')
  join('H2', 'reviewer', 'qa')
  assert.equal(member('reviewer').parent, 'qa')
  assert.equal(member('reviewer').canRequest, false)
  assert.equal(status('H2'), 'joined')
})

test('dashboard human can override the hiring policy and decide a request', (t) => {
  const { allow, request, decide, join, status } = fixture(t)()
  allow(true, 'human')
  request('H1')
  decide('H1', 'human')
  join('H1')
  assert.equal(status('H1'), 'joined')
})

test('a reserved identity cannot skip the approved hiring flow or change its scope', (t) => {
  const { run, allow, request, decide, join, member, status } = fixture(t)()
  allow(true)
  request('H1')
  const qa = { agent: 'qa', name: 'QA' }
  assert.throws(() => run('join_team', qa))
  assert.throws(() => request('H2', 'qa'))
  decide('H1')
  assert.throws(() => join('H1', 'qa', 'lead'))
  assert.throws(() =>
    run('join_team', {
      ...qa,
      parent: 'worker',
      hireId: 'H1',
      specialty: 'Unrelated',
    }),
  )
  assert.equal(status('H1'), 'approved')
  join('H1')
  assert.throws(() => run('join_team', { ...qa, parent: 'lead' }))
  assert.equal(member('qa').parent, 'worker')
})
