const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const date = (t) =>
  new Date(t).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })
const action = (id, name, primary = '') =>
  `<button type="button" class="${primary}" data-action="rule-${id}">${name}</button>`
const labels = {
  'task.blocked': 'Task blocked',
  'task.done': 'Task completed',
  'task.assigned': 'Task assigned',
  'tests.failed': 'Tests failed',
  'tests.passed': 'Tests passed',
  'review.request': 'Review requested',
  'review.changes': 'Changes requested',
  'handoff.offered': 'Handoff offered',
  'handoff.accepted': 'Handoff accepted',
  'git.merge': 'Pull request merged',
  message: 'New message',
  progress: 'Project progress',
  release: 'Version published',
  'comparison.note': 'Visual feedback',
  'budget.warning': 'Budget warning',
  'device.failed': 'Device turn failed',
}
const label = (k) => labels[k] ?? k.replace(/[._]/g, ' ')
const actions = {
  notify: 'Send a notification',
  post: 'Update a Board post',
  card: 'Update a dashboard card',
  followup: 'Create one follow-up task',
}
const options = (items, value) =>
  Object.entries(items)
    .map(
      ([k, title]) =>
        `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(title)}</option>`,
    )
    .join('')
const examples = [
  {
    title: 'Investigate failing tests',
    trigger: 'tests.failed',
    action: 'followup',
    text: 'Inspect the failures in {title}. Record the failing case and verify the fix.',
  },
  {
    title: 'Ready for a preview',
    trigger: 'progress',
    threshold: 75,
    action: 'post',
    text: '{project} is {progress}% complete. Share a preview for review.',
  },
  {
    title: 'Latest blocker',
    trigger: 'task.blocked',
    action: 'card',
    text: 'Check in with {actor} about {title}.',
  },
]
export function ruleView(b) {
  return `<div class="row"><h2>Automation rules</h2>${action('new', '＋ New rule', 'primary')}</div>
 ${
   b.automations.length
     ? '<div class="grid">' +
       b.automations
         .map(
           (
             r,
             i,
           ) => `<article class="studio-rule"><div class="row"><small>${r.enabled ? '● Enabled' : 'Paused'}</small><time>${r.runs} ${r.runs === 1 ? 'match' : 'matches'}</time></div><h3>${esc(r.title)}</h3>
 <p>${esc(label(r.trigger))} ${r.threshold ? r.threshold + '%' : ''} → ${esc(actions[r.action])}</p>
 <p>${esc(r.text)}</p>${r.last ? '<time>' + date(r.last.at) + ' · ' + esc(r.last.outcome) + '</time>' : ''}
 <div class="team-controls">${action('toggle-' + i, r.enabled ? 'Pause' : 'Enable')}${action('edit-' + i, 'Edit')}${action('delete-' + i, 'Delete')}</div></article>`,
         )
         .join('') +
       '</div>'
     : '<p>Choose an event, narrow it down and set an action. Rules run on future changes in this project.</p>'
 }
 <h2>Start from an example</h2><div class="grid">${examples.map((r, i) => `<article class="studio-rule"><small>${esc(label(r.trigger))}</small><h3>${esc(r.title)}</h3><p>${esc(actions[r.action])}</p>${action('example-' + i, 'Customize')}</article>`).join('')}</div>`
}
export function ruleAction(key, { board: b, api, modal, project, refresh }) {
  const [, op, i] = key.split('-')
  const r = op === 'example' ? examples[i] : (b.automations[i] ?? {})
  const save = (d) => api('set_rule', { project, id: r.id, ...d })
  if (op === 'delete')
    return modal(
      'Delete rule',
      '<p>Stop ' +
        esc(r.title) +
        '? Existing tasks, posts and cards stay in the project.</p>',
      () => api('delete_rule', { project, id: r.id }),
      'Delete',
    )
  if (op === 'toggle') {
    const { runs, last, ...data } = r
    return save({ ...data, enabled: !r.enabled })
      .then(refresh)
      .catch((e) => modal('Rule unavailable', '<p>' + esc(e.message) + '</p>'))
  }
  modal(
    r.id ? 'Edit rule' : 'New rule',
    `
 <label>Rule name<input name="title" maxlength="100" required value="${esc(r.title)}"></label>
 <label>When<select name="trigger">${options(Object.fromEntries(b.ruleTriggers.map((k) => [k, label(k)])), r.trigger)}</select></label>
 <label id="rule-cutoff">Progress reaches (%)<input name="threshold" type="number" required min="1" max="100" value="${r.threshold ?? 75}"></label>
 <div class="row"><label>Actor<select name="actor">${options({ '': 'Anyone', human: 'Human', ...Object.fromEntries(b.agents.map((a) => [a.id, a.name])) }, r.actor)}</select></label>
 <label>Title or detail contains<input name="contains" maxlength="100" placeholder="Optional" value="${esc(r.contains)}"></label></div>
 <label>Then<select name="effect">${options(actions, r.action)}</select></label>
 <label>Content<textarea name="text" required maxlength="500">${esc(r.text ?? '{title} · {event}')}</textarea></label>
 <p>Insert {project}, {title}, {actor}, {progress} or {event}. Cards and posts update in place. Each rule can create one unassigned follow-up. Enabled delegation can route it to a runner.</p>
 <label>State<select name="enabled">${options({ yes: 'Enabled', no: 'Paused' }, r.enabled === false ? 'no' : 'yes')}</select></label>`,
    (d) =>
      save({
        title: d.title,
        trigger: d.trigger,
        threshold: d.trigger === 'progress' ? Number(d.threshold) : undefined,
        contains: d.contains.trim() || undefined,
        actor: d.actor || undefined,
        action: d.effect,
        text: d.text,
        enabled: d.enabled === 'yes',
      }),
    'Save rule',
  )
  const sel = document.querySelector('dialog [name=trigger]'),
    box = document.querySelector('#rule-cutoff')
  sel.onchange = () => {
    box.hidden = sel.value !== 'progress'
    box.querySelector('input').disabled = box.hidden
  }
  sel.onchange()
}

