import { randomUUID } from 'node:crypto'
import { z } from 'zod'

export function delegationTools({ scope, name }) {
  const sha = z
    .string()
    .regex(
      /^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/,
      'Supply a full Git commit SHA.',
    )
  const actor = { ...scope, agent: name }
  const note = z.string().trim().min(1).max(4000)
  return {
    set_delegation: [
      'Manager only. Opt into continuous assignment of unassigned todo tasks to online members. Capacity limits simultaneous open tasks per member. Turning this on immediately dispatches waiting work.',
      {
        ...actor,
        enabled: z.boolean(),
        capacity: z.number().int().min(1).max(8).optional(),
      },
      'delegation',
    ],
    auto_delegate: [
      'Manager only. Dispatch unassigned todos once, even with continuous assignment off. Inspect assignments, then verify actual starts via inbox and board. Never moves owned work.',
      actor,
      'delegation',
    ],
    offer_handoff: [
      'Owner or manager. Pause edits and offer one open task to another joined agent. Choose shared for an existing shared checkout, git with remote alias, branch and full commit, or library with a manifest of file/memory paths and revisions. Include checks and risks. Ownership changes only on acceptance.',
      {
        ...actor,
        task: name,
        to: name,
        strategy: z.enum(['shared', 'git', 'library']).optional(),
        branch: z.string().trim().min(1).max(255).optional(),
        commit: sha.optional(),
        remote: name.optional(),
        manifest: z
          .array(
            z
              .object({
                category: z.enum(['file', 'memory']),
                path: name,
                revision: z.number().int().positive(),
              })
              .strict(),
          )
          .min(1)
          .max(50)
          .optional(),
        summary: note,
        next: note,
        files: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
        checks: note.optional(),
        risks: note.optional(),
      },
      'delegation',
    ],
    resolve_handoff: [
      'Recipient accepts or declines an inbox handoff by ID. Owner, sender or manager may cancel. Verify the Git checkout and pass its full SHA as verifiedCommit for Git acceptance. Check task.transfer and use work_update to resume.',
      {
        ...actor,
        id: name,
        decision: z.enum(['accept', 'decline', 'cancel']),
        verifiedCommit: sha.optional(),
        note: note.optional(),
      },
      'delegation',
    ],
  }
}

