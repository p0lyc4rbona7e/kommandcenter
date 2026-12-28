import { createHash, randomUUID } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { repository } from './git.js'

const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24)
const stat = (path) => lstatSync(path, { throwIfNoEntry: false })
const mismatch =
  'Worktree ownership or branch changed. Inspect the checkout manually.'
const valid = (s) =>
  typeof s === 'string' &&
  s.trim() === s &&
  s.length > 0 &&
  s.length <= 100 &&
  !/\p{Cc}/u.test(s)

export function worktreeTools({ scope, name }) {
  const task = { ...scope, agent: name, task: name }
  return {
    git_worktrees: [
      'List managed local task worktrees for this project.',
      scope,
      null,
    ],
    git_worktree_create: [
      'Manager only. Create or reuse an isolated checkout for an assigned, open task at the transferred commit when supplied, otherwise current HEAD.',
      task,
      'git',
    ],
    git_worktree_remove: [
      'Manager only. Remove a clean completed checkout at its confirmed HEAD. Keep the branch and commits.',
      { ...task, head: name },
      'git',
    ],
  }
}

// Never derive a filesystem component from a raw project, task or agent name.
function context(directory, project) {
  if (!valid(project)) throw Error('Invalid project ID.')
  const repo = repository(directory)
  // Git lists the main checkout first. Linked roots of the same repository
  // must use the same task lock, even when the device starts inside one.
  const primary = repo
    .run(['worktree', 'list', '--porcelain', '-z'])
    .split('\0', 1)[0]
  if (!primary.startsWith('worktree ')) throw Error(mismatch)
  const cwd = realpathSync(primary.slice(9))
  const root = join(dirname(cwd), '.kc-worktrees-' + hash([cwd, project]))
  function checkRoot() {
    const info = stat(root)
    if (!info) return false
    if (
      !info.isDirectory() ||
      realpathSync(root) !== root ||
      (process.platform !== 'win32' &&
        (info.uid !== process.getuid() || info.mode & 0o022))
    )
      throw Error(mismatch)
    return true
  }
  const files = (agent, task) => {
    if (!valid(task) || !valid(agent))
      throw Error('Use valid task and agent IDs.')
    const key = hash([task])
    return { path: join(root, key), marker: join(root, key + '.json'), key }
  }
  const checkouts = () =>
    repo
      .run(['worktree', 'list', '--porcelain', '-z'])
      .split('\0\0')
      .filter(Boolean)
      .map((block) => {
        const lines = block.split('\0')
        return {
          path: resolve(lines[0].slice(9)),
          head: lines.find((s) => s.startsWith('HEAD '))?.slice(5),
          ref: lines.find((s) => s.startsWith('branch '))?.slice(7),
          locked: lines.some((s) => /^(locked|prunable)( |$)/.test(s)),
        }
      })
  function inspect(marker, trees) {
    const info = stat(marker)
    if (!info?.isFile() || info.size > 8192) throw Error(mismatch)
    const { agent, task, branch, base } = JSON.parse(
      readFileSync(marker, 'utf8'),
    )
    const { path, key, marker: expected } = files(agent, task)
    if (
      expected !== marker ||
      typeof branch !== 'string' ||
      !new RegExp('^kc/' + key + '-[0-9a-f]{12}$').test(branch)
    )
      throw Error(mismatch)
    const match = trees.find((t) => t.path === path)
    if (
      !match ||
      match.locked ||
      match.ref !== 'refs/heads/' + branch ||
      !stat(path)?.isDirectory() ||
      realpathSync(path) !== path ||
      !stat(join(path, '.git'))?.isFile()
    )
      throw Error(mismatch)
    const dir = repo.git(
      '-C',
      path,
      'rev-parse',
      '--path-format=absolute',
      '--git-common-dir',
    )
    if (
      realpathSync(dir) !==
        realpathSync(
          repo.git('rev-parse', '--path-format=absolute', '--git-common-dir'),
        ) ||
      repo.git('-C', path, 'symbolic-ref', 'HEAD') !== match.ref ||
      realpathSync(repo.git('-C', path, 'rev-parse', '--show-toplevel')) !==
        path
    )
      throw Error(mismatch)
    return { agent, task, path, branch, base, head: match.head }
  }
  function find(agent, task) {
    const { marker } = files(agent, task)
    if (!checkRoot() || !stat(marker))
      throw Error('No managed checkout for this task.')
    const item = inspect(marker, checkouts())
    if (item.agent !== agent || item.task !== task) throw Error(mismatch)
    return item
  }
  function list() {
    if (!checkRoot()) return []
    const trees = checkouts()
    return readdirSync(root)
      .filter((n) => /^[0-9a-f]{24}\.json$/.test(n))
      .map((n) => {
        try {
          return inspect(join(root, n), trees)
        } catch {
          return { unavailable: true, path: join(root, n.slice(0, -5)) }
        }
      })
  }
  function validateBase(commit) {
    if (
      typeof commit !== 'string' ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commit)
    )
      throw Error('Provide the full Git commit SHA for the handoff.')
    const sha = commit.toLowerCase()
    const size =
      repo.git('rev-parse', '--show-object-format') === 'sha256' ? 64 : 40
    if (
      sha.length !== size ||
      repo.run(['cat-file', '-t', sha], { optional: true })?.trim() !==
        'commit' ||
      repo
        .run(['rev-parse', '--verify', sha + '^{commit}'], { optional: true })
        ?.trim() !== sha
    )
      throw Error(
        'The exact handoff commit is unavailable locally. Sync the repository before retrying.',
      )
    return sha
  }
  function verifyTransfer(item, base, clean = true) {
    if (
      item.head !== base &&
      (item.base !== base ||
        repo.run(['merge-base', '--is-ancestor', base, item.head], {
          optional: true,
        }) === null)
    )
      throw Error(
        'Managed checkout does not match this handoff commit. Inspect the existing worktree.',
      )
    if (
      clean &&
      repo.run([
        '-C',
        item.path,
        'status',
        '--porcelain=v1',
        '--untracked-files=all',
        '--ignore-submodules=none',
        '-z',
      ])
    )
      throw Error(
        'The handoff checkout has local changes. Preserve them before resuming.',
      )
    if (find(item.agent, item.task).head !== item.head) throw Error(mismatch)
  }
  function ensure(agent, task, baseCommit) {
    const transfer =
      baseCommit === undefined ? undefined : validateBase(baseCommit)
    const { marker, path, key } = files(agent, task)
    if (!checkRoot()) mkdirSync(root, { mode: 0o700 })
    checkRoot()
    if (stat(marker)) {
      const item = find(agent, task)
      if (transfer) verifyTransfer(item, transfer)
      return { ...item, created: false }
    }
    if (stat(path) || checkouts().some((t) => t.path === path))
      throw Error(mismatch)
    const base = transfer ?? repo.git('rev-parse', '--verify', 'HEAD^{commit}')
    const branch =
      'kc/' + key + '-' + randomUUID().replaceAll('-', '').slice(0, 12)
    writeFileSync(marker, JSON.stringify({ agent, task, branch, base }), {
      flag: 'wx',
      mode: 0o600,
    })
    try {
      repo.git('worktree', 'add', '-b', branch, path, base)
    } catch (error) {
      if (!stat(path)) unlinkSync(marker)
      throw error
    }
    const item = find(agent, task)
    if (item.head !== base) throw Error(mismatch)
    if (transfer) verifyTransfer(item, transfer)
    return { ...item, created: true }
  }
  function remove(item, head) {
    const { path, agent, task } = item
    if (item.head !== head)
      throw Error('Worktree HEAD changed. Refresh before removing.')
    // Git's own removal check allows ignored files. Explicitly include them here.
    if (
      repo.run([
        '-C',
        path,
        'status',
        '--porcelain=v1',
        '--untracked-files=all',
        '--ignored',
        '--ignore-submodules=none',
        '-z',
      ])
    )
      throw Error(
        'Preserve all changes, untracked files and ignored files before removal.',
      )
    if (find(agent, task).head !== head) throw Error(mismatch)
    repo.git('worktree', 'remove', '--', path)
    unlinkSync(files(agent, task).marker)
    return { removed: true, branch: item.branch }
  }
  return { list, find, ensure, remove, verifyTransfer, validateBase }
}

