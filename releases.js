import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { repository } from './git.js'

export const releaseOptions = {
  commitMode: z.enum(['verified', 'handoff', 'human']),
  releaseMode: z.enum(['milestone', 'merge', 'human', 'off']),
  releaseBranch: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\s~^:?*\[\\]+$/),
  releaseChecks: z.enum(['reported', 'required']),
}
const levels = ['patch', 'minor', 'major']
export function releaseTools({ scope, name }) {
  return {
    release_history: [
      'Read local releases with changelogs, contributors, PRs and test evidence.',
      { ...scope, limit: z.number().int().min(1).max(100).optional() },
      null,
    ],
    release_plan: [
      'Preview the next version on the configured release branch. Check blockers, changes and tests before publishing. Use bump to raise the suggested impact.',
      { ...scope, bump: z.enum(levels).optional() },
      null,
    ],
    release_publish: [
      'Manager only at verified milestones. Pass the current release_plan token and same bump. Major releases require the dashboard user. Creates a local tag, changelog and card.',
      {
        ...scope,
        agent: name,
        token: z.string().length(64),
        bump: z.enum(levels).optional(),
      },
      'release',
    ],
  }
}
function semver(value) {
  const m = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)
  if (!m) return null
  return m.slice(1).map(BigInt)
}
const compare = (a, b) => Number(a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
function impact(subject, body = '') {
  if (
    /^[\w-]+(?:\([^)]+\))?!:|^breaking[ -]change:/i.test(subject) ||
    /^BREAKING[ -]CHANGE:/im.test(body)
  )
    return 2
  if (/^feat(?:\([^)]+\))?:/i.test(subject)) return 1
  if (
    /^(docs|test|style|ci|chore|refactor)(?:\([^)]+\))?:/i.test(subject) ||
    /^Merge /.test(subject)
  )
    return -1
  return 0
}
export function releases(db) {
  const rows = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='release' ORDER BY seq DESC LIMIT ?",
  )
  const latest = db.prepare(
    "SELECT json_extract(data,'$.version') AS version FROM extras WHERE project=? AND kind='release' ORDER BY seq DESC LIMIT 1",
  )
  const current = (project) => latest.get(project)?.version
  const history = (project, limit = 30) =>
    rows.all(project, limit).map((row) => JSON.parse(row.data))
  function plan(b, local, bump) {
    if (!local?.git)
      throw Error('Enable Git and set a working directory in Project settings.')
    const { git, repo, branch, changes, refs } = repository(local.cwd)
    const { releaseBranch, releaseMode, releaseChecks } = b.settings
    const head = refs().get(releaseBranch)
    if (!head)
      throw Error(
        'Missing release branch ' +
          releaseBranch +
          '. Select an existing branch in settings.',
      )
    const previous = history(b.project, 1)[0]
    const blockers = []
    if (previous && previous.repo !== repo)
      blockers.push('This project has releases in a different repository.')
    if (releaseMode === 'off') blockers.push('Releases are off.')
    if (branch() !== releaseBranch)
      blockers.push('Check out ' + releaseBranch + ' before publishing.')
    if (changes().length)
      blockers.push('Commit or move working tree changes first.')
    const tags = git('tag', '--merged', head, '--list')
      .split('\n')
      .map((tag) => ({ tag, parts: semver(tag) }))
      .filter((t) => t.parts)
      .sort((a, b) => compare(b.parts, a.parts))
    const tag = tags[0]
    if (
      previous &&
      !tags.some(
        (t) =>
          t.tag === previous.version &&
          git('rev-parse', 'refs/tags/' + t.tag + '^{commit}') ===
            previous.head,
      )
    )
      blockers.push('The last release tag is missing, moved or unreachable.')
    const baseline = semver(b.release)
    let parts = tag?.parts ?? [0n, 0n, 0n]
    if (baseline && compare(baseline, parts) > 0) parts = baseline
    const base = 'v' + parts.join('.')
    const range = tag ? 'refs/tags/' + tag.tag + '..' + head : head
    const raw = git(
      'log',
      '-z',
      '--format=%H%x00%an%x00%s%x00%b',
      range,
      '--',
    ).split('\0')
    const commits = []
    let rank = -1
    for (let i = 0; i + 3 < raw.length; i += 4) {
      const [sha, author, subject, body] = raw.slice(i, i + 4)
      rank = Math.max(rank, impact(subject, body))
      commits.push({ sha, author, subject })
    }
    if (!commits.length) blockers.push('No unreleased commits.')
    const hashes = new Set(commits.map((c) => c.sha))
    const pulls = db
      .prepare("SELECT data FROM extras WHERE project=? AND kind='git_pull'")
      .all(b.project)
      .map((r) => JSON.parse(r.data))
      .filter(
        (p) =>
          p.repo === repo && p.status === 'merged' && hashes.has(p.mergeHead),
      )
      .map(({ id, title, author, source, mergedBy, mergeHead, target }) => ({
        mergeHead,
        target,
        id,
        title,
        author,
        source,
        mergedBy,
      }))
    for (const p of pulls)
      if (impact(p.title) > 0) rank = Math.max(rank, impact(p.title))
    const suggested = levels[rank] ?? null
    const index = Math.max(0, rank, levels.indexOf(bump))
    const next = parts.map((v, i) =>
      i === 2 - index ? v + 1n : i > 2 - index ? 0n : v,
    )
    const version = 'v' + next.join('.')
    const tests = []
    const suites = new Map(b.suites.map((s) => [s.id, s.revision]))
    for (const row of db
      .prepare(
        "SELECT data FROM extras WHERE project=? AND kind='run' AND json_extract(data,'$.commit')=? ORDER BY seq DESC",
      )
      .iterate(b.project, head)) {
      const { id, title, runId, status, passed, failed, skipped, revision } =
        JSON.parse(row.data)
      if (suites.get(id) !== revision || tests.some((r) => r.id === id))
        continue
      tests.push({
        id,
        title,
        runId,
        status,
        passed,
        failed,
        skipped,
        revision,
      })
    }
    if (tests.some((r) => r.failed || r.status !== 'finished'))
      blockers.push('Resolve failed or running checks for this commit.')
    if (
      releaseChecks === 'required' &&
      (!tests.length ||
        tests.length !== suites.size ||
        tests.some((r) => !r.passed || r.skipped))
    )
      blockers.push(
        'Every current suite must pass on this commit without skips.',
      )
    const contributors = [
      ...new Set([
        ...commits.map((c) => c.author),
        ...pulls.map(
          (p) => b.agents.find((a) => a.id === p.author)?.name ?? p.author,
        ),
      ]),
    ]
    const changelog = commits
      .map((c) => '- ' + c.subject + ' (' + c.sha.slice(0, 8) + ')')
      .join('\n')
    const result = {
      repo,
      branch: releaseBranch,
      base,
      head,
      suggested,
      bump: levels[index],
      version,
      releaseMode,
      releaseChecks,
      blockers,
      tests,
      pulls,
      contributors,
      changelog,
      commitCount: commits.length,
    }
    const token = createHash('sha256')
      .update(JSON.stringify(result))
      .digest('hex')
    return { ...result, token }
  }
  function publish(b, local, data, automatic = false) {
    const candidate = plan(b, local, data.bump)
    const { head, version, blockers, bump, token, releaseMode } = candidate
    if (!automatic && token !== data.token)
      throw Error('Release preview changed. Refresh and review it again.')
    if (blockers.length) throw Error(blockers.join(' '))
    if (data.agent !== 'human') {
      if (
        releaseMode === 'merge' &&
        !candidate.pulls.some(
          (p) => p.mergeHead === head && p.target === candidate.branch,
        )
      )
        throw Error(
          'Merge mode requires an approved merge on the release branch.',
        )
      if (bump === 'major' || releaseMode === 'human')
        throw Error('Human approval required in Versions.')
      if (
        !automatic &&
        !b.members.some((m) => m.agent === data.agent && m.role === 'manager')
      )
        throw Error('Only the manager can publish releases.')
    }
    if (
      automatic &&
      (!candidate.suggested ||
        bump === 'major' ||
        data.head !== head ||
        releaseMode !== 'merge')
    )
      throw Error('Review the release in Versions.')
    const record = {
      ...candidate,
      agent: data.agent,
      automatic,
      updated: Date.now(),
    }
    const card = {
      id: 'release-' + randomUUID(),
      title: 'Release ' + version,
      layout: 'note',
      accent: 'green',
      content: candidate.changelog.slice(0, 12000),
      updated: record.updated,
    }
    const { git, branch, changes, repo } = repository(local.cwd)
    if (
      repo !== candidate.repo ||
      branch() !== candidate.branch ||
      git('rev-parse', 'HEAD') !== head ||
      changes().length
    )
      throw Error('Working tree changed. Refresh and review the release again.')
    db.exec('SAVEPOINT publishing')
    try {
      db.prepare(
        "INSERT INTO extras(project,kind,id,data) VALUES(?,'release',?,?)",
      ).run(b.project, version, JSON.stringify(record))
      if (b.settings.cards)
        db.prepare(
          "INSERT INTO records(project,kind,id,data) VALUES(?,'card',?,?)",
        ).run(b.project, card.id, JSON.stringify(card))
      db.prepare(
        "DELETE FROM extras WHERE project=? AND kind='release_pending'",
      ).run(b.project)
      // Compare-and-create. Never update an existing tag, even if another Git client raced us.
      git('update-ref', 'refs/tags/' + version, head, '0'.repeat(head.length))
      db.exec('RELEASE publishing')
      return record
    } catch (error) {
      db.exec('ROLLBACK TO publishing; RELEASE publishing')
      throw error
    }
  }
  // Retry only the exact merge that was waiting for test evidence.
  function afterMerge(b, local, merge, result) {
    const pending = db.prepare(
      "INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,'release_pending','',?)",
    )
    try {
      const candidate = plan(b, local)
      if (
        candidate.head === merge.head &&
        candidate.bump !== 'major' &&
        candidate.suggested &&
        candidate.blockers.some((reason) => /suite|checks/.test(reason))
      ) {
        pending.run(
          b.project,
          JSON.stringify({
            ...merge,
            repo: candidate.repo,
            branch: candidate.branch,
          }),
        )
        result.releaseDeferred = candidate.blockers.join(' ')
        return
      }
      result.release = publish(b, local, merge, true)
    } catch (error) {
      result.releaseDeferred = error.message
    }
  }
  function afterTests(b, local, result) {
    const row = db
      .prepare(
        "SELECT data FROM extras WHERE project=? AND kind='release_pending' AND id=''",
      )
      .get(b.project)
    if (!row) return
    const pending = JSON.parse(row.data)
    if (
      result.commit !== pending.head ||
      pending.branch !== b.settings.releaseBranch
    )
      return
    try {
      if (repository(local.cwd).repo !== pending.repo) return
      result.release = publish(b, local, pending, true)
    } catch (error) {
      result.releaseDeferred = error.message
    }
  }
  return { current, history, plan, publish, afterMerge, afterTests }
}