const triggers = new Set([
  'auto_delegate',
  'set_delegation',
  'heartbeat',
  'device_poll',
  'task',
  'triage',
  'work_update',
  'agent_status',
  'join_team',
  'resolve_handoff',
  'remove_agent',
])
const words = (value) =>
  new Set(value.toLowerCase().match(/[\p{L}\p{N}+#]{2,}/gu) ?? [])
const serial = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// Pick in queue order, updating capacity between tasks inside one transaction.
function route(board, queue) {
  if (board.budget?.paused) return []
  const online = new Set(
    (board.presence ?? [])
      .filter(
        (p) =>
          p.online &&
          p.mode !== 'observe' &&
          !p.job &&
          !['failed', 'interrupted', 'budget paused'].includes(p.state),
      )
      .map((p) => p.agent),
  )
  const agents = new Map(board.agents.map((a) => [a.id, a]))
  const loads = new Map()
  for (const t of board.tasks)
    if (t.status !== 'done') loads.set(t.owner, (loads.get(t.owner) ?? 0) + 1)
  const candidates = board.members
    .filter(
      (m) =>
        m.role === 'member' &&
        online.has(m.agent) &&
        ['idle', 'active', 'done'].includes(agents.get(m.agent)?.status),
    )
    .map((m) => ({
      id: m.agent,
      load: loads.get(m.agent) ?? 0,
      skills: words(m.specialty ?? ''),
    }))
  const assignments = []
  for (const task of queue) {
    const scope = words(task.title + ' ' + (task.detail ?? '').slice(0, 4000))
    const available = candidates.filter(
      (c) => c.load < board.delegation.capacity,
    )
    if (!available.length) break
    for (const c of available)
      c.matches = [...c.skills].filter((w) => scope.has(w)).length
    available.sort(
      (a, b) => b.matches - a.matches || a.load - b.load || serial(a.id, b.id),
    )
    const recipient = available[0]
    recipient.load++
    assignments.push({
      key: 'task',
      project: board.project,
      to: recipient.id,
      task: task.id,
    })
  }
  return assignments
}

export function delegation(db) {
  const read = db.prepare(
    'SELECT data FROM extras WHERE project=? AND kind=? AND id=?',
  )
  const write = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const taskVersion = db.prepare(
    "SELECT seq FROM records WHERE project=? AND kind='task' AND id=?",
  )
  const entryRevision = db.prepare(
    "SELECT json_extract(data,'$.revision') AS revision FROM records WHERE project=? AND kind='entry' AND id=?",
  )
  function transfer(b, owner, d) {
    const device = (id) =>
      b.presence.find((p) => p.agent === id && p.online)?.device
    const source = device(owner),
      target = device(d.to)
    if (source && target && source !== target && (!d.strategy || d.implicit))
      throw Error(
        'Different devices. Choose an explicit handoff strategy in a fresh offer.',
      )
    const strategy = d.strategy ?? 'shared'
    const { remote, branch, commit, manifest } = d
    if (strategy !== 'library' && manifest)
      throw Error('Only Library transfers use a manifest.')
    if (strategy === 'git') {
      if (!branch || !commit || !remote)
        throw Error(
          'Git handoffs require a remote alias, branch and full commit SHA.',
        )
      if (
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._-]*)?$/.test(
          remote,
        ) ||
        /^(?:gh[pousr]_|github_pat_)/i.test(remote)
      )
        throw Error(
          'Use a remote alias or repository label without URLs or credentials.',
        )
      if (
        !/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(branch) ||
        branch.includes('..') ||
        branch
          .split('/')
          .some(
            (part) =>
              !part ||
              part.startsWith('.') ||
              part.endsWith('.') ||
              part.endsWith('.lock'),
          )
      )
        throw Error('Use a simple Git branch name.')
      return { strategy, remote, branch, commit: commit.toLowerCase() }
    }
    if (branch || remote || commit)
      throw Error('Only Git handoffs use branch, remote and commit.')
    if (strategy === 'library') {
      if (!manifest)
        throw Error(
          'Select at least one file or memory for the Library manifest.',
        )
      const seen = new Set()
      for (const entry of manifest) {
        const id = JSON.stringify([entry.category, entry.path])
        if (seen.has(id))
          throw Error('Duplicate entry in the Library manifest.')
        seen.add(id)
        if (entryRevision.get(b.project, id)?.revision !== entry.revision)
          throw Error(
            'Missing or changed Library entry. Check the revision and offer again: ' +
              entry.path,
          )
      }
      return { strategy, manifest }
    }
    return { strategy }
  }
  const queue =
    db.prepare(`SELECT data FROM records WHERE project=? AND kind='task'
    AND json_extract(data,'$.status')='todo' AND json_extract(data,'$.owner')='unassigned'
    AND json_extract(data,'$.review') IS NULL ORDER BY seq`)
  const assign = db.prepare(
    "INSERT OR REPLACE INTO records(project,kind,id,data) VALUES(?,'task',?,?)",
  )
  const list =
    db.prepare(`SELECT data FROM extras WHERE project=? AND kind='handoff'
    AND json_extract(data,'$.status')='pending' ORDER BY seq DESC`)
  const history =
    db.prepare(`SELECT data FROM extras WHERE project=? AND kind='handoff'
    AND json_extract(data,'$.status')!='pending' ORDER BY seq DESC LIMIT 20`)
  const accepted =
    db.prepare(`SELECT h.data FROM extras h JOIN records t ON t.project=h.project
    AND t.kind='task' AND t.id=json_extract(h.data,'$.task')
    WHERE h.project=? AND h.kind='handoff' AND json_extract(h.data,'$.status')='accepted'
    AND json_extract(h.data,'$.to')=? AND json_extract(t.data,'$.owner')=?
    AND json_extract(t.data,'$.status')!='done' ORDER BY h.seq DESC`)
  const get = (project, kind, id) =>
    JSON.parse(read.get(project, kind, id)?.data ?? 'null')
  const config = (project) =>
    get(project, 'delegation', '') ?? { enabled: false, capacity: 1 }
  const pending = (project) => list.all(project).map((r) => JSON.parse(r.data))
  const record = (project, h) => {
    const item = { ...h, updated: Date.now() }
    write.run(project, 'handoff', item.id, JSON.stringify(item))
    return item
  }
  function enrich(b) {
    b.delegation = config(b.project)
    b.handoffs = [
      ...pending(b.project),
      ...history.all(b.project).map((r) => JSON.parse(r.data)),
    ]
    return b
  }
  function inbox(project, agent) {
    const offers = pending(project).filter((h) =>
      [h.from, h.to, h.owner].includes(agent),
    )
    const seen = new Set()
    for (const row of accepted.iterate(project, agent, agent)) {
      const h = JSON.parse(row.data)
      if (!seen.has(h.task)) offers.push(h)
      seen.add(h.task)
    }
    return offers
  }
  function handle(key, b, data, put) {
    const { project } = b
    const { agent } = data
    const manager =
      agent === 'human' ||
      b.members.some((m) => m.agent === agent && m.role === 'manager')
    if (key === 'set_delegation' || key === 'auto_delegate') {
      if (!manager) throw Error('Only the manager can delegate automatically.')
      if (key === 'auto_delegate') return { ...b.delegation }
      const policy = {
        enabled: data.enabled,
        capacity: data.capacity ?? b.delegation.capacity,
      }
      write.run(project, 'delegation', '', JSON.stringify(policy))
      return policy
    }
    if (key === 'offer_handoff') {
      const { task, to, summary, next, files, checks, risks } = data
      const t = b.tasks.find((t) => t.id === task)
      if (
        !t ||
        t.owner === 'unassigned' ||
        ['done', 'review'].includes(t.status) ||
        ['request', 'approve'].includes(t.review)
      )
        throw Error('Choose an owned open task outside review.')
      if (
        !manager &&
        !b.members.some((m) => m.agent === agent && t.owner === agent)
      )
        throw Error('Only the owner or manager can offer this task.')
      if (
        !b.members.some((m) => m.agent === to) ||
        [agent, t.owner].includes(to)
      )
        throw Error('Choose another joined team member.')
      if (b.handoffs.some((h) => h.task === task && h.status === 'pending'))
        throw Error('Resolve the existing handoff first.')
      return record(project, {
        id: randomUUID(),
        task,
        from: agent,
        owner: t.owner,
        ...transfer(b, t.owner, data),
        implicit: data.strategy === undefined,
        to,
        summary,
        next,
        files,
        checks,
        risks,
        status: 'pending',
        revision: taskVersion.get(project, task).seq,
      })
    }
    const h = get(project, 'handoff', data.id)
    if (h?.status !== 'pending') throw Error('Handoff is no longer pending.')
    if (data.decision === 'cancel') {
      if (!manager && ![h.from, h.owner].includes(agent))
        throw Error('Only the sender, owner or manager can cancel.')
    } else if (agent !== h.to || !b.members.some((m) => m.agent === agent))
      throw Error('Only the recipient can accept or decline.')
    if (
      data.verifiedCommit &&
      (data.decision !== 'accept' || h.strategy !== 'git')
    )
      throw Error('Only Git acceptance uses verifiedCommit.')
    if (data.decision === 'accept') {
      const task = b.tasks.find((t) => t.id === h.task)
      if (
        !task ||
        task.owner !== h.owner ||
        taskVersion.get(project, h.task).seq !== h.revision
      )
        throw Error('The task changed. Request a fresh handoff.')
      if (
        b.presence.some((p) => p.agent === h.owner && p.online && p.job) ||
        b.agents.find((a) => a.id === h.owner)?.wake?.state === 'Working'
      )
        throw Error(
          'Wait for the source runner job to finish before accepting.',
        )
      const agreed = transfer(b, h.owner, h)
      if (
        agreed.strategy === 'git' &&
        data.verifiedCommit?.toLowerCase() !== agreed.commit
      )
        throw Error(
          'Verify your checkout and supply the exact verifiedCommit before accepting.',
        )
      put('task', task.id, {
        ...task,
        owner: agent,
        status: 'todo',
        transfer: { id: h.id, ...agreed },
      })
    }
    const status = {
      accept: 'accepted',
      decline: 'declined',
      cancel: 'cancelled',
    }[data.decision]
    return record(project, {
      ...h,
      status,
      verifiedCommit: data.verifiedCommit?.toLowerCase(),
      note: data.note,
      resolvedBy: agent,
    })
  }
  function after(key, project, board) {
    if (!project) return []
    // The task row's monotonic sequence catches even same-millisecond edits.
    if (
      [
        'task',
        'claim_task',
        'review',
        'work_update',
        'configure',
        'remove_agent',
      ].includes(key)
    ) {
      for (const h of pending(project)) {
        if (taskVersion.get(project, h.task)?.seq !== h.revision)
          record(project, {
            ...h,
            status: 'stale',
            note: 'Task changed since the offer.',
          })
        else if (
          key === 'remove_agent' &&
          [h.from, h.owner, h.to].some((id) => get(project, 'retired', id))
        )
          record(project, {
            ...h,
            status: 'cancelled',
            note: 'Participant retired.',
          })
      }
    }
    if (
      !triggers.has(key) ||
      (key !== 'auto_delegate' && !config(project).enabled)
    )
      return []
    const waiting = queue.all(project).map((r) => JSON.parse(r.data))
    if (!waiting.length) return []
    const assignments = route(board(project), waiting)
    for (const [i, event] of assignments.entries()) {
      assign.run(
        project,
        event.task,
        JSON.stringify({ ...waiting[i], owner: event.to, updated: Date.now() }),
      )
    }
    return assignments
  }
  return { enrich, handle, inbox, after }
}
