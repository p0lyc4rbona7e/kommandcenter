const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const person = (b, id) =>
  esc(
    id === 'human'
      ? (b.human?.name ?? 'You')
      : (b.agents.find((a) => a.id === id)?.name ?? 'Former member'),
  )
const button = (action, label, style = '') =>
  `<button type="button" class="${style}" data-action="compare-${action}">${label}</button>`
const sides = ['before', 'after']
const label = (side) => (side === 'before' ? 'Before' : 'After')
const time = (t) => esc(new Date(t).toLocaleString())
let state
function selection(b) {
  const item =
    b.comparisons?.find((c) => c.id === state?.id) ?? b.comparisons?.[0]
  if (!state || state.project !== b.project || state.id !== item?.id) {
    state = {
      id: item?.id,
      project: b.project,
      mode: 'slider',
      split: 50,
      active: null,
    }
  }
  return item
}
function frame(item, side) {
  return `<div class="compare-image compare-${side}">
 <button type="button" class="compare-target" data-action="compare-pin-${side}" aria-label="Annotate ${label(side)} image" disabled><img alt="${esc(item[side].path)}"></button>
 ${item.annotations.map((a, i) => (a.side === side ? `<button type="button" class="compare-pin ${a.resolved ? 'resolved' : ''}" title="${esc(a.text)}" aria-label="Show note ${i + 1}" data-action="compare-jump-${i}">${i + 1}</button>` : '')).join('')}
 </div>`
}
function note(b, a, i) {
  return `<article class="compare-note ${a.resolved ? 'resolved' : ''}" data-note="${i}">
 <div class="row">${button('note-' + i, '#' + (i + 1) + ' · ' + label(a.side))}<small>${a.resolved ? 'Resolved' : 'Open'}</small></div>
 <p>${esc(a.text)}</p><div class="row"><b>${person(b, a.agent)}</b><time>${time(a.created)}</time></div>
 ${a.updatedBy ? '<p>Last updated by ' + person(b, a.updatedBy) + '</p>' : ''}
 ${button('resolve-' + i, a.resolved ? 'Reopen' : 'Resolve')}</article>`
}
const pinPosition = (n) =>
  'clamp(var(--thumb) / 2, ' + n * 100 + '%, 100% - var(--thumb) / 2)'
