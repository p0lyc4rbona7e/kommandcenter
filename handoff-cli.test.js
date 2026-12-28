import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { gitHandoff, verifyTransfer } from './handoff-cli.js'
import { workspace } from './workspace.js'
import { ensureTaskWorktree } from './worktrees.js'
import { runTurn } from './device-cli.js'

test('two independent clones exchange published work at an exact commit, preserving both checkouts', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kc-offices-'))
  const db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const run = (key, args = {}) => db.run(key, { project: 'Orbit', ...args })
  run('create_project')
  for (const agent of ['lead', 'east', 'west'])
    run('join_team', { agent, name: agent })
  run('task', {
    id: 'T',
    owner: 'east',
    status: 'active',
    title: 'Render list',
  })
  const git = (cwd, ...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'user.name=Test',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim()
  const east = join(root, 'east'),
    west = join(root, 'west'),
    upstream = join(root, 'team.git')
  git(root, 'init', '--bare', '-b', 'main', upstream)
  git(root, 'clone', upstream, east)
  writeFileSync(join(east, 'app'), 'base')
  git(east, 'add', 'app')
  git(east, 'commit', '-m', 'base')
  git(east, 'push', 'origin', 'main')
  git(root, 'clone', upstream, west)
  const original = git(west, 'rev-parse', 'HEAD')
  git(east, 'switch', '-c', 'feature/list')
  writeFileSync(join(east, 'app'), 'list')
  const offer = () =>
    gitHandoff(
      {
        agent: 'east',
        task: 'T',
        to: 'west',
        summary: 'List UI',
        next: 'Test it',
      },
      run,
      east,
    )
  await assert.rejects(offer(), /outstanding/)
  git(east, 'commit', '-am', 'list')
  await assert.rejects(offer(), /not verified/)
  git(east, 'push', 'origin', 'feature/list')
  const h = await offer()
  assert.equal(h.commit, git(east, 'rev-parse', 'HEAD'))
  const accept = () => gitHandoff({ agent: 'west', accept: h.id }, run, west)
  await assert.rejects(accept(), /not verified/)
  assert.equal(run('board').tasks[0].owner, 'east')
  writeFileSync(join(east, 'app'), 'subsequent change')
  git(east, 'commit', '-am', 'later')
  git(east, 'push', 'origin', 'feature/list')
  git(west, 'fetch', 'origin')
  assert.throws(
    () => verifyTransfer(west, 'https://example.org', 'feature/list', h.commit),
    /alias/,
  )
  assert.equal((await accept()).status, 'accepted')
  const identity = {
    agent: 'west',
    project: 'Orbit',
    device: 'West',
    provider: 'codex',
    mode: 'edit',
    worktree: true,
    session: randomUUID(),
  }
  const job = run('device_poll', { ...identity, action: 'poll' })
  assert.equal(job.transfer.commit, h.commit)
  await assert.rejects(
    runTurn(
      {},
      { ...identity, mode: 'read', worktree: false },
      job,
      ['stub'],
      new AbortController().signal,
    ),
    /worktree/,
  )
  const tree = ensureTaskWorktree(
    west,
    'Orbit',
    'west',
    job.task,
    job.transfer.commit,
  )
  assert.equal(git(tree.path, 'rev-parse', 'HEAD'), h.commit)
  assert.equal(readFileSync(join(tree.path, 'app'), 'utf8'), 'list')
  assert.equal(git(west, 'rev-parse', 'HEAD'), original)
  run('work_update', {
    agent: 'west',
    task: 'T',
    status: 'active',
    progress: 60,
    detail: 'Testing transfer',
  })
  assert.equal(run('board').tasks[0].transfer.commit, h.commit)
})
