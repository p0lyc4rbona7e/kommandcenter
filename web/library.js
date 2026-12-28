const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const kinds = { file: 'File', memory: 'Memory', skill: 'Skill' }
const options = Object.entries(kinds)
  .map(([k, v]) => `<option value="${k}">${v}</option>`)
  .join('')
const limit = 200000
const stamp = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
const button = (action, label) =>
  `<button type="button" data-action="lib-${action}">${label}</button>`
let filter = {}

function matches(kind, path) {
  return (
    (!filter.kind || kind === filter.kind) &&
    path.toLowerCase().includes(filter.query.trim().toLowerCase())
  )
}

export function libraryView({ project, entries }) {
  if (filter.project !== project) filter = { project, kind: '', query: '' }
  const rows = entries
    .map(
      ({ category, path, revision, updated }, i) => `
    <div class="lib-row" data-kind="${category}" ${matches(category, path) ? '' : 'hidden'}>
      <small>${kinds[category]}</small>
      <button type="button" class="lib-path" data-action="lib-open-${i}">${escape(path)}</button>
      <time>${stamp.format(updated)} · v${revision}</time>
      ${button('open-' + i, 'Preview')}
    </div>`,
    )
    .join('')
  const any = entries.some((e) => matches(e.category, e.path))
  return `<div class="lib-tools">
      <input id="lib-search" type="search" aria-label="Search library by name" placeholder="Search names and paths" value="${escape(filter.query)}">
      <select id="lib-kind" aria-label="Filter by type"><option value="">All types</option>${options.replace('value="' + filter.kind + '"', 'selected value="' + filter.kind + '"')}</select>
      ${button('upload', 'Upload file')}
    </div>
    <div class="lib-list">${rows}
      <div id="lib-empty" class="empty" ${any ? 'hidden' : ''}>
        <h3>${entries.length ? 'No matches' : 'No shared files yet'}</h3>
        <p>${entries.length ? 'Try another name or type.' : 'Upload a file or ask an agent to share its work with the save tool.'}</p>
      </div>
    </div>`
}

document.addEventListener('input', ({ target }) => {
  if (target.id !== 'lib-search' && target.id !== 'lib-kind') return
  filter[target.id === 'lib-kind' ? 'kind' : 'query'] = target.value
  let count = 0
  for (const row of document.querySelectorAll('.lib-row')) {
    row.hidden = !matches(
      row.dataset.kind,
      row.querySelector('.lib-path').textContent,
    )
    if (!row.hidden) count++
  }
  document.querySelector('#lib-empty').hidden = !!count
})

function decode(bytes) {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    )
  } catch {
    return null
  }
}

async function encodeFile(file) {
  if (!file?.size) throw Error('Choose a non-empty file.')
  if (file.size > 4500000) throw Error('Choose a smaller file.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const text = decode(bytes)
  if (text !== null) {
    if (text.length > limit) throw Error('Text exceeds 200,000 characters.')
    return { content: text, encoding: 'text' }
  }
  if (!imageType(bytes) && bytes.length > (limit * 3) / 4)
    throw Error('Binary files must be 150,000 bytes or smaller.')
  const chars = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  return { content: btoa(chars), encoding: 'base64' }
}

function imageType(bytes) {
  const header = String.fromCharCode(...bytes.slice(0, 12))
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (/^GIF8[79]a/.test(header)) return 'image/gif'
  if (/^RIFF....WEBP/s.test(header)) return 'image/webp'
}

function preview(entry, modal, save) {
  const { content, encoding, path, category, revision } = entry
  const binary = encoding === 'base64'
  const bytes = binary
    ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(content)
  const type = imageType(bytes)
  const text = binary ? decode(bytes) : content
  const metadata = `<div class="lib-meta"><small>${kinds[category]} · v${revision} · ${bytes.length.toLocaleString()} bytes</small>
    <a class="button" id="lib-download">Download ↓</a></div>`
  // Render raster images only. HTML, SVG, and source code are always inert text.
  const body = type
    ? '<img id="lib-picture" alt="File preview">'
    : text === null
      ? '<p>This binary format is available for download.</p>'
      : '<pre id="lib-preview" tabindex="0"></pre>'
  modal(
    path,
    metadata +
      body +
      (!binary ? '<button type="button" id="lib-edit">Edit text</button>' : ''),
  )
  const dialog = document.querySelector('dialog')
  const url = URL.createObjectURL(
    new Blob([bytes], { type: type || 'application/octet-stream' }),
  )
  dialog.addEventListener('close', () => URL.revokeObjectURL(url), {
    once: true,
  })
  const download = dialog.querySelector('#lib-download')
  download.href = url
  download.download = path.split(/[\\/]/).pop() || 'download'
  if (type) dialog.querySelector('#lib-picture').src = url
  else if (text !== null)
    dialog.querySelector('#lib-preview').textContent = text
  if (!binary)
    dialog.querySelector('#lib-edit').onclick = () => {
      modal(
        path,
        `<small>Editing version ${revision}</small><textarea name="content" id="lib-editor" aria-label="Edit content" maxlength="${limit}" spellcheck="false" required></textarea>`,
        (data) =>
          save({
            category,
            path,
            revision,
            encoding: 'text',
            content: data.content,
          }),
        'Save changes',
      )
      const editor = dialog.querySelector('#lib-editor')
      editor.value = content
      editor.focus()
    }
}

export async function libraryAction(action, { project, board, api, modal }) {
  const save = (data) => api('save', { project, ...data })
  if (action === 'lib-new')
    return modal(
      'New entry',
      `
    <label>Type<select name="category">${options}</select></label>
    <label>Name or path<input name="path" maxlength="100" placeholder="notes/design.md" required></label>
    <label>Content<textarea name="content" id="lib-editor" maxlength="${limit}" required></textarea></label>`,
      (data) => save({ ...data, revision: 0, encoding: 'text' }),
      'Create entry',
    )
  if (action === 'lib-upload') {
    modal(
      'Share a file',
      `
      <label>Local file<input name="file" type="file" id="lib-picker" required></label>
      <label>Shared path<input name="path" id="lib-destination" maxlength="100" required></label>
      <p>Up to 200,000 text characters or 150,000 binary bytes, or 4.5 MB for raster images. The team gets a copy in this project. Choose a new path to keep existing files intact.</p>`,
      async ({ file, path }) =>
        save({
          category: 'file',
          path,
          revision: 0,
          ...(await encodeFile(file)),
        }),
      'Upload file',
    )
    const picker = document.querySelector('#lib-picker')
    picker.onchange = () => {
      document.querySelector('#lib-destination').value =
        picker.files[0]?.name ?? ''
    }
    return
  }
  const item = board.entries[Number(action.split('-')[2])]
  if (!item) return
  const current = location.hash
  try {
    const entry = await api('read', {
      project,
      category: item.category,
      path: item.path,
    })
    if (location.hash === current && !document.querySelector('dialog').open)
      preview(entry, modal, save)
  } catch (e) {
    if (location.hash === current && !document.querySelector('dialog').open)
      modal('Preview unavailable', '<p>' + escape(e.message) + '</p>')
  }
}
