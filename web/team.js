import { gallery, imagePicker } from './images.js'
const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const time = (d) =>
  '<time>' +
  escape(
    new Date(d).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }),
  ) +
  '</time>'
const action = (id, label, klass = '') =>
  `<button type="button" data-action="team-${id}" class="${klass}">${label}</button>`
const row = (...items) => `<div class="row">${items.join('')}</div>`
const empty = (message) => `<p class="empty">${message}</p>`
const input = (key, label, value = '') =>
  `<label>${label}<input required name="${key}" maxlength="100" value="${escape(value)}"></label>`
const note = (label) =>
  `<label>${label}<textarea autofocus name="text" required maxlength="200000"></textarea></label>`
const swatches = [
  '#ffa765',
  '#7cdfbb',
  '#93bfff',
  '#fda0aa',
  '#d1a3ff',
  '#d4e682',
  '#76d8eb',
  '#ffdf89',
]
const portrait = (agent) =>
  Number.isInteger(agent.avatar) && agent.avatar >= 0 && agent.avatar < 16
    ? agent.avatar
    : Array.from(String(agent.id)).reduce(
        (n, c) => (n * 31 + c.codePointAt(0)) % 16,
        7,
      )

// Tiny robot portraits use integer paths so the pixels stay sharp without remote assets.
export function avatar(agent) {
  const n = portrait(agent)
  const antenna = [
    'M7 1h2v4H7zM6 1h4v2H6z',
    'M3 2h2v3H3zM11 2h2v3h-2z',
    'M4 2h8v3H4zM2 1h2v3H2z',
    'M2 1h2v2H2zM12 1h2v2h-2zM4 3h8v2H4z',
  ][n % 4]
  const eyes =
    n < 8
      ? 'M5 7h2v2H5zM9 7h2v2H9z'
      : 'M4 8h1V7h2v1H5v1H4zM9 7h2v1H9zM11 8h1v1h-1z'
  return `<svg class="team-avatar" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges" fill="${swatches[n % 8]}"><rect width="16" height="16" fill="#14141e"/><rect width="16" height="16" opacity=".16"/><path d="${antenna}M3 4h10v1h1v6h-1v1H3v-1H2V5h1zM0 6h1v4H0zM15 6h1v4h-1zM5 13h6v1h2v2H3v-2h2z"/><path d="M3 6h10v4H3z" fill="#14141e"/><path d="${eyes}" fill="#fff"/></svg>`
}
const agentFor = (b, id) =>
  id === 'human'
    ? (b.human ?? { id, name: 'You' })
    : (b.agents.find((a) => a.id === id) ??
      b.retired?.find((a) => a.id === id) ?? { id, name: 'Unregistered agent' })
