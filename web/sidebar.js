import { paintBanners } from './forest.js'
export function reveal() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  document.querySelector('#view').animate(
    [
      { opacity: 0.5, transform: 'translateY(5px)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 190, easing: 'cubic-bezier(.2,.75,.25,1)' },
  )
}

export function switcher(api) {
  const rail = document.querySelector('#switcher')
  const toggle = rail.querySelector('#toggle-projects')
  const panel = rail.querySelector('#project-panel')
  const search = panel.querySelector('input')
  const links = panel.querySelector('#project-links')
  const shade = document.querySelector('#shade')
  const narrow = matchMedia('(max-width: 1100px)')
  let project,
    revision,
    pending,
    items = []
  let pinned = localStorage.getItem('kc-projects') !== 'closed'
  function filter() {
    const term = search.value.trim().toLowerCase()
    let count = 0
    for (const link of links.children) {
      link.hidden = !link.title.toLowerCase().includes(term)
      if (!link.hidden) count++
    }
    links.classList.toggle('no-results', !count)
  }
  function paint() {
    const focus = document.activeElement.closest('#project-links a')?.title
    links.replaceChildren(
      ...items.map((p) => {
        const link = document.createElement('a')
        link.href = '#' + encodeURIComponent(p.project)
        link.title = p.project
        if (p.project === project) link.setAttribute('aria-current', 'page')
        const name = document.createElement('span')
        name.textContent = p.project
        const banner = document.createElement('canvas')
        banner.dataset.landscape = p.project
        banner.setAttribute('aria-hidden', 'true')
        link.append(banner, name)
        const percent =
          p.progress ?? (p.tasks ? Math.round((100 * p.done) / p.tasks) : null)
        if (percent != null) {
          const label = document.createElement('small')
          label.textContent = percent + '%'
          link.append(label)
        }
        return link
      }),
    )
    paintBanners(links)
    filter()
    if (focus)
      Array.from(links.children)
        .find((a) => a.title === focus)
        ?.focus({ preventScroll: true })
  }
  async function update() {
    if (pending || panel.inert || document.hidden) return
    pending = true
    try {
      const result = await api('projects', {}, true, revision ?? null)
      if (result) {
        items = result.data
        revision = result.revision
        paint()
      }
    } catch {
      if (!items.length) links.textContent = 'Reconnecting…'
    } finally {
      pending = false
    }
  }
  function open(show) {
    const overlay = show && narrow.matches
    shade.hidden = !overlay
    document.querySelector('main').inert = overlay
    document.querySelector('header').inert = overlay
    document.body.classList.toggle('pinned', show && !overlay)
    document.body.classList.toggle('in-project', Boolean(project))
    toggle.setAttribute('aria-expanded', String(show))
    toggle.title = show ? 'Collapse projects' : 'Switch projects'
    toggle.setAttribute('aria-label', toggle.title)
    panel.inert = !show
    if (show) update()
    else if (panel.contains(document.activeElement)) toggle.focus()
  }
  function reset() {
    search.value = ''
    rail.hidden = !project
    open(Boolean(project && pinned && !narrow.matches))
    if (items.length) paint()
  }
  toggle.onclick = () => {
    const show = panel.inert
    if (!narrow.matches) {
      pinned = show
      localStorage.setItem('kc-projects', show ? 'open' : 'closed')
    }
    // Reflow once so the pixel-art banner doesn't redraw on every frame.
    const targets = [...document.querySelectorAll('header .wrap, main')]
    const before = targets.map((el) => el.getBoundingClientRect().left)
    open(show)
    if (
      !narrow.matches &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      targets.forEach((el, i) => {
        const dx = before[i] - el.getBoundingClientRect().left
        el.animate(
          [{ transform: 'translateX(' + dx + 'px)' }, { transform: 'none' }],
          { duration: 240, easing: 'cubic-bezier(.2,.75,.25,1)' },
        )
      })
    if (show) search.focus()
  }
  search.oninput = filter
  search.onkeydown = (e) => {
    if (e.key === 'Enter') links.querySelector('a:not([hidden])')?.click()
  }
  shade.onclick = () => open(false)
  panel.onclick = (e) => {
    if (narrow.matches && e.target.closest('a,button')) open(false)
  }
  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      !shade.hidden &&
      !document.querySelector('dialog[open]')
    )
      open(false)
  })
  narrow.onchange = reset
  setInterval(update, 4500)
  return (name) => {
    project = name
    reset()
  }
}
