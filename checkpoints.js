import { createHash } from 'node:crypto'

export function guidance(b, agent) {
  const member = b.members.find((m) => m.agent === agent)
  const lead = member?.role === 'manager'
  const owned = b.tasks.filter((t) => t.owner === agent && t.status !== 'done')
  const gaps = []
  if (!member && (agent || !b.members.length))
    gaps.push(
      'Call start_here with project and your agent ID. Join once with join_team before work.',
    )
  if (b.requests.length && lead)
    gaps.push(
      'Read inbox and triage human requests first. Reuse assigned MSG task IDs.',
    )
  if (!b.tasks.length)
    gaps.push(
      'No tasks yet. For substantive work create an owned task with work_update or delegate with task.',
    )
  if (lead && b.progress?.progress == null)
    gaps.push(
      'No overall percentage. Set overall in work_update or call progress with a number and detail.',
    )
  const idle = b.agents
    .filter(
      (a) =>
        ['idle', 'done'].includes(a.status) &&
        b.tasks.some((t) => t.owner === a.id && t.status === 'active'),
    )
    .map((a) => a.id)
  if (member && idle.includes(agent))
    gaps.push(
      'Your task is active but your status is idle or done. Report your actual progress via work_update.',
    )
  if (lead && idle.length)
    gaps.push(
      'Active assignments with idle or finished owners: ' +
        idle.join(', ') +
        '. Confirm handoffs and ask each owner to call work_update.',
    )
  if (owned.some((t) => t.status === 'todo'))
    gaps.push('Claim your next todo with work_update when starting it.')
  if (owned.some((t) => t.review === 'request'))
    gaps.push(
      'Review pending. Wait for a decision before closing or changing that task.',
    )
  if (member && owned.length && b.settings.tests && !b.runs.length)
    gaps.push(
      'For testable changes use save_suite and report actual running and finished checks via test_results.',
    )
  if (member && owned.length && b.settings.library)
    gaps.push(
      'Check search_library for context. Use save with a revision for durable decisions or handoff files.',
    )
  if (b.settings.posts && !b.posts.length)
    gaps.push(
      'Board empty. Use work_update for a task milestone or post for a team announcement. board only reads.',
    )
  if (b.settings.cards && !b.cards.length)
    gaps.push(
      'No cards. work_update links a status card. Use publish_card for custom metrics or a checklist.',
    )
  return {
    overall: b.progress?.progress ?? null,
    assigned: owned.map((t) => t.id),
    gaps,
    checkpoint:
      'For substantive work call work_update at kickoff, meaningful milestones, blockers and verified completion. Supply project, agent, task ID, status, progress (0–100), detail' +
      (lead
        ? ' and overall (project 0–100).'
        : '. Only the manager supplies overall.') +
      ' For a new task include title and criteria. Reuse IDs. Check inbox before handoff.',
  }
}

// Called within the outer write transaction. Reuse each tool's validation and review gates.
export function checkpoint(b, d, run) {
  const { agent, task, status, progress, detail, overall, overview } = d
  const member = b.members.find((m) => m.agent === agent)
  if (!member) throw Error('Call join_team first.')
  if (member.role === 'manager') {
    if (overall == null)
      throw Error('Manager must include overall project percentage.')
  } else if (overall != null || overview != null)
    throw Error('Only the manager supplies overall and overview.')
  if ((status === 'done') !== (progress === 100))
    throw Error('Use 100 only for done work and mark done work 100.')
  const old = b.tasks.find((t) => t.id === task)
  if (!old && (!d.title || !d.criteria?.trim() || /^MSG-/i.test(task)))
    throw Error('New tasks need title and criteria. Use triage for MSG- IDs.')
  if (old?.status === 'done')
    throw Error('Task already done. Use task to explicitly reopen it.')
  if (
    old &&
    ((d.title && d.title !== old.title) ||
      (d.criteria && d.criteria !== old.detail))
  )
    throw Error('Use task to change scope explicitly.')
  const call = (key, args) => run(key, { project: b.project, ...args })
  if (old?.status === 'todo') call('claim_task', { agent, id: task })
  else if (old && old.owner !== agent)
    throw Error('Only the task owner can update it.')
  const title = old?.title ?? d.title
  call('task', {
    id: task,
    title,
    owner: agent,
    status,
    progress,
    detail: old ? old.detail : d.criteria,
  })
  const a = b.agents.find((a) => a.id === agent)
  const remaining = b.tasks.filter(
    (t) => t.owner === agent && t.id !== task && t.status !== 'done',
  )
  const next =
    remaining.find((t) => t.status === 'active') ??
    remaining.find((t) => t.status === 'blocked')
  const handoff = status === 'done' && remaining.length > 0
  call('agent_status', {
    id: agent,
    name: a.name,
    role: a.role,
    status: handoff ? (next?.status ?? 'idle') : status,
    progress: handoff ? (next?.progress ?? 0) : progress,
    detail,
  })
  if (overall != null)
    call('progress', { progress: overall, detail: overview ?? detail })
  const id =
    'work-' + createHash('sha256').update(task).digest('hex').slice(0, 24)
  if (b.settings.posts)
    call('post', {
      id,
      from: agent,
      title,
      text: status + ' · ' + progress + '% — ' + detail,
    })
  if (b.settings.cards)
    call('publish_card', {
      id,
      agent,
      title,
      agents: [agent],
      tasks: [task],
      layout: 'note',
      progress,
      content: detail,
      accent:
        status === 'blocked' ? 'red' : status === 'done' ? 'green' : 'blue',
    })
  return {
    project: b.project,
    agent,
    task,
    status,
    progress,
    overall,
    post: b.settings.posts ? id : undefined,
    card: b.settings.cards ? id : undefined,
    remaining: remaining.map((t) => t.id),
  }
}
