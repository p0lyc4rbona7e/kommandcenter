import { releaseOptions } from './releases.js'
import { z } from 'zod'
export const defaults = {
  commitMode: 'verified',
  releaseMode: 'milestone',
  releaseBranch: 'main',
  releaseChecks: 'reported',
  chat: true,
  posts: true,
  steering: true,
  cards: true,
  library: true,
  tests: true,
  skills: true,
  reviewMode: 'optional',
  reviewFrequency: 'selective',
}
const options = z
  .object(
    Object.fromEntries(
      Object.keys(defaults).map((k) => [
        k,
        (
          releaseOptions[k] ??
          (k === 'reviewMode'
            ? z.enum(['optional', 'manager', 'peer', 'self', 'human'])
            : k === 'reviewFrequency'
              ? z.enum(['selective', 'always'])
              : z.boolean())
        ).optional(),
      ]),
    ),
  )
  .strict()
export function collaborationTools({ name, scope, id, body, category }) {
  const page = {
    after: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }
  return {
    identity: [
      'Update the workspace user portrait.',
      { name, avatar: z.number().int().min(0).max(15) },
      'identity',
    ],
    settings: [
      'Inspect effective workspace or project settings.',
      { project: name.optional() },
      null,
    ],
    configure: [
      'Replace workspace defaults or project overrides.',
      { project: name.optional(), values: options },
      'settings',
    ],
    group: [
      'Create or update a chat group. Send messages to #id.',
      { ...id, name, members: z.array(name).min(1).max(100) },
      'group',
    ],
    profile: [
      'Set display name and pixel portrait of a registered agent.',
      { ...id, name, avatar: z.number().int().min(0).max(15) },
      'profile',
    ],
    post: [
      'Publish a persistent message board announcement by stable ID.',
      { ...id, title: name, text: body, from: name },
      'post',
    ],
    steer: [
      'Send dashboard guidance to a registered agent.',
      { ...scope, to: name, text: body },
      'directive',
    ],
    acknowledge: [
      'Confirm a steering request with a response.',
      { ...id, agent: name, reply: body },
      'directive',
    ],
    mark_seen: [
      'Record messages you actually read. Supply seqs from chat or inbox. If work will take time, acknowledge it promptly via message with replyTo. Receipts do not resolve requests.',
      {
        ...scope,
        agent: name,
        seqs: z.array(z.number().int().positive()).min(1).max(100),
      },
      'seen',
    ],
    inbox: [
      'Read direct, team and group events oldest first. Use mark_seen for messages read and reply promptly when someone is waiting. Pass next as after. Includes pending guidance, assignments and reviews.',
      { ...scope, agent: name, ...page },
      null,
    ],
    claim_task: [
      'Atomically start a todo task assigned to you or unassigned. Use owner unassigned for open tasks.',
      { ...id, agent: name },
      'task',
    ],
    search_library: [
      'Search entry paths and text, excluding binary content. Returns matching snippets.',
      { ...scope, query: name, category: category.optional(), ...page },
      null,
    ],
  }
}
export function collaboration(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS extras (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT,kind TEXT,id TEXT,data TEXT, UNIQUE(project,kind,id));
  CREATE INDEX IF NOT EXISTS by_project_seq ON records(project,seq);
  CREATE INDEX IF NOT EXISTS extras_project_seq ON extras(project,seq);`)
  const get = db.prepare(
    'SELECT data FROM extras WHERE project=? AND kind=? AND id=?',
  )
  const write = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const read = (project, kind, id = '') =>
    JSON.parse(get.get(project, kind, id)?.data ?? 'null')
  function settings(project) {
    const base = { ...defaults, ...read('', 'settings')?.values }
    const overrides = project ? (read(project, 'settings')?.values ?? {}) : {}
    return {
      human: read('', 'identity') ?? { id: 'human', name: 'You', avatar: 3 },
      defaults: base,
      overrides,
      effective: { ...base, ...overrides },
    }
  }
  const rev = db.prepare(
    'SELECT (SELECT max(seq) FROM records) AS r,(SELECT max(seq) FROM extras) AS e',
  )
  const localRev = db.prepare(
    "SELECT (SELECT max(seq) FROM records WHERE project=?) AS r,(SELECT max(seq) FROM extras WHERE project=?) AS e,(SELECT seq FROM extras WHERE project='' ORDER BY seq DESC LIMIT 1) AS s",
  )
  function version(project) {
    return JSON.stringify(project ? localRev.get(project, project) : rev.get())
  }
  const many = (project, kind) =>
    db
      .prepare(
        'SELECT data FROM extras WHERE project=? AND kind=? ORDER BY seq DESC',
      )
      .all(project, kind)
      .map((r) => JSON.parse(r.data))
  function attachSeen(project, events) {
    const messages = new Map(
      events.filter((e) => e.kind === 'message').map((e) => [String(e.seq), e]),
    )
    if (!messages.size) return
    const rows = db.prepare(
      "SELECT id,data FROM extras WHERE project=? AND kind='seen' AND id IN (SELECT value FROM json_each(?))",
    )
    for (const row of rows.iterate(
      project,
      JSON.stringify([...messages.keys()]),
    ))
      messages.get(row.id).seenBy = JSON.parse(row.data)
  }
  function enrich(result) {
    const { project } = result
    const config = settings(project)
    result.settings = config.effective
    result.human = config.human
    const profiles = new Map(many(project, 'profile').map((p) => [p.id, p]))
    for (const agent of result.agents) {
      const profile = profiles.get(agent.id)
      if (profile) {
        agent.name = profile.name
        agent.avatar = profile.avatar
      }
    }
    attachSeen(project, result.events)
    result.groups = many(project, 'group')
    result.posts = many(project, 'post')
    result.directives = many(project, 'directive')
    return result
  }
  function handle(key, project = '', data, kind, lookup, put) {
    const config = settings(project)
    const feature = {
      message: 'chat',
      mark_seen: 'chat',
      react: 'chat',
      typing: 'chat',
      group: 'chat',
      post: 'posts',
      steer: 'steering',
      publish_card: 'cards',
      save: 'library',
    }[key]
    if (feature && !config.effective[feature])
      throw Error(feature + ' is disabled in settings')
    if (key === 'mark_seen') {
      const { agent, seqs } = data
      if (agent !== 'human' && !lookup(project, 'agent', agent))
        throw Error('Unknown agent')
      const find = db.prepare(
        "SELECT data FROM records WHERE project=? AND seq=? AND kind='message'",
      )
      let count = 0
      for (const seq of new Set(seqs)) {
        const event = find.get(project, seq)
        if (!event) throw Error('Unknown message')
        const { from, to, mentions } = JSON.parse(event.data)
        if (from === agent) continue
        if (
          agent !== 'human' &&
          to !== 'all' &&
          to !== agent &&
          !mentions?.includes(agent) &&
          !(
            to.startsWith('#') &&
            read(project, 'group', to.slice(1))?.members.includes(agent)
          )
        )
          throw Error('Message outside your inbox')
        const readers = read(project, 'seen', String(seq)) ?? []
        if (readers.includes(agent)) continue
        write.run(
          project,
          'seen',
          String(seq),
          JSON.stringify([...readers, agent]),
        )
        count++
      }
      return { count }
    }
    if (key === 'identity') {
      const human = { ...data, id: 'human' }
      write.run('', 'identity', '', JSON.stringify(human))
      return human
    }
    if (key === 'settings') return config
    if (key === 'configure') {
      write.run(project, 'settings', '', JSON.stringify(data))
      return settings(project)
    }
    if (key === 'claim_task') {
      const task = lookup(project, 'task', data.id)
      if (
        !task ||
        task.status !== 'todo' ||
        task.review === 'request' ||
        !['unassigned', data.agent].includes(task.owner)
      )
        throw Error('Task is not available')
      task.owner = data.agent
      task.status = 'active'
      if (task.review === 'approve') task.review = 'changes'
      put('task', task.id, task)
      return task
    }
    if (key === 'search_library') {
      const matches = []
      const q = data.query.toLowerCase()
      for (const { seq, data: raw } of db
        .prepare(
          "SELECT seq,data FROM records WHERE project=? AND kind='entry' AND seq>? ORDER BY seq",
        )
        .iterate(project, data.after ?? 0)) {
        const entry = JSON.parse(raw)
        if (data.category && data.category !== entry.category) continue
        const source = entry.encoding === 'base64' ? '' : entry.content
        const i = source.toLowerCase().indexOf(q)
        if (i < 0 && !entry.path.toLowerCase().includes(q)) continue
        matches.push({
          seq,
          category: entry.category,
          path: entry.path,
          revision: entry.revision,
          snippet: source.slice(Math.max(0, i - 60), i + 180),
        })
        if (matches.length === (data.limit ?? 20)) break
      }
      return { matches, next: matches.at(-1)?.seq ?? data.after ?? 0 }
    }
    if (key === 'inbox') {
      const { agent, after = 0, limit = 30 } = data
      const targets = [
        'all',
        agent,
        ...many(project, 'group')
          .filter((g) => g.members.includes(agent))
          .map((g) => '#' + g.id),
      ]
      const events = db
        .prepare(
          `SELECT seq,kind,data FROM records WHERE project=? AND seq>? AND kind IN ('message','review') AND (json_extract(data,'$.to') IN (SELECT value FROM json_each(?)) OR EXISTS(SELECT 1 FROM json_each(records.data,'$.mentions') WHERE value=?)) ORDER BY seq LIMIT ?`,
        )
        .all(project, after, JSON.stringify(targets), agent, limit)
        .map((r) => ({ ...JSON.parse(r.data), seq: r.seq, kind: r.kind }))
      attachSeen(project, events)
      const tasks = db
        .prepare("SELECT data FROM records WHERE project=? AND kind='task'")
        .all(project)
        .map((r) => JSON.parse(r.data))
        .filter(
          (t) =>
            (t.owner === agent && t.status !== 'done') ||
            (t.reviewer === agent && t.review === 'request'),
        )
      return {
        events,
        next: events.at(-1)?.seq ?? after,
        tasks,
        directives: many(project, 'directive').filter(
          (d) => d.to === agent && d.status === 'pending',
        ),
        posts: many(project, 'post').slice(0, 5),
      }
    }
    if (
      key === 'message' &&
      data.to.startsWith('#') &&
      !read(project, 'group', data.to.slice(1))
    )
      throw Error('Unknown group')
    if (!['group', 'profile', 'directive', 'post'].includes(kind)) return
    if (key === 'profile' && !lookup(project, 'agent', data.id))
      throw Error('Unknown agent')
    if (key === 'steer') {
      if (!lookup(project, 'agent', data.to)) throw Error('Unknown agent')
      data.id = crypto.randomUUID()
      data.status = 'pending'
    }
    if (key === 'acknowledge') {
      const pending = read(project, 'directive', data.id)
      if (!pending || pending.to !== data.agent || pending.status !== 'pending')
        throw Error('No matching pending request')
      data = { ...pending, status: 'acknowledged', reply: data.reply }
    }
    if (key === 'group') {
      if (data.id.length > 99 || data.id.startsWith('#'))
        throw Error('Enter a group ID up to 99 characters without #')
      data.members = [...new Set(data.members)]
    }
    data.updated = Date.now()
    write.run(project, kind, data.id, JSON.stringify(data))
    return data
  }
  return { handle, enrich, version, settings }
}
