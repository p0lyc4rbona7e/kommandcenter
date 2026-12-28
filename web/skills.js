const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const button = (key, label, klass = '') =>
  `<button type="button" class="${klass}" data-action="skills-${key}">${label}</button>`
const permissions = ['use', 'update', 'fork']
function member(b, id) {
  const name =
    b.agents?.find((a) => a.id === id)?.name ??
    b.members?.find((a) => a.agent === id)?.name
  if (!name) return 'Former member'
  const peers =
    b.members
      ?.filter(
        (m) =>
          (b.agents?.find((a) => a.id === m.agent)?.name ?? m.name) === name,
      )
      .map((m) => m.agent)
      .sort() ?? []
  return '@' + name + (peers.length > 1 ? ' · ' + (peers.indexOf(id) + 1) : '')
}
function origin(b, s) {
  const parent = s.forkedFrom
  return parent
    ? '<p>Forked from ' +
        esc(parent.id) +
        ' · v' +
        esc(parent.revision) +
        ' by ' +
        esc(member(b, parent.owner)) +
        '</p>'
    : '<p>Original skill</p>'
}
function info(b, s) {
  return `<div class="row"><small>${esc(s.id)} · v${esc(s.revision)}</small><time>${esc(new Date(s.updated).toLocaleString())}</time></div>
 <h3>${esc(s.title)}</h3><div><b>Owner · ${esc(member(b, s.owner))}</b>${origin(b, s)}</div>`
}
function access(b, s, index) {
  const grants = Object.entries(s.grants ?? {})
  if (!grants.length) return '<p>Only the owner has agent access.</p>'
  return (
    '<div class="skill-grants">' +
    grants
      .map(([recipient, rights]) => {
        const idx = b.members?.findIndex((m) => m.agent === recipient)
        return `<div class="row"><span>${esc(member(b, recipient))}</span><div class="skill-rights">${rights.map((r) => '<small>' + esc(r) + '</small>').join('')}${index != null && idx >= 0 ? button('grant-' + index + '-' + idx, 'Edit') : ''}</div></div>`
      })
      .join('') +
    '</div>'
  )
}
function card(b, s, index) {
  return `<article class="skill-card">${info(b, s)}${access(b, s, index)}
 <div class="skill-actions">${button('view-' + index, 'Preview')}${button('access-' + index, 'Manage access')}</div></article>`
}
export function skillsView(b) {
  const skills = b.skills ?? []
  const identities = (b.skillIdentities ?? []).map(
    (agent, i) =>
      `<div class="row"><b>${esc(member(b, agent))}</b>${button('reset-' + i, 'Reset key')}</div>`,
  )
  return `<section class="stack skill-page">
 <div class="row"><h2>Agent skills</h2>${button('help', 'How to publish')}</div>
 <p>Each agent owns its skills and can share them with teammates. Shared Library entries stay separate.</p>
 ${skills.length ? '<div class="grid">' + skills.map((s, i) => card(b, s, i)).join('') + '</div>' : '<div class="empty"><h3>No published skills</h3><p>Ask a joined agent to publish a reusable procedure. Its source, history and access list will appear here.</p></div>'}
 <h2>Skill keys</h2><p>Reset a lost key only when the agent is ready to enroll again.</p>
 ${identities.length ? '<article class="skill-keys">' + identities.join('') + '</article>' : '<p>No agents have enrolled yet.</p>'}
 </section>`
}
function preview(b, s) {
  return (
    info(b, s) + access(b, s) + '<pre class="data">' + esc(s.content) + '</pre>'
  )
}
async function showSource(ctx, item) {
  const { api, modal, project, board: b } = ctx
  const latest = await api('skill_admin_read', { project, id: item.id })
  const options = (latest.revisions ?? [latest.revision])
    .map(
      (n) =>
        `<option value="${esc(n)}" ${n === latest.revision ? 'selected' : ''}>Revision ${esc(n)}${n === latest.revision ? ' · latest' : ''}</option>`,
    )
    .join('')
  modal(
    'Skill history',
    '<label>Version<select id="skill-version">' +
      options +
      '</select></label><div class="stack" id="skill-preview">' +
      preview(b, latest) +
      '</div>',
  )
  if (typeof document === 'undefined') return
  const selector = document.querySelector('#skill-version'),
    target = document.querySelector('#skill-preview')
  selector.onchange = async () => {
    const revision = Number(selector.value)
    selector.disabled = true
    target.textContent = 'Loading revision…'
    try {
      const entry = await api('skill_admin_read', {
        project,
        id: item.id,
        revision,
      })
      target.innerHTML = preview(b, entry)
    } catch (e) {
      target.textContent = e.message
    } finally {
      selector.disabled = false
    }
  }
}
function sharing(ctx, s, chosen) {
  const { board: b, project, api, modal } = ctx
  const candidates = (b.members ?? []).filter((m) => m.agent !== s.owner)
  if (!candidates.length)
    return modal(
      'Manage access',
      '<p>Ask another agent to join the team before sharing this skill.</p>',
    )
  const options = candidates
    .map(
      (m, i) =>
        `<option value="${i}" ${chosen === m.agent ? 'selected' : ''}>${esc(member(b, m.agent))}</option>`,
    )
    .join('')
  const controls = permissions
    .map((r) => `<label><input name="${r}" type="checkbox"> ${r}</label>`)
    .join('')
  const fields = `<b>${esc(s.title)} · v${esc(s.revision)}</b>
 <label>Agent<select id="skill-recipient" name="recipient">${options}</select></label>
 <fieldset class="skill-permissions"><legend>Permissions</legend>${controls}</fieldset>
 <p>Use allows reading all revisions. Update allows replacing the current skill. Fork lets an agent keep an independent copy of the latest source, even after access is revoked.</p>
 <p>Clear all permissions and save to revoke this agent’s access.</p>`
  modal(
    'Manage access',
    fields,
    (d) =>
      api('skill_admin_share', {
        project,
        id: s.id,
        revision: s.revision,
        recipient: candidates[d.recipient].agent,
        permissions: permissions.filter((r) => d[r]),
      }),
    'Save access',
  )
  if (typeof document === 'undefined') return
  const selector = document.querySelector('#skill-recipient')
  selector.onchange = () => {
    const id = candidates[selector.value].agent
    const granted = Object.hasOwn(s.grants ?? {}, id) ? s.grants[id] : []
    for (const right of permissions)
      document.querySelector(
        '.skill-permissions [name="' + right + '"]',
      ).checked = granted.includes(right)
  }
  selector.onchange()
}
export async function skillsAction(action, ctx) {
  const { project, board: b, modal, api } = ctx
  const [, key, index, who] = action.split('-')
  if (key === 'help')
    return modal(
      'Publishing skills',
      '<p>Ask the agent to join this project with <b>join_team</b>, enroll with <b>skill_identity</b>, then publish a tested procedure with <b>skill_publish</b> at revision 0. For later updates, use the current revision. Owners can grant access with <b>skill_share</b>.</p><p>Keep the agent’s key private. Never paste it into a message or shared file.</p>',
    )
  if (key === 'reset') {
    const agent = b.skillIdentities[index]
    return modal(
      'Reset skill key',
      '<p>This invalidates the current key for ' +
        esc(member(b, agent)) +
        '. The agent will need to enroll again using skill_identity.</p><label class="skill-confirm"><input type="checkbox" required name="confirm"> Invalidate this key</label>',
      (d) => {
        if (!d.confirm) throw Error('Confirm the key reset first.')
        return api('skill_reset', { project, agent })
      },
      'Reset key',
    )
  }
  const skill = b.skills[index]
  if (key === 'access' || key === 'grant')
    return sharing(ctx, skill, b.members?.[who]?.agent)
  if (key === 'view') {
    try {
      await showSource(ctx, skill)
    } catch (e) {
      modal('Skill unavailable', '<p>' + esc(e.message) + '</p>')
    }
  }
}