const directories = new WeakMap()
function directory(b) {
  if (directories.has(b)) return directories.get(b)
  const names = new Map()
  for (const agent of b.agents) {
    const name = agent.name.toLowerCase()
    if (!names.has(name)) names.set(name, [])
    names.get(name).push(agent.id)
  }
  for (const ids of names.values()) ids.sort()
  const options = [...names.keys()]
    .sort((a, z) => z.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const pattern = options.length
    ? new RegExp(
        '(?<![\\p{L}\\p{N}_.@-])@(' +
          options.join('|') +
          ')(?![\\p{L}\\p{N}_-])',
        'giu',
      )
    : null
  const result = { names, pattern }
  directories.set(b, result)
  return result
}
function handle(b, id) {
  const a = agentFor(b, id)
  const duplicates = directory(b).names.get(a.name.toLowerCase())
  return (
    '@' +
    a.name +
    (duplicates?.length > 1 && duplicates.includes(id)
      ? ' · ' + (a.role || 'Agent') + ' ' + (duplicates.indexOf(id) + 1)
      : '')
  )
}
// Preserve the user's text. Only registered, unambiguous display names resolve automatically.
function resolve(b, text, selected, render = false) {
  const { names, pattern } = directory(b)
  const targets = new Set(selected),
    inline = new Set()
  let cursor = 0,
    html = ''
  if (pattern && text.includes('@'))
    for (const match of text.matchAll(pattern)) {
      const ids = names.get(match[1].toLowerCase()) ?? []
      const chosen = ids.filter((id) => targets.has(id))
      if (!render && ids.length > 1 && !chosen.length)
        throw Error(
          'More than one agent uses @' +
            match[1] +
            '. Select the intended agent in Mention.',
        )
      const id =
        chosen.length === 1
          ? chosen[0]
          : ids.length === 1 && !render
            ? ids[0]
            : null
      if (!id) continue
      targets.add(id)
      inline.add(id)
      if (render) {
        html +=
          escape(text.slice(cursor, match.index)) + mentions(b, [id]).trimEnd()
        cursor = match.index + match[0].length
      }
    }
  if (render)
    return (
      mentions(
        b,
        [...targets].filter((id) => !inline.has(id)),
      ) +
      html +
      escape(text.slice(cursor))
    )
  return [...targets]
}
function author(b, id) {
  const a = agentFor(b, id)
  return `<span class="team-author">${avatar(a)}<b>${escape(a.name)}</b></span>`
}
function team(b) {
  const manager = b.members?.find((m) => m.role === 'manager')?.agent
  const retired = b.retired?.length
    ? '<details><summary>Retired agents (' +
      b.retired.length +
      ')</summary>' +
      b.retired
        .map(
          (a) =>
            '<article>' +
            row(author(b, a.id), time(a.updated)) +
            '<p>' +
            escape(a.reason || 'Removed from the active roster') +
            '</p></article>',
        )
        .join('') +
      '</details>'
    : ''
  const agents = b.agents.map(
    (a, i) => `<article>
 ${row(author(b, a.id), '<small>' + escape(a.status) + '</small>')}
 <p>${escape(handle(b, a.id))} · ${escape(a.role)}</p>
 ${a.wake ? '<div class="wake-state">' + escape(a.wake.provider) + ' · ' + escape(a.wake.state) + '<br>' + escape(a.wake.detail ?? '') + '</div>' : ''}
 <p>${escape(a.detail)}</p><div>${escape(a.progress)}%<progress value="${escape(a.progress)}" max="100"></progress></div>
 <div class="team-controls">${action('profile-' + i, 'Profile')}${b.settings.chat ? action('dm-' + i, 'Message') : ''}${b.settings.steering ? action('steer-' + i, 'Steer', 'primary') : ''}${b.retired && a.id !== manager ? action('retire-' + i, 'Remove') : ''}</div></article>`,
  )
  const directives = b.directives.map(
    (d) => `<article>
 ${row(author(b, d.to), time(d.updated))}
 <small>${d.status === 'acknowledged' ? 'Acknowledged' : 'Pending'}</small>
 <p>${escape(d.text)}</p>${d.reply ? '<blockquote>' + escape(d.reply) + '</blockquote>' : ''}</article>`,
  )
  return (
    '<h2>Agents</h2>' +
    (agents.length
      ? '<div class="grid">' + agents.join('') + '</div>'
      : empty('Agents appear here after they register their status.')) +
    retired +
    (b.settings.steering
      ? '<h2>Steering requests</h2>' +
        (directives.length
          ? directives.join('')
          : empty(
              'Select Steer on an agent to send a request. Agents collect these when they check their inbox.',
            ))
      : '')
  )
}

function mentionPicker(b, selected = new Set()) {
  if (!b.agents.length) return ''
  return (
    '<fieldset class="team-tags"><legend>Tag agents</legend>' +
    b.agents
      .map(
        (agent, i) =>
          `<label><input type="checkbox" name="mention${i}" ${selected.has(agent.id) ? 'checked' : ''}><span>${avatar(agent)}${escape(handle(b, agent.id))}</span></label>`,
      )
      .join('') +
    '</fieldset>'
  )
}
function mentions(b, ids = []) {
  return ids
    .map((id) => `<span class="team-tag">${escape(handle(b, id))}</span> `)
    .join('')
}
const selections = new Map()
export function selectEveryone(project) {
  selections.set(project, 'all')
}
export function chatPreview(b) {
  if (!b.settings.chat)
    return '<p>Team chat is disabled in Project settings.</p>'
  const messages = b.events
    .filter((e) => e.kind === 'message' && e.to === 'all')
    .slice(0, 3)
    .reverse()
  return `<div class="kc-conversation">${messages.map((e) => `<div class="kc-preview">${avatar(agentFor(b, e.from))}<div><div class="row"><b>${escape(agentFor(b, e.from).name)}</b>${time(e.updated)}</div><p>${resolve(b, e.text.slice(0, 300), e.mentions, true)}</p></div></div>`).join('') || '<p>No messages yet.</p>'}<button data-action="open-chat">Reply in Everyone ↗</button></div>`
}
const drafts = new Map()
const emojis = ['👍', '❤️', '🎉', '👀', '✅']
function quote(b, seq) {
  const event = b.events.find((e) => e.seq === seq)
  return event
    ? '<blockquote><b>' +
        escape(agentFor(b, event.from).name) +
        '</b> · ' +
        escape(event.text.slice(0, 120)) +
        (event.text.length > 120 ? '…' : '') +
        '</blockquote>'
    : '<blockquote>Earlier message #' + escape(seq) + '</blockquote>'
}
function messageRow(b, e, archived) {
  const controls = emojis
    .map((emoji, index) => {
      const people = e.reactions?.[emoji] ?? []
      const names = people.map((id) => agentFor(b, id).name).join(', ')
      if (archived)
        return people.length
          ? '<span title="' +
              escape(names) +
              '">' +
              emoji +
              ' ' +
              people.length +
              '</span>'
          : ''
      return `<button type="button" class="${people.length ? 'reacted' : ''}" aria-pressed="${people.includes('human')}" title="${escape(names || 'React with ' + emoji)}" data-action="team-react-${Number(e.seq)}-${index}">${emoji}${people.length ? ' ' + people.length : ''}</button>`
    })
    .join('')
  const id = 'MSG-' + e.seq
  const linked = b.tasks?.some((t) => t.id === id)
  const task =
    e.from !== 'human' ||
    (!linked && !b.requests?.some((item) => item.seq === e.seq))
      ? ''
      : linked
        ? '<small>Task ' + escape(id) + '</small>'
        : '<button type="button" data-action="assign-' +
          Number(e.seq) +
          '">Create task</button>'
  const seen = (e.seenBy ?? []).map((id) => agentFor(b, id).name).join(', ')
  const receipt = seen
    ? '✓✓ Seen by ' + escape(seen)
    : e.from === 'human'
      ? '✓ Sent'
      : ''
  return `<div class="team-line" ${e.from !== 'human' && !e.seenBy?.includes('human') ? 'data-unread="' + Number(e.seq) + '"' : ''}>${row(author(b, e.from), time(e.updated))}<div class="team-content">${e.replyTo ? quote(b, e.replyTo) : ''}<p>${resolve(b, e.text, e.mentions, true)}</p>${gallery(b.project, e.images)}<div class="team-reactions">${controls}${archived ? '' : action('reply-' + Number(e.seq), 'Reply')}${task}<span class="team-receipt">${receipt}</span></div></div></div>`
}
function composer(b, room, draft) {
  return `<div class="team-compose">
 <div class="team-answer"></div>
 <textarea aria-label="Message ${escape(room.label)}" placeholder="Message ${escape(room.label)} · Type @Name to tag" maxlength="200000" rows="2"></textarea>
 ${imagePicker(b, draft.images)}<div class="team-selected"></div>
 <div class="team-tools">${b.agents.length ? action('tags', '@ Mention') : ''}<span>Shift + Enter for a new line</span>${action('submit', 'Send ↗', 'primary')}</div>
 <div class="team-picker" ${draft.open ? '' : 'hidden'}>${mentionPicker(b, draft.tags)}</div>
 <div role="alert" class="team-error"></div>
 </div>`
}
let observer
export function stopReading() {
  observer?.disconnect()
  observer = null
}
function observeMessages(log, project, api) {
  const watcher = new IntersectionObserver((entries) => {
    if (watcher !== observer || document.hidden) return
    const visible = entries.filter(
      (e) => e.target.isConnected && e.intersectionRatio > 0,
    )
    if (!visible.length) return
    api('mark_seen', {
      project,
      agent: 'human',
      seqs: visible.map((e) => Number(e.target.dataset.unread)),
    })
      .then(() => visible.forEach((e) => watcher.unobserve(e.target)))
      .catch(() => {})
  })
  observer = watcher
  for (const el of log.querySelectorAll('[data-unread]')) watcher.observe(el)
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && observer)
    for (const el of document.querySelectorAll('.team-scroll [data-unread]')) {
      observer.unobserve(el)
      observer.observe(el)
    }
})
function mount(b, room, key, draft, { api, refresh }) {
  if (typeof document === 'undefined') return
  const old = document.querySelector('.team-chat')
  const same = old?.dataset.room === key
  const previous = same ? old.querySelector('textarea') : null
  const focused = previous && previous === document.activeElement
  const start = previous?.selectionStart,
    end = previous?.selectionEnd
  const scroll = same ? old.querySelector('.team-scroll').scrollTop : 0
  queueMicrotask(() => {
    const root = document.querySelector('.team-chat')
    if (!root || root.dataset.room !== key) return
    const q = (s) => root.querySelector(s)
    const log = q('.team-scroll')
    log.scrollTop = scroll
    observeMessages(log, b.project, api)
    const area = q('textarea')
    if (!area) return
    const submit = q('[data-action="team-submit"]')
    const update = () => {
      q('.team-answer').innerHTML = draft.reply
        ? quote(b, draft.reply) + action('cancel', 'Cancel reply')
        : ''
      q('.team-selected').innerHTML = mentions(b, [...draft.tags])
      q('.team-error').textContent = draft.error ?? ''
      submit.disabled = draft.busy || !draft.text.trim()
    }
    const typing = () => {
      const active = (b.typing ?? []).filter(
        (t) =>
          t.from !== 'human' &&
          Date.now() - t.updated < 7000 &&
          (t.to === room.to || (t.to === 'human' && t.from === room.to)),
      )
      q('.team-typing').textContent = active.length
        ? active.map((t) => agentFor(b, t.from).name).join(', ') +
          (active.length === 1 ? ' is' : ' are') +
          ' typing…'
        : ''
      if (active.length)
        setTimeout(
          () => {
            if (root.isConnected) typing()
          },
          Math.max(
            50,
            Math.min(...active.map((t) => t.updated + 7000 - Date.now())),
          ),
        )
    }
    typing()
    const signal = (active) => {
      clearTimeout(draft.idle)
      if (active) draft.idle = setTimeout(() => signal(false), 4300)
      if (active ? Date.now() - draft.lastSignal < 3000 : !draft.lastSignal)
        return
      draft.lastSignal = active ? Date.now() : 0
      api('typing', {
        project: b.project,
        from: 'human',
        to: room.to,
        active,
      }).catch(() => {})
    }
    area.value = draft.text
    const attachments = q('.attachments')
    if (attachments)
      attachments.onchange = () => {
        draft.images = [...attachments.querySelectorAll('input:checked')].map(
          (i) => i.value,
        )
      }
    area.oninput = () => {
      draft.text = area.value
      submit.disabled = draft.busy || !draft.text.trim()
      signal(Boolean(draft.text.trim()))
    }
    area.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        submit.click()
      }
    }
    q('.team-picker').onchange = () => {
      draft.tags = new Set(
        b.agents
          .filter((a, i) => q('[name="mention' + i + '"]').checked)
          .map((a) => a.id),
      )
      update()
    }
    root.onclick = async (event) => {
      const id = event.target.closest('[data-action]')?.dataset.action
      if (!id?.startsWith('team-')) return
      const [, cmd, seq, index] = id.split('-')
      if (!['submit', 'reply', 'cancel', 'react', 'tags'].includes(cmd)) return
      event.stopPropagation()
      draft.error = ''
      try {
        if (cmd === 'react') {
          await api('react', {
            project: b.project,
            agent: 'human',
            seq: Number(seq),
            emoji: emojis[index],
          })
          await refresh()
          return
        }
        if (cmd === 'tags') {
          draft.open = !draft.open
          q('.team-picker').hidden = !draft.open
          return
        }
        if (cmd === 'reply' || cmd === 'cancel') {
          draft.reply = cmd === 'reply' ? Number(seq) : undefined
          update()
          area.focus()
          return
        }
        if (!draft.text.trim() || draft.busy) return
        const payload = {
          project: b.project,
          from: 'human',
          to: room.to,
          text: draft.text,
          mentions: resolve(b, draft.text, draft.tags),
          images: draft.images,
          replyTo: draft.reply,
        }
        draft.busy = true
        submit.disabled = true
        signal(false)
        try {
          await api('message', payload)
          if (draft.text === payload.text) {
            draft.text = ''
            draft.images = []
            draft.reply = undefined
            draft.open = false
            draft.tags.clear()
          }
        } finally {
          draft.busy = false
        }
        if (root.isConnected) {
          log.scrollTop = 0
          area.value = draft.text
          q('.team-picker').hidden = !draft.open
          if (!draft.tags.size)
            q('.team-picker')
              .querySelectorAll('input')
              .forEach((input) => (input.checked = false))
          update()
          area.focus()
        }
        await refresh()
      } catch (err) {
        draft.error = err.message
        update()
      }
    }
    update()
    if (focused) {
      area.focus({ preventScroll: true })
      area.setSelectionRange(start, end)
      area.scrollTop = previous.scrollTop
    }
  })
}
function chat(b, ctx) {
  const rooms = [
    { to: 'all', label: 'Everyone' },
    ...b.groups.map((g, index) => ({
      to: '#' + g.id,
      label: '# ' + g.name,
      group: g,
      index,
    })),
    ...b.agents.map((a) => ({ to: a.id, label: handle(b, a.id) })),
  ]
  for (const event of b.events) {
    if (event.kind !== 'message') continue
    const id = event.to === 'human' ? event.from : event.to
    if (!rooms.some((r) => r.to === id))
      rooms.push({ to: id, label: handle(b, id) })
  }
  const room = rooms.find((r) => r.to === selections.get(b.project)) ?? rooms[0]
  const messages = b.events.filter(
    (e) =>
      e.kind === 'message' &&
      (e.to === room.to || (e.from === room.to && e.to === 'human')),
  )

  const key = JSON.stringify([b.project, room.to])
  if (!drafts.has(key))
    drafts.set(key, { text: '', tags: new Set(), lastSignal: 0 })
  const draft = drafts.get(key)
  mount(b, room, key, draft, ctx)
  const archived = b.retired?.some((a) => a.id === room.to)
  const log = messages.map((e) => messageRow(b, e, archived)).join('')
  const recipients = room.group?.members.map((id) => handle(b, id)).join(', ')
  return `<div class="team-chat" data-room="${escape(key)}">
 <article class="team-rooms"><small>CHANNELS</small>
 ${rooms
   .filter((r) => r.group || r.to === 'all')
   .map((r) =>
     action(
       'room-' + encodeURIComponent(r.to),
       escape(r.label),
       r === room ? 'selected' : '',
     ),
   )
   .join('')}
 ${action('group', '＋ New group')}<small>DIRECT</small>
 ${rooms
   .filter((r) => !r.group && r.to !== 'all')
   .map((r) =>
     action(
       'room-' + encodeURIComponent(r.to),
       avatar(agentFor(b, r.to)) + escape(r.label),
       r === room ? 'selected' : '',
     ),
   )
   .join('')}</article>
 <article class="team-log">
 ${row('<h2>' + escape(room.label) + '</h2>', room.group ? action('group-' + room.index, 'Edit group') : '')}
 ${recipients ? '<p>' + escape(recipients) + '</p>' : ''}
 <div class="team-scroll">${log || empty('No recent messages here.')}</div>
 <div class="team-typing" role="status"></div>
 ${archived ? '<p>This agent was removed. Conversation history is read-only.</p>' : composer(b, room, draft)}<p class="team-visibility">Visible to project members</p>
 </article></div>`
}
export function teamView(tab, b, ctx = {}) {
  if (tab === 'Team') return team(b)
  if (tab === 'Chat' && b.settings.chat) return chat(b, ctx)
  if (tab === 'Board' && b.settings.posts) {
    return (
      row('<h2>Announcements</h2>', action('post', '＋ New post', 'primary')) +
      (b.posts.length
        ? b.posts
            .map(
              (p) =>
                `<article>${row(p.rule ? 'Automation' : author(b, p.from), time(p.updated))}<h3>${escape(p.title)}</h3><p>${escape(p.text)}</p></article>`,
            )
            .join('')
        : empty('Share decisions and announcements with the whole project.'))
    )
  }
  return ''
}

