import test from 'node:test'
import assert from 'node:assert/strict'
import {
  realpathSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { workspace } from './workspace.js'
import { ensureTaskWorktree } from './worktrees.js'

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kc worktree-')))
  const cwd = join(root, 'repo')
  mkdirSync(cwd)
  const db = workspace(root, {
    profile: () => ({ git: true, cwd }),
    status: () => undefined,
    notify() {},
  })
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const git = (dir, ...args) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim()
  git(cwd, 'init', '-q', '-b', 'main')
  git(cwd, 'config', 'user.name', 'Test')
  git(cwd, 'config', 'user.email', 'test@example.invalid')
  git(cwd, 'config', 'commit.gpgsign', 'false')
  writeFileSync(join(cwd, 'base'), 'initial')
  writeFileSync(join(cwd, '.gitignore'), 'cache/\n')
  git(cwd, 'add', 'base', '.gitignore')
  git(cwd, 'commit', '-qm', 'initial')
  const run = (key, data = {}) => db.run(key, { project: 'demo', ...data })
  run('create_project')
  for (const agent of ['lead', 'dev', 'other'])
    run('join_team', { agent, name: agent })
  const task = { id: 'T', owner: 'dev', title: 'Testing', status: 'active' }
  run('task', task)
  const finish = () => run('task', { ...task, status: 'done' })
  const create = (agent = 'lead') =>
    run('git_worktree_create', { agent, task: 'T' })
  const remove = (head, agent = 'lead') =>
    run('git_worktree_remove', { agent, task: 'T', head })
  return { root, cwd, git, run, finish, create, remove }
}

test('manager creates from committed HEAD and reuses the exact device checkout', (t) => {
  const { cwd, run, create, git } = fixture(t)
  writeFileSync(join(cwd, 'base'), 'local changes')
  assert.throws(() => create('dev'), /manager/)
  const item = create()
  assert.equal(item.created, true)
  assert.equal(create().created, false)
  assert.equal(ensureTaskWorktree(cwd, 'demo', 'dev', 'T').path, item.path)
  assert.throws(
    () => ensureTaskWorktree(cwd, 'demo', 'other', 'T'),
    /ownership/,
  )
  assert.equal(readFileSync(join(item.path, 'base'), 'utf8'), 'initial')
  assert.equal(git(cwd, 'branch', '--show-current'), 'main')
  assert.equal(run('git_worktrees').worktrees[0].branch, item.branch)
  assert.equal(run('git_status', { task: 'T', agent: 'dev' }).changes.length, 0)
  assert.throws(() => run('git_status', { task: 'T', agent: 'other' }), /own/)
  const separate = ensureTaskWorktree(cwd, '../other', '../dev', '../../file')
  assert.equal(dirname(dirname(separate.path)), dirname(cwd))
  assert.notEqual(item.path, separate.path)
  assert.equal(run('git_worktrees').worktrees.length, 1)
})

test('task-scoped commits preserve root and cleanup preserves branch', (t) => {
  const { cwd, run, finish, create, remove, git } = fixture(t)
  const { path, branch, head } = create()
  assert.throws(() => remove(head), /Finish/)
  writeFileSync(join(path, 'base'), 'new')
  const change = {
    agent: 'dev',
    task: 'T',
    paths: ['base'],
    message: 'fix: test',
  }
  assert.throws(() => run('git_commit', { ...change, agent: 'other' }))
  const next = run('git_commit', change).head
  assert.notEqual(next, head)
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), head)
  finish()
  assert.throws(() => remove(head), /Refresh/)
  assert.throws(() => remove(next, 'dev'), /manager/)
  remove(next)
  assert.equal(existsSync(path), false)
  assert.equal(git(cwd, 'rev-parse', branch), next)
  assert.equal(run('git_worktrees').worktrees.length, 0)
})

test('cleanup protects ignored, untracked, modified and staged files', (t) => {
  const { finish, create, remove, git } = fixture(t)
  const { path, head } = create()
  finish()
  mkdirSync(join(path, 'cache'))
  for (const file of ['cache/test', 'test']) {
    writeFileSync(join(path, file), 'preserve')
    assert.throws(() => remove(head), /Preserve/)
    assert.equal(readFileSync(join(path, file), 'utf8'), 'preserve')
    rmSync(join(path, file))
  }
  writeFileSync(join(path, 'base'), 'edited')
  assert.throws(() => remove(head), /Preserve/)
  git(path, 'add', 'base')
  assert.throws(() => remove(head), /Preserve/)
})

