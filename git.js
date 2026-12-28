import { worktreeTools, manageWorktree, taskCheckout } from './worktrees.js'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { z } from 'zod'

export function gitTools({ scope, name }) {
  const actor = { ...scope, agent: name }
  const sha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
  const text = z.string().trim().min(1).max(4000)
  return {
    ...worktreeTools({ scope, name }),
    git_status: [
      'Inspect local branches, changed files, worktrees and project pull requests. Supply agent and task to inspect a managed checkout.',
      { ...scope, agent: name.optional(), task: name.optional() },
      null,
    ],
    git_branch: [
      'Switch to an existing local branch or create one from HEAD. Requires a clean working tree.',
      { ...actor, branch: name, create: z.boolean() },
      'git',
    ],
    git_commit: [
      'Check settings.commitMode first. Commit only verified, related files. Use feat:, fix:, or feat!: for breaking changes. Use exact relative paths from git_status. Supply task for its managed checkout.',
      {
        ...actor,
        task: name.optional(),
        paths: z.array(z.string().min(1).max(1024)).min(1).max(100),
        message: text,
      },
      'git',
    ],
    git_open: [
      'Open a project-local pull request between two local branches.',
      { ...actor, title: name, source: name, target: name },
      'git',
    ],
    git_diff: [
      'Inspect the current pull request diff and both commit IDs. A truncated diff requires additional inspection.',
      { ...scope, id: name },
      null,
    ],
    git_review: [
      'Use both commit IDs from git_diff. Request a fresh review after changes; only a separate reviewer may approve.',
      {
        ...actor,
        id: name,
        decision: z.enum(['approve', 'changes', 'request']),
        text,
        sourceHead: sha,
        targetHead: sha,
      },
      'git',
    ],
    git_merge: [
      'As manager or reviewer merge an approved local pull request into the checked-out target. No push.',
      { ...actor, id: name },
      'git',
    ],
  }
}

const digest = (s) => createHash('sha256').update(s).digest('hex')
const reserved = (path) =>
  path
    .split('/')
    .some((part) =>
      ['.git', '.kommandcenter', '.kommandcenter-runners'].includes(
        part.toLowerCase(),
      ),
    )
const repositoryError = 'Choose the root of an existing local Git repository.'
export function repository(directory) {
  if (!directory || !isAbsolute(directory)) throw Error(repositoryError)
  let cwd
  try {
    cwd = realpathSync(directory)
  } catch {
    throw Error(repositoryError)
  }
  // A parent process launched by Git may carry repository or index overrides.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)),
  )
  Object.assign(env, {
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
  })
  function run(args, { optional = false, truncate = false } = {}) {
    const r = spawnSync(
      'git',
      [
        '--no-pager',
        '--literal-pathspecs',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'submodule.recurse=false',
        '-c',
        'color.ui=false',
        ...args,
      ],
      {
        cwd,
        env,
        encoding: 'utf8',
        maxBuffer: truncate ? 256000 : 4 * 1024 * 1024,
        timeout: 15000,
        windowsHide: true,
      },
    )
    if (truncate && r.error?.code === 'ENOBUFS')
      return { diff: (r.stdout ?? '').slice(0, 150000), truncated: true }
    if (r.error?.code === 'ENOENT') throw Error('Git is required on PATH.')
    if (r.error)
      throw Error('Git command timed out or exceeded the output limit.')
    if (r.status !== 0) {
      if (optional) return null
      throw Error(
        r.stderr.trim().slice(0, 600) || 'Git could not complete this action.',
      )
    }
    if (truncate)
      return {
        diff: r.stdout.slice(0, 150000),
        truncated: r.stdout.length > 150000,
      }
    return r.stdout
  }
  const git = (...args) => run(args).trimEnd()
  if (
    run(['rev-parse', '--show-prefix'], { optional: true })?.trim() !== '' ||
    git('rev-parse', '--is-inside-work-tree') !== 'true'
  )
    throw Error(repositoryError)
  const repo = digest(cwd)
  const refs = () =>
    new Map(
      git(
        'for-each-ref',
        '--format=%(refname:strip=2) %(objectname)',
        'refs/heads',
      )
        .split('\n')
        .filter(Boolean)
        .map((line) => line.split(' ')),
    )
  function changes() {
    const paths = run([
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
      '--no-renames',
      '-z',
    ])
      .split('\0')
      .filter(Boolean)
    return paths
      .map((line) => ({ path: line.slice(3), status: line.slice(0, 2) }))
      .filter((c) => !reserved(c.path))
  }
  const branch = () => git('branch', '--show-current')
  return { repo, git, run, refs, changes, branch }
}

