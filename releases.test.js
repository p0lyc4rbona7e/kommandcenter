import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { workspace } from './workspace.js'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'kc-release-'))
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const db = workspace(cwd, {
    profile: () => ({ git: true, cwd, version: 'v1.2.3' }),
    status: () => undefined,
    notify: () => {},
  })
  t.after(() => {
    db.close()
    rmSync(cwd, { recursive: true, force: true })
  })
  const run = (key, args = {}) => db.run(key, { project: 'App', ...args })
  const configure = (values) => run('configure', { values })
  run('create_project')
  for (const agent of ['lead', 'dev']) run('join_team', { agent, name: agent })
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Tests')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'tag.gpgsign', 'false')
  const commit = (message) => git('commit', '--allow-empty', '-qm', message)
  commit('initial')
  git('tag', 'v1.2.3')
  const plan = (args = {}) => run('release_plan', args)
  const publish = (agent = 'lead', token = plan().token) =>
    run('release_publish', { agent, token })
  function merge(message) {
    git('switch', '-q', '-c', 'topic')
    commit(message)
    git('switch', '-q', 'main')
    const { id, sourceHead, targetHead } = run('git_open', {
      agent: 'dev',
      title: message,
      source: 'topic',
      target: 'main',
    })
    run('git_review', {
      agent: 'lead',
      id,
      sourceHead,
      targetHead,
      text: 'Verified',
      decision: 'approve',
    })
    return run('git_merge', { agent: 'lead', id })
  }
  return { run, db, configure, cwd, git, commit, plan, publish, merge }
}

test('commit timing and release settings inherit and reset, human-only mode is enforced', (t) => {
  const { run, db, configure, cwd, plan, publish } = fixture(t)
  db.run('configure', { values: { commitMode: 'human', releaseMode: 'human' } })
  const args = { agent: 'dev', paths: ['file.txt'], message: 'fix: repair' }
  writeFileSync(join(cwd, 'file.txt'), 'repair')
  assert.throws(() => run('git_commit', args), /dashboard/)
  configure({ commitMode: 'handoff' })
  assert.match(
    run('start_here', { agent: 'dev' }).nextActions.join(' '),
    /Batch verified/,
  )
  run('git_commit', args)
  assert.equal(plan().version, 'v1.2.4')
  assert.throws(() => publish(), /Human approval/)
  configure({ releaseMode: 'off' })
  assert.throws(() => publish('human'), /off/)
  configure({})
  assert.equal(run('settings').effective.commitMode, 'human')
  assert.equal(publish('human').version, 'v1.2.4')
})
test('manager publishes a verified milestone with tag, card and immutable history', (t) => {
  const { commit, run, plan, git, publish, db } = fixture(t)
  commit('fix: issue')
  const prior = plan()
  commit('feat(editor): shortcuts')
  assert.throws(() => publish('lead', prior.token), /changed/)
  assert.throws(() => publish('dev'), /manager/)
  const r = publish()
  assert.equal(r.version, 'v1.3.0')
  assert.equal(r.commitCount, 2)
  assert.equal(git('rev-parse', r.version), r.head)
  assert.equal(run('board').release, r.version)
  assert.equal(db.list()[0].release, r.version)
  assert.match(run('board').cards[0].content, /shortcuts/)
  assert.deepEqual(run('release_history')[0], r)
  assert.throws(() => publish(), /No unreleased/)
  commit('fix: second')
  assert.equal(plan().version, 'v1.3.1')
  assert.equal(plan().commitCount, 1)
})
test('approved merges auto-release changes, capturing PR and contributors', (t) => {
  const { configure, merge, run } = fixture(t)
  configure({ releaseMode: 'merge' })
  const result = merge('feat: search')
  assert.equal(result.release?.version, 'v1.3.0', result.releaseDeferred)
  assert.equal(result.release.pulls[0].id, result.id)
  assert.ok(result.release.contributors.includes('dev'))
  assert.equal(run('board').release, 'v1.3.0')
})
test('breaking changes require dashboard approval even during auto-merge', (t) => {
  const { configure, merge, run, plan, publish, git } = fixture(t)
  configure({ releaseMode: 'merge' })
  const r = merge('feat!: replace API')
  assert.match(r.releaseDeferred, /approval|Versions/)
  assert.equal(git('rev-parse', 'HEAD'), r.mergeHead)
  assert.equal(plan({ bump: 'patch' }).version, 'v2.0.0')
  assert.throws(() => publish(), /Human approval/)
  assert.equal(run('release_history').length, 0)
  assert.equal(publish('human').version, 'v2.0.0')
})
test('internal-only changes skip auto-release and dirty checkouts block publishing', (t) => {
  const { configure, merge, publish, cwd, run } = fixture(t)
  configure({ releaseMode: 'merge' })
  assert.ok(merge('docs: add examples').releaseDeferred)
  assert.equal(run('release_history').length, 0)
  writeFileSync(join(cwd, 'dirty'), 'pending')
  assert.throws(() => publish('human'), /working tree/)
})
test('test evidence must match commit and suite revision, stale tags cannot be replaced', (t) => {
  const { configure, commit, run, git, publish, plan } = fixture(t)
  configure({ releaseChecks: 'required' })
  run('save_suite', { id: 'checks', title: 'Checks', command: 'npm test' })
  const report = (status) =>
    run('test_results', {
      id: 'checks',
      agent: 'dev',
      revision: 1,
      commit: git('rev-parse', 'HEAD'),
      results: [{ name: 'test', status }],
    })
  report('passed')
  commit('fix: issue')
  assert.throws(() => publish(), /suite/)
  report('failed')
  assert.throws(() => publish(), /failed/)
  report('passed')
  assert.equal(plan().tests[0].passed, 1)
  publish()
  git('tag', '-d', 'v1.2.4')
  assert.throws(() => publish(), /missing/)
})
test('tag collision leaves the other branch and release history untouched', (t) => {
  const { git, commit, run, publish } = fixture(t)
  git('switch', '-q', '-c', 'other')
  commit('fix: unrelated')
  git('tag', 'v1.2.4')
  git('switch', '-q', 'main')
  commit('fix: issue')
  assert.throws(() => publish(), /exists|reference/)
  assert.equal(git('rev-parse', 'v1.2.4'), git('rev-parse', 'other'))
  assert.equal(run('release_history').length, 0)
  assert.equal(run('board').cards.length, 0)
})
test('a gated auto-release waits for successful tests on that exact merge', (t) => {
  const { configure, merge, run } = fixture(t)
  configure({ releaseMode: 'merge', releaseChecks: 'required' })
  run('save_suite', { id: 'test', title: 'Checks', command: 'npm test' })
  const result = merge('fix: address issue')
  assert.match(result.releaseDeferred, /suite/)
  const report = (commit, status) =>
    run('test_results', {
      id: 'test',
      agent: 'dev',
      revision: 1,
      commit,
      results: [{ name: 'unit', status }],
    })
  report(result.targetHead, 'passed')
  report(result.mergeHead, 'failed')
  assert.equal(run('release_history').length, 0)
  assert.equal(report(result.mergeHead, 'passed').release.version, 'v1.2.4')
  report(result.mergeHead, 'passed')
  assert.equal(run('release_history').length, 1)
})