export function notificationCenter({ api, modal, open }) {
  const bell = document.querySelector('#alerts'),
    badge = bell.querySelector('span')
  const count = (n) => {
    bell.hidden = false
    badge.hidden = !n
    badge.textContent = n > 99 ? '99+' : n
    bell.title = n + ' unread notifications'
  }
  const update = async () => {
    if (!document.hidden)
      try {
        count((await api('notifications', { countOnly: true })).unread)
      } catch {}
  }
  update()
  setInterval(update, 8000)
  bell.onclick = () => {
    modal('Notifications', '<div id="notice-list" class="stack">Loading…</div>')
    const target = document.querySelector('#notice-list')
    let unread = false,
      project = '',
      pages = [],
      serial = 0
    async function draw() {
      const request = ++serial
      try {
        const [r, projects] = await Promise.all([
          api('notifications', {
            project: project || undefined,
            unread,
            before: pages.at(-1),
            limit: 20,
          }),
          api('projects'),
        ])
        if (request !== serial) return
        if (!project) count(r.unread)
        target.innerHTML = `<div class="row"><select aria-label="Filter projects">${options({ '': 'All projects', ...Object.fromEntries(projects.map((p) => [p.project, p.project])) }, project)}</select><button type="button" data-n="filter">${unread ? 'Show all' : 'Unread'} · ${r.unread}</button></div>
       ${r.items.length && r.unread ? '<button type="button" data-n="all">Mark read through this page</button>' : ''}
       ${r.items.map((n, i) => `<div class="notice ${n.seen ? 'seen' : ''} ${n.important ? 'important' : ''}"><button type="button" data-n="open" data-i="${i}"><small>${esc(n.project)} · ${esc(label(n.type))}</small><b>${esc(n.title)}</b>${n.detail ? '<p>' + esc(n.detail) + '</p>' : ''}<time>${date(n.at)} ${esc(n.actor)}</time></button>${!n.seen ? '<button type="button" title="Mark read" aria-label="Mark read" data-n="read" data-i="' + i + '">✓</button>' : ''}</div>`).join('') || '<p>No notifications in this view.</p>'}
       <div class="row">${pages.length ? '<button type="button" data-n="prev">Newer</button>' : ''}${r.next ? '<button type="button" data-n="next">Older</button>' : ''}</div>`
        target.querySelector('select').onchange = (e) => {
          project = e.target.value
          pages = []
          draw()
        }
        target.onclick = async (e) => {
          const btn = e.target.closest('[data-n]')
          if (!btn) return
          const n = r.items[btn.dataset.i],
            op = btn.dataset.n
          if (op === 'filter') {
            unread = !unread
            pages = []
          } else if (op === 'prev') pages.pop()
          else if (op === 'next') pages.push(r.next)
          else {
            try {
              await api(
                'read_notifications',
                op === 'all'
                  ? { through: r.items[0].id, project: project || undefined }
                  : { id: n.id },
              )
            } catch (err) {
              target.textContent = err.message
              return
            }
            update()
            if (op === 'open') return open(n.project, n.tab)
          }
          draw()
        }
      } catch (e) {
        target.textContent = e.message
      }
    }
    draw()
  }
}

