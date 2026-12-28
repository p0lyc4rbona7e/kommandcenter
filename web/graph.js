// Only project records and explicit references create edges. Never infer a
// dependency from words in prose or request an arbitrary path from a link.
const types = {
  memory: 'Memory',
  file: 'File',
  skill: 'Library skill',
  agentSkill: 'Agent skill',
  task: 'Task',
  card: 'Card',
  suite: 'Test suite',
  run: 'Test report',
  review: 'Review',
  handoff: 'Handoff',
  commit: 'Commit',
  agent: 'Agent',
}
const idFor = (type, id) => type + ':' + id
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
export const references = (text) => [
  ...new Set(
    Array.from(
      String(text ?? '').matchAll(/\[\[([^\[\]\r\n]{1,125})\]\]/g),
      (m) => m[1].trim(),
    ).filter(Boolean),
  ),
]

export function buildGraph(board, links = new Map()) {
  const { settings = {} } = board
  const explicit = [],
    nodes = new Map(),
    paths = new Map(),
    edges = []
  function add(type, id, label, detail, action, linkText) {
    const key = idFor(type, id)
    const node = {
      type,
      key,
      id,
      label,
      detail,
      action,
      refs: references(linkText),
      neighbors: new Map(),
      missing: [],
    }
    nodes.set(key, node)
    return node
  }
  const relate = (node, type, id, reason) => {
    if (id != null) edges.push([node, idFor(type, id), reason])
  }
  if (settings.library !== false)
    board.entries?.forEach((e, i) => {
      const n = add(
        e.category,
        e.path,
        e.path,
        'Revision ' + e.revision,
        'lib-open-' + i,
      )
      if (e.category === 'memory') n.refs = links.get(e.path) ?? []
      paths.set(e.path, paths.has(e.path) ? null : n.key)
    })
  board.agents?.forEach((a) =>
    add('agent', a.id, a.name, a.role + ' · ' + a.status, 'Team'),
  )
  board.tasks?.forEach((t, i) => {
    const n = add(
      'task',
      t.id,
      t.title,
      [t.id, t.status, t.detail].filter(Boolean).join(' · '),
      'edit-' + i,
      t.detail,
    )
    relate(n, 'agent', t.owner, 'Owner')
    relate(n, 'agent', t.reviewer, 'Reviewer')
  })
  board.handoffs?.forEach((h) => {
    const n = add(
      'handoff',
      h.id,
      h.task + ' · ' + h.status,
      [h.strategy, h.summary, h.next, h.checks, h.risks]
        .filter(Boolean)
        .join(' · '),
      'delegate-history',
      h.summary,
    )
    relate(n, 'task', h.task, 'Handoff')
    relate(n, 'agent', h.owner, 'Previous owner')
    relate(n, 'agent', h.to, 'Recipient')
    if (h.commit) {
      const commit =
        nodes.get(idFor('commit', h.commit)) ??
        add(
          'commit',
          h.commit,
          h.commit.slice(0, 10),
          h.remote + ' / ' + h.branch + ' · ' + h.commit,
          'delegate-history',
        )
      relate(n, 'commit', h.commit, 'Git transfer')
      relate(commit, 'task', h.task, 'Source revision')
    }
    h.manifest?.forEach((e) =>
      relate(n, e.category, e.path, 'Handoff revision ' + e.revision),
    )
  })
  if (settings.skills !== false)
    board.skills?.forEach((s, i) => {
      const n = add(
        'agentSkill',
        s.id,
        s.title,
        'Revision ' + s.revision,
        'skills-view-' + i,
      )
      relate(n, 'agent', s.owner, 'Owner')
      if (s.forkedFrom) relate(n, 'agentSkill', s.forkedFrom.id, 'Fork')
    })
  if (settings.cards !== false)
    board.cards?.forEach((c, i) => {
      const content =
        typeof c.content === 'string' ? c.content : JSON.stringify(c.content)
      const n = add(
        'card',
        c.id,
        c.title,
        content?.slice(0, 600),
        'graph-card-' + i,
        content,
      )
      c.tasks?.forEach((id) => relate(n, 'task', id, 'Attached card'))
      c.images?.forEach((path) => relate(n, 'file', path, 'Attachment'))
      c.agents?.forEach((id) => relate(n, 'agent', id, 'Contributor'))
    })
  if (settings.tests !== false) {
    board.suites?.forEach((s, i) => {
      const n = add('suite', s.id, s.title, s.command, 'tests-source-' + i)
      s.tasks?.forEach((id) => relate(n, 'task', id, 'Test coverage'))
      s.agents?.forEach((id) => relate(n, 'agent', id, 'Assigned tester'))
    })
    board.runs?.forEach((r, i) => {
      const n = add(
        'run',
        r.runId,
        r.title + ' · ' + r.passed + '/' + r.total + ' passed',
        r.summary || new Date(r.updated).toLocaleString(),
        'tests-run-' + i,
        r.summary,
      )
      relate(n, 'suite', r.id, 'Test report')
      relate(n, 'commit', r.commit, 'Tested revision')
      relate(n, 'agent', r.agent, 'Reported by')
    })
  }
  board.events?.forEach((e) => {
    if (e.kind !== 'review') return
    const n = add(
      'review',
      e.seq,
      e.task + ' · ' + e.decision,
      e.text,
      'Activity',
      e.text,
    )
    relate(n, 'task', e.task, 'Review evidence')
    relate(n, 'agent', e.from, 'Submitted by')
  })
  for (const n of nodes.values())
    for (const ref of n.refs) {
      const key = nodes.has(ref) ? ref : paths.get(ref)
      if (key) explicit.push([n, key, 'Explicit reference'])
      else n.missing.push(ref)
    }
  let count = 0
  for (const [from, key, reason] of [...explicit, ...edges]) {
    const to = nodes.get(key)
    if (!to || to === from || from.neighbors.has(key)) continue
    from.neighbors.set(key, reason)
    to.neighbors.set(from.key, reason)
    count++
  }
  return { nodes, count }
}

