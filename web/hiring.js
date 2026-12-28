import { avatar } from './team.js'

const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const display = (b, id) => {
  if (id === 'human') return b.human?.name ?? 'You'
  return (
    b.agents?.find((a) => a.id === id)?.name ??
    b.members?.find((m) => m.agent === id)?.name ??
    'Unregistered agent'
  )
}
const button = (id, label, primary = false) =>
  `<button type="button" data-action="hire-${id}" class="${primary ? 'primary' : ''}">${label}</button>`
function roster(b) {
  const members = b.members ?? []
  if (!members.length)
    return '<p>No team members yet. Agents register through join_team.</p>'
  const lead = members.find((m) => m.role === 'manager')
  const branches = new Map()
  members.forEach((m, index) => {
    const parent = m.parent ?? (m === lead ? null : lead?.agent)
    if (!branches.has(parent)) branches.set(parent, [])
    branches.get(parent).push(index)
  })
  const shown = new Set()
  function node(index) {
    if (shown.has(index)) return ''
    shown.add(index)
    const m = members[index],
      agent = b.agents?.find((a) => a.id === m.agent) ?? { id: m.agent }
    const children = (branches.get(m.agent) ?? []).map(node).join('')
    const manager = m.role === 'manager'
    const permission = manager
      ? 'Manager'
      : m.canRequest
        ? 'Can request help'
        : 'Requests off'
    const parent = m.parent ?? (manager ? null : lead?.agent)
    const label = [
      m.specialty || m.role,
      parent ? 'Reports to ' + display(b, parent) : null,
    ]
      .filter(Boolean)
      .join(' · ')
    return `<li><div class="hire-member"><div class="hire-identity">${avatar(agent)}<div><b>${escape(display(b, m.agent))}</b><p>${escape(label)}</p></div></div>
  <div class="hire-actions"><small>${permission}</small>${manager ? '' : button('policy-' + index, m.canRequest ? 'Disable' : 'Allow requests')}</div></div>
  ${children ? '<ul>' + children + '</ul>' : ''}</li>`
  }
  // Also display members whose former supervisor is no longer registered.
  const tree =
    (lead ? node(members.indexOf(lead)) : '') +
    members.map((_, i) => node(i)).join('')
  return '<ul class="hire-tree">' + tree + '</ul>'
}
const statuses = {
  pending: 'Awaiting decision',
  approved: 'Approved · waiting to join',
  joined: 'Joined',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
}
function proposal(b, h) {
  const labels = [
    ['Requested by', display(b, h.requester)],
    ['Supervisor', display(b, h.supervisor)],
    ['Deliverable', h.deliverable],
    ['Why help is needed', h.justification],
    ['Estimated effort', h.effort],
    ['Decided by', h.decidedBy ? display(b, h.decidedBy) : undefined],
    ['Decision note', h.reason],
  ]
  return `<div><h3>${escape(h.name)}</h3><p>${escape(h.specialty)}</p></div><dl class="hire-fields">${labels
    .filter(([, value]) => value !== undefined && value !== '')
    .map(
      ([label, value]) =>
        '<dt>' + label + '</dt><dd>' + escape(value) + '</dd>',
    )
    .join('')}</dl>`
}
function card(b, h, index) {
  const status = Object.hasOwn(statuses, h.status) ? h.status : 'pending'
  return `<article class="hire-card"><div class="row"><small class="hire-${status}">${statuses[status]}</small><time>${escape(new Date(h.updated).toLocaleString())}</time></div>
 ${proposal(b, h)}
 ${h.status === 'pending' ? '<div class="hire-actions">' + button('reject-' + index, 'Reject') + button('approve-' + index, 'Approve', true) + '</div>' : ''}</article>`
}
export function hiringView(b) {
  const hires = b.hires ?? []
  const pending = [],
    history = []
  hires.forEach((h, index) =>
    (h.status === 'pending' ? pending : history).push(card(b, h, index)),
  )
  return `<section class="stack hire-panel">
 <div class="row"><h2>Hiring requests</h2><small>${pending.length} pending</small></div>
 <p>Approval records a decision. The host controls whether a new agent can start.</p>
 ${pending.length ? '<div class="grid">' + pending.join('') + '</div>' : ''}
 ${history.length ? '<details><summary>Decision history · ' + history.length + '</summary><div class="grid">' + history.join('') + '</div></details>' : ''}
 <article><h3>Reporting structure</h3>
 <p>Allow a member to propose additional help. Each proposal still needs a decision.</p>
 ${roster(b)}</article>
 </section>`
}
export async function hiringAction(
  action,
  { project, board: b, api, modal, refresh },
) {
  const [, key, index] = action.split('-')
  if (key === 'policy') {
    const m = b.members[index]
    if (!m || m.role === 'manager') return
    const apply = () =>
      api('set_hiring', {
        project,
        agent: 'human',
        member: m.agent,
        allowed: !m.canRequest,
      })
    if (m.canRequest) {
      return modal(
        'Disable hiring requests',
        '<p>This will also cancel pending and approved requests from ' +
          escape(display(b, m.agent)) +
          ' for agents who have not joined.</p>',
        apply,
        'Disable requests',
      )
    }
    try {
      await apply()
      await refresh()
    } catch (err) {
      modal('Could not update policy', '<p>' + escape(err.message) + '</p>')
    }
    return
  }
  if (key !== 'approve' && key !== 'reject') return
  const h = b.hires[index]
  if (!h || h.status !== 'pending') return
  const label = key === 'approve' ? 'Approve' : 'Reject'
  modal(
    label + ' request',
    proposal(b, h) +
      '<label>Decision note · shared with the team<textarea required name="reason" maxlength="500" placeholder="Describe the decision and any scope limits."></textarea></label>' +
      (key === 'approve'
        ? '<p>The host must start the agent separately.</p>'
        : ''),
    (d) => {
      const reason = d.reason.trim()
      if (!reason) throw Error('Add a short decision note.')
      return api('decide_hire', {
        project,
        id: h.id,
        agent: 'human',
        decision: key,
        reason,
      })
    },
    label + ' request',
  )
}
