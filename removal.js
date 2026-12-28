export function removalTools({ scope, name }) {
  return {
    remove_agent: [
      'Manager only. Permanently retire an unused member ID after handoff. Resolve open tasks, reviews and steering, and ask the dashboard user to disconnect any local runner first. Keeps message and task history.',
      { ...scope, agent: name, member: name, reason: name.optional() },
      'retirement',
    ],
  }
}

export function removal(db, workers) {
  const find = db.prepare(
    "SELECT 1 FROM extras WHERE project=? AND kind='retired' AND id=?",
  )
  const list = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='retired' ORDER BY seq DESC",
  )
  const save = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const activeRun = db.prepare(
    "SELECT 1 FROM extras WHERE project=? AND kind='run' AND json_extract(data,'$.agent')=? AND json_extract(data,'$.status')='running' LIMIT 1",
  )
  const openPull = db.prepare(
    "SELECT 1 FROM extras WHERE project=? AND kind='git_pull' AND json_extract(data,'$.author')=? AND json_extract(data,'$.status')!='merged' LIMIT 1",
  )

  function guard(key, project, data) {
    if (!project) return
    const check = (id) => {
      if (id && find.get(project, id))
        throw Error('Retired agent ID. Choose an active member.')
    }
    check(data.agent)
    check(data.from)
    if (key === 'agent_status' || key === 'profile') check(data.id)
    if (key === 'request_hire') check(data.child)
    if (key === 'task' || key === 'triage') check(data.owner)
    if (['review', 'message', 'steer', 'typing'].includes(key)) check(data.to)
    for (const id of data.mentions ?? []) check(id)
    if (key === 'group') for (const id of data.members) check(id)
  }

  function retire(project, { agent, member, reason }, readBoard) {
    const b = readBoard(project)
    const lead = b.members.find((m) => m.role === 'manager')
    if (agent !== 'human' && lead?.agent !== agent)
      throw Error('Only the project manager can retire an agent.')
    const target = b.agents.find((a) => a.id === member)
    if (!target || member === lead?.agent)
      throw Error('Choose a current non-manager agent.')
    const blockers = b.tasks.filter(
      (t) =>
        (t.owner === member && t.status !== 'done') ||
        (t.review === 'request' && t.reviewer === member),
    )
    if (blockers.length)
      throw Error(
        'Resolve or hand off open tasks and reviews: ' +
          blockers.map((t) => t.id).join(', '),
      )
    if (b.directives.some((d) => d.to === member && d.status === 'pending'))
      throw Error('Resolve pending steering before removal.')
    if (activeRun.get(project, member) || openPull.get(project, member))
      throw Error('Finish open test runs and pull requests before removal.')
    if (workers?.profile(project)?.agents?.some((a) => a.id === member))
      throw Error(
        'Disconnect this agent in local runner settings before removal.',
      )

    const updated = Date.now()
    // Keep the ID reserved so earlier messages, access grants and completed work
    // cannot become associated with another participant.
    const archived = {
      id: member,
      name: target.name,
      avatar: target.avatar,
      role: target.role,
      removedBy: agent,
      reason,
      updated,
    }
    save.run(project, 'retired', member, JSON.stringify(archived))
    for (const group of b.groups) {
      if (group.members.includes(member))
        save.run(
          project,
          'group',
          group.id,
          JSON.stringify({
            ...group,
            members: group.members.filter((id) => id !== member),
            updated,
          }),
        )
    }
    for (const child of b.members) {
      if (child.parent === member)
        save.run(
          project,
          'member',
          child.agent,
          JSON.stringify({ ...child, parent: lead?.agent, canRequest: false }),
        )
    }
    for (const hire of b.hires) {
      if (
        ['pending', 'approved'].includes(hire.status) &&
        [hire.requester, hire.supervisor, hire.child].includes(member)
      )
        save.run(
          project,
          'hire',
          hire.id,
          JSON.stringify({
            ...hire,
            status: 'cancelled',
            reason: 'Agent retired',
            updated,
          }),
        )
    }
    db.prepare(
      "DELETE FROM extras WHERE project=? AND id=? AND kind IN ('member','profile','skill_identity','typing')",
    ).run(project, member)
    db.prepare(
      "DELETE FROM records WHERE project=? AND id=? AND kind='agent'",
    ).run(project, member)
    return archived
  }
  return {
    guard,
    retire,
    list: (project) => list.all(project).map((row) => JSON.parse(row.data)),
  }
}
