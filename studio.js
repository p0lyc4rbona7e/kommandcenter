import { z } from 'zod'
import { randomUUID } from 'node:crypto'

const triggers = [
  'task.blocked',
  'task.done',
  'task.assigned',
  'review.request',
  'review.changes',
  'tests.failed',
  'tests.passed',
  'handoff.offered',
  'handoff.accepted',
  'progress',
  'comparison.note',
  'budget.warning',
  'device.failed',
  'git.merge',
  'release',
  'message',
]
const cursor = z.number().int().positive().safe()
export function studioTools({ scope, name }) {
  const paging = {
    before: cursor.optional(),
    limit: z.number().int().min(1).max(200).default(100),
  }
  return {
    timeline: [
      'Read project event history and recorded progress frames, newest first. Pass next as before to page back. No historical file contents.',
      { ...scope, ...paging },
      null,
    ],
    automation_rules: [
      'Inspect dashboard-configured project automations and recent results. Do not repeat automated actions.',
      scope,
      null,
    ],
    set_rule: [
      'Dashboard only.',
      {
        ...scope,
        id: z.string().uuid().optional(),
        title: name,
        enabled: z.boolean(),
        trigger: z.enum(triggers),
        action: z.enum(['notify', 'post', 'card', 'followup']),
        actor: name.optional(),
        contains: name.optional(),
        threshold: z.number().int().min(1).max(100).optional(),
        text: z.string().trim().min(1).max(500),
      },
      'automation',
    ],
    delete_rule: [
      'Dashboard only.',
      { ...scope, id: z.string().uuid() },
      'automation',
    ],
    notifications: [
      'Dashboard only.',
      {
        ...paging,
        project: name.optional(),
        unread: z.boolean().optional(),
        countOnly: z.boolean().optional(),
      },
      null,
    ],
    read_notifications: [
      'Dashboard only.',
      {
        id: cursor.optional(),
        through: cursor.optional(),
        project: name.optional(),
      },
      'receipt',
    ],
  }
}

const tabs = {
  task: 'Tasks',
  review: 'Tasks',
  tests: 'Tests',
  handoff: 'Tasks',
  comparison: 'Compare',
  budget: 'Budget',
  device: 'Devices',
  git: 'Git',
  release: 'Versions',
  message: 'Chat',
  steering: 'Team',
  agent: 'Team',
  post: 'Board',
  automation: 'Rules',
  file: 'Library',
  memory: 'Memories',
  skill: 'Skills',
  hire: 'Team',
}
const priority = new Set([
  'task.blocked',
  'review.changes',
  'tests.failed',
  'device.failed',
  'budget.warning',
])
const notices = new Set([
  ...priority,
  'review.request',
  'handoff.offered',
  'handoff.accepted',
  'comparison.note',
  'release',
  'hire.request',
  'steering.acknowledged',
  'git.open',
  'git.review',
])
const short = (x) =>
  String(x ?? '')
    .trim()
    .slice(0, 240)

