const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const modeNames = {
  human: 'Dashboard only',
  milestone: 'Manager at milestones',
  merge: 'After approved merges',
  off: 'Off',
}
const bumps = ['patch', 'minor', 'major']
const label = (s) => s[0].toUpperCase() + s.slice(1)
const action = (id, title, primary = false) =>
  `<button type="button" data-action="version-${id}" class="${primary ? 'primary' : ''}">${title}</button>`
let active
function evidence(item) {
  return `<div class="release-meta"><span>${esc(item.branch)} · ${esc(item.head.slice(0, 8))}</span><span>${item.commitCount} commit${item.commitCount === 1 ? '' : 's'}</span><span>${item.pulls.length} PR${item.pulls.length === 1 ? '' : 's'}</span></div>
  <p>Contributors · ${item.contributors.map(esc).join(', ')}</p>
  ${item.pulls.map((p) => `<p>PR · ${esc(p.title)} · ${esc(p.source)} · merged by ${esc(p.mergedBy)}</p>`).join('')}
  ${item.tests.map((t) => `<p>${esc(t.title)} · ${esc(t.status)} · ${t.passed} passed · ${t.failed} failed · ${t.skipped} skipped</p>`).join('') || '<p>No test runs linked to this commit.</p>'}
  <details><summary>Changelog</summary><pre class="data">${esc(item.changelog)}</pre></details>`
}
function draw(state) {
  const root = document.querySelector('#versions')
  if (!root || state !== active) return
  const { board: b, plan: p, history, issue } = state
  const preview = p
    ? `<article class="release-preview">
 <div class="row"><h3>${esc(p.base)}${p.commitCount ? ' → ' + esc(p.version) : ''}</h3><small>${p.commitCount ? label(p.bump) : 'Current'}</small></div>
 ${p.commitCount ? evidence(p) : ''}
 ${p.bump === 'major' ? '<strong>Breaking release · Human approval required</strong>' : ''}
 ${!p.suggested && p.commitCount ? '<p>Internal changes only. No automatic release suggested.</p>' : ''}
 ${p.blockers.map((reason) => '<p>' + esc(reason) + '</p>').join('')}
 ${
   p.blockers.length
     ? ''
     : `<div class="release-actions">${bumps
         .slice(bumps.indexOf(p.bump))
         .map((kind) => action(kind, 'Review ' + kind, kind === p.bump))
         .join('')}</div>`
 }
 </article>`
    : `<article><p>${esc(issue)}</p>${action('settings', 'Project settings')}</article>`
  root.innerHTML = `<div class="row"><h2>Versions</h2>${action('refresh', '↻ Refresh')}</div>
 <p>${esc(modeNames[b.settings.releaseMode])} · ${esc(b.settings.releaseBranch)} · Local Git tags</p>${preview}
 <h2>Release history</h2>${
   history
     .map(
       (
         r,
       ) => `<article><div class="row"><h3>${esc(r.version)}</h3><time>${new Date(r.updated).toLocaleString()}</time></div>
 <p>${label(r.bump)} · ${r.automatic ? 'Automatic merge release' : 'Published by ' + esc(r.agent)}</p>${evidence(r)}</article>`,
     )
     .join('') || '<p>No versions published through Kommandcenter yet.</p>'
 }`
}
export function versionsView(board, api) {
  const state = (active = { board, api })
  load(state)
  return '<section class="stack" id="versions"><p>Reading release history…</p></section>'
}
async function load(state) {
  const { board: b, api } = state
  const project = b.project
  const request = (state.request = Symbol())
  const history = await api('release_history', { project, limit: 100 }).catch(
    () => null,
  )
  let plan = null,
    issue =
      'Enable Git and choose a repository in Project settings to preview your next version.'
  if (b.gitEnabled) {
    try {
      plan = await api('release_plan', { project })
    } catch (e) {
      issue = e.message
    }
  }
  if (state.request !== request) return
  Object.assign(state, { history: history ?? [], plan, issue })
  draw(state)
}
export async function versionAction(key, ctx) {
  const state = active
  if (!state || state.board.project !== ctx.project) return
  if (key === 'version-refresh') return load(state)
  if (key === 'version-settings')
    return document.querySelector('[data-action="settings"]').click()
  const bump = key.slice(8)
  if (!bumps.includes(bump)) return
  const { api, project, modal } = ctx
  let p
  try {
    p = await api('release_plan', { project, bump })
  } catch (e) {
    return modal('Preview unavailable', '<p>' + esc(e.message) + '</p>')
  }
  if (active !== state || !document.querySelector('#versions')) return
  if (p.blockers.length || p.bump !== bump || state.plan.head !== p.head)
    return load(state)
  modal(
    'Publish ' + esc(p.version) + '?',
    `<p>${bump === 'major' ? 'You are approving a breaking change. ' : ''}Create a local Git tag at ${esc(p.head.slice(0, 12))} and publish the changelog. Nothing will be pushed.</p>${evidence(p)}`,
    async () => {
      await api('release_publish', {
        project,
        agent: 'human',
        bump,
        token: p.token,
      })
    },
    bump === 'major' ? 'Approve major and publish' : 'Publish release',
  )
}