// Search returns at most 180 characters following a match, so inspect the
// matching memories in full. Keep only the parsed references, never file data.
export async function readLinks(b, api) {
  const links = new Map()
  if (
    b.settings?.library === false ||
    !b.entries?.some((e) => e.category === 'memory')
  )
    return links
  let after = 0
  while (true) {
    const { matches, next } = await api('search_library', {
      project: b.project,
      category: 'memory',
      query: '[[',
      limit: 100,
      after,
    })
    for (let i = 0; i < matches.length; i += 4) {
      await Promise.all(
        matches.slice(i, i + 4).map(async (m) => {
          const entry = await api('read', {
            project: b.project,
            category: 'memory',
            path: m.path,
          })
          links.set(m.path, references(entry.content))
        }),
      )
    }
    if (matches.length < 100 || next <= after) return links
    after = next
  }
}
export const positions = [
  [50, 10],
  [50, 90],
  [16, 30],
  [84, 70],
  [84, 30],
  [16, 70],
]
const layouts = [
  [],
  [0],
  [2, 3],
  [0, 5, 3],
  [2, 4, 5, 3],
  [0, 2, 4, 5, 3],
  [0, 2, 4, 5, 3, 1],
]
const route = (node, body) =>
  `<button class="kg-${node.type}" data-key="${esc(node.key)}" title="${esc(node.label)}">${body}</button>`
const name = (n) =>
  '<small>' + types[n.type] + '</small><b>' + esc(n.label) + '</b>'
