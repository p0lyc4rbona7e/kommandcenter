import { z } from 'zod'
export function hiringTools({ scope, name, id }) {
  const rationale = z.string().trim().min(1).max(2000)
  return {
    set_hiring: [
      'The manager or direct supervisor can enable or disable a member’s right to request additional help. Disabled by default. Disabling cancels open proposals.',
      { ...scope, agent: name, member: name, allowed: z.boolean() },
      'hiring',
    ],
    request_hire: [
      'Propose a single additional member. Give a short public business justification, expected deliverable and estimated time or cost. Wait for approval before delegating.',
      {
        ...id,
        agent: name,
        child: name,
        name,
        specialty: name,
        deliverable: rationale,
        justification: rationale,
        effort: name,
      },
      'hiring',
    ],
    decide_hire: [
      'The supervising manager approves or rejects one pending proposal with a public decision summary. Approval does not start a process.',
      {
        ...id,
        agent: name,
        decision: z.enum(['approve', 'reject']),
        reason: rationale,
      },
      'hiring',
    ],
  }
}
export function hiring(db) {
  const rows = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='hire' ORDER BY seq DESC",
  )
  const save = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const list = (project) => rows.all(project).map((r) => JSON.parse(r.data))
  const write = (project, proposal) => {
    proposal.updated = Date.now()
    save.run(project, 'hire', proposal.id, JSON.stringify(proposal))
    return proposal
  }
  const active = (h) => ['pending', 'approved'].includes(h.status)
  function handle(key, project, data, members) {
    const proposals = list(project)
    const lead = members.find((m) => m.role === 'manager')
    const member = (id) => members.find((m) => m.agent === id)
    const boss = (m) => m.parent ?? lead?.agent
    if (key === 'set_hiring') {
      const target = member(data.member)
      if (!target || target.role === 'manager')
        throw Error('Choose an existing non-manager member.')
      if (
        data.agent === target.agent ||
        !['human', lead?.agent, boss(target)].includes(data.agent)
      )
        throw Error(
          'Only the manager or supervisor can change this permission.',
        )
      target.canRequest = data.allowed
      save.run(project, 'member', target.agent, JSON.stringify(target))
      if (!data.allowed)
        for (const h of proposals)
          if (active(h) && h.requester === target.agent)
            write(project, {
              ...h,
              status: 'cancelled',
              reason: 'Hiring disabled by supervisor.',
            })
      return target
    }
    const prior = proposals.find((h) => h.id === data.id)
    if (key === 'request_hire') {
      const requester = member(data.agent)
      if (!requester?.canRequest || !boss(requester))
        throw Error(
          'Hiring requests are disabled. Ask your supervisor to enable them.',
        )
      if (
        prior ||
        member(data.child) ||
        ['human', 'unassigned', 'all'].includes(data.child.toLowerCase()) ||
        data.child.startsWith('#') ||
        proposals.some((h) => h.child === data.child && active(h))
      )
        throw Error('Choose a new request and unused child ID.')
      const { agent, ...proposal } = data
      return write(project, {
        ...proposal,
        requester: agent,
        supervisor: boss(requester),
        status: 'pending',
      })
    }
    if (key === 'decide_hire') {
      if (prior?.status !== 'pending')
        throw Error('No pending request for this project.')
      if (
        data.agent === prior.requester ||
        !['human', prior.supervisor].includes(data.agent)
      )
        throw Error('Only the supervising manager may decide.')
      return write(project, {
        ...prior,
        status: data.decision === 'approve' ? 'approved' : 'rejected',
        reason: data.reason,
        decidedBy: data.agent,
      })
    }
    if (key === 'join_team') {
      const old = member(data.agent)
      if (old) {
        if (data.role && data.role !== old.role)
          throw Error('Cannot change a registered team role by rejoining.')
        if (data.parent && data.parent !== old.parent)
          throw Error('Cannot change an existing supervisor.')
        return {
          parent:
            old.parent ?? (old.role === 'manager' ? undefined : lead?.agent),
          canRequest: old.canRequest ?? false,
          hireId: old.hireId,
        }
      }
      if (data.role === 'manager' || (!lead && !data.role)) {
        if (data.parent || data.hireId)
          throw Error('A hired member cannot join as manager.')
        return { canRequest: false }
      }
      if (
        !data.parent &&
        !data.hireId &&
        !proposals.some((h) => h.child === data.agent)
      )
        return { parent: lead?.agent, canRequest: false }
      if (
        data.parent === lead?.agent &&
        lead &&
        !data.hireId &&
        !proposals.some((h) => h.child === data.agent)
      )
        return { parent: lead.agent, canRequest: false }
      const grant = proposals.find(
        (h) =>
          h.id === data.hireId &&
          h.child === data.agent &&
          h.requester === data.parent,
      )
      if (grant?.status !== 'approved' || !member(data.parent)?.canRequest)
        throw Error(
          'An approved hiring request matching child, parent, and hireId is required.',
        )
      if (data.specialty && data.specialty !== grant.specialty)
        throw Error('Use the approved specialty.')
      data.specialty = grant.specialty
      write(project, { ...grant, status: 'joined' })
      return { parent: grant.requester, canRequest: false, hireId: grant.id }
    }
  }
  return { list, handle }
}
