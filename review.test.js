import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kc-review-'))
  const db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  function team(project, owner = 'dev') {
    const run = (key, args = {}) => db.run(key, { project, ...args })
    run('create_project')
    for (const [agent, name, role] of [
      ['lead', 'Nova', 'manager'],
      ['dev', 'Ember', 'member'],
      ['qa', 'Luna', 'reviewer'],
    ]) {
      run('join_team', { agent, name, role })
    }
    const task = {
      id: 'T1',
      owner,
      title: 'Check dashboard',
      detail: 'Verify on mobile',
    }
    const update = (status) => run('task', { ...task, status })
    update('active')
    const board = () => run('board')
    return {
      board,
      task: () => board().tasks.find((item) => item.id === task.id),
      status: (id) => board().agents.find((a) => a.id === id).status,
      mode: () => run('settings').effective.reviewMode,
      configure: (reviewMode) =>
        run('configure', {
          values: reviewMode ? { reviewMode, reviewFrequency: 'always' } : {},
        }),
      request: (to = 'auto') =>
        run('review', {
          task: task.id,
          decision: 'request',
          from: owner,
          to,
          text: 'Mobile checks passed',
        }),
      respond: (from, decision = 'approve') =>
        run('review', {
          task: task.id,
          decision,
          from,
          to: owner,
          text: decision === 'approve' ? 'Verified' : 'Fix narrow layout',
        }),
      update,
      done: () => update('done'),
    }
  }
  return {
    team,
    defaults: (reviewMode) =>
      db.run('configure', {
        values: { reviewMode, reviewFrequency: 'always' },
      }),
  }
}

test('optional review allows direct completion but respects explicit requests', (t) => {
  const { team } = fixture(t)
  const direct = team('Direct')
  assert.equal(direct.mode(), 'optional')
  direct.done()
  assert.equal(direct.task().status, 'done')
  const explicit = team('Explicit')
  explicit.request('qa')
  assert.throws(explicit.done, /review|approv/i)
  explicit.respond('qa')
  explicit.done()
  assert.equal(explicit.task().status, 'done')
})

for (const [mode, owner, reviewer] of [
  ['manager', 'dev', 'lead'],
  ['manager', 'lead', 'human'],
  ['peer', 'dev', 'qa'],
  ['self', 'dev', 'dev'],
  ['human', 'dev', 'human'],
]) {
  test(`${mode} review routes ${owner} to ${reviewer} and requires approval`, (t) => {
    const { team } = fixture(t)
    const app = team('Demo', owner)
    app.configure(mode)
    assert.throws(app.done, /review|approv/i)
    app.request()
    assert.equal(app.task().reviewer, reviewer)
    assert.equal(app.task().review, 'request')
    assert.equal(
      app.status(owner),
      reviewer === owner ? 'self review' : 'under review',
    )
    if (reviewer !== owner && reviewer !== 'human')
      assert.equal(app.status(reviewer), 'reviewing')
    assert.throws(app.done, /review|approv/i)
    app.respond(reviewer)
    assert.equal(app.task().review, 'approve')
    app.done()
    assert.equal(app.task().status, 'done')
    assert.ok(
      !app
        .board()
        .agents.some((a) =>
          ['reviewing', 'self review', 'under review'].includes(a.status),
        ),
    )
  })
}

test('workspace defaults reroute inherited requests, preserve overrides and apply after reset', (t) => {
  const { team, defaults } = fixture(t)
  defaults('manager')
  const inherited = team('Inherited')
  const custom = team('Custom')
  custom.configure('peer')
  assert.equal(inherited.mode(), 'manager')
  assert.equal(custom.mode(), 'peer')
  inherited.request()
  custom.request()
  assert.equal(inherited.task().reviewer, 'lead')
  assert.equal(custom.task().reviewer, 'qa')
  defaults('human')
  assert.equal(inherited.mode(), 'human')
  assert.equal(inherited.task().reviewer, 'human')
  assert.notEqual(inherited.status('lead'), 'reviewing')
  assert.equal(custom.task().reviewer, 'qa')
  assert.throws(() => inherited.respond('lead'), /review|request|assign/i)
  assert.equal(inherited.task().review, 'request')
  custom.configure()
  assert.equal(custom.mode(), 'human')
  assert.equal(custom.task().reviewer, 'human')
  assert.throws(() => custom.respond('qa'), /review|request|assign/i)
  inherited.respond('human')
  custom.respond('human')
  inherited.done()
  custom.done()
})

test('switching pending reviews updates agent status and invalidates earlier reviewers', (t) => {
  const app = fixture(t).team('Demo')
  app.configure('manager')
  app.request()
  app.configure('self')
  assert.equal(app.task().reviewer, 'dev')
  assert.equal(app.status('dev'), 'self review')
  assert.notEqual(app.status('lead'), 'reviewing')
  assert.throws(() => app.respond('lead'), /review|request|assign/i)
  app.configure('peer')
  assert.equal(app.task().reviewer, 'qa')
  assert.equal(app.status('dev'), 'under review')
  assert.equal(app.status('qa'), 'reviewing')
  assert.throws(() => app.respond('dev'), /review|request|assign/i)
  app.respond('qa')
  app.done()
})

test('requested changes and reopened work both require another pass', (t) => {
  const app = fixture(t).team('Rework')
  app.configure('peer')
  app.request()
  app.respond('qa', 'changes')
  assert.equal(app.task().status, 'active')
  assert.equal(app.task().review, 'changes')
  assert.notEqual(app.status('qa'), 'reviewing')
  assert.throws(app.done, /review|approv/i)
  assert.throws(() => app.respond('qa'), /review|request|assign/i)
  app.request()
  app.respond('qa')
  app.done()
  app.update('active')
  assert.throws(app.done, /review|approv/i)
  app.request()
  app.respond('qa')
  app.done()
  assert.equal(app.task().status, 'done')
})