export function ensureTaskWorktree(cwd, project, agent, task, baseCommit) {
  return context(cwd, project).ensure(agent, task, baseCommit)
}
export function taskCheckout(cwd, project, task, actor, role, baseCommit) {
  const ctx = context(cwd, project)
  const item = ctx.list().find((w) => w.task === task)
  if (!item || (role !== 'manager' && item.agent !== actor))
    throw Error('Choose your own managed worktree.')
  if (baseCommit !== undefined)
    ctx.verifyTransfer(item, ctx.validateBase(baseCommit), false)
  return item
}
export function manageWorktree(key, cwd, project, data, role, members, tasks) {
  const ctx = context(cwd, project)
  if (key === 'git_worktrees') return { worktrees: ctx.list() }
  if (role !== 'manager') throw Error('Only a manager can manage worktrees.')
  const task = tasks.find((t) => t.id === data.task)
  if (!task) throw Error('Unknown task.')
  const matches = ctx.list().filter((w) => w.task === task.id)
  if (key === 'git_worktree_remove') {
    if (task.status !== 'done')
      throw Error('Finish the task before removing its checkout.')
    const item = matches.find((w) => w.head === data.head)
    if (!item || matches.length !== 1)
      throw Error('Refresh and verify the checkout before removal.')
    return ctx.remove(item, data.head)
  }
  if (!members.some((m) => m.agent === task.owner) || task.status === 'done')
    throw Error('Assign an open task to a joined member first.')
  if (matches.some((w) => w.agent !== task.owner))
    throw Error(
      'The previous owner still has a checkout. Coordinate a handoff first.',
    )
  return ctx.ensure(task.owner, task.id, task.transfer?.commit)
}
