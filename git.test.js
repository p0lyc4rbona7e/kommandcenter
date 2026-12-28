import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { gitService, gitTools } from './git.js'
import { z } from 'zod'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'kc-git-'))
  const db = new DatabaseSync(':memory:')
  t.after(() => {
    db.close()
    rmSync(cwd, { recursive: true, force: true })
  })
  db.exec(
    'CREATE TABLE extras(seq INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT,kind TEXT,id TEXT,data TEXT,UNIQUE(project,kind,id))',
  )
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const file = (path, value) => writeFileSync(join(cwd, path), value)
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'KC Test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  file('base', 'base')
  git('add', 'base')
  git('commit', '-qm', 'initial')
  const svc = gitService(db)
  const members = ['manager', 'reviewer', 'member'].map((role) => ({
    agent: role,
    role,
  }))
  const tools = gitTools({ scope: {}, name: z.string() })
  const run = (key, data = {}, project = 'demo') =>
    svc.handle(
      'git_' + key,
      project,
      z
        .object(tools['git_' + key][1])
        .strict()
        .parse(data),
      cwd,
      members,
    )
  const branch = (branch, create = false) =>
    run('branch', { agent: 'member', branch, create })
  const commit = (path) =>
    run('commit', { agent: 'member', paths: [path], message: 'Test' })
  function pull() {
    branch('feature', true)
    file('base', 'new')
    commit('base')
    const { id } = run('open', {
      agent: 'member',
      title: 'Feature',
      source: 'feature',
      target: 'main',
    })
    const review = (decision = 'approve', agent = 'reviewer') => {
      const { sourceHead, targetHead } = run('diff', { id })
      return run('review', {
        id,
        sourceHead,
        targetHead,
        agent,
        decision,
        text: 'Inspected changes',
      })
    }
    const merge = (agent = 'manager') => run('merge', { id, agent })
    return { id, review, merge }
  }
  return { cwd, git, file, run, branch, commit, pull }
}

test('Git commits only explicit literal files and preserves unrelated staged changes', (t) => {
  const { file, git, run, commit, branch } = fixture(t)
  file('base', 'modified')
  git('add', 'base')
  file('-name[1]', 'selected')
  file('unrelated', 'other')
  assert.throws(() => branch('topic', true), /changes/)
  for (const path of [
    '.',
    '../parent',
    '*',
    ':(glob)*',
    '--all',
    '.git/config',
  ])
    assert.throws(() => commit(path))
  commit('-name[1]')
  assert.equal(git('show', '--name-only', '--format=', 'HEAD'), '-name[1]')
  assert.equal(git('diff', '--cached', '--name-only'), 'base')
  assert.equal(run('status').changes.length, 2)
})

test('local review and merge require independent approval for current heads', (t) => {
  const { file, run, commit, branch, pull, git } = fixture(t)
  assert.throws(() => branch('--orphan', true))
  const { id, review, merge } = pull()
  assert.throws(() => run('diff', { id }, 'elsewhere'))
  const { sourceHead, targetHead, diff } = run('diff', { id })
  assert.match(diff, /\+new/)
  assert.throws(() => review('approve', 'member'), /separate/)
  assert.equal(review('changes').status, 'changes')
  review('request', 'member')
  review()
  file('extra', 'more')
  commit('extra')
  assert.equal(run('status').pulls[0].stale, true)
  assert.throws(
    () =>
      run('review', {
        id,
        sourceHead,
        targetHead,
        agent: 'reviewer',
        decision: 'approve',
        text: 'Old',
      }),
    /Stale/,
  )
  assert.throws(() => review(), /Stale/)
  branch('main')
  assert.throws(() => merge(), /approval/)
  review('request', 'member')
  review()
  assert.throws(() => merge('member'), /manager/)
  assert.equal(merge().status, 'merged')
  assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', 'feature'))
  assert.match(run('diff', { id }).diff, /more/)
})

test('divergent branches merge without overwriting intervening changes', (t) => {
  const { file, branch, pull, commit, git } = fixture(t)
  const { review, merge } = pull()
  review()
  branch('main')
  file('other', 'target')
  commit('other')
  assert.throws(() => merge(), /approval/)
  review('request', 'member')
  review()
  merge('reviewer')
  assert.equal(git('show', 'HEAD:base'), 'new')
  assert.equal(git('show', 'HEAD:other'), 'target')
})

test('merge conflicts leave worktree, branch and index untouched', (t) => {
  const { file, branch, pull, commit, git, cwd } = fixture(t)
  const { review, merge } = pull()
  branch('main')
  file('base', 'conflict')
  commit('base')
  const head = git('rev-parse', 'HEAD')
  review('request', 'member')
  review()
  assert.throws(() => merge(), /conflict/)
  assert.equal(git('status', '--porcelain'), '')
  assert.equal(git('rev-parse', 'HEAD'), head)
  assert.equal(readFileSync(join(cwd, 'base'), 'utf8'), 'conflict')
})

test('large diffs are bounded and flagged for further inspection', (t) => {
  const { file, branch, commit, run } = fixture(t)
  branch('large', true)
  file('large.txt', 'A'.repeat(300000))
  commit('large.txt')
  const { id } = run('open', {
    agent: 'member',
    title: 'Large file',
    source: 'large',
    target: 'main',
  })
  const { diff, truncated } = run('diff', { id })
  assert.equal(truncated, true)
  assert.ok(diff.length <= 150000)
})
