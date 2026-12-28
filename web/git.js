// All mutations pass through a confirmation form. No branch name, path or
// command from the repository is executed by the browser.
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const button = (action, label, { primary = false, disabled = false } = {}) =>
  `<button type="button" data-action="git-${action}" ${primary ? 'class="primary"' : ''} ${disabled ? 'disabled' : ''}>${label}</button>`
const branch = (name) => `<span class="git-ref">${esc(name)}</span>`
const hash = (value) =>
  `<span class="git-sha" title="${esc(value)}">${esc(value?.slice(0, 8))}</span>`
const refs = (p) =>
  `<div class="git-actions">${branch(p.source)} → ${branch(p.target)}</div>`
const person = (b, id) =>
  esc(
    id === 'human'
      ? (b.human?.name ?? 'You')
      : (b.agents?.find((a) => a.id === id)?.name ?? 'Former agent'),
  )
const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')
const date = (t) => esc(new Date(t).toLocaleString())
const labels = {
  open: 'Needs review',
  changes: 'Changes requested',
  approved: 'Approved',
  merged: 'Merged',
}
const tag = (p) => {
  const stale = p.stale && p.status !== 'merged'
  const status = stale
    ? 'stale'
    : Object.hasOwn(labels, p.status)
      ? p.status
      : 'open'
  return `<small class="git-state git-${status}">${stale ? 'Outdated' : labels[status]}</small>`
}
function change(file) {
  return `<span class="git-file"><b>${esc(file.status)}</b><span>${esc(file.path)}</span></span>`
}
function history(b, p) {
  if (!p.reviews?.length) return ''
  return (
    '<details class="git-history"><summary>' +
    count(p.reviews.length, 'review') +
    '</summary>' +
    p.reviews
      .slice()
      .reverse()
      .map(
        (r) =>
          `<div><b>${person(b, r.agent)} · ${esc({ approve: 'Approved', changes: 'Changes requested', request: 'Requested review' }[r.decision] ?? r.decision)}</b> <time>${date(r.updated)}</time><p>${esc(r.text)}</p></div>`,
      )
      .join('') +
    '</details>'
  )
}
function pullCard(b, p, i, status) {
  const ready = p.status === 'approved' && !p.stale
  const blocked = status.changes.length
    ? 'Commit or clear working tree changes to merge.'
    : status.branch !== p.target
      ? 'Switch to ' + p.target + ' to merge.'
      : ''
  const stale = p.stale && p.status !== 'merged'
  return `<article class="git-pull">
 <div class="row">${tag(p)}<time>${person(b, p.author)} · ${date(p.updated)}</time></div>
 <h3>${esc(p.title)}</h3>${refs(p)}
 ${stale ? '<p>Branch tips changed. Request a fresh review before merging.</p>' : ''}
 ${history(b, p)}
 <div class="git-actions">${p.status !== 'merged' ? button('diff-' + i, stale ? 'Refresh review' : p.author === 'human' ? 'View diff' : 'Review diff') : button('diff-' + i, 'View merged diff')}
 ${ready ? button('merge-' + i, 'Merge', { primary: true, disabled: !!blocked }) : ''}</div>
 ${ready && blocked ? '<p>' + esc(blocked) + '</p>' : ''}</article>`
}
function availableTasks(b, s) {
  return (b.tasks ?? []).filter(
    (t) =>
      t.status !== 'done' &&
      b.members?.some((m) => m.agent === t.owner) &&
      !s.worktrees.some((w) => w.task === t.id),
  )
}
function worktrees(b, s) {
  if (!s.worktrees) return ''
  const rows = s.worktrees.map((item, i) => {
    if (item.unavailable)
      return (
        '<p class="git-warning">Checkout locked or changed. Inspect manually · ' +
        esc(item.path) +
        '</p>'
      )
    const task = b.tasks?.find((t) => t.id === item.task)
    return `<div class="git-worktree">
      <div class="row"><b>${esc(item.task)} · ${esc(task?.title ?? 'Previous task')}</b><span>${person(b, item.agent)}</span></div>
      <div class="git-actions">${branch(item.branch)}${hash(item.head)}</div>
      <code>${esc(item.path)}</code>
      <div class="git-actions">${button('inspect-' + i, 'Inspect files')}${button('remove-' + i, 'Remove checkout', { disabled: task?.status !== 'done' })}</div></div>`
  })
  return `<article><div class="row"><h3>Task worktrees</h3>${button('isolate', '＋ New worktree', { disabled: !s.head || !availableTasks(b, s).length })}</div>
   <p>Give an assigned task its own branch and checkout. Finish the task before removing a clean checkout.</p>${rows.join('')}</article>`
}
function page(b, s) {
  const dirty = !!s.changes.length
  const open = [],
    merged = []
  s.pulls.forEach((p, i) =>
    (p.status === 'merged' ? merged : open).push(pullCard(b, p, i, s)),
  )
  return `<div class="row"><h2>Local Git</h2>${button('refresh', '↻ Refresh')}</div>
 <article class="git-head">
 <div class="row"><div class="git-actions"><small>BRANCH</small>${branch(s.branch || 'Detached HEAD')}${hash(s.head)}<p>${s.branches.length === 1 ? '1 branch' : s.branches.length + ' branches'}</p></div>
 <div class="git-actions">${button('switch', 'Switch', { disabled: dirty || !s.branches.some((n) => n !== s.branch) })}${button('new', '＋ New branch', { disabled: dirty })}</div></div>
 <div class="git-actions"><small>LOCAL BRANCHES</small>${s.branches.map(branch).join('') || '<small>No commits yet</small>'}</div>
 <p>${dirty ? 'Commit or clear working tree changes before switching branches. ' : ''}All actions stay in this local repository.</p>
 </article>
 ${worktrees(b, s)}
 <div class="git-columns">
 <div class="stack"><div class="row"><h3>Working tree</h3>${button('commit', 'Commit files', { primary: dirty, disabled: !dirty })}</div>
 <article>${dirty ? '<small>' + count(s.changes.length, 'changed file') + '</small><div class="git-list">' + s.changes.map(change).join('') + '</div>' : '<strong class="git-clean">✓ Working tree clean</strong><p>No local changes to commit.</p>'}</article></div>
 <div class="stack"><div class="row"><h3>Pull requests</h3>${button('open', '＋ Open pull request', { disabled: s.branches.length < 2 })}</div>
 ${open.join('') || '<article><h3>No open pull requests</h3><p>' + (s.branches.length < 2 ? 'Create a second branch to compare changes.' : 'Compare two local branches and invite a review.') + '</p></article>'}
 ${merged.length ? '<details class="git-history"><summary>Previously merged · ' + merged.length + '</summary><div class="stack">' + merged.join('') + '</div></details>' : ''}
 </div></div>`
}

