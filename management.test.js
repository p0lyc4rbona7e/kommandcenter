import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

const lead = { agent: 'lead', name: 'Nova', specialty: 'Coordination' }
const member = { agent: 'dev', name: 'Ember', specialty: 'Frontend' }
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-management-'))
  const db = workspace(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const run = (key, args = {}) => db.run(key, { project: 'App', ...args })
  run('create_project', { goal: 'Build the dashboard' })
  return { run, db }
}

test('start_here discovers projects and supplies role-aware guidance', (t) => {
  const { db, run } = fixture(t)
  const start = db.run('start_here', {})
  assert.deepEqual(
    start.projects.map((p) => p.project),
    ['App'],
  )
  assert.match(start.next, /join_team/)
  assert.throws(
    () => run('start_here', { project: 'Missing' }),
    /Unknown project/,
  )
  const manager = run('join_team', lead)
  assert.equal(manager.role, 'manager')
  assert.equal(manager.goal, 'Build the dashboard')
  assert.equal(manager.manager, 'lead')
  assert.equal(manager.version, manager.inbox.version)
  const worker = run('join_team', member)
  assert.equal(worker.role, 'member')
  assert.equal(worker.manager, 'lead')
  assert.match(worker.nextActions.join(' '), /lead/)
  run('task', {
    id: 'A',
    title: 'Test component',
    status: 'blocked',
    owner: 'dev',
  })
  run('message', { from: 'human', to: 'all', text: 'How is the test going?' })
  const brief = run('start_here', { agent: 'lead' })
  assert.match(brief.nextActions.join(' '), /triage/i)
  assert.match(brief.nextActions.join(' '), /blocked/i)
  assert.deepEqual(brief.roster.find((r) => r.id === 'dev').assigned, ['A'])
  assert.equal(brief.openTasks[0].status, 'blocked')
  assert.notEqual(brief.version, manager.version)
  assert.deepEqual(run('inbox', { agent: 'lead' }).requests, brief.requests)
})

test('joining resumes a stable identity and rejects a second manager', (t) => {
  const { run } = fixture(t)
  for (const agent of ['human', 'ALL', 'unassigned', '#channel'])
    assert.throws(
      () => run('join_team', { agent, name: 'Reserved' }),
      /Reserved/,
    )
  assert.equal(run('join_team', { ...member, role: 'member' }).role, 'member')
  run('join_team', lead)
  assert.throws(
    () => run('join_team', { ...member, role: 'manager' }),
    /Manager already/,
  )
  const resumed = run('join_team', { agent: 'dev', name: 'Ember' })
  assert.equal(resumed.role, 'member')
  assert.equal(resumed.roster.length, 2)
  assert.equal(resumed.roster.find((r) => r.id === 'dev').role, 'Frontend')
  assert.equal(run('board').members.length, 2)
  run('create_project', { project: 'Other' })
  assert.equal(
    run('join_team', { project: 'Other', ...member }).role,
    'manager',
  )
})

test('triage assigns a human request exactly once and hands it to the worker', (t) => {
  const { run } = fixture(t)
  run('join_team', lead)
  run('join_team', member)
  run('message', { from: 'human', to: 'all', text: 'Fix the dashboard' })
  const [{ seq }] = run('start_here', { agent: 'lead' }).requests
  const request = {
    agent: 'lead',
    seq,
    action: 'assign',
    owner: 'dev',
    title: 'Fix layout',
    detail: 'Verify on mobile',
  }
  const id = 'MSG-' + seq
  assert.equal(run('triage', request).task, id)
  assert.throws(
    () => run('triage', { ...request, title: 'Overwrite' }),
    /already handled/,
  )
  assert.throws(
    () => run('triage', { ...request, action: 'handled' }),
    /already handled/,
  )
  const worker = run('inbox', { agent: 'dev' })
  assert.deepEqual(worker.requests, [])
  assert.equal(worker.tasks.length, 1)
  assert.equal(worker.tasks[0].id, id)
  assert.equal(worker.tasks[0].title, request.title)
  assert.equal(worker.tasks[0].detail, request.detail)
  assert.equal(run('claim_task', { agent: 'dev', id }).status, 'active')
  assert.throws(() => run('claim_task', { agent: 'lead', id }), /not available/)
})

test('progress cannot close with pending human requests, tasks or steering', (t) => {
  const { run } = fixture(t)
  run('join_team', lead)
  run('join_team', member)
  run('progress', { progress: 75 })
  const close = () => run('progress', { progress: 100 })
  const blocked = () => {
    assert.throws(close, /Unresolved work/)
    assert.equal(run('board').progress.progress, 75)
  }
  run('message', { from: 'human', to: 'lead', text: 'Any update?' })
  blocked()
  const [{ seq }] = run('board').requests
  const handled = { agent: 'lead', seq, action: 'handled' }
  assert.throws(() => run('triage', handled), /reason/)
  run('message', {
    from: 'lead',
    to: 'human',
    replyTo: seq,
    text: 'Testing now',
  })
  run('triage', { ...handled, detail: 'Answered in chat' })
  assert.throws(
    () => run('triage', { ...handled, detail: 'Second reply' }),
    /already handled/,
  )
  assert.deepEqual(run('board').tasks, [])
  const task = { id: 'A', title: 'Check mobile', owner: 'dev' }
  run('task', { ...task, status: 'active' })
  blocked()
  run('task', { ...task, status: 'done' })
  const { id } = run('steer', { to: 'dev', text: 'Check portrait orientation' })
  blocked()
  run('acknowledge', { agent: 'dev', id, reply: 'Verified portrait mode' })
  close()
  assert.equal(run('board').progress.progress, 100)
})

