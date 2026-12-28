import { studioTools, studioStore } from './studio.js'
import { budgetTools, budgets } from './budgets.js'
import { comparisonTools, comparisons } from './comparisons.js'
import { archiveTools, cardArchive } from './card-archive.js'
import { devices, deviceTools } from './devices.js'
import { delegation, delegationTools } from './delegation.js'
import { checkpoint, guidance } from './checkpoints.js'
import { releases, releaseTools } from './releases.js'
import { gitTools, gitService } from './git.js'
import { skills, skillTools } from './skills.js'
import { raster } from './images.js'
import { suites, suiteTools } from './suites.js'
import { reviews } from './reviews.js'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { collaboration, collaborationTools } from './collaboration.js'
import { z } from 'zod'

import { chat, chatTools } from './chat.js'
import { management, managementTools, instructions } from './management.js'
export { instructions }

const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}]+$/u)
const body = z.string().min(1).max(200000)
const percent = z.number().int().min(0).max(100)
const scope = { project: name }
const id = { ...scope, id: name }
const category = z.enum(['memory', 'skill', 'file'])
const tools = {
  ...studioTools({ scope, name }),
  ...budgetTools({ scope, name }),
  ...comparisonTools({ scope, id, name, body }),
  ...archiveTools({ id, name }),
  ...deviceTools({ scope, name }),
  ...delegationTools({ scope, name }),
  ...releaseTools({ scope, name }),
  ...gitTools({ scope, name, body }),
  ...skillTools({ scope, name, body, id }),
  ...suiteTools({ scope, name, body, id }),
  ...managementTools({ name, scope, body }),
  ...chatTools({ name, scope }),
  ...collaborationTools({ name, scope, id, body, category }),
  projects: ['List available projects and their progress.', {}, null],
  create_project: [
    'Create or open a project. Next call join_team, then work_update before implementation.',
    { ...scope, goal: body.optional() },
    'project',
  ],
  board: [
    'Read only. Use post or work_update to publish to the Board. Read team status, tasks, cards, recent communication and library index. Use after for newer events.',
    { ...scope, after: z.number().int().nonnegative().optional() },
    null,
  ],
  work_update: [
    'PRIMARY WORK TOOL. After join_team, use at kickoff, milestones, blockers and verified finish. Creates or claims your task and updates your percentage, Board post and linked card. Manager must include overall project percentage. Reuse task ID.',
    {
      ...scope,
      agent: name,
      task: name,
      title: name.optional(),
      criteria: body.optional(),
      status: z.enum(['active', 'blocked', 'done']),
      progress: percent,
      detail: z.string().trim().min(1).max(199900),
      overall: percent.optional(),
      overview: body.optional(),
    },
    'work',
  ],
  agent_status: [
    'Personal status only. Join with join_team and use work_update for task milestones.',
    {
      ...id,
      name,
      role: name,
      status: z.enum(['idle', 'active', 'blocked', 'review', 'done']),
      progress: percent,
      detail: body.optional(),
    },
    'agent',
  ],
  progress: [
    'Manager: set overall project percentage (0–100) and detail at each milestone unless supplied via work_update.',
    { ...scope, progress: percent.optional(), detail: body.optional() },
    'progress',
  ],
  task: [
    'Delegate or rescope a task. For your own milestones prefer work_update. Include acceptance criteria in detail.',
    {
      ...id,
      title: name,
      owner: name,
      status: z.enum(['todo', 'active', 'blocked', 'review', 'done']),
      progress: percent.optional(),
      detail: body.optional(),
    },
    'task',
  ],
  message: [
    'Send a persistent team message. Use all to broadcast. Attach images by passing saved base64 library file paths in images. Pass mentions as an array of agent IDs to tag them.',
    {
      ...scope,
      from: name,
      to: name,
      text: body,
      images: z.array(name).max(6).optional(),
      replyTo: z.number().int().positive().optional(),
      mentions: z.array(name).max(100).optional(),
    },
    'message',
  ],
  review: [
    'Request review at handoff using to auto for project routing. Check settings first. Only the assigned reviewer may approve or request changes. Include evidence in text.',
    {
      ...scope,
      task: name,
      from: name,
      to: name,
      decision: z.enum(['request', 'approve', 'changes']),
      text: body,
    },
    'review',
  ],
  publish_card: [
    'Create or replace a themed card. Pass agent to record the joined author and allow later removal. Updates to owned cards require the author or manager. Link agents and tasks by ID. Attach saved image file paths via images. Choose metrics for key/value objects, checklist for booleans, table for arrays of records, code or note for text. Chat layout shows the latest Everyone messages. Reuse the ID to update.',
    {
      ...id,
      agent: name.optional(),
      title: name,
      content: z.json(),
      images: z.array(name).max(6).optional(),
      agents: z.array(name).max(100).optional(),
      tasks: z.array(name).max(100).optional(),
      wide: z.boolean().optional(),
      layout: z
        .enum(['note', 'metrics', 'checklist', 'table', 'code', 'chat'])
        .optional(),
      progress: percent.optional(),
      accent: z.enum(['orange', 'green', 'blue', 'red']).optional(),
    },
    'card',
  ],
  save: [
    'Store shared text by category and logical path. For binary files use base64. Pass expected revision (0 for new) to prevent lost updates.',
    {
      ...scope,
      category,
      path: name,
      content: z.string().min(1).max(6000000),
      encoding: z.enum(['text', 'base64']).optional(),
      revision: z.number().int().nonnegative().optional(),
    },
    'entry',
  ],
  read: [
    'Read a library entry and its revision.',
    { ...scope, category, path: name },
    null,
  ],
}
export const actions = Object.fromEntries(
  Object.entries(tools).map(([key, [description, fields]]) => [
    key,
    { description, inputSchema: z.object(fields).strict() },
  ]),
)

