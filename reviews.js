// Route a single review at the handoff boundary. Never approve on behalf of a reviewer.
export function reviews(db, settings) {
  const roster = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='member' ORDER BY seq",
  )
  const agents = db.prepare(
    "SELECT id FROM records WHERE project=? AND kind='agent' ORDER BY seq DESC",
  )
  const pending = db.prepare(
    "SELECT project,data FROM records WHERE kind='task' AND json_extract(data,'$.review')='request'",
  )
  function pick(project, owner, mode, to) {
    if (mode === 'self') return owner
    if (mode === 'human') return 'human'
    const people = roster.all(project).map((r) => JSON.parse(r.data))
    const manager = people.find((m) => m.role === 'manager')?.agent
    if (mode === 'manager')
      return !manager || manager === owner ? 'human' : manager
    if (to && to !== 'auto' && to !== 'unassigned') {
      if (to.toLowerCase() === owner.toLowerCase())
        throw Error('Choose a separate reviewer')
      if (
        mode === 'optional' ||
        (to !== 'human' && agents.all(project).some((a) => a.id === to))
      )
        return to
    }
    return (
      people.find((m) => m.role === 'reviewer' && m.agent !== owner)?.agent ??
      people.find((m) => m.role === 'member' && m.agent !== owner)?.agent ??
      agents.all(project).find((a) => a.id !== owner)?.id ??
      'human'
    )
  }
  function request(project, task, data) {
    if (task.owner === 'unassigned')
      throw Error('Assign an owner before review')
    if (task.review === 'request') throw Error('Review already pending')
    const mode = settings(project).effective.reviewMode
    data.to = pick(project, task.owner, mode, data.to)
    task.reviewer = data.to
    task.reviewMode = mode
    task.evidence = data.text
  }
  function reroute(project) {
    for (const row of pending.all()) {
      if (project && project !== row.project) continue
      const task = JSON.parse(row.data)
      const mode = settings(row.project).effective.reviewMode
      if (mode === (task.reviewMode ?? 'optional')) continue
      const dest = pick(
        row.project,
        task.owner,
        mode,
        mode === 'optional' && task.reviewer !== task.owner
          ? task.reviewer
          : 'auto',
      )
      const updated = Date.now()
      const notice = {
        task: task.id,
        from: task.owner,
        to: dest,
        decision: 'request',
        text: 'Review policy changed to ' + mode + '. ' + (task.evidence ?? ''),
        updated,
      }
      db.prepare(
        "INSERT INTO records(project,kind,id,data) VALUES(?,'review',NULL,?)",
      ).run(row.project, JSON.stringify(notice))
      db.prepare(
        "INSERT OR REPLACE INTO records(project,kind,id,data) VALUES(?,'task',?,?)",
      ).run(
        row.project,
        task.id,
        JSON.stringify({ ...task, reviewMode: mode, reviewer: dest, updated }),
      )
    }
  }
  function enrich(b) {
    const open = b.tasks.filter((t) => t.review === 'request')
    for (const agent of b.agents) {
      const own = open.filter((t) => t.owner === agent.id)
      const reviewing = open.filter((t) => t.reviewer === agent.id)
      agent.reviewing = reviewing.map((t) => t.id)
      agent.awaitingReview = own.map((t) => t.id)
      if (own.some((t) => t.reviewer === agent.id)) agent.status = 'self review'
      else if (reviewing.length) agent.status = 'reviewing'
      else if (own.length) agent.status = 'under review'
      else if (
        b.tasks.some((t) => t.owner === agent.id && t.review === 'changes')
      )
        agent.status = 'changes requested'
      else if (agent.status === 'review')
        agent.status = b.tasks.some(
          (t) => t.owner === agent.id && t.status !== 'done',
        )
          ? 'active'
          : 'idle'
    }
    return b
  }
  return { request, reroute, enrich }
}
