import { chatPreview } from './team.js'
import { gallery, imagePicker } from './images.js'
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const layouts = [
  'auto',
  'note',
  'metrics',
  'checklist',
  'table',
  'code',
  'chat',
]
const accents = ['orange', 'green', 'blue', 'red']
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const format = (x) =>
  escape(typeof x === 'string' ? x : JSON.stringify(x, null, 2))
const option = (value, label, selected) =>
  `<option value="${escape(value)}" ${selected === value ? 'selected' : ''}>${escape(label)}</option>`
const preferences = new Map()
function catalog(b) {
  function labels(rows, field, key) {
    const names = new Map(rows.map((item) => [item.id, item[field]]))
    for (const card of b.cards)
      for (const id of card[key] ?? []) if (!names.has(id)) names.set(id, id)
    return new Map([...names].sort((a, b) => a[1].localeCompare(b[1])))
  }
  return {
    agents: labels(b.agents, 'name', 'agents'),
    tasks: labels(b.tasks, 'title', 'tasks'),
  }
}

function shape(content) {
  if (Array.isArray(content) && content.length && content.every(object))
    return 'table'
  if (object(content)) {
    const values = Object.values(content)
    if (values.length && values.every((v) => typeof v === 'boolean'))
      return 'checklist'
    if (
      values.length &&
      values.every((v) => v === null || typeof v !== 'object')
    )
      return 'metrics'
  }
  return typeof content === 'string' ? 'note' : 'code'
}
function cardBody({ content, layout }) {
  const mode = layout ?? shape(content)
  if (mode === 'table' && Array.isArray(content) && content.every(object)) {
    const fields = [...new Set(content.flatMap(Object.keys))]
    // Avoid expanding a large sparse object into millions of empty cells.
    if (fields.length && fields.length * content.length <= 3000)
      return `<div class="kc-scroll" tabindex="0"><table><thead><tr>${fields.map((k) => '<th scope="col">' + escape(k) + '</th>').join('')}</tr></thead><tbody>${content.map((item) => '<tr>' + fields.map((k) => '<td>' + (Object.hasOwn(item, k) ? format(item[k]) : '—') + '</td>').join('') + '</tr>').join('')}</tbody></table></div>`
  }
  if (mode === 'metrics' && object(content) && Object.keys(content).length)
    return (
      '<dl class="kc-stats">' +
      Object.entries(content)
        .map(
          ([k, v]) => `<div><dt>${escape(k)}</dt><dd>${format(v)}</dd></div>`,
        )
        .join('') +
      '</dl>'
    )
  if (mode === 'checklist') {
    const items = object(content)
      ? Object.entries(content)
      : Array.isArray(content)
        ? content.map((item) => [
            typeof item === 'string' ? item : JSON.stringify(item),
            false,
          ])
        : []
    if (items.length && items.every(([, value]) => typeof value === 'boolean'))
      return (
        '<ul class="kc-checks">' +
        items
          .map(
            ([k, v]) =>
              `<li><span aria-label="${v ? 'Complete' : 'Pending'}" class="${v ? 'checked' : ''}">${v ? '✓' : '○'}</span>${escape(k)}</li>`,
          )
          .join('') +
        '</ul>'
      )
  }
  return mode === 'note'
    ? `<p class="kc-note">${format(content)}</p>`
    : `<pre class="data">${format(content)}</pre>`
}

const matches = (card, filter) =>
  ['agents', 'tasks'].every(
    (key) => !filter[key] || card[key]?.includes(filter[key]),
  )
