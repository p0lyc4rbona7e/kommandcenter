const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const button = (key, label, klass = '') =>
  `<button type="button" class="${klass}" data-action="tests-${key}">${label}</button>`
const person = (board, id) =>
  id === 'human'
    ? (board.human?.name ?? 'You')
    : (board.agents?.find((a) => a.id === id)?.name ?? 'Unregistered agent')
const stamp = (b, r) =>
  `<p>v${esc(r.revision)} · ${esc(person(b, r.agent))} · ${esc(new Date(r.updated).toLocaleString())}</p>`
const statusLabels = { passed: 'Passed', failed: 'Failed', skipped: 'Skipped' }
function counts(r) {
  return (
    '<div class="checks-counts">' +
    Object.keys(statusLabels)
      .map((k) => `<span class="checks-${k}">${esc(r[k])} ${k}</span>`)
      .join('') +
    '</div>'
  )
}
function runProgress(r) {
  const completed = r.completed ?? r.results.length
  const running = r.status === 'running'
  return `<div class="checks-progress ${running ? 'running' : r.failed ? 'red' : 'green'}">
 <div class="row"><strong>${running ? '● Running' : 'Finished'}</strong><small>${esc(completed)} / ${esc(r.total)} complete</small></div>
 <progress aria-label="Tests completed" value="${esc(completed)}" max="${Math.max(1, r.total)}"></progress></div>`
}
function runSummary(b, r) {
  const suite = b.suites?.find((s) => s.id === r.id)
  return `<div class="checks-summary"><div><h3>${esc(r.title)}</h3>${stamp(b, r)}</div>${counts(r)}</div>
 ${runProgress(r)}
 ${suite && r.revision !== suite.revision ? '<small>Older suite revision</small>' : ''}
 ${r.summary ? '<p>' + esc(r.summary) + '</p>' : ''}`
}
function details(b, run) {
  const cases = run.results.map((c) => {
    const status = Object.hasOwn(statusLabels, c.status) ? c.status : 'skipped'
    return `<div class="checks-case"><div class="row"><span class="checks-${status}">${statusLabels[status]}</span><b>${esc(c.name)}</b>${c.durationMs != null ? '<time>' + esc(c.durationMs) + ' ms</time>' : ''}</div>${c.detail ? '<pre class="data">' + esc(c.detail) + '</pre>' : ''}</div>`
  })
  return (
    runSummary(b, run) +
    '<div class="checks-cases">' +
    cases.join('') +
    '</div>'
  )
}
function suiteCard(b, s, index) {
  const last = b.runs?.find((r) => r.id === s.id)
  const assigned = (s.agents ?? []).map((id) => '@' + person(b, id))
  const linked = (s.tasks ?? []).map(
    (id) => b.tasks?.find((t) => t.id === id)?.title ?? id,
  )
  return `<article class="checks-suite">
 <div class="row"><small>${esc(s.id)} · v${esc(s.revision)}</small>${last?.revision === s.revision ? counts(last) : '<p>No recent report for this version</p>'}</div>
 <h3>${esc(s.title)}</h3><code>${esc(s.command)}</code>
 ${assigned.length ? '<p>' + esc(assigned.join(' · ')) + '</p>' : ''}
 ${linked.length ? '<p>Tasks · ' + esc(linked.join(' · ')) + '</p>' : ''}
 <div class="checks-actions">${s.hasSource ? button('source-' + index, 'View source') : ''}${button('edit-' + index, 'Edit suite')}${last ? button('run-' + b.runs.indexOf(last), 'Last report') : ''}</div>
 </article>`
}
export function testsView(b) {
  const runs = b.runs ?? [],
    suites = b.suites ?? []
  if (!runs.length && !suites.length)
    return `<div class="empty"><h3>No test suites yet</h3><p>Save a command and optional test source. Agents run checks in their own workspace and publish the results here.</p>${button('new', 'Create first suite', 'primary')}</div>`
  if (typeof document !== 'undefined') {
    const report = document.querySelector('dialog[open] .checks-live')
    const current = runs.find((r) => r.runId === report?.dataset.run)
    if (report && current) report.innerHTML = details(b, current)
  }
  const running = runs.filter((r) => r.status === 'running')
  const featured = running.length ? running : runs.slice(0, 1)
  return `<section class="stack checks-page">
 ${featured
   .map(
     (
       r,
     ) => `<article><div class="row"><small>${r.status === 'running' ? 'LIVE REPORT' : 'LATEST REPORT'}</small>${button('run-' + runs.indexOf(r), 'View results')}</div>
 ${runSummary(b, r)}</article>`,
   )
   .join('')}
 <h2>Test suites</h2><p>Agents run these commands in their own workspace. Saving a suite does not execute it.</p>
 <div class="grid">${suites.map((s, i) => suiteCard(b, s, i)).join('')}</div>
 <h2>Recent reports</h2>
 ${runs.length ? '<article class="checks-log">' + runs.map((r, i) => `<div class="checks-item"><div><b>${esc(r.title)}</b>${stamp(b, r)}${runProgress(r)}</div>${counts(r)}${button('run-' + i, 'Details')}</div>`).join('') + '</article>' : '<p>Waiting for an agent to report results.</p>'}
 </section>`
}
function links(legend, prefix, items, selected = []) {
  const options = new Map(items.map((item) => [item.id, item.label]))
  for (const id of selected)
    if (!options.has(id)) options.set(id, 'Unavailable · ' + id)
  const ids = [...options.keys()]
  const html = ids.length
    ? `<fieldset class="checks-links"><legend>${legend}</legend>${ids.map((id, i) => `<label><input type="checkbox" name="${prefix}${i}" ${selected.includes(id) ? 'checked' : ''}> ${esc(options.get(id))}</label>`).join('')}</fieldset>`
    : ''
  return { html, read: (fields) => ids.filter((_, i) => fields[prefix + i]) }
}
function edit(b, ctx, s) {
  const tasks = links(
    'Related tasks',
    'task',
    (b.tasks ?? []).map((t) => ({ id: t.id, label: t.id + ' · ' + t.title })),
    s?.tasks,
  )
  const agents = links(
    'Agents',
    'agent',
    (b.agents ?? []).map((a) => ({
      id: a.id,
      label: '@' + a.name + ' · ' + a.role,
    })),
    s?.agents,
  )
  const fields = `${s ? '<small>' + esc(s.id) + ' · v' + esc(s.revision) + '</small>' : '<label>Suite ID<input name="id" maxlength="100" required placeholder="mobile-layout"></label>'}
 <label>Title<input name="title" maxlength="100" required value="${esc(s?.title)}"></label>
 <label>Command<input name="command" maxlength="2000" required placeholder="npm test" value="${esc(s?.command)}"></label>
 <label>Test source (optional)<textarea spellcheck="false" name="source" class="checks-source" maxlength="200000">${esc(s?.source)}</textarea></label>
 ${tasks.html}${agents.html}
 <p>Agents should inspect the command before running it in their workspace.</p>`
  ctx.modal(
    s ? 'Edit suite' : 'New test suite',
    fields,
    (d) =>
      ctx.api('save_suite', {
        project: ctx.project,
        id: s?.id ?? d.id,
        title: d.title,
        command: d.command,
        source: d.source,
        tasks: tasks.read(d),
        agents: agents.read(d),
        revision: s?.revision ?? 0,
      }),
    'Save suite',
  )
}
export async function testsAction(action, ctx) {
  const { board: b, project, modal, api } = ctx
  const [, key, index] = action.split('-')
  if (key === 'new') return edit(b, ctx)
  if (key === 'run') {
    const report = b.runs[index]
    return modal(
      'Test report',
      '<div class="stack checks-live" data-run="' +
        esc(report.runId) +
        '">' +
        details(b, report) +
        '</div>',
    )
  }
  if (key !== 'source' && key !== 'edit') return
  try {
    const suite = await api('read_suite', { project, id: b.suites[index].id })
    if (key === 'edit') return edit(b, ctx, suite)
    modal(
      suite.title,
      '<small>Source · v' +
        esc(suite.revision) +
        '</small><code>' +
        esc(suite.command) +
        '</code><pre class="data">' +
        esc(suite.source || 'No source saved.') +
        '</pre>',
    )
  } catch (e) {
    modal('Suite unavailable', '<p>' + esc(e.message) + '</p>')
  }
}