test('changed branches and locked checkouts cannot be reused or removed', (t) => {
  const { cwd, create, finish, remove, git } = fixture(t)
  const { path, head } = create()
  git(cwd, 'worktree', 'lock', path)
  assert.throws(() => create(), /ownership/)
  git(cwd, 'worktree', 'unlock', path)
  git(path, 'switch', '-q', '-c', 'unexpected')
  assert.throws(() => ensureTaskWorktree(cwd, 'demo', 'dev', 'T'), /ownership/)
  finish()
  assert.throws(() => remove(head))
  assert.equal(existsSync(path), true)
})

test(
  'symlink replacement is never followed for worktree cleanup',
  { skip: process.platform === 'win32' },
  (t) => {
    const { cwd, finish, create, remove } = fixture(t)
    const { path, head } = create()
    renameSync(path, path + '.moved')
    symlinkSync(cwd, path)
    assert.throws(() => create())
    finish()
    assert.throws(() => remove(head))
    assert.equal(readFileSync(join(cwd, 'base'), 'utf8'), 'initial')
  },
)

test('a handoff pins a local commit, never an abbreviated ref, tag, blob or missing object', (t) => {
  const { cwd, git, run } = fixture(t)
  const transferred = git(cwd, 'rev-parse', 'HEAD')
  const blob = git(cwd, 'rev-parse', 'HEAD:base')
  git(cwd, 'tag', '-a', 'checkpoint', '-m', 'tag')
  const tag = git(cwd, 'rev-parse', 'refs/tags/checkpoint')
  const checkout = (sha) => ensureTaskWorktree(cwd, 'demo', 'dev', 'T', sha)
  for (const bad of [
    null,
    '',
    'HEAD',
    '--help',
    transferred.slice(0, 8),
    blob,
    tag,
    'a'.repeat(40),
    'b'.repeat(64),
  ])
    assert.throws(() => checkout(bad), /commit/)
  assert.equal(run('git_worktrees').worktrees.length, 0)
  writeFileSync(join(cwd, 'base'), 'later')
  git(cwd, 'commit', '-qam', 'later')
  const later = git(cwd, 'rev-parse', 'HEAD')
  const linked = checkout(transferred)
  assert.equal(linked.head, transferred)
  assert.equal(readFileSync(join(linked.path, 'base'), 'utf8'), 'initial')
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), later)
  assert.throws(() => checkout(later), /does not match/)
  writeFileSync(join(linked.path, 'base'), 'local change')
  assert.throws(() => checkout(transferred), /local changes/)
  assert.equal(readFileSync(join(linked.path, 'base'), 'utf8'), 'local change')
  git(linked.path, 'commit', '-qam', 'local work')
  const resumed = checkout(transferred)
  assert.equal(resumed.created, false)
  assert.equal(resumed.head, git(linked.path, 'rev-parse', 'HEAD'))
  assert.notEqual(resumed.head, transferred)
  assert.throws(() => checkout(later), /does not match/)
})

test('linked roots cannot create a second checkout for a different owner of the same task', (t) => {
  const { cwd, root, git, create } = fixture(t)
  const linked = join(root, 'second')
  git(cwd, 'worktree', 'add', '-q', '-b', 'another', linked, 'HEAD')
  const managed = create()
  assert.equal(
    ensureTaskWorktree(linked, 'demo', 'dev', 'T').path,
    managed.path,
  )
  assert.throws(
    () => ensureTaskWorktree(linked, 'demo', 'other', 'T'),
    /ownership/,
  )
})

test('manager creation selects task transfer metadata instead of current HEAD', async (t) => {
  const { manageWorktree } = await import('./worktrees.js')
  const { cwd, git } = fixture(t)
  const commit = git(cwd, 'rev-parse', 'HEAD')
  git(cwd, 'commit', '--allow-empty', '-qm', 'later')
  const create = (sha) =>
    manageWorktree(
      'git_worktree_create',
      cwd,
      'demo',
      { task: 'T' },
      'manager',
      [{ agent: 'dev' }],
      [{ id: 'T', owner: 'dev', status: 'active', transfer: { commit: sha } }],
    )
  assert.throws(() => create('c'.repeat(40)), /unavailable/)
  const item = create(commit)
  assert.equal(item.head, commit)
  assert.equal(item.base, commit)
  assert.throws(() => create(git(cwd, 'rev-parse', 'HEAD')), /does not match/)
})