// On three-column screens, split a final row of 3 + 1 into 2 + 2.
// Explicit full-width tiles separate independent runs.
function paired(cards, filter) {
  const pairs = new Set()
  let run = []
  function flush() {
    if (run.length > 3 && run.length % 3 === 1)
      for (const index of run.slice(-4)) pairs.add(index)
    run = []
  }
  cards.forEach((card, i) => {
    if (!matches(card, filter)) return
    if (card.wide) flush()
    else run.push(i)
  })
  flush()
  return pairs
}
function render(card, i, labels, filter, b, pairs) {
  const project = b.project
  const remove = `<button type="button" class="kc-remove" data-action="cards-remove-${i}" aria-label="Remove ${escape(card.title)}">Remove</button>`
  const moves = `<div class="kc-moves"><span draggable="true" title="Drag to move">⠿ Move</span><button data-move="-1" aria-label="Move ${escape(card.title)} earlier">←</button><button data-move="1" aria-label="Move ${escape(card.title)} later">→</button></div>`
  if (card.layout === 'chat')
    return `<article class="kc-card ${pairs.has(i) ? 'kc-pair' : ''} ${card.wide ? 'kc-wide' : ''}" data-index="${i}" ${matches(card, filter) ? '' : 'hidden'}>${moves}<div class="kc-head"><h3>${escape(card.title)}</h3><small>Everyone</small><button data-action="cards-edit-${i}">Edit</button>${remove}</div>${chatPreview(b)}</article>`
  const tags = ['agents', 'tasks'].flatMap((key) =>
    (card[key] ?? []).map(
      (id) =>
        `<span title="${escape(id)}">${key === 'agents' ? '@' : '#'}${escape(labels[key].get(id))}</span>`,
    ),
  )
  return `<article class="kc-card ${pairs.has(i) ? 'kc-pair' : ''} ${accents.includes(card.accent) ? card.accent : ''} ${card.wide ? 'kc-wide' : ''}" data-index="${i}" ${matches(card, filter) ? '' : 'hidden'}>${moves}
   <div class="kc-head"><h3>${escape(card.title)}</h3><button type="button" data-action="cards-edit-${i}" title="Edit ${escape(card.id)}">Edit</button>${remove}</div>
   ${cardBody(card)}${gallery(project, card.images)}
   ${card.progress == null ? '' : `<div class="kc-meter"><progress aria-label="Progress" max="100" value="${escape(card.progress)}"></progress><strong>${escape(card.progress)}%</strong></div>`}
   ${tags.length > 3 ? '<details class="kc-linked"><summary>' + tags.length + ' linked agents and tasks</summary><div class="kc-tags">' + tags.join('') + '</div></details>' : tags.length ? '<div class="kc-tags">' + tags.join('') + '</div>' : ''}
  </article>`
}

let current
export function cardsView(b) {
  if (!b.settings.cards) return ''
  const labels = catalog(b)
  const filter = preferences.get(b.project) ?? {
    agents: '',
    tasks: '',
    view: 'grid',
  }
  for (const key of ['agents', 'tasks'])
    if (!labels[key].has(filter[key])) filter[key] = ''
  preferences.set(b.project, filter)
  const storageKey = 'kc-card-order:' + b.project
  const order = JSON.parse(localStorage.getItem(storageKey) || '[]')
  const rank = new Map(order.map((id, i) => [id, i]))
  const cards = [...b.cards].sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity),
  )
  current = { filter, cards, storageKey, project: b.project }
  const dropdown = (key) =>
    `<select data-kc-filter="${key}" aria-label="Filter cards by ${key}"><option value="">All ${key}</option>${[...labels[key]].map(([id, label]) => option(id, label, filter[key])).join('')}</select>`
  const pairs = paired(cards, filter)
  const count = b.cards.filter((card) => matches(card, filter)).length
  return `<section class="kc-section">
    <div class="kc-toolbar"><h2>Cards <small id="kc-count">${count}</small></h2>
    ${b.cards.length ? dropdown('agents') + dropdown('tasks') + `<div class="kc-switch">${['grid', 'list'].map((mode) => `<button type="button" data-kc-view="${mode}" aria-pressed="${mode === filter.view}">${mode}</button>`).join('')}</div>` : ''}
    ${cards.length > 1 ? '<button type="button" data-arrange aria-pressed="' + !!filter.arranging + '">' + (filter.arranging ? 'Done' : 'Arrange') + '</button>' : ''}
    <button type="button" data-action="cards-new">＋ New card</button></div>
    ${b.archivedCards?.length ? `<details class="kc-archive"><summary>Removed cards · ${b.archivedCards.length}</summary>
      ${b.archivedCards.map((card,i)=>`<div class="row"><div><b>${escape(card.title)}</b><p>Removed ${new Date(card.archivedAt).toLocaleString()}</p></div><button type="button" data-action="cards-restore-${i}">Restore</button></div>`).join('')}
    </details>` : ''}
    <div class="kc-cards" data-arranging="${!!filter.arranging}" data-view="${filter.view}">${cards.map((card, i) => render(card, i, labels, filter, b, pairs)).join('')}</div>
    ${b.cards.length ? `<p id="kc-none" ${count ? 'hidden' : ''}>No cards match these filters.</p>` : ''}
  </section>`
}