export function workspace(root, workers) {
  const dir = join(root, '.kommandcenter')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir, 'workspace.sqlite'))
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS records (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT, kind TEXT, id TEXT,
      data TEXT, UNIQUE(project,kind,id)
    )`)
  let wake
  const team = collaboration(db)
  const studio = studioStore(db, team.settings)
  const budget = budgets(db, (p, summary) => studio.budgetAlert(p, summary))
  workers?.setBudget?.(budget)
  const comparisonStore = comparisons(db)
  const archive = cardArchive(db)
  const fleet = devices(db, workers)
  const dispatch = delegation(db)
  const version = (p) => team.version(p) + fleet.version(p)
  const git = gitService(db)
  const versions = releases(db)
  const registry = skills(db)
  const testing = suites(db)
  const policy = reviews(db, team.settings)
  const conversations = chat(db),
    manager = management(db, workers)
  const get = (project, kind, id) =>
    JSON.parse(
      db
        .prepare('SELECT data FROM records WHERE project=? AND kind=? AND id=?')
        .get(project, kind, id)?.data ?? 'null',
    )
  const list = () =>
    db
      .prepare(
        `SELECT project, MAX(seq) AS latest,
      MAX(json_extract(data,'$.updated')) AS updated,
      MAX(CASE WHEN kind='project' THEN json_extract(data,'$.goal') END) AS goal,
      MAX(CASE WHEN kind='progress' THEN json_extract(data,'$.progress') END) AS progress,
      MAX(CASE WHEN kind='progress' THEN json_extract(data,'$.detail') END) AS overview,
      SUM(CASE WHEN kind='task' AND json_extract(data,'$.status')='done' THEN 1 ELSE 0 END) AS done,
      SUM(kind='agent') AS agents,SUM(kind='task') AS tasks
      FROM records GROUP BY project ORDER BY latest DESC`,
      )
      .all()
  function overview() {
    return list().map((p) => {
      if (workers)
        p.release =
          versions.current(p.project) ?? workers.profile(p.project).version
      if (p.progress === 100) {
        const active = board(p.project)
        if (active.progress?.progress !== 100)
          return { ...p, progress: null, overview: active.progress?.detail }
      }
      return p
    })
  }
  function board(project, after = 0) {
    const result = {
      project,
      agents: [],
      tasks: [],
      cards: [],
      entries: [],
      events: [],
    }
    for (const row of db
      .prepare(
        `SELECT seq,kind,CASE WHEN kind='entry' THEN json_remove(data,'$.content') ELSE data END AS data FROM records WHERE project=? AND kind NOT IN ('message','review')
        UNION ALL SELECT * FROM (SELECT seq,kind,data FROM records WHERE project=? AND kind IN ('message','review') AND seq>? ORDER BY seq DESC LIMIT 100) ORDER BY seq DESC`,
      )
      .iterate(project, project, after)) {
      const item = JSON.parse(row.data)
      if (row.kind === 'project') result.goal = item.goal
      else if (row.kind === 'progress') result.progress = item
      else if (['message', 'review'].includes(row.kind)) {
        if (row.seq > after && result.events.length < 100)
          result.events.push({ ...item, kind: row.kind, seq: row.seq })
      } else if (row.kind === 'entry') {
        delete item.content
        result.entries.push(item)
      } else result[row.kind + 's'].push(item)
    }
    if (workers) {
      const profile = workers.profile(project)
      result.release = versions.current(project) ?? profile.version
      result.hasReleases = Boolean(versions.current(project))
      result.gitEnabled = profile.git
      for (const agent of result.agents)
        agent.wake = workers.status(project, agent.id)
    }
    result.version = version(project)
    budget.enrich(result)
    comparisonStore.enrich(result)
    studio.enrich(result)
    archive.enrich(result)
    registry.enrich(result)
    testing.enrich(result)
    result.presence = fleet.list(project)
    return dispatch.enrich(
      policy.enrich(manager.enrich(conversations.enrich(team.enrich(result)))),
    )
  }
  function run(key, args, fromCheckpoint = false) {
    if (!Object.hasOwn(actions, key)) throw Error('Unknown command')
    const input = actions[key].inputSchema.parse(args)
    if (key === 'projects') return overview()
    if (key === 'notifications' || key === 'read_notifications')
      return studio.notifications(key, input)
    if (key === 'start_here' && !input.project)
      return {
        projects: overview(),
        instructions,
        next: 'Select a project and call join_team with your own ID and display name. Use create_project for a new project.',
      }
    const { project, ...data } = input
    manager.guard(key, project, data)
    const kind = tools[key][2]
    let keyId = data.id ?? ''
    if (kind === 'entry' || key === 'read')
      keyId = JSON.stringify([data.category, data.path])
    const existing = project && get(project, 'project', '')
    if (
      !existing &&
      key !== 'create_project' &&
      !(
        project === undefined &&
        ['settings', 'configure', 'identity'].includes(key)
      )
    )
      throw Error('Unknown project')
    const updated = Date.now()
    if (key.startsWith('budget_')) return budget.handle(key, project, data)
    if (
      kind === 'comparison' ||
      key === 'comparison_image' ||
      key === 'comparison_sources'
    ) {
      if (!team.settings(project).effective.library)
        throw Error('Library disabled in settings')
      return comparisonStore.handle(key, project, data, get)
    }
    if (
      kind === 'automation' ||
      key === 'timeline' ||
      key === 'automation_rules'
    )
      return studio.handle(key, project, data)
    if (kind === 'pulse')
      return fleet.handle(
        key,
        project,
        data,
        key === 'device_poll' && budget.paused(project),
      )
    if (kind === 'delegation') {
      const result = dispatch.handle(key, board(project), data, put)
      if (
        result.strategy !== 'git' &&
        (key === 'offer_handoff' ||
          (key === 'resolve_handoff' && result.status === 'accepted'))
      )
        wake = { key: 'task', project, to: result.to, task: result.task }
      return result
    }
    if (key === 'remove_agent' && fleet.online(project, data.member))
      throw Error('Disconnect this agent before retirement.')
    if (key === 'work_update') {
      const result = checkpoint(board(project), data, (tool, input) =>
        run(tool, input, true),
      )
      wake = null // The caller is already working on this task.
      return result
    }
    if (key === 'release_history') return versions.history(project, data.limit)
    if (key === 'release_plan')
      return versions.plan(board(project), workers?.profile(project), data.bump)
    if (key === 'release_publish')
      return versions.publish(board(project), workers?.profile(project), data)
    if (key.startsWith('git_')) {
      const local = workers?.profile(project)
      if (!local?.git || !local.cwd)
        throw Error('Enable Git and select the repository in Project settings.')
      const { members, settings, tasks } = board(project)
      if (
        key === 'git_commit' &&
        settings.commitMode === 'human' &&
        data.agent !== 'human'
      )
        throw Error('Only the dashboard user may commit.')

      if (key === 'git_worktree_remove') {
        const owner = tasks.find((task) => task.id === data.task)?.owner
        if (fleet.list(project).some((p) => p.task === data.task && p.job))
          throw Error(
            'Confirm the device turn has stopped before removing its checkout.',
          )
        if (
          owner &&
          ['Queued', 'Waking', 'Working'].includes(
            workers.status(project, owner)?.state,
          )
        )
          throw Error(
            'Wait for the local worker to finish before removing its checkout.',
          )
      }
      const result = git.handle(key, project, data, local.cwd, members, tasks)
      if (
        key === 'git_merge' &&
        settings.releaseMode === 'merge' &&
        result.target === settings.releaseBranch
      ) {
        versions.afterMerge(
          board(project),
          local,
          { agent: data.agent, head: result.mergeHead },
          result,
        )
      }
      if (
        key === 'git_open' ||
        (key === 'git_review' && data.decision === 'request')
      ) {
        const reviewer = ['reviewer', 'manager']
          .map((role) =>
            members.find((m) => m.role === role && m.agent !== data.agent),
          )
          .find(Boolean)
        if (reviewer)
          wake = {
            key: 'review',
            project,
            from: data.agent,
            to: reviewer.agent,
            task: 'git:' + result.id,
          }
      }
      return result
    }
    if (kind === 'card_visibility')
      return archive.change(key, project, data, get(project, 'card', data.id))
    if (kind === 'card')
      archive.publish(
        project,
        data,
        get(project, 'card', data.id),
        fromCheckpoint,
      )
    if (key === 'board') return board(project, data.after)
    if (key === 'read')
      return get(project, 'entry', keyId) ?? { error: 'No such entry' }
    if (key === 'create_project' && existing) return { project, ...existing }
    function put(type, id, value) {
      db.prepare(
        'INSERT OR REPLACE INTO records(project,kind,id,data) VALUES(?,?,?,?)',
      ).run(project, type, id, JSON.stringify({ ...value, updated }))
      if (type === 'message' && value.from === 'human')
        wake = {
          key: 'message',
          project,
          from: value.from,
          to: value.to,
          mentions: value.mentions,
          seq: db.prepare('SELECT last_insert_rowid() AS seq').get().seq,
        }
      if (type === 'review' && value.decision === 'request')
        wake = {
          key: 'review',
          project,
          from: value.from,
          to: value.to,
          task: value.task,
        }
    }
    if (
      kind === 'agent' &&
      (['human', 'all'].includes(data.id.toLowerCase()) ||
        data.id.startsWith('#'))
    )
      throw Error('Reserved agent ID')
    if (key === 'wait_for_work')
      return {
        version: version(project),
        changed: data.version !== version(project),
      }
    const routed = manager.handle(key, project, data, get, put, board)
    if (routed !== undefined) {
      if (key === 'remove_agent') fleet.forget(project, data.member)
      if (key === 'triage' && routed.task)
        wake = { key: 'task', project, to: data.owner, task: routed.task }
      if (key === 'join_team')
        routed.inbox = run('inbox', { project, agent: data.agent })
      return routed
    }
    if (key.startsWith('skill_')) {
      if (
        !team.settings(project).effective.skills &&
        ![
          'skill_admin_read',
          'skill_reset',
          'skill_admin_share',
          'skill_use',
        ].includes(key)
      )
        throw Error('Skills disabled in settings')
      return registry.handle(key, project, data)
    }
    const extra = team.handle(key, project, data, kind, get, put)
    if (key === 'inbox') {
      const result = conversations.enrich({
        project,
        ...extra,
        version: version(project),
      })
      result.settings = team.settings(project).effective
      result.hires = manager
        .hires(project)
        .filter((h) => [h.supervisor, h.requester].includes(data.agent))
      result.requests = manager.requests(project)
      result.handoffs = dispatch.inbox(project, data.agent)
      return result
    }
    if (key === 'steer') wake = { key, project, to: data.to }
    if (key === 'configure') policy.reroute(project)
    if (extra !== undefined) return extra
    if (['save_suite', 'read_suite', 'test_results'].includes(key)) {
      const config = team.settings(project).effective
      if (!config.tests && key !== 'read_suite')
        throw Error('Tests disabled in settings')
      const result = testing.handle(key, project, data, get, put, config)
      if (
        key === 'test_results' &&
        result.status === 'finished' &&
        result.commit &&
        config.releaseMode === 'merge' &&
        workers?.profile(project).git
      )
        versions.afterTests(board(project), workers.profile(project), result)
      return result
    }
    const chatResult = conversations.handle(key, project, data)
    if (chatResult !== undefined) return chatResult
    if (kind === 'progress' && data.progress === 100) {
      const b = board(project)
      if (
        b.requests.length ||
        b.hires.some((h) => ['approved', 'pending'].includes(h.status)) ||
        b.tasks.some((t) => t.status !== 'done') ||
        b.directives.some((d) => d.status === 'pending')
      )
        throw Error(
          'Unresolved work. Call start_here to check human requests, tasks, hiring and steering before closing.',
        )
    }
    if (kind === 'progress') {
      if (!Object.keys(data).length) throw Error('Supply progress or detail')
      put(kind, keyId, { ...get(project, kind, keyId), ...data })
      return { project, updated }
    }
    if (data.images) {
      for (const path of data.images)
        if (!raster(get(project, 'entry', JSON.stringify(['file', path]))))
          throw Error(
            'Save a PNG, JPEG, GIF or WebP file with base64 encoding before attaching: ' +
              path,
          )
    }
    if (kind === 'entry') {
      if (data.content.length > 200000 && !raster(data))
        throw Error('Only raster images may exceed 200,000 characters')
      const revision = get(project, kind, keyId)?.revision ?? 0
      if (data.revision !== undefined && data.revision !== revision)
        throw Error('Revision changed. Read again.')
      data.revision = revision + 1
    }
    if (kind === 'message' || kind === 'review') keyId = null
    if (kind === 'review') {
      const task = get(project, 'task', data.task)
      if (!task) throw Error('Unknown task')
      if (data.decision === 'request') policy.request(project, task, data)
      else if (
        task.review !== 'request' ||
        task.reviewer !== data.from ||
        data.to !== task.owner
      )
        throw Error('No pending request for this reviewer and owner')
      task.review = data.decision
      task.status = data.decision === 'changes' ? 'active' : 'review'
      put('task', data.task, task)
      put('review', null, data)
      return {
        project,
        updated,
        reviewer: task.reviewer,
        decision: data.decision,
      }
    }
    if (kind === 'task') {
      const old = get(project, kind, keyId)
      if (old?.transfer && old.status !== 'done') {
        if (old.owner !== data.owner)
          throw Error(
            'Use offer_handoff to transfer this assignment with its evidence.',
          )
        data.transfer = old.transfer
      }
      if (
        ['todo', 'active'].includes(data.status) &&
        (!old || old.owner !== data.owner || old.status === 'done')
      )
        wake = { key: 'task', project, to: data.owner, task: data.id }
      const config = team.settings(project).effective
      if (
        data.status === 'done' &&
        old?.status !== 'done' &&
        config.reviewFrequency === 'always' &&
        old?.review !== 'approve'
      )
        throw Error(
          'Review required. Submit review with decision request and to auto.',
        )
      if (data.status === 'review' && !old?.review)
        throw Error('Request review with evidence using the review tool.')
      if (old?.review === 'request' && data.status !== 'review')
        throw Error('Review still outstanding')
      if (old?.review) {
        if (
          old.review === 'request' &&
          (data.title !== old.title ||
            data.owner !== old.owner ||
            data.detail !== old.detail)
        )
          throw Error('Resolve the pending review before changing scope')
        if (data.status === 'done' && old.review !== 'approve')
          throw Error('Review still outstanding')
        if (
          data.title === old.title &&
          data.owner === old.owner &&
          data.detail === old.detail
        ) {
          data.review =
            old.review === 'approve' &&
            ['active', 'blocked', 'todo'].includes(data.status)
              ? 'changes'
              : old.review
          data.evidence = old.evidence
          data.reviewer = old.reviewer
          data.reviewMode = old.reviewMode
        } else if (data.status === 'done')
          throw Error('Scope changed. Request a new review.')
        else data.review = 'changes'
      }
    }
    put(kind, keyId, data)
    return { project, updated, revision: data.revision }
  }
  return {
    workers,
    list: overview,
    version,
    requests: manager.requests,
    guidance: (project, agent) => guidance(board(project), agent),
    close: () => db.close(),
    run(key, args) {
      db.exec(
        Object.hasOwn(tools, key) && tools[key][2] === null
          ? 'BEGIN'
          : 'BEGIN IMMEDIATE',
      )
      wake = null
      let result,
        assignments = []
      try {
        result = run(key, args)
        const p = args.project?.trim()
        if (p) assignments = dispatch.after(key, p, board)
        if (['auto_delegate', 'set_delegation'].includes(key))
          result.assignments = assignments
        if (p && tools[key][2] !== null)
          studio.record(key, p, args, result, assignments)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      if (workers)
        for (const event of [...(wake ? [wake] : []), ...assignments]) {
          try {
            workers.notify(event, () => board(event.project))
          } catch (error) {
            console.error('Could not queue local worker:', error.message)
          }
        }
      return result
    },
  }
}
