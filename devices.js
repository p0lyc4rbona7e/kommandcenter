import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'

export const deviceTools = ({ scope, name }) => ({
  heartbeat: [
    'Signal availability from an interactive session. Send on joining and while available at least every 2 minutes. Send available=false before leaving. Device runners manage this themselves.',
    { ...scope, agent: name, device: name.optional(), available: z.boolean() },
    'pulse',
  ],
  device_poll: [
    'Reserved for the kommandcenter device CLI. Renew one session and fetch at most one assigned todo. Never call as an agent.',
    {
      ...scope,
      agent: name,
      device: name,
      session: z.string().uuid(),
      provider: z.enum(['codex', 'claude']),
      mode: z.enum(['observe', 'read', 'edit']),
      worktree: z.boolean(),
      action: z.enum(['poll', 'disconnect', 'finished', 'failed']),
      job: z.string().uuid().optional(),
      branch: z.string().max(255).optional(),
    },
    'pulse',
  ],
  retry_device: [
    'Manager only. After confirming the previous process stopped, requeue one delivered assignment for its current owner. Does not change task ownership.',
    { ...scope, agent: name, task: name },
    'pulse',
  ],
})
const digest = (x) => createHash('sha256').update(x).digest('hex')
export function devices(db, workers, now = Date.now) {
  const query = db.prepare(
    'SELECT data FROM extras WHERE project=? AND kind=? AND id=?',
  )
  const read = (p, k, id) => JSON.parse(query.get(p, k, id)?.data ?? 'null')
  const write = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const save = (p, k, id, d) => write.run(p, k, id, JSON.stringify(d))
  const rows = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='presence' ORDER BY id",
  )
  const visible = ({ secret, until, ...item }) => ({
    ...item,
    online: until > now(),
  })
  const list = (p) => rows.all(p).map((row) => visible(JSON.parse(row.data)))
  const expiry = db.prepare(
    "SELECT count(*) AS n FROM extras WHERE project=? AND kind='presence' AND json_extract(data,'$.until')>?",
  )
  const version = (p) => (p ? ':' + expiry.get(p, now()).n : '')
  const paused = db.prepare(
    "SELECT 1 FROM extras WHERE project=? AND kind='handoff' AND json_extract(data,'$.task')=? AND json_extract(data,'$.status')='pending'",
  )
  const tasks = db.prepare(
    "SELECT seq,data FROM records WHERE project=? AND kind='task' AND json_extract(data,'$.owner')=? AND json_extract(data,'$.status') IN ('todo','active') ORDER BY seq",
  )
  const peek = (p, agent) =>
    tasks.all(p, agent).map((r) => ({ ...JSON.parse(r.data), seq: r.seq }))
  const current = (p, agent) => read(p, 'presence', agent)
  function handle(key, p, d, pausedForBudget = false) {
    const { agent, device } = d
    const member = read(p, 'member', agent)
    if (key === 'retry_device') {
      if (agent !== 'human' && member?.role !== 'manager')
        throw Error('Only the manager can retry a device assignment.')
      const sent = read(p, 'delivery', d.task)
      if (!sent) throw Error('No previous delivery.')
      const owner = current(p, sent.agent)
      if (owner?.job && visible(owner).online)
        throw Error('Wait for the current turn to finish.')
      const task = peek(p, sent.agent).find((t) => t.id === d.task)
      if (!task || task.review === 'request' || paused.get(p, d.task))
        throw Error('Assignment changed. Check the owner and review state.')
      save(p, 'delivery', d.task, { agent: sent.agent, retry: task.seq })
      return { task: d.task, queued: true }
    }
    if (!member) throw Error('Call join_team first.')
    const prior = current(p, agent)
    const time = now()
    const active = prior?.secret && prior.until > time
    const record = (next) => {
      const data = { ...next, lastSeen: time }
      // Routine renewals need not wake every waiting client.
      if (
        prior &&
        prior.until > time &&
        JSON.stringify({ ...prior, lastSeen: time, until: data.until }) ===
          JSON.stringify(data)
      )
        db.prepare(
          "UPDATE extras SET data=? WHERE project=? AND kind='presence' AND id=?",
        ).run(JSON.stringify(data), p, agent)
      else save(p, 'presence', agent, data)
      return visible(data)
    }
    if (key === 'heartbeat') {
      if (active) return visible(prior)
      return record({
        agent,
        device: device ?? 'Interactive',
        mode: 'interactive',
        until: d.available ? time + 180000 : 0,
      })
    }
    if (d.mode === 'edit' && !d.worktree)
      throw Error('Editing requires a task worktree.')
    if (workers?.profile(p)?.agents?.some((a) => a.id === agent))
      throw Error('Disconnect local auto-wake before starting a device runner.')
    const secret = digest(d.session)
    if (active && prior.secret !== secret)
      throw Error('Another runner is online for this agent.')
    const same = prior?.secret === secret
    const base = {
      agent,
      device,
      secret,
      provider: d.provider,
      mode: d.mode,
      worktree: d.worktree,
      until: time + 60000,
    }
    if (d.action === 'disconnect') {
      if (!same) throw Error('Unknown session.')
      return record({
        ...prior,
        until: 0,
        state: prior.job ? 'interrupted' : 'disconnected',
        job: undefined,
      })
    }
    if (d.action !== 'poll') {
      if (same && d.job && prior.completed === d.job) return visible(prior)
      if (!same || !d.job || prior.job !== d.job)
        throw Error('Stale device result.')
      return record({
        ...prior,
        until: base.until,
        state: d.action,
        completed: d.job,
        branch: d.branch ?? prior.branch,
        job: undefined,
      })
    }
    if (same && prior.job) {
      return {
        ...record({
          ...prior,
          until: base.until,
          branch: d.branch ?? prior.branch,
        }),
        cancel:
          Boolean(paused.get(p, prior.task)) ||
          !db
            .prepare(
              "SELECT 1 FROM records WHERE project=? AND kind='task' AND id=? AND json_extract(data,'$.owner')=?",
            )
            .get(p, prior.task, agent),
      }
    }
    if (d.mode !== 'observe' && !pausedForBudget) {
      for (const task of peek(p, agent)) {
        const delivered = read(p, 'delivery', task.id)
        const retry = delivered?.agent === agent && delivered.retry === task.seq
        if (
          paused.get(p, task.id) ||
          task.review === 'request' ||
          (!retry && (task.status !== 'todo' || delivered?.seq === task.seq))
        )
          continue
        const job = randomUUID()
        save(p, 'delivery', task.id, { agent, seq: task.seq, job })
        return {
          ...record({ ...base, job, task: task.id, state: 'running' }),
          launch: true,
          transfer: task.transfer,
        }
      }
    }
    return record({
      ...base,
      state: pausedForBudget
        ? 'budget paused'
        : same && prior.state !== 'budget paused'
          ? prior.state
          : prior?.job
            ? 'interrupted'
            : 'ready',
      task: prior?.task,
      branch: prior?.branch,
    })
  }
  return {
    list,
    version,
    handle,
    online: (p, id) => current(p, id)?.until > now(),
    forget: (p, id) =>
      db
        .prepare(
          "DELETE FROM extras WHERE project=? AND kind='presence' AND id=?",
        )
        .run(p, id),
  }
}