export function teamAction(
  actionId,
  { board: b, api, modal, project, refresh },
) {
  const [, key, ...parts] = actionId.split('-')
  const param = decodeURIComponent(parts.join('-'))
  const a = b.agents[param]
  const send = (name, args) => api(name, { project, ...args })
  if (key === 'retire' && a) {
    return modal(
      'Remove ' + a.name + '?',
      '<p>This permanently retires @' +
        escape(a.id) +
        ' and removes the agent from groups. Their messages, completed work and history remain. Direct reports move to the project manager.</p><p>Resolve open assignments, steering and reviews and disconnect any local runner first.</p><label>Reason (optional)<input name="reason" maxlength="100"></label>',
      (data) =>
        send('remove_agent', {
          agent: 'human',
          member: a.id,
          reason: data.reason.trim() || undefined,
        }),
      'Remove agent',
    )
  }
  if (key === 'room') {
    selections.set(project, param)
    document.querySelector('.team-chat').outerHTML = chat(b, { api, refresh })
  }
  if (key === 'send' || key === 'dm') {
    const to = a && key === 'dm' ? a.id : param
    const recipient =
      to === 'all'
        ? 'Everyone'
        : to.startsWith('#')
          ? b.groups.find((g) => '#' + g.id === to)?.name
          : agentFor(b, to).name
    modal(
      'Message ' + recipient,
      note('Message') + mentionPicker(b) + '<p>Visible to project members.</p>',
      async (d) => {
        const mentions = b.agents
          .filter((agent, i) => d['mention' + i])
          .map((agent) => agent.id)
        await send('message', {
          text: d.text,
          from: 'human',
          to,
          mentions: resolve(b, d.text, mentions),
        })
        selections.set(project, to)
      },
      'Send',
    )
  }
  if (key === 'steer' && a) {
    modal(
      'Steer ' + a.name,
      note('What should change?') +
        '<p>The agent will receive this on its next inbox check. Track acknowledgment under Team.</p>',
      (d) => send('steer', { ...d, to: a.id }),
      'Send request',
    )
  }
  if (key === 'profile' && a) {
    const choices = Array.from(
      { length: 16 },
      (_, i) =>
        `<label><input aria-label="Portrait ${i + 1}" type="radio" name="avatar" value="${i}" ${portrait(a) === i ? 'checked' : ''}>${avatar({ avatar: i })}</label>`,
    )
    modal(
      'Agent profile',
      input('name', 'Display name', a.name) +
        '<p>' +
        escape(handle(b, a.id)) +
        '</p><fieldset class="team-portraits"><legend>Portrait</legend>' +
        choices.join('') +
        '</fieldset>',
      (d) =>
        send('profile', { id: a.id, name: d.name, avatar: Number(d.avatar) }),
    )
  }
  if (key === 'group') {
    const g = b.groups[param]
    const members = [
      ...new Set([...b.agents.map((a) => a.id), ...(g?.members ?? [])]),
    ]
    const fields = members.map(
      (id, i) =>
        `<label><input name="member${i}" type="checkbox" ${g?.members.includes(id) ? 'checked' : ''}> ${escape(handle(b, id))}</label>`,
    )
    modal(
      g ? 'Edit group' : 'New group',
      input('name', 'Group name', g?.name) +
        '<fieldset class="team-members"><legend>Agents</legend>' +
        (fields.join('') || 'Register agents before creating a group.') +
        '</fieldset>',
      async (d) => {
        const selected = members.filter((_, i) => d['member' + i])
        if (!selected.length) throw Error('Select at least one agent.')
        const id = g?.id ?? crypto.randomUUID()
        await send('group', { id, name: d.name, members: selected })
        selections.set(project, '#' + id)
      },
    )
  }
  if (key === 'post') {
    modal(
      'New announcement',
      input('title', 'Title') + note('Announcement'),
      (d) => send('post', { ...d, id: crypto.randomUUID(), from: 'human' }),
      'Publish',
    )
  }
}