export function studioStore(db, settings) {
  db.exec(`CREATE TABLE IF NOT EXISTS studio_events(
 id INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT NOT NULL,at INTEGER NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS studio_events_project ON studio_events(project,id);
 CREATE TABLE IF NOT EXISTS studio_notices(
 id INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT NOT NULL,at INTEGER NOT NULL,seen INTEGER DEFAULT 0,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS studio_unread ON studio_notices(seen,id);
 CREATE TABLE IF NOT EXISTS studio_state(project TEXT,ref TEXT,value TEXT,PRIMARY KEY(project,ref));`)
  const rules = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='rule' ORDER BY id",
  )
  const all = (p) => rules.all(p).map((x) => JSON.parse(x.data))
  const write = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const saveRule = (p, r) => write.run(p, 'rule', r.id, JSON.stringify(r))
  const insert = db.prepare(
    'INSERT INTO studio_events(project,at,data) VALUES(?,?,?)',
  )
  const alert = db.prepare(
    'INSERT INTO studio_notices(project,at,data) VALUES(?,?,?)',
  )
  const state = db.prepare(
    'SELECT value FROM studio_state WHERE project=? AND ref=?',
  )
  const remember = db.prepare(
    'INSERT OR REPLACE INTO studio_state(project,ref,value) VALUES(?,?,?)',
  )
  const current = db.prepare(
    'SELECT data FROM records WHERE project=? AND kind=? AND id=?',
  )
  const lookup = (p, k, id) => JSON.parse(current.get(p, k, id)?.data ?? 'null')
  const counts = db.prepare(`SELECT count(*) total,
 count(*) FILTER(WHERE json_extract(data,'$.status')='done') done,
 count(*) FILTER(WHERE json_extract(data,'$.status')='blocked') blocked,
 count(*) FILTER(WHERE json_extract(data,'$.status')='active') active
 FROM records WHERE project=? AND kind='task'`)
  const frame = (p) => {
    const stats = counts.get(p)
    const overall = lookup(p, 'progress', '')?.progress
    return {
      ...stats,
      progress:
        overall === 100 && stats.done < stats.total ? null : (overall ?? null),
    }
  }
  const unpack = ({ data, ...row }) => ({ ...row, ...JSON.parse(data) })
  const page = (rows, limit) => ({
    items: rows.slice(0, limit).map(unpack),
    next: rows.length > limit ? rows[limit - 1].id : null,
  })
  const history = db.prepare(
    'SELECT id,at,data FROM studio_events WHERE project=? AND id<? ORDER BY id DESC LIMIT ?',
  )
  const max = Number.MAX_SAFE_INTEGER
  function notifications(key, d) {
    if (key === 'read_notifications') {
      if (Boolean(d.id) === Boolean(d.through))
        throw Error('Choose one notification or a cutoff.')
      const op = d.id ? '=' : '<='
      return {
        changed: db
          .prepare(
            'UPDATE studio_notices SET seen=1 WHERE seen=0 AND id' +
              op +
              '? AND (? IS NULL OR project=?)',
          )
          .run(d.id ?? d.through, d.project ?? null, d.project ?? null).changes,
      }
    }
    const filter = d.project ? 'project=? AND ' : ''
    const args = d.project ? [d.project] : []
    const unread = db
      .prepare(
        'SELECT count(*) n FROM studio_notices WHERE ' + filter + 'seen=0',
      )
      .get(...args).n
    if (d.countOnly) return { unread }
    const rows = db
      .prepare(
        'SELECT * FROM studio_notices WHERE ' +
          filter +
          (d.unread ? 'seen=0 AND ' : '') +
          'id<? ORDER BY id DESC LIMIT ?',
      )
      .all(...args, d.before ?? max, d.limit + 1)
    return { ...page(rows, d.limit), unread }
  }
  function handle(key, p, d) {
    if (key === 'timeline')
      return page(history.all(p, d.before ?? max, d.limit + 1), d.limit)
    const list = all(p)
    if (key === 'automation_rules') return { rules: list, triggers }
    const old = list.find((r) => r.id === d.id)
    if (d.id && !old) throw Error('Rule no longer exists.')
    if (key === 'delete_rule') {
      db.prepare(
        "DELETE FROM extras WHERE project=? AND kind='rule' AND id=?",
      ).run(p, d.id)
      // The tombstone also invalidates cached boards when the newest rule was deleted.
      write.run(p, 'rule_revision', '', JSON.stringify({ at: Date.now() }))
      return { removed: d.id, title: old.title }
    }
    if (!old && list.length >= 50) throw Error('Limit of 50 rules per project.')
    if (d.trigger === 'progress' && !d.threshold)
      throw Error('Select a progress threshold.')
    const rule = {
      ...d,
      id: d.id ?? randomUUID(),
      runs: old?.runs ?? 0,
      last: old?.last,
    }
    saveRule(p, rule)
    return rule
  }
  function apply(p, e, r, at) {
    const action = r.action
    const id = 'rule-' + r.id
    const text = r.text.replace(
      /\{(project|actor|event|title|progress)\}/g,
      (_, key) =>
        ({
          project: p,
          actor: e.actor,
          event: e.type,
          title: e.title,
          progress: e.frame.progress ?? '—',
        })[key] ?? '—',
    )
    const opts = settings(p).effective
    if (action === 'notify') {
      alert.run(
        p,
        at,
        JSON.stringify({
          type: 'automation.notice',
          title: r.title,
          detail: text,
          tab: e.tab,
          actor: e.actor,
          important: false,
        }),
      )
    } else if (action === 'post') {
      if (!opts.posts) return 'Board disabled'
      write.run(
        p,
        'post',
        id,
        JSON.stringify({
          id,
          title: r.title,
          from: 'automation',
          rule: r.id,
          text,
          updated: at,
        }),
      )
    } else {
      const card = action === 'card'
      if (card && !opts.cards) return 'Cards disabled'
      const kind = card ? 'card' : 'task'
      const old = lookup(p, kind, id)
      if (old && (!card || old.rule !== r.id)) return 'Existing item preserved'
      const payload = card
        ? {
            content: text,
            layout: 'note',
            accent: 'orange',
            agents: e.actor ? [e.actor] : [],
            tasks: e.task ? [e.task] : [],
          }
        : { detail: text, owner: 'unassigned', status: 'todo' }
      db.prepare(
        'INSERT OR REPLACE INTO records(project,kind,id,data) VALUES(?,?,?,?)',
      ).run(
        p,
        kind,
        id,
        JSON.stringify({
          id,
          title: r.title,
          rule: r.id,
          updated: at,
          ...payload,
        }),
      )
    }
    return 'Applied'
  }
  function emit(p, type, title, actor, detail = '', options = {}) {
    const at = Date.now()
    const tab = tabs[type.split('.')[0]] ?? 'Overview'
    const e = {
      type,
      title: short(title),
      detail: short(detail),
      actor: short(actor),
      task: options.task,
      tab,
      frame: frame(p),
      important: priority.has(type),
    }
    let previous
    if (options.ref) {
      previous = state.get(p, options.ref)?.value
      remember.run(p, options.ref, String(options.value))
    }
    const transition = !options.ref || String(options.value) !== previous
    if (transition && (notices.has(type) || options.notify))
      alert.run(p, at, JSON.stringify(e))
    const actions = []
    if (transition && triggers.includes(type))
      for (const r of all(p)) {
        if (
          !r.enabled ||
          r.trigger !== type ||
          (r.actor && r.actor !== e.actor)
        )
          continue
        if (
          r.contains &&
          !(e.title + ' ' + e.detail)
            .toLowerCase()
            .includes(r.contains.toLowerCase())
        )
          continue
        if (
          type === 'progress' &&
          !(
            Number(previous ?? 0) < r.threshold &&
            Number(options.value) >= r.threshold
          )
        )
          continue
        const outcome = apply(p, e, r, at)
        r.runs++
        r.last = { at, outcome }
        saveRule(p, r)
        actions.push({ title: r.title, outcome, action: r.action })
      }
    if (actions.length) {
      e.actions = actions
      e.frame = frame(p)
    }
    insert.run(p, at, JSON.stringify(e))
  }
  function record(k, p, a, r, assignments) {
    const actor = a.agent ?? a.from
    const log = (type, title, detail, opts) =>
      emit(p, type, title, actor, detail, opts)
    const taskEvent = (id, who, detail) => {
      const t = lookup(p, 'task', id)
      if (!t) return
      emit(
        p,
        'task.' +
          (t.status === 'todo' && t.owner !== 'unassigned'
            ? 'assigned'
            : t.status),
        t.title,
        who ?? t.owner,
        detail ?? id,
        {
          task: id,
          ref: 'task/' + id,
          value: JSON.stringify([t.status, t.owner]),
        },
      )
    }
    if (k === 'create_project' && !history.get(p, max, 1))
      log('project.created', p)
    if (k === 'join_team') log('agent.joined', a.name, r.role)
    if (k === 'remove_agent') log('agent.retired', a.member)
    if (k === 'task' || k === 'claim_task') taskEvent(a.id.trim(), actor)
    if (k === 'triage' && r.task) taskEvent(r.task, actor)
    if (k === 'work_update')
      taskEvent(a.task.trim(), actor, a.progress + '% · ' + a.detail)
    if (k === 'agent_status')
      emit(p, 'agent.status', a.name, a.id, a.status + ' · ' + a.progress + '%')
    if (k === 'progress' || (k === 'work_update' && a.overall != null)) {
      const n = k === 'progress' ? a.progress : a.overall
      log(
        'progress',
        n == null ? 'Overview updated' : n + '% complete',
        a.overview ?? a.detail,
        n == null ? {} : { ref: 'progress', value: n },
      )
    }
    if (k === 'message')
      log('message', 'Message to ' + a.to, '', {
        notify:
          actor !== 'human' &&
          (a.to === 'human' || a.mentions?.includes('human')),
      })
    if (k === 'steer' || k === 'acknowledge')
      log(
        k === 'steer' ? 'steering.sent' : 'steering.acknowledged',
        a.to ?? a.id,
      )
    if (k === 'review')
      log('review.' + a.decision, a.task, r.reviewer ?? a.to, { task: a.task })
    if (k === 'post') log('post.published', a.title)
    if (['publish_card', 'remove_card', 'restore_card'].includes(k))
      log('card.' + k.split('_')[0], a.title ?? a.id)
    if (k === 'save')
      log(a.category + '.saved', a.path, 'Revision ' + r.revision)
    if (k === 'offer_handoff' || k === 'resolve_handoff')
      log(
        'handoff.' + (k === 'offer_handoff' ? 'offered' : r.status),
        r.task,
        r.owner + ' → ' + r.to + ' · ' + r.strategy,
        { task: r.task },
      )
    if (k === 'test_results' && r.status === 'finished')
      log(
        'tests.' + (r.failed ? 'failed' : r.skipped ? 'skipped' : 'passed'),
        r.title,
        r.passed +
          ' passed · ' +
          r.failed +
          ' failed · ' +
          r.skipped +
          ' skipped',
      )
    if (k === 'request_hire') log('hire.request', a.child, a.specialty)
    if (
      k === 'device_poll' &&
      (r.launch || a.action === 'failed' || a.action === 'finished')
    )
      log('device.' + (r.launch ? 'started' : a.action), a.device, r.task)
    if (
      [
        'git_commit',
        'git_merge',
        'git_review',
        'git_open',
        'git_branch',
      ].includes(k)
    )
      log(
        'git.' + k.slice(4),
        r.title ?? a.branch ?? a.message ?? a.id,
        r.head ?? r.mergeHead,
      )
    if (k === 'release_publish' || r?.release?.version)
      log('release', r.version ?? r.release?.version)
    if (
      k === 'compare_images' ||
      k === 'annotate_image' ||
      k === 'resolve_annotation'
    )
      log(
        k === 'annotate_image'
          ? 'comparison.note'
          : k === 'compare_images'
            ? 'comparison.created'
            : 'comparison.updated',
        a.title ?? a.id,
        k === 'annotate_image'
          ? a.side +
              ' · ' +
              Math.round(a.x * 100) +
              '%, ' +
              Math.round(a.y * 100) +
              '%'
          : '',
      )
    if (k === 'set_rule' || k === 'delete_rule')
      log('automation.' + (k === 'set_rule' ? 'saved' : 'removed'), r.title)
    for (const event of assignments)
      if (
        !(k === 'task' && a.id === event.task) &&
        !(k === 'triage' && r.task === event.task)
      )
        taskEvent(event.task, event.to, 'Automatically assigned')
  }
  return {
    handle,
    record,
    notifications,
    enrich: (b) => {
      b.automations = all(b.project)
      b.ruleTriggers = triggers
    },
    budgetAlert: (p, s) =>
      emit(
        p,
        s.warning ? 'budget.warning' : 'budget.cleared',
        s.warning ?? 'Budget warning cleared',
        null,
        'Estimated $' + Number(s.totals.usd).toFixed(2),
        { ref: 'budget', value: s.warning ?? '' },
      ),
  }
}