function diagram(node, related) {
  const layout = layouts[related.length]
  const wires = layout
    .map(
      (i) =>
        `<path d="M 50 50 L ${positions[i].join(' ')}" vector-effect="non-scaling-stroke"/>`,
    )
    .join('')
  return `<div class="kg-map"><svg preserveAspectRatio="none" viewBox="0 0 100 100" aria-hidden="true">${wires}</svg>
 <div class="kg-center kg-${node.type}">${name(node)}</div>${related.map((n, i) => '<div class="kg-pos kg-pos-' + layout[i] + '">' + route(n, name(n)) + '</div>').join('')}</div>`
}
let state
export function graphFocus() {
  const old = document.querySelector('#knowledge')
  const focus = old?.querySelector('input') === document.activeElement
  return focus ? document.activeElement.selectionStart : null
}
export function graphView(b, api, start = null) {
  if (state?.project !== b.project)
    state = {
      project: b.project,
      history: [],
      page: 0,
      search: '',
      type: '',
      links: new Map(),
    }
  const s = state
  const signature = JSON.stringify(
    b.settings?.library === false
      ? []
      : b.entries
          .filter((e) => e.category === 'memory')
          .map((e) => [e.path, e.revision]),
  )
  if (signature !== s.signature) {
    s.signature = signature
    s.links = new Map()
    s.pending = readLinks(b, api)
  }
  const host = document.querySelector('#knowledge')
  host.innerHTML = `<div class="row"><h2>Knowledge graph</h2><small class="kg-stats"></small></div>
 <details><summary>How to link items</summary><p>In a memory or task description, type [[path]] to link a unique library path. For exact links use [[memory:design]], [[file:src/app.js]], [[task:T1]] or [[agentSkill:lint]]. Open a node to find its reference. Connections work in both directions.</p></details>
 <div class="kg-toolbar"><input type="search" placeholder="Find a node" aria-label="Find a node"><select aria-label="Filter nodes by type"><option value="">All types</option>${Object.entries(
   types,
 )
   .map(([k, v]) => '<option value="' + k + '">' + v + '</option>')
   .join('')}</select></div>
 <div class="kg-results"></div><p class="kg-loading" role="status"></p><div class="kg-body"></div>`
  const q = (selector) => host.querySelector(selector)
  const search = q('input'),
    filter = q('select')
  search.value = s.search
  filter.value = s.type
  if (start !== null) {
    search.focus({ preventScroll: true })
    search.setSelectionRange(start, start)
  }
  function draw() {
    const { nodes, count } = buildGraph(b, s.links)
    const ordered = [...nodes.values()].sort(
      (a, b) =>
        b.neighbors.size - a.neighbors.size || a.label.localeCompare(b.label),
    )
    q('.kg-stats').textContent = nodes.size + ' nodes · ' + count + ' links'
    const results = q('.kg-results')
    function find() {
      s.search = search.value
      s.type = filter.value
      const hits = ordered.filter(
        (n) =>
          (!s.type || n.type === s.type) &&
          (n.key + ' ' + n.label)
            .toLowerCase()
            .includes(s.search.trim().toLowerCase()),
      )
      results.innerHTML = hits.length
        ? hits.map((n) => route(n, name(n))).join('')
        : '<p>No matching items.</p>'
    }
    filter.onchange = search.oninput = find
    find()
    const body = q('.kg-body')
    function select(key) {
      const node = nodes.get(key) ?? ordered[0]
      if (!node) {
        body.innerHTML =
          '<p class="empty">Add a task or a shared memory to start exploring.</p>'
        return
      }
      s.key = node.key
      const items = [...node.neighbors].map(([id, reason]) => ({
        node: nodes.get(id),
        reason,
      }))
      const pages = Math.ceil(items.length / 6)
      s.page = Math.min(s.page, Math.max(0, pages - 1))
      const group = items.slice(s.page * 6, s.page * 6 + 6)
      body.innerHTML = `<article class="kg-picture"><div class="row"><button data-nav="back" ${s.history.length ? '' : 'disabled'}>← Back</button><small>${items.length} linked</small></div>
   ${diagram(
     node,
     group.map((item) => item.node),
   )}
   ${pages > 1 ? '<div class="row"><button data-nav="prev" ' + (s.page ? '' : 'disabled') + '>Previous</button><span>' + (s.page + 1) + ' / ' + pages + '</span><button data-nav="next" ' + (s.page + 1 === pages ? 'disabled' : '') + '>Next</button></div>' : ''}
   </article><article class="kg-detail kg-${node.type}"><small>${types[node.type]}</small><h3>${esc(node.label)}</h3><p>${esc(node.detail)}</p>
   <div class="kg-reference"><code>[[${esc(node.key)}]]</code><button data-action="copy">Copy</button></div>
   <button class="primary" data-action="${node.action}">${node.action.includes('edit-') ? 'Edit' : 'Open'} ${types[node.type].toLowerCase()}</button>
   ${group.map(({ node: n, reason }) => route(n, '<small>' + esc(reason) + '</small><b>' + esc(n.label) + '</b>')).join('') || '<p>No connections yet. Paste this reference into another memory.</p>'}
   ${node.missing.length ? '<p>Unresolved · ' + node.missing.map(esc).join(', ') + '</p>' : ''}</article>`
      for (const button of results.querySelectorAll('button'))
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.key === node.key),
        )
    }
    host.onclick = (e) => {
      const button = e.target.closest('button')
      if (!button) return
      const { key, nav } = button.dataset
      if (key) {
        if (key !== s.key) s.history.push(s.key)
        s.page = 0
        select(key)
      } else if (nav === 'back') {
        s.page = 0
        select(s.history.pop())
      } else if (nav) {
        s.page += nav === 'prev' ? -1 : 1
        select(s.key)
      } else return
      if (button.closest('.kg-detail')) body.scrollIntoView({ block: 'start' })
    }
    select(s.key)
  }
  draw()
  if (s.pending) {
    q('.kg-loading').textContent = 'Reading memory links…'
    const pending = s.pending
    pending
      .then((links) => {
        if (s.pending !== pending) return
        s.links = links
        if (host.isConnected) {
          q('.kg-loading').textContent = ''
          draw()
        }
      })
      .catch(() => {
        if (host.isConnected)
          q('.kg-loading').textContent =
            'Some memory links could not be loaded. Reopen the graph to retry.'
        if (s.pending === pending) s.signature = null
      })
      .finally(() => {
        if (s.pending === pending) s.pending = null
      })
  }
}

export function graphAction(action, { board, modal }) {
  const card = board.cards[Number(action.split('-')[2])]
  if (!card) return
  const body =
    typeof card.content === 'string'
      ? card.content
      : JSON.stringify(card.content, null, 2)
  modal(card.title, '<pre class="data">' + esc(body) + '</pre>')
}