document.addEventListener('change', ({ target }) => {
  const key = target.dataset.kcFilter
  if (!key) return
  const { cards, filter } = current
  filter[key] = target.value
  const pairs = paired(cards, filter)
  let count = 0
  for (const el of document.querySelectorAll('.kc-card')) {
    el.classList.toggle('kc-pair', pairs.has(Number(el.dataset.index)))
    el.hidden = !matches(cards[el.dataset.index], filter)
    if (!el.hidden) count++
  }
  document.querySelector('#kc-count').textContent = count
  document.querySelector('#kc-none').hidden = !!count
})
function move(tile, destination) {
  if (!destination || destination === tile) return
  const grid = tile.parentElement
  const tiles = Array.from(grid.children)
  const from = tiles.indexOf(tile),
    to = tiles.indexOf(destination)
  if (from < 0 || to < 0) return
  if (from < to) destination.after(tile)
  else destination.before(tile)
  const ordered = Array.from(
    grid.children,
    (el) => current.cards[el.dataset.index],
  )
  localStorage.setItem(
    current.storageKey,
    JSON.stringify(ordered.map((c) => c.id)),
  )
  const pairs = paired(ordered, current.filter)
  Array.from(grid.children).forEach((el, i) =>
    el.classList.toggle('kc-pair', pairs.has(i)),
  )
  tile.scrollIntoView({ block: 'nearest' })
}
let dragging
document.addEventListener('dragstart', (e) => {
  if (!e.target.closest('.kc-moves')) return
  dragging = e.target.closest('.kc-card')
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', dragging.querySelector('h3').textContent)
})
document.addEventListener('dragover', (e) => {
  const tile = e.target.closest('.kc-card')
  if (!dragging || !tile) return
  e.preventDefault()
  if (!tile.classList.contains('kc-drop')) {
    document.querySelector('.kc-drop')?.classList.remove('kc-drop')
    tile.classList.add('kc-drop')
  }
})
document.addEventListener('drop', (e) => {
  if (!dragging) return
  e.preventDefault()
  if (dragging.isConnected) move(dragging, e.target.closest('.kc-card'))
})
document.addEventListener('dragend', () => {
  dragging = null
  document.querySelector('.kc-drop')?.classList.remove('kc-drop')
})
document.addEventListener('click', ({ target }) => {
  if (target.hasAttribute('data-arrange')) {
    const on = (current.filter.arranging = !current.filter.arranging)
    document.querySelector('.kc-cards').dataset.arranging = String(on)
    target.setAttribute('aria-pressed', String(on))
    target.textContent = on ? 'Done' : 'Arrange'
    return
  }
  if (target.dataset.move) {
    const tiles = Array.from(
      document.querySelectorAll('.kc-card:not([hidden])'),
    )
    const tile = target.closest('.kc-card')
    move(tile, tiles[tiles.indexOf(tile) + Number(target.dataset.move)])
    target.focus({ preventScroll: true })
    return
  }
  const view = target.dataset.kcView
  if (!view) return
  current.filter.view = view
  document.querySelector('.kc-cards').dataset.view = view
  for (const button of document.querySelectorAll('[data-kc-view]'))
    button.setAttribute('aria-pressed', button.dataset.kcView === view)
})

