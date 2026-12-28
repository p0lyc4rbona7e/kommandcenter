import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

function fixture(t, workers) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-retire-'))
  const db = workspace(dir, workers)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (key, data = {}) => db.run(key, { project: 'test', ...data })
  run('create_project')
  for (const agent of ['lead', 'dev', 'peer'])
    run('join_team', { agent, name: agent })
  const remove = (agent = 'lead', member = 'dev') =>
    run('remove_agent', { agent, member, reason: 'Scope completed' })
  return { run, remove }
}

test('only the manager or dashboard may retire unused members, preserving history', (t) => {
  const { run, remove } = fixture(t)
  run('message', { from: 'dev', to: 'all', text: 'Ready' })
  run('profile', { id: 'dev', name: 'Atlas', avatar: 5 })
  run('group', { id: 'allies', name: 'Allies', members: ['dev', 'peer'] })
  run('task', { id: 'A', title: 'Check', owner: 'dev', status: 'done' })
  run('skill_identity', { agent: 'dev' })
  assert.throws(() => remove('peer'), /manager/)
  assert.throws(() => remove('dev'), /manager/)
  assert.throws(() => remove('human', 'lead'), /non-manager/)
  remove()
  const b = run('board')
  assert.equal(b.agents.length, 2)
  assert.equal(b.members.length, 2)
  assert.equal(b.retired[0].name, 'Atlas')
  assert.equal(b.retired[0].avatar, 5)
  assert.equal(b.events[0].text, 'Ready')
  assert.equal(b.events[0].from, 'dev')
  assert.equal(b.tasks[0].owner, 'dev')
  assert.deepEqual(b.groups[0].members, ['peer'])
  assert.deepEqual(b.skillIdentities, [])
  assert.throws(
    () => run('join_team', { agent: 'dev', name: 'New' }),
    /Retired/,
  )
  assert.throws(
    () =>
      run('agent_status', {
        id: 'dev',
        name: 'New',
        role: 'member',
        status: 'active',
        progress: 1,
      }),
    /Retired/,
  )
  assert.throws(
    () => run('message', { from: 'dev', to: 'all', text: 'After' }),
    /Retired/,
  )
  remove('human', 'peer')
  assert.equal(run('board').members.length, 1)
  run('create_project', { project: 'other' })
  run('join_team', { project: 'other', agent: 'dev', name: 'Dev' })
  assert.equal(run('board', { project: 'other' }).members.length, 1)
})

test('open assignments, reviews and steering block retirement until resolved', (t) => {
  const { run, remove } = fixture(t)
  const task = { id: 'T', owner: 'dev', title: 'Build', status: 'active' }
  run('task', task)
  assert.throws(() => remove(), /open tasks/)
  run('task', { ...task, owner: 'peer' })
  run('review', {
    task: 'T',
    from: 'peer',
    to: 'dev',
    decision: 'request',
    text: 'Ready',
  })
  assert.throws(() => remove(), /reviews/)
  run('review', {
    task: 'T',
    from: 'dev',
    to: 'peer',
    decision: 'approve',
    text: 'Verified',
  })
  const request = run('steer', { to: 'dev', text: 'Report outcome' })
  assert.throws(() => remove(), /steering/)
  run('acknowledge', { agent: 'dev', id: request.id, reply: 'Ready' })
  remove()
  assert.equal(run('board').tasks[0].reviewer, 'dev')
  assert.throws(() => run('task', task), /Retired/)
  assert.throws(
    () =>
      run('review', {
        task: 'T',
        from: 'peer',
        to: 'dev',
        decision: 'request',
        text: 'Again',
      }),
    /Retired/,
  )
})

test('retirement requires disconnecting a local binding and prevents later wake requests', (t) => {
  const profile = { agents: [{ id: 'dev' }] }
  const calls = []
  const { run, remove } = fixture(t, {
    profile: () => profile,
    status: () => undefined,
    notify: (event) => calls.push(event),
  })
  assert.throws(() => remove(), /Disconnect/)
  profile.agents = []
  remove()
  assert.throws(
    () => run('message', { from: 'human', to: 'dev', text: 'Hello' }),
    /Retired/,
  )
  assert.throws(
    () =>
      run('message', {
        from: 'human',
        to: 'all',
        mentions: ['dev'],
        text: 'Hello',
      }),
    /Retired/,
  )
  assert.throws(() => run('steer', { to: 'dev', text: 'Report' }), /Retired/)
  assert.equal(calls.length, 0)
})

test('direct reports move to the manager and unused hire permissions are cancelled', (t) => {
  const { run, remove } = fixture(t)
  run('set_hiring', { agent: 'lead', member: 'dev', allowed: true })
  const proposal = {
    id: 'H',
    agent: 'dev',
    child: 'qa',
    name: 'QA',
    specialty: 'Tests',
    deliverable: 'Tests',
    justification: 'Capacity',
    effort: '3h',
  }
  run('request_hire', proposal)
  run('decide_hire', {
    id: 'H',
    agent: 'lead',
    decision: 'approve',
    reason: 'Confirmed',
  })
  run('join_team', { agent: 'qa', name: 'QA', hireId: 'H', parent: 'dev' })
  run('request_hire', { ...proposal, id: 'H2', child: 'qa2' })
  remove()
  const b = run('board')
  assert.equal(b.members.find((m) => m.agent === 'qa').parent, 'lead')
  assert.equal(b.hires.find((h) => h.id === 'H2').status, 'cancelled')
  assert.equal(b.hires.find((h) => h.id === 'H').status, 'joined')
})