function draw(root, item) {
  const slider = state.mode === 'slider'
  root.querySelector('.compare-stage').dataset.mode = state.mode
  const range = root.querySelector('input[type=range]')
  range.value = state.split
  range.closest('label').hidden = !slider
  root.style.setProperty('--split', state.split + '%')
  for (const mode of ['slider', 'pair'])
    root
      .querySelector('[data-action="compare-' + mode + '"]')
      .setAttribute('aria-pressed', String(state.mode === mode))
  for (const [i, a] of item.annotations.entries()) {
    const pin = root.querySelector(
      '.compare-pin[data-action="compare-jump-' + i + '"]',
    )
    pin.style.left = pinPosition(a.x)
    pin.style.top = pinPosition(a.y)
    pin.hidden =
      slider &&
      (a.side === 'before' ? a.x * 100 > state.split : a.x * 100 <= state.split)
    pin.classList.toggle('chosen', a.id === state.active)
    root
      .querySelector('[data-note="' + i + '"]')
      .classList.toggle('chosen', a.id === state.active)
  }
}
function mount(b, item, ctx) {
  if (typeof document === 'undefined') return
  const current = state
  queueMicrotask(() => {
    const root = document.querySelector('.compare-panel')
    if (!root || current !== state) return
    root.querySelector('select').onchange = (e) => {
      const target = b.comparisons[e.target.value]
      if (!target) return
      state = { ...state, id: target.id, images: null, active: null }
      root.outerHTML = compareView(b, ctx)
    }
    root.querySelector('input[type=range]').oninput = (e) => {
      state.split = Number(e.target.value)
      draw(root, item)
    }
    draw(root, item)
    const error = root.querySelector('.compare-error')
    current.images ??= Promise.all(
      sides.map((side) =>
        ctx.api('comparison_image', { project: b.project, id: item.id, side }),
      ),
    )
    current.images
      .then((images) => {
        if (!root.isConnected || state !== current) return
        const elements = sides.map((side) =>
          root.querySelector('.compare-' + side + ' img'),
        )
        elements.forEach((img, index) => {
          const picture = images[index]
          if (!/^image\/(jpeg|png|webp|gif)$/.test(picture.mime))
            throw Error('Unsupported image.')
          img.onload = () => {
            img.parentElement.disabled = false
            const [first, last] = elements
            if (
              first.naturalWidth &&
              last.naturalWidth &&
              first.naturalWidth * last.naturalHeight !==
                last.naturalWidth * first.naturalHeight
            )
              error.textContent =
                'Different aspect ratios. Images align at the top. Choose Side by side to see both in full.'
          }
          img.onerror = () => {
            error.textContent = 'This image could not be displayed.'
          }
          img.src = 'data:' + picture.mime + ';base64,' + picture.content
          img.parentElement.onclick = (event) => {
            event.stopPropagation()
            const bounds = img.getBoundingClientRect()
            const clamp = (n) => Math.min(1, Math.max(0, n))
            const x = event.detail
              ? clamp((event.clientX - bounds.left) / bounds.width)
              : 0.5
            const y = event.detail
              ? clamp((event.clientY - bounds.top) / bounds.height)
              : 0.5
            annotate(ctx, item, sides[index], x, y)
          }
        })
      })
      .catch((e) => {
        error.textContent = e.message
        current.images = null
      })
  })
}
export function compareView(b, ctx) {
  const item = selection(b)
  const toolbar = `<div class="row"><h2>Visual comparisons</h2><div class="compare-tools"><button data-action="lib-upload">Upload image</button>${button('new', '＋ Compare images', 'primary')}</div></div>`
  if (!item)
    return (
      toolbar +
      '<article class="empty"><h3>Compare two designs</h3><p>Upload two images to the Library. Compare them with a slider or side by side, then place feedback directly on either image.</p></article>'
    )
  mount(b, item, ctx)
  return `<section class="stack compare-panel">${toolbar}
 <div class="compare-tools"><select aria-label="Comparison">${b.comparisons.map((c, i) => `<option value="${i}" ${c.id === item.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>
 ${button('slider', 'Slider')}${button('pair', 'Side by side')}</div>
 <article>
 <div class="compare-labels">${sides.map((side) => `<div><small>${label(side)} · v${esc(item[side].revision)}</small><p>${esc(item[side].path)}</p></div>`).join('')}</div>
 <div class="compare-stage" data-mode="${state.mode}">${frame(item, 'before')}${frame(item, 'after')}<div class="compare-divider"></div></div>
 <label class="compare-range">Before<input type="range" min="0" max="100" value="${state.split}" aria-label="Before image visibility">After</label>
 <p class="compare-error" role="status"></p>
 <div class="row"><p>Select a point on an image to leave feedback.</p>${button('new-note', '＋ Add note')}</div></article>
 <div class="row"><h2>Feedback</h2><small>${item.annotations.filter((a) => !a.resolved).length} open</small></div>
 <div class="grid">${item.annotations.map((a, i) => note(b, a, i)).join('') || '<p>No feedback yet.</p>'}</div></section>`
}
function annotate({ project, modal, api }, item, side, x, y) {
  const coordinate = (axis, n) =>
    `<label>${axis} (%)<input type="number" name="${axis}" required min="0" max="100" step="any" value="${(n * 100).toFixed(2)}"></label>`
  modal(
    'Add feedback',
    `<label>Image<select name="side">${sides.map((s) => '<option value="' + s + '" ' + (s === side ? 'selected' : '') + '>' + label(s) + '</option>').join('')}</select></label>
 <div class="compare-labels">${coordinate('X', x)}${coordinate('Y', y)}</div><p>Measured from the top left of the selected image.</p>
 <label>Feedback<textarea name="text" required maxlength="4000"></textarea></label>`,
    (d) =>
      api('annotate_image', {
        project,
        id: item.id,
        agent: 'human',
        side: d.side,
        x: Number(d.X) / 100,
        y: Number(d.Y) / 100,
        text: d.text,
      }),
    'Post feedback',
  )
}
export async function compareAction(action, ctx) {
  const { board: b, api, modal, refresh, project } = ctx
  const item = selection(b)
  const [, key, index] = action.split('-')
  if (action === 'compare-new') {
    let files
    try {
      files = await api('comparison_sources', { project })
    } catch (e) {
      return modal('Images unavailable', '<p>' + esc(e.message) + '</p>')
    }
    if (files.length < 2)
      return modal(
        'Choose images',
        '<p>Upload two PNG, JPEG, WebP or GIF files with different names to the project Library first.</p>',
      )
    const choose = (side, i) =>
      `<label>${label(side)}<select name="${side}">${files.map((e, j) => '<option value="' + j + '" ' + (j === i ? 'selected' : '') + '>' + esc(e.path) + ' · v' + e.revision + '</option>').join('')}</select></label>`
    return modal(
      'Compare images',
      '<label>Title<input required name="title" maxlength="100"></label>' +
        choose('before', 1) +
        choose('after', 0) +
        '<p>Pin both current image versions. Future uploads will not change this comparison.</p>',
      async (d) => {
        if (d.before === d.after) throw Error('Choose two different images.')
        const record = await api('compare_images', {
          project,
          agent: 'human',
          id: crypto.randomUUID(),
          title: d.title,
          before: files[d.before].path,
          after: files[d.after].path,
          beforeRevision: files[d.before].revision,
          afterRevision: files[d.after].revision,
        })
        state = {
          project,
          id: record.id,
          mode: 'slider',
          split: 50,
          active: null,
        }
      },
      'Create comparison',
    )
  }
  if (!item) return
  if (action === 'compare-new-note')
    return annotate(ctx, item, 'after', 0.5, 0.5)
  const a = item.annotations[index]
  if (key === 'resolve' && a) {
    try {
      await api('resolve_annotation', {
        project,
        id: item.id,
        agent: 'human',
        annotation: a.id,
        resolved: !a.resolved,
      })
      await refresh()
    } catch (e) {
      modal('Feedback unavailable', '<p>' + esc(e.message) + '</p>')
    }
    return
  }
  const root = document.querySelector('.compare-panel')
  if (key === 'slider' || key === 'pair') state.mode = key
  if ((key === 'note' || key === 'jump') && a) {
    state.active = a.id
    state.mode = 'pair'
    draw(root, item)
    const target =
      key === 'jump' ? '[data-note="' + index + '"]' : '.compare-stage'
    return root.querySelector(target).scrollIntoView({ block: 'center' })
  }
  draw(root, item)
}