export function cardsAction(action, { api, project, board, modal }) {
  const [, operation, index] = action.split('-')
  if (operation === 'remove' || operation === 'restore') {
    const remove = operation === 'remove'
    const target = remove ? current.cards[index] : board.archivedCards[index]
    if (!target) return
    const label = remove ? 'Remove card' : 'Restore card'
    return modal(
      label,
      '<h3>' + escape(target.title) + '</h3><p>' +
        (remove
          ? 'This hides the card, including future updates. Linked tasks, reports and files stay intact. You can restore it under Removed cards.'
          : 'The latest version of this card will reappear on the dashboard.') +
        '</p>',
      () => api(remove ? 'remove_card' : 'restore_card', { project, agent: 'human', id: target.id }),
      label,
    )
  }
  const existing = action !== 'cards-new'
  const card = existing
    ? current.cards[Number(action.split('-')[2])]
    : { content: '' }
  if (!card) return
  const labels = catalog(board)
  const filter = preferences.get(project)
  const selection = (key) =>
    labels[key].size
      ? `<fieldset class="kc-links"><legend>${key}</legend>${[...labels[key]].map(([id, label], i) => `<label><input type="checkbox" name="${key}-${i}" ${(existing ? card[key]?.includes(id) : filter?.[key] === id) ? 'checked' : ''}>${escape(label)}${label !== id ? ' · ' + escape(id) : ''}</label>`).join('')}</fieldset>`
      : ''
  const dropdown = (name, title, choices, selected) =>
    `<label>${title}<select name="${name}">${choices.map((v) => option(v, v[0].toUpperCase() + v.slice(1), selected)).join('')}</select></label>`
  modal(
    existing ? 'Edit card' : 'New card',
    `
    <label>Title<input name="title" maxlength="100" required value="${escape(card.title ?? '')}"></label>
    <div class="kc-fields">${dropdown('layout', 'Layout', layouts, card.layout ?? 'auto')}${dropdown('accent', 'Accent', accents, card.accent ?? 'orange')}
    <label>Progress (%)<input type="number" min="0" max="100" name="progress" value="${escape(card.progress ?? '')}"></label></div>
    ${dropdown('format', 'Content format', ['text', 'JSON'], typeof card.content === 'string' ? 'text' : 'JSON')}
    <label>Content<textarea name="content" spellcheck="false">${format(card.content)}</textarea></label>
    <p>Chat shows the latest messages from Everyone. For JSON, use key-value pairs for metrics, true or false for checks, or an array of objects for a table.</p>
    <label class="kc-width"><input type="checkbox" name="wide" ${card.wide ? 'checked' : ''}>Full width</label>
    ${imagePicker(board, card.images)}${selection('agents')}${selection('tasks')}
  `,
    async (data) => {
      let content = data.content
      if (data.layout === 'chat') {
        content = 'Everyone'
        data.format = 'text'
      } else if (!content.trim()) throw Error('Enter card content.')
      if (data.format === 'JSON') {
        try {
          content = JSON.parse(content)
        } catch {
          throw Error('Invalid JSON. Check quotes, brackets and commas.')
        }
      }
      if (['metrics', 'checklist', 'table'].includes(data.layout)) {
        const valid =
          data.layout === 'metrics'
            ? object(content) && Object.keys(content).length
            : data.layout === 'checklist'
              ? (Array.isArray(content) &&
                  content.length &&
                  content.every((v) => typeof v === 'string')) ||
                shape(content) === 'checklist'
              : shape(content) === 'table'
        if (!valid)
          throw Error('Use JSON matching the selected layout, or choose Auto.')
      }
      const selected = (key) =>
        [...labels[key].keys()].filter((_, i) => data[key + '-' + i])
      await api('publish_card', {
        project,
        agent: 'human',
        id: card.id ?? crypto.randomUUID(),
        title: data.title,
        content,
        accent: data.accent,
        layout: data.layout === 'auto' ? undefined : data.layout,
        wide: !!data.wide,
        progress: data.progress === '' ? undefined : Number(data.progress),
        images: Object.keys(data)
          .filter((k) => k.startsWith('img:'))
          .map((k) => data[k]),
        agents: selected('agents'),
        tasks: selected('tasks'),
      })
      if (filter) {
        filter.agents = ''
        filter.tasks = ''
      }
    },
    existing ? 'Save changes' : 'Publish card',
  )
}