test('old untriaged requests survive more than 100 newer chat events', (t) => {
  const { run } = fixture(t)
  run('join_team', lead)
  run('message', { from: 'human', to: 'lead', text: 'Important old request' })
  const [{ seq }] = run('board').requests
  for (let i = 0; i < 107; i++)
    run('message', { from: 'lead', to: 'all', text: 'Update ' + i })
  run('message', { from: 'human', to: 'lead', text: 'Recent request' })
  const b = run('board')
  assert.equal(b.events.length, 100)
  assert.ok(!b.events.some((e) => e.seq === seq))
  assert.deepEqual(
    b.requests.map((r) => r.text),
    ['Important old request', 'Recent request'],
  )
  assert.deepEqual(run('start_here', { agent: 'lead' }).requests, b.requests)
  assert.throws(
    () =>
      run('triage', { agent: 'lead', seq: b.events[1].seq, action: 'assign' }),
    /does not exist/,
  )
  run('create_project', { project: 'Other' })
  run('join_team', { project: 'Other', ...lead })
  assert.throws(
    () =>
      run('triage', { project: 'Other', agent: 'lead', seq, action: 'assign' }),
    /does not exist/,
  )
  run('triage', { agent: 'lead', seq, action: 'assign', owner: 'lead' })
  assert.equal(run('board').tasks[0].detail, 'Important old request')
  assert.equal(run('board').requests.length, 1)
})

test('work_update keeps a single linked post and card, including zero and verified completion', (t) => {
  const { run } = fixture(t)
  const brief = run('join_team', lead)
  assert.match(brief.nextActions.join(' '), /No overall percentage/)
  assert.match(brief.nextActions.join(' '), /Board empty/)
  const first = {
    agent: 'lead',
    task: 'T',
    title: 'Build',
    criteria: 'Pass tests',
    status: 'active',
    progress: 0,
    detail: 'Starting',
    overall: 0,
    overview: 'Kickoff',
  }
  const r = run('work_update', first)
  const now = run('start_here', { agent: 'lead' })
  assert.equal(now.progress.progress, 0)
  assert.equal(now.progress.detail, 'Kickoff')
  assert.doesNotMatch(
    now.nextActions.join(' '),
    /Board empty|No overall percentage/,
  )
  const end = run('work_update', {
    agent: 'lead',
    task: 'T',
    status: 'done',
    progress: 100,
    overall: 100,
    detail: 'Verified',
  })
  assert.equal(r.post, end.post)
  const b = run('board')
  assert.equal(b.tasks[0].detail, 'Pass tests')
  assert.equal(b.tasks[0].status, 'done')
  assert.equal(b.agents[0].progress, 100)
  assert.equal(b.cards.length, 1)
  assert.deepEqual(b.cards[0].tasks, ['T'])
  assert.deepEqual(b.cards[0].agents, ['lead'])
  assert.equal(b.posts.length, 1)
  assert.match(b.posts[0].text, /100%.*Verified/)
})

test('checkpoints require ownership, preserve review policy and roll back on premature closure', (t) => {
  const { run } = fixture(t)
  const update = {
    agent: 'dev',
    task: 'T',
    status: 'active',
    progress: 35,
    detail: 'Building',
  }
  assert.throws(() => run('work_update', update), /join_team/)
  run('join_team', lead)
  run('join_team', member)
  run('task', { id: 'T', title: 'Feature', owner: 'dev', status: 'todo' })
  assert.throws(() => run('work_update', { ...update, overall: 70 }), /manager/)
  assert.throws(
    () => run('work_update', { ...update, agent: 'lead', overall: 50 }),
    /available/,
  )
  run('configure', {
    values: { posts: false, cards: false, reviewFrequency: 'always' },
  })
  run('work_update', update)
  const b = run('board')
  assert.equal(b.tasks[0].status, 'active')
  assert.equal(b.posts.length + b.cards.length, 0)
  assert.throws(
    () => run('work_update', { ...update, status: 'done', progress: 100 }),
    /Review required/,
  )
  assert.throws(
    () =>
      run('work_update', {
        ...update,
        agent: 'lead',
        task: 'B',
        title: 'Extra',
        criteria: 'Tests',
        overall: 100,
      }),
    /Unresolved work/,
  )
  assert.deepEqual(run('board'), b)
})

test('finishing a task restores the percentage of other active work', (t) => {
  const { run } = fixture(t)
  run('join_team', lead)
  const start = {
    agent: 'lead',
    title: 'Design',
    criteria: 'Test',
    status: 'active',
    progress: 30,
    detail: 'Initial',
    overall: 10,
  }
  run('work_update', { ...start, task: 'one' })
  run('work_update', { ...start, task: 'two', progress: 80 })
  run('work_update', {
    agent: 'lead',
    task: 'two',
    status: 'done',
    progress: 100,
    detail: 'Tested',
    overall: 60,
  })
  const b = run('board')
  assert.equal(b.agents[0].progress, 30)
  assert.equal(b.agents[0].status, 'active')
  assert.equal(b.tasks.find((t) => t.id === 'one').progress, 30)
})
