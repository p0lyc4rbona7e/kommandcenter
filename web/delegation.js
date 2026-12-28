const esc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const button = (action, label) =>
  `<button type="button" data-action="delegate-${action}">${label}</button>`
const name = (b, id) =>
  esc(
    id === 'human'
      ? (b.human?.name ?? 'You')
      : (b.agents.find((a) => a.id === id)?.name ?? id),
  )
const option = (value, label) =>
  `<option value="${esc(value)}">${label}</option>`
const routes = (b) =>
  b.tasks.filter(
    (t) =>
      !['done', 'review'].includes(t.status) &&
      t.owner !== 'unassigned' &&
      !['request', 'approve'].includes(t.review) &&
      !b.handoffs.some((h) => h.task === t.id && h.status === 'pending') &&
      b.members.some((m) => m.agent !== t.owner),
  )
const heading = (b, h) =>
  `${esc(h.task)} · ${name(b, h.owner)} → ${name(b, h.to)}`
function context(h) {
  return [
    ['Transfer', h.strategy ?? 'shared'],
    [
      'Git source',
      h.strategy === 'git'
        ? h.remote + ' · ' + h.branch + '\n' + h.commit
        : undefined,
    ],
    ['Verified commit', h.verifiedCommit],
    [
      'Library manifest',
      h.manifest
        ?.map(
          (entry) =>
            entry.category + ' · ' + entry.path + ' · r' + entry.revision,
        )
        .join('\n'),
    ],
    ['Completed', h.summary],
    ['Next', h.next],
    ['Files and branches', h.files?.join('\n')],
    ['Checks', h.checks],
    ['Risks', h.risks],
    ['Decision', h.note],
  ]
    .filter(([, value]) => value)
    .map(
      ([label, value]) =>
        `<small>${label}</small><pre class="data">${esc(value)}</pre>`,
    )
    .join('')
}
export function delegationView(b) {
  if (!b.delegation) return ''
  const { enabled, capacity } = b.delegation
  const queued = b.tasks.filter(
    (t) => t.owner === 'unassigned' && t.status === 'todo' && !t.review,
  ).length
  const pending = b.handoffs.filter((h) => h.status === 'pending')
  return `<article>
    <div class="row"><h3>Delegation</h3><small>${enabled ? 'Automatic · ' + capacity + ' per member' : 'Manual'} · ${queued} waiting</small></div>
    <div class="team-controls">${button('policy', 'Assignment settings')}${queued ? button('now', 'Assign once') : ''}${routes(b).length ? button('offer', 'Offer handoff') : ''}${b.handoffs.length ? button('history', 'Handoffs · ' + b.handoffs.length) : ''}</div>
    ${pending.map((h) => `<div class="row"><p>${heading(b, h)} · Awaiting acceptance</p>${button('view-' + h.id, 'Review offer')}</div>`).join('')}
  </article>`
}
export function delegationAction(action, { api, board: b, project, modal }) {
  const call = (key, data) => api(key, { project, agent: 'human', ...data })
  if (action === 'delegate-policy')
    return modal(
      'Assignment settings',
      '<p>Assign unowned todos to online team members by specialty and workload. Managers, reviewers and observers are excluded. Assignments may wake configured runners. Existing owners keep their tasks.</p>' +
        `<label>Assignment<select name="enabled"><option value="false">Manual</option><option value="true" ${b.delegation.enabled ? 'selected' : ''}>Automatic</option></select></label>
      <label>Open tasks per member<input type="number" name="capacity" required min="1" max="8" value="${b.delegation.capacity}"></label>`,
      ({ enabled, capacity }) =>
        call('set_delegation', {
          enabled: enabled === 'true',
          capacity: Number(capacity),
        }),
      'Save policy',
    )
  if (action === 'delegate-now')
    return modal(
      'Assign waiting work',
      `<p>Dispatch unassigned todos once, up to ${b.delegation.capacity} open tasks per online member. This can wake configured runners. Any tasks without an available owner stay in the queue.</p>`,
      async () => {
        const { assignments } = await call('auto_delegate', {})
        if (!assignments.length)
          throw Error(
            'No available members. Check heartbeats, capacity and runner status.',
          )
      },
      'Assign now',
    )
  if (action === 'delegate-history')
    return modal(
      'Handoffs',
      b.handoffs
        .map(
          (h) =>
            `<details><summary>${heading(b, h)} · ${esc(h.status)}</summary><p>${new Date(h.updated).toLocaleString()} · Offered by ${name(b, h.from)}</p>${context(h)}</details>`,
        )
        .join(''),
    )
  if (action.startsWith('delegate-view-')) {
    const h = b.handoffs.find((h) => 'delegate-view-' + h.id === action)
    if (!h) return
    return modal(
      'Review handoff',
      `<p>${heading(b, h)} · Offered by ${name(b, h.from)}</p>${context(h)}
      <p>Only the recipient can accept or decline. Cancelling keeps ownership with ${name(b, h.owner)}.</p>
      <label>Cancellation reason<input name="note" required maxlength="4000"></label>`,
      ({ note }) =>
        call('resolve_handoff', { id: h.id, decision: 'cancel', note }),
      'Cancel handoff',
    )
  }
  if (action === 'delegate-offer') {
    const tasks = routes(b)
    if (!tasks.length) return
    const entries = b.entries.filter((entry) =>
      ['file', 'memory'].includes(entry.category),
    )
    const device = (id) =>
      b.presence?.find((p) => p.agent === id && p.online)?.device
    modal(
      'Offer a handoff',
      `<p>Confirm the owner paused edits. The recipient must accept before taking over. A task edit invalidates this offer.</p>
      <label>Task<select required name="task">${tasks.map((t) => option(t.id, esc(t.id) + ' · ' + esc(t.title) + ' · ' + name(b, t.owner))).join('')}</select></label>
      <label>Recipient<select name="to" required></select></label>
      <p id="transfer-hint"></p>
      <label>Transfer method<select name="strategy" required>
      <option value="">Choose a method</option><option value="shared">Shared checkout</option>
      <option value="git">Git commit</option><option value="library">Library revisions</option></select></label>
      <div id="transfer-git" hidden>
      <p>The recipient must verify this commit. Use a repository label or alias and keep credentials out of the offer.</p>
      <label>Remote alias<input name="remote" maxlength="100" placeholder="origin"></label>
      <label>Branch<input name="branch" maxlength="255"></label>
      <label>Full commit SHA<input name="commit" maxlength="64"></label></div>
      <div id="transfer-library" hidden>
      <p>${entries.length ? 'Choose up to 50 files or memories. Changes before acceptance require a new offer.' : 'Save a file or memory in the Library before making this offer.'}</p>
      ${entries.map((entry, i) => `<label class="row"><input type="checkbox" name="entry-${i}">${esc(entry.category)} · ${esc(entry.path)} · r${entry.revision}</label>`).join('')}
      </div>
      <label>Work completed<textarea name="summary" required maxlength="4000"></textarea></label>
      <label>Next step<textarea name="next" required maxlength="4000"></textarea></label>
      <label>Files or branches, one per line<textarea name="files"></textarea></label>
      <label>Checks<textarea name="checks" maxlength="4000"></textarea></label>
      <label>Risks<textarea name="risks" maxlength="4000"></textarea></label>`,
      ({
        task,
        to,
        summary,
        next,
        files,
        checks,
        risks,
        strategy,
        remote,
        branch,
        commit,
        ...selected
      }) =>
        call('offer_handoff', {
          task,
          to,
          strategy,
          ...(strategy === 'git' ? { branch, remote, commit } : {}),
          ...(strategy === 'library'
            ? {
                manifest: entries
                  .filter((_, i) => selected['entry-' + i])
                  .map(({ category, path, revision }) => ({
                    category,
                    path,
                    revision,
                  })),
              }
            : {}),
          summary,
          next,
          files: files
            .split('\n')
            .map((f) => f.trim())
            .filter(Boolean),
          checks: checks.trim() || undefined,
          risks: risks.trim() || undefined,
        }),
      'Send offer',
    )
    const task = document.querySelector('dialog select[name="task"]')
    const to = document.querySelector('dialog select[name="to"]')
    const method = document.querySelector('dialog select[name="strategy"]')
    const git = document.querySelector('#transfer-git')
    const library = document.querySelector('#transfer-library')
    const show = () => {
      git.hidden = method.value !== 'git'
      library.hidden = method.value !== 'library'
      for (const field of git.querySelectorAll('input'))
        field.required = !git.hidden
    }
    const hint = () => {
      const source = device(tasks[task.selectedIndex].owner)
      const target = device(to.value)
      const separate = source && target && source !== target
      document.querySelector('#transfer-hint').textContent = separate
        ? source +
          ' → ' +
          target +
          ' · Different devices. Choose Git or Library unless both sides share the same checkout.'
        : 'Choose shared only when both workers already have access to the same files.'
      method.value = separate ? '' : 'shared'
      show()
    }
    method.addEventListener('change', show)
    to.addEventListener('change', hint)
    const candidates = () => {
      const { owner } = tasks[task.selectedIndex]
      to.innerHTML = b.members
        .filter((m) => m.agent !== owner)
        .map((m) => option(m.agent, name(b, m.agent) + ' · ' + esc(m.agent)))
        .join('')
      hint()
    }
    task.addEventListener('change', candidates)
    candidates()
  }
}