export function gitService(db) {
  const all = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='git_pull' ORDER BY seq DESC",
  )
  const save = db.prepare(
    "INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,'git_pull',?,?)",
  )
  const cache = new Map()
  function version(cwd) {
    const last = cache.get(cwd)
    if (last && Date.now() - last.at < 1500) return last.version
    try {
      const r = repository(cwd)
      const value = digest(
        JSON.stringify([r.branch(), [...r.refs()], r.changes()]),
      )
      cache.set(cwd, { at: Date.now(), version: value })
      return value
    } catch {
      return 'unavailable'
    }
  }
  function handle(key, project, data, cwd, members, tasks = []) {
    if (!key.startsWith('git_')) return
    const { agent } = data
    const role =
      agent === 'human'
        ? 'manager'
        : members.find((m) => m.agent === agent)?.role
    if (key.startsWith('git_worktree'))
      return manageWorktree(key, cwd, project, data, role, members, tasks)
    const primary = cwd
    if (data.task) {
      const task = tasks.find((t) => t.id === data.task)
      const item = taskCheckout(
        cwd,
        project,
        data.task,
        agent,
        role,
        task?.transfer?.commit,
      )
      if (
        !role ||
        (role !== 'manager' &&
          !tasks.some((t) => t.id === data.task && t.owner === agent))
      )
        throw Error('Task owner changed.')
      cwd = item.path
    }
    if (!['git_status', 'git_diff'].includes(key) && !role)
      throw Error('Join the team first.')
    const { repo, git, run, refs, changes, branch } = repository(cwd)
    const heads = refs()
    const sourceOf = (p) => heads.get(p.source)
    const targetOf = (p) => heads.get(p.target)
    const stale = (p) =>
      p.status !== 'merged' &&
      (p.sourceHead !== sourceOf(p) || p.targetHead !== targetOf(p))
    const pulls = () =>
      all
        .all(project)
        .map((row) => JSON.parse(row.data))
        .filter((p) => p.repo === repo)
    const present = ({ repo, ...p }) => ({ ...p, stale: stale(p) })
    function write(p) {
      p.updated = Date.now()
      save.run(project, p.id, JSON.stringify(p))
      return present(p)
    }
    function clean() {
      if (changes().length)
        throw Error('Commit or move local changes before switching or merging.')
    }
    if (key === 'git_status') {
      const current = branch()
      return {
        branch: current,
        ...manageWorktree(
          'git_worktrees',
          primary,
          project,
          {},
          role,
          members,
          tasks,
        ),
        head:
          heads.get(current) ??
          run(['rev-parse', '--verify', 'HEAD'], { optional: true })?.trim() ??
          '',
        branches: [...heads.keys()],
        changes: changes(),
        pulls: pulls().map(present),
      }
    }
    cache.delete(cwd)
    if (key === 'git_branch') {
      const name = data.branch
      if (
        name.startsWith('-') ||
        name === 'HEAD' ||
        name === '@' ||
        run(['check-ref-format', 'refs/heads/' + name], { optional: true }) ===
          null
      )
        throw Error('Invalid branch name.')
      if (!data.create && !heads.has(name))
        throw Error('Choose an existing local branch.')
      clean()
      git(
        'switch',
        '--no-guess',
        '--no-overwrite-ignore',
        ...(data.create ? ['-c', name] : [name]),
      )
      return { ok: true }
    }
    if (key === 'git_commit') {
      if (!branch()) throw Error('Switch to a branch before committing.')
      const paths = [...new Set(data.paths)]
      const dirty = new Map(changes().map((c) => [c.path, c.status]))
      const untracked = []
      for (const path of paths) {
        const status = dirty.get(path)
        if (
          !status ||
          path.includes('\\') ||
          path.includes('\ufffd') ||
          isAbsolute(path) ||
          path.split('/').some((part) => ['', '.', '..'].includes(part)) ||
          reserved(path)
        )
          throw Error('Select exact changed file paths.')
        if (status === '??') untracked.push(path)
        else if (status.trim().length > 1 || status.includes('U'))
          throw Error('Resolve conflicts or partial staging before committing.')
      }
      if (untracked.length) git('add', '--intent-to-add', '--', ...untracked)
      git('commit', '--only', '-m', data.message, '--', ...paths)
      return { ok: true, head: git('rev-parse', 'HEAD') }
    }
    if (key === 'git_open') {
      const { source, target, title } = data
      if (source === target || !heads.has(source) || !heads.has(target))
        throw Error('Choose two distinct local branches.')
      if (
        pulls().some(
          (p) =>
            p.status !== 'merged' && p.source === source && p.target === target,
        )
      )
        throw Error('A pull request already exists.')
      if (
        !git(
          'rev-list',
          '--max-count=1',
          heads.get(target) + '..' + heads.get(source),
        )
      )
        throw Error('No new commits to merge.')
      return write({
        repo,
        id: randomUUID(),
        author: agent,
        title,
        source,
        target,
        sourceHead: heads.get(source),
        targetHead: heads.get(target),
        status: 'open',
        reviews: [],
      })
    }
    const p = pulls().find((p) => p.id === data.id)
    if (!p) throw Error('Unknown local pull request.')
    const sourceHead = p.status === 'merged' ? p.sourceHead : sourceOf(p)
    const targetHead = p.status === 'merged' ? p.targetHead : targetOf(p)
    if (!sourceHead || !targetHead)
      throw Error('A pull request branch no longer exists.')
    if (key === 'git_diff') {
      const result = run(
        [
          'diff',
          '--no-ext-diff',
          '--no-textconv',
          '--no-color',
          targetHead + '...' + sourceHead,
          '--',
        ],
        { truncate: true },
      )
      return { ...result, sourceHead, targetHead }
    }
    if (p.status === 'merged') throw Error('Already merged.')
    if (key === 'git_review') {
      const { decision, text } = data
      if (data.sourceHead !== sourceHead || data.targetHead !== targetHead)
        throw Error('Stale diff. Inspect the latest changes.')
      if (decision === 'request') {
        if (agent !== p.author && agent !== 'human')
          throw Error('Only the author may request a fresh review.')
        Object.assign(p, { sourceHead, targetHead, status: 'open' })
      } else {
        if (agent === p.author) throw Error('A separate reviewer is required.')
        if (stale(p)) throw Error('Stale pull request. Request a fresh review.')
        p.status = decision === 'approve' ? 'approved' : 'changes'
      }
      p.reviews.push({
        agent,
        decision,
        text,
        sourceHead,
        targetHead,
        updated: Date.now(),
      })
      return write(p)
    }
    if (key !== 'git_merge') throw Error('Unknown Git action.')
    if (!['manager', 'reviewer'].includes(role))
      throw Error('Only a manager or reviewer can merge.')
    if (p.status !== 'approved' || stale(p))
      throw Error('Current approval required. Request a fresh review.')
    if (branch() !== p.target) throw Error('Switch to the target branch first.')
    clean()
    let mergeHead = sourceHead
    const base = git('merge-base', targetHead, sourceHead)
    if (base === sourceHead) throw Error('Already integrated.')
    if (base !== targetHead) {
      // Compute a non-fast-forward merge without touching the index or worktree.
      const tree = run(['merge-tree', '--write-tree', targetHead, sourceHead], {
        optional: true,
      })?.trim()
      if (!tree || !/^[0-9a-f]+$/.test(tree))
        throw Error(
          'Automatic merge unavailable. Resolve conflicts on the source branch and request review again.',
        )
      mergeHead = git(
        'commit-tree',
        tree,
        '-p',
        targetHead,
        '-p',
        sourceHead,
        '-m',
        'Merge ' + p.title,
      )
    }
    const latest = refs()
    if (
      latest.get(p.source) !== sourceHead ||
      latest.get(p.target) !== targetHead ||
      branch() !== p.target
    )
      throw Error('Branches changed during merge.')
    git('merge', '--ff-only', '--no-overwrite-ignore', mergeHead)
    return write({ ...p, status: 'merged', mergedBy: agent, mergeHead })
  }
  return { handle, version }
}
