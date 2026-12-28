// Memories share the same versioned records as the library and MCP clients.
const previews = new Map()
let current,
  query = '',
  page = 0
const size = 9
export function memories({ board, project, api }) {
  if (current !== project) {
    current = project
    query = ''
    page = 0
    previews.clear()
  }
  const entries = board.entries
    .map((entry, i) => ({ ...entry, i }))
    .filter((e) => e.category === 'memory')
  const host = document.querySelector('#memories')
  host.innerHTML = `<div class="row"><h2>Project memories</h2><small>${entries.length} saved</small></div>
  <p>Decisions, preferences and context shared with agents in this project.</p>
  <form class="memory-search"><input type="search" maxlength="100" aria-label="Search memories" placeholder="Search names and contents"><button>Search</button></form>
  <div class="grid" aria-live="polite"></div><div class="row pagination"></div>`
  const input = host.querySelector('input'),
    grid = host.querySelector('.grid'),
    pager = host.querySelector('.pagination')
  input.value = query
  const request = (name, params) =>
    api(name, { project, category: 'memory', ...params })
  let generation = 0
  function add(parent, tag, value) {
    const el = document.createElement(tag)
    el.textContent = value
    parent.append(el)
    return el
  }
  function display(items) {
    grid.replaceChildren()
    pager.replaceChildren()
    if (!items.length) {
      add(
        grid,
        'p',
        query
          ? 'No matching memories.'
          : 'Save a first memory with New memory, or ask an agent to remember a decision.',
      ).className = 'empty'
      return
    }
    const pages = Math.ceil(items.length / size)
    page = Math.min(page, pages - 1)
    for (const item of items.slice(page * size, (page + 1) * size)) {
      const card = add(grid, 'article', '')
      add(
        card,
        'small',
        'v' +
          item.revision +
          '  ·  ' +
          new Date(item.updated).toLocaleDateString(),
      )
      add(card, 'h3', item.path)
      const copy = add(card, 'p', item.snippet || 'Loading…')
      copy.className = 'memory-copy'
      const open = add(card, 'button', 'Open memory')
      open.dataset.action = 'lib-open-' + item.i
      const key = JSON.stringify([project, item.path, item.revision])
      if (item.snippet) continue
      if (previews.has(key)) {
        copy.textContent = previews.get(key)
        continue
      }
      request('read', { path: item.path })
        .then((entry) => {
          const preview =
            entry.encoding === 'base64'
              ? 'Binary attachment'
              : entry.content.slice(0, 400)
          if (previews.size >= 100)
            previews.delete(previews.keys().next().value)
          if (entry.revision === item.revision) previews.set(key, preview)
          copy.textContent = preview
        })
        .catch(() => (copy.textContent = 'Preview unavailable'))
    }
    if (pages > 1) {
      const prev = add(pager, 'button', '← Previous')
      prev.disabled = !page
      prev.onclick = () => {
        page--
        display(items)
      }
      add(pager, 'small', page + 1 + ' / ' + pages)
      const next = add(pager, 'button', 'Next →')
      next.disabled = page === pages - 1
      next.onclick = () => {
        page++
        display(items)
      }
    }
  }
  async function search() {
    const ticket = ++generation
    if (!query) return display(entries)
    const hits = new Map()
    try {
      let after = 0
      while (true) {
        const result = await request('search_library', {
          query,
          after,
          limit: 100,
        })
        if (ticket !== generation || !host.isConnected) return
        for (const hit of result.matches) hits.set(hit.path, hit.snippet)
        if (result.matches.length < 100) break
        after = result.next
      }
      display(
        entries
          .filter((e) => hits.has(e.path))
          .map((e) => ({ ...e, snippet: hits.get(e.path) })),
      )
    } catch (e) {
      grid.textContent = e.message
      pager.replaceChildren()
    }
  }
  host.querySelector('form').onsubmit = (e) => {
    e.preventDefault()
    query = input.value.trim()
    page = 0
    search()
  }
  input.oninput = () => {
    if (!input.value) {
      query = ''
      page = 0
      search()
    }
  }
  search()
}