let playback
export async function replay(b, api) {
  const host = document.querySelector('#replay')
  const prev = playback?.project === b.project ? playback : null
  const state = (playback = {
    project: b.project,
    speed: prev?.speed ?? 1,
    selected: prev?.selected,
    playing: prev?.playing ?? false,
    items: prev?.items ?? [],
    next: prev?.next,
  })
  let timer
  const active = () => host.isConnected && state === playback
  function draw() {
    if (!active()) return
    clearTimeout(timer)
    const items = state.items
    if (!items.length) {
      host.innerHTML =
        '<article><h3>No recorded events yet</h3><p>Replay starts with changes made on v0.8.0 or later.</p></article>'
      return
    }
    const first = items[0],
      last = items.at(-1)
    const value = (e) =>
      e.frame.progress ??
      (e.frame.total ? Math.round((e.frame.done * 100) / e.frame.total) : 0)
    const x = (i) =>
      items.length === 1 ? 500 : (i * 1000) / (items.length - 1)
    const plot = items.map((e, i) => x(i) + ',' + (100 - value(e))).join(' ')
    host.innerHTML = `<article class="replay-player">
     <div class="row"><small>PROJECT REPLAY</small><time>${date(first.at)} → ${date(last.at)}</time></div>
     <div id="replay-frame"></div>
     <svg viewBox="0 -5 1000 112" preserveAspectRatio="none" aria-label="Progress over recorded events" role="img"><polygon points="0,105 ${plot} 1000,105" fill="currentColor" opacity=".09"/><polyline points="${plot}" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" fill="none"/><line y1="0" y2="105" stroke="currentColor" stroke-width="3"/></svg>
     <input type="range" min="0" max="${items.length - 1}" aria-label="Recorded event">
     <div class="row"><div class="team-controls"><button data-r="back" aria-label="Previous event">←</button><button data-r="play" class="primary">Play</button><button data-r="next" aria-label="Next event">→</button><select aria-label="Playback speed">${options({ 1: '1×', 2: '2×', 4: '4×' }, String(state.speed))}</select></div><time id="replay-counter"></time></div>
    </article><div class="row"><h2>History</h2>${state.next ? '<button data-r="older">Load earlier</button>' : ''}</div><div class="replay-history">${items
      .map(
        (e, i) =>
          `<button data-r="jump" data-index="${i}"><time>${date(e.at)}</time><small>${esc(label(e.type))}</small><b>${esc(e.title)}</b></button>`,
      )
      .reverse()
      .join('')}</div>`
    const q = (s) => host.querySelector(s)
    let index = items.findIndex((e) => state.selected === e.id)
    if (index < 0) index = items.length - 1
    function select(i, playing = false) {
      if (!active()) return
      clearTimeout(timer)
      index = Math.max(0, Math.min(items.length - 1, i))
      const e = items[index],
        f = e.frame
      state.selected = e.id
      state.playing = playing && index < items.length - 1
      q('#replay-frame').innerHTML =
        `<div class="row"><h3>${esc(e.title)}</h3><strong>${value(e)}%</strong></div><small>${esc(label(e.type))} · ${date(e.at)} ${esc(e.actor)}</small><p>${esc(e.detail)}</p>
     <div class="replay-stats"><span>${f.done}/${f.total} done</span><span>${f.active} active</span><span>${f.blocked} blocked</span><span>${f.progress == null ? 'Task completion' : 'Published progress'}</span></div>
     ${(e.actions ?? []).map((a) => '<p>↳ ' + esc(a.title) + ' · ' + esc(a.outcome) + '</p>').join('')}`
      q('line').setAttribute('x1', x(index))
      q('line').setAttribute('x2', x(index))
      q('input').value = index
      q('#replay-counter').textContent = index + 1 + ' / ' + items.length
      q('[data-r=play]').textContent = state.playing ? 'Pause' : 'Play'
      q('.current')?.classList.remove('current')
      const row = q('[data-index="' + index + '"]')
      row.classList.add('current')
      const list = q('.replay-history')
      if (
        row.offsetTop < list.scrollTop ||
        row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight
      )
        list.scrollTop = row.offsetTop
      if (state.playing)
        timer = setTimeout(() => select(index + 1, true), 1500 / state.speed)
    }
    q('input').oninput = (e) => select(Number(e.target.value))
    q('select').onchange = (e) => {
      state.speed = Number(e.target.value)
      select(index, state.playing)
    }
    host.onclick = (e) => {
      const btn = e.target.closest('[data-r]')
      if (!btn) return
      const op = btn.dataset.r
      if (op === 'older') return load(state.next)
      if (op === 'play')
        return select(index === items.length - 1 ? 0 : index, !state.playing)
      select(
        op === 'jump'
          ? Number(btn.dataset.index)
          : index + (op === 'next' ? 1 : -1),
      )
    }
    select(index, state.playing)
  }
  async function load(before) {
    try {
      const page = await api('timeline', {
        project: b.project,
        before,
        limit: 120,
      })
      if (!active()) return
      if (
        !before &&
        page.next &&
        state.items.length &&
        page.items.at(-1).id > state.items.at(-1).id
      ) {
        state.items = []
        state.next = page.next
        state.selected = undefined
      }
      const byId = new Map(
        [...state.items, ...page.items].map((item) => [item.id, item]),
      )
      state.items = [...byId.values()].sort((a, b) => a.id - b.id)
      if (before || !prev?.items.length) state.next = page.next
      draw()
    } catch (e) {
      if (active()) host.textContent = e.message
    }
  }
  if (state.items.length) draw()
  await load()
}