let current
async function load(state) {
  const request = ++state.serial
  try {
    const status = await state.api('git_status', { project: state.project })
    if (request !== state.serial) return
    state.status = status
    state.error = ''
  } catch (error) {
    if (request !== state.serial) return
    state.status = null
    state.error = error.message
  }
  const root = document.querySelector('[data-git-view]')
  if (state === current && root) root.innerHTML = content(state)
}
function content(state) {
  if (state.status)
    return (
      (state.notice
        ? '<article role="status">' + esc(state.notice) + '</article>'
        : '') + page(state.board, state.status)
    )
  if (state.error)
    return `<article><h2>Local Git unavailable</h2><p>${esc(state.error)}</p><p>Choose a local repository root as the project working directory.</p><div>${button('refresh', 'Try again')}</div></article>`
  return '<p role="status">Reading local Git status…</p>'
}
export function gitView(b, { api }) {
  const same =
    current?.project === b.project &&
    typeof document !== 'undefined' &&
    document.querySelector('[data-git-view]')
  if (!same) current = { project: b.project, board: b, api, serial: 0 }
  current.board = b
  const state = current
  if (typeof document !== 'undefined')
    queueMicrotask(() => {
      if (current === state && document.querySelector('[data-git-view]'))
        load(state)
    })
  return (
    '<section class="stack git-view" data-git-view>' +
    content(state) +
    '</section>'
  )
}
function options(name, label, branches, selected) {
  return `<label>${label}<select required name="${name}">${branches.map((n) => '<option ' + (n === selected ? 'selected' : '') + ' value="' + esc(n) + '">' + esc(n) + '</option>').join('')}</select></label>`
}
function diffLines(text) {
  return (
    '<pre class="git-diff" tabindex="0" aria-label="Branch differences">' +
    text
      .split('\n')
      .map((line) => {
        const tone = /^(diff |index |--- |\+\+\+ )/.test(line)
          ? 'meta'
          : line.startsWith('@@')
            ? 'hunk'
            : line.startsWith('+')
              ? 'add'
              : line.startsWith('-')
                ? 'remove'
                : 'context'
        return '<span class="git-' + tone + '">' + esc(line) + '</span>'
      })
      .join('\n') +
    '</pre>'
  )
}
async function showDiff(state, p, ctx, mutate) {
  const { project, api, modal } = ctx
  const d = await api('git_diff', { project, id: p.id })
  if (current !== state || !document.querySelector('[data-git-view]')) return
  const stale =
    p.stale || p.sourceHead !== d.sourceHead || p.targetHead !== d.targetHead
  const decisions =
    p.status === 'merged'
      ? ''
      : stale
        ? '<option value="request">Request fresh review</option>'
        : p.author === 'human'
          ? ''
          : '<option value="changes">Request changes</option>' +
            (d.truncated ? '' : '<option value="approve">Approve</option>')
  const fields = `<h3>${esc(p.title)}</h3>${refs(p)}<div class="git-actions">${hash(d.sourceHead)} → ${hash(d.targetHead)}</div>
 ${d.truncated ? '<p class="git-warning">Diff truncated. Inspect the complete changes locally before approval.</p>' : ''}
 ${diffLines(d.diff || 'No changes between these revisions.')}
 ${history(state.board, p)}
 ${decisions ? '<label>Decision<select name="decision">' + decisions + '</select></label><label>Review note<textarea required name="text" maxlength="2000"></textarea></label>' : p.status === 'merged' ? '' : '<p>Ask a separate agent to review this pull request.</p>'}`
  modal(
    'Local diff',
    fields,
    decisions
      ? (data) =>
          mutate('git_review', {
            id: p.id,
            ...data,
            sourceHead: d.sourceHead,
            targetHead: d.targetHead,
          })
      : undefined,
    'Submit review',
  )
}
export async function gitAction(action, ctx) {
  const { project, api, modal } = ctx
  const state = current
  if (!state || state.project !== project) return
  const [, key, index] = action.split('-')
  if (key === 'refresh') return load(state)
  const s = state.status
  if (!s) return
  const p = s.pulls[index]
  let busy = false
  async function mutate(tool, data) {
    if (busy) throw Error('An operation is already in progress.')
    busy = true
    try {
      const result = await api(tool, { project, agent: 'human', ...data })
      state.notice = result?.release
        ? 'Published ' + result.release.version
        : result?.releaseDeferred
          ? 'Merged. Release deferred. ' + result.releaseDeferred
          : ''
      await load(state)
    } finally {
      busy = false
    }
  }
  if (key === 'isolate') {
    const tasks = availableTasks(state.board, s)
    return modal(
      'New task worktree',
      '<label>Assigned task<select required name="task">' +
        tasks
          .map(
            (t) =>
              '<option value="' +
              esc(t.id) +
              '">' +
              esc(t.id) +
              ' · ' +
              esc(t.title) +
              ' · ' +
              person(state.board, t.owner) +
              (t.transfer?.commit
                ? ' · ' + esc(t.transfer.commit.slice(0, 12))
                : '') +
              '</option>',
          )
          .join('') +
        '</select></label>' +
        '<p>Create a separate checkout from the task’s exact handoff commit when provided. That commit must already exist locally. Other tasks start at HEAD ' +
        hash(s.head) +
        '. Uncommitted changes stay here.</p>',
      (d) => mutate('git_worktree_create', d),
      'Create checkout',
    )
  }
  const item = s.worktrees?.[index]
  if (key === 'remove' && item && !item.unavailable) {
    return modal(
      'Remove task checkout?',
      '<code>' +
        esc(item.path) +
        '</code><p>Confirm the agent has stopped. This removes the clean working directory and keeps branch ' +
        branch(item.branch) +
        ' and its commits. Files with local changes, including ignored files, block removal.</p>',
      () => mutate('git_worktree_remove', { task: item.task, head: item.head }),
      'Remove checkout',
    )
  }
  if (key === 'inspect' && item && !item.unavailable) {
    try {
      const status = await api('git_status', {
        project,
        agent: 'human',
        task: item.task,
      })
      if (current !== state) return
      if (status.changes.length) return commitDialog(status, item)
      return modal(
        item.task + ' · Working tree',
        branch(status.branch) +
          '<code>' +
          esc(item.path) +
          '</code><div class="git-list">' +
          (status.changes.map(change).join('') ||
            '<p>No visible changes. Cleanup also checks ignored files.</p>') +
          '</div>',
      )
    } catch (e) {
      return modal('Checkout unavailable', '<p>' + esc(e.message) + '</p>')
    }
  }
  if (key === 'switch' || key === 'new') {
    const create = key === 'new'
    const fields = create
      ? '<label>New branch name<input required name="branch" maxlength="100" placeholder="feature/keyboard"></label>'
      : options(
          'branch',
          'Switch to',
          s.branches.filter((n) => n !== s.branch),
        )
    return modal(
      create ? 'Create branch' : 'Switch branch',
      '<p>Current branch · ' +
        esc(s.branch) +
        ' at ' +
        hash(s.head) +
        '</p>' +
        fields +
        '<p>This changes the working directory for everyone using this repository.</p>',
      (d) => mutate('git_branch', { ...d, create }),
      create ? 'Create and switch' : 'Switch branch',
    )
  }
  if (key === 'commit') return commitDialog(s)
  function commitDialog(checkout, worktree) {
    const choices = checkout.changes
      .map(
        (file, i) =>
          `<label><input type="checkbox" name="path${i}">${change(file)}</label>`,
      )
      .join('')
    return modal(
      'Commit selected files',
      `<p>Select files to commit on ${branch(checkout.branch)}.${worktree ? '<code>' + esc(worktree.path) + '</code>' : ''}</p><fieldset class="git-pick"><legend>Changed files</legend>${choices}</fieldset><label>Commit message<textarea name="message" required maxlength="2000"></textarea></label>`,
      (d) => {
        const paths = checkout.changes
          .filter((_, i) => d['path' + i])
          .map((f) => f.path)
        if (paths.length > 100)
          throw Error('Select at most 100 changed files per commit.')
        if (!paths.length) throw Error('Choose at least one file.')
        if (!d.message.trim()) throw Error('Enter a commit message.')
        return mutate('git_commit', {
          paths,
          message: d.message.trim(),
          task: worktree?.task,
        })
      },
      'Commit selected files',
    )
  }
  if (key === 'open') {
    const source = s.branch ?? s.branches[0]
    const target = ['main', 'master', ...s.branches].find(
      (n) => s.branches.includes(n) && n !== source,
    )
    return modal(
      'Open local pull request',
      '<label>Title<input required name="title" maxlength="100"></label>' +
        options('source', 'Source branch', s.branches, source) +
        options('target', 'Target branch', s.branches, target) +
        '<p>Only committed changes are included. A different reviewer must approve the pull request.</p>',
      (d) => {
        if (d.source === d.target) throw Error('Choose two different branches.')
        return mutate('git_open', d)
      },
      'Open pull request',
    )
  }
  if (key === 'diff' && p) {
    try {
      await showDiff(state, p, ctx, mutate)
    } catch (e) {
      modal('Diff unavailable', '<p>' + esc(e.message) + '</p>')
    }
  }
  if (key === 'merge' && p) {
    return modal(
      'Merge local branches',
      '<h3>' +
        esc(p.title) +
        '</h3>' +
        refs(p) +
        '<p>Merge the approved changes into ' +
        esc(p.target) +
        ' in this working directory.</p>',
      () => mutate('git_merge', { id: p.id }),
      'Merge into target',
    )
  }
}
