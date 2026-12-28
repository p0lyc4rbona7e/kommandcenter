import { readFileSync } from 'node:fs'
import { emitKeypressEvents } from 'node:readline'

const face = readFileSync(
  new URL('./web/face.txt', import.meta.url),
  'utf8',
).split('\n')
const bar = (n) =>
  '█'.repeat(Math.round(n / 5)) +
  '░'.repeat(20 - Math.round(n / 5)) +
  ' ' +
  n +
  '%'
const clean = (s) => String(s).replace(/[\p{Cc}\p{Cf}]/gu, ' ')
export function terminal(store, url, project, stop) {
  const { stdin, stdout } = process
  let cursor = 0,
    scroll = 0,
    projects = [],
    previous = ''
  const orange = '\x1b[38;2;255;139;61m',
    cream = '\x1b[38;2;242;223;200m',
    green = '\x1b[92m'
  let lastState
  function draw() {
    const next = JSON.stringify([
      store.version(project),
      project,
      cursor,
      scroll,
      stdout.rows,
      stdout.columns,
    ])
    if (lastState === next) return
    lastState = next
    if (!project) projects = store.list()
    const lines = []
    const add = (s, c = cream) =>
      lines.push(c + clean(s).slice(0, stdout.columns - 3))
    add(' KOMMANDCENTER   /   ' + (project ?? 'PROJECTS'), orange)
    add(' ● ONLINE   ' + url + '/mcp', green)
    add('─'.repeat(stdout.columns), orange)
    const rows = []
    if (!project) {
      cursor = Math.min(cursor, Math.max(0, projects.length - 1))
      projects.forEach((p, i) =>
        rows.push([
          (i === cursor ? ' ▶ ' : '   ') +
            bar(p.progress ?? 0) +
            '   ' +
            p.project,
          i === cursor ? orange : cream,
        ]),
      )
      if (!projects.length) rows.push([' Create your first project at ' + url])
      scroll = Math.max(0, cursor - stdout.rows + 7)
    } else {
      const b = store.run('board', { project })
      rows.push([
        ' ' +
          bar(b.progress?.progress ?? 0) +
          '  ' +
          (b.progress?.detail ?? b.goal ?? ''),
        orange,
      ])
      for (const [title, items, format] of [
        [
          'AGENTS',
          b.agents,
          (a) =>
            a.name +
            ' · ' +
            a.role +
            '  ' +
            bar(a.progress) +
            ' ' +
            a.status +
            ' ' +
            (a.detail ?? ''),
        ],
        [
          'TASKS',
          b.tasks,
          (t) =>
            '[' + (t.review ?? t.status) + '] ' + t.title + '  @' + t.owner,
        ],
        ['CARDS', b.cards, (c) => c.title + '  ' + JSON.stringify(c.content)],
        [
          'MESSAGES & REVIEWS',
          b.events,
          (e) =>
            e.from + ' → ' + e.to + ' ' + (e.decision ?? '') + ' ' + e.text,
        ],
        ['LIBRARY', b.entries, (e) => e.category + ' / ' + e.path],
      ]) {
        rows.push([' ' + title + '  ' + items.length, orange])
        items.forEach((item) => rows.push(['   ' + format(item)]))
      }
      scroll = Math.min(scroll, Math.max(0, rows.length - stdout.rows + 6))
    }
    if (stdout.columns >= 96 && stdout.rows >= 22) {
      for (let i = 0; i < Math.max(rows.length, face.length); i++) {
        const [s, c] = rows[i + scroll] ?? ['']
        lines.push(
          orange +
            ' ' +
            (face[i] ?? ' '.repeat(32)) +
            '   ' +
            (c ?? cream) +
            clean(s).slice(0, stdout.columns - 39),
        )
      }
    } else rows.slice(scroll).forEach((r) => add(...r))
    lines.length = Math.max(3, stdout.rows - 2)
    add(' ↑ ↓ navigate   enter open   esc projects   q quit', orange)
    const frame = '\x1b[H' + lines.join('\x1b[K\r\n') + '\x1b[J'
    if (previous !== frame) stdout.write(frame)
    previous = frame
  }
  emitKeypressEvents(stdin)
  stdin.setRawMode(true)
  stdout.write('\x1b[?1049h\x1b[?25l\x1b[?7l')
  stdin.on('keypress', (_, key) => {
    if (key.name === 'q' || (key.ctrl && key.name === 'c')) return stop()
    if (key.name === 'escape') {
      project = null
      scroll = 0
    }
    if (key.name === 'return' && !project) {
      project = projects[cursor]?.project
      scroll = 0
    }
    const step = key.name === 'up' ? -1 : key.name === 'down' ? 1 : 0
    if (project) scroll = Math.max(0, scroll + step)
    else cursor = Math.max(0, cursor + step)
    draw()
  })
  draw()
  const timer = setInterval(draw, 800)
  return () => {
    clearInterval(timer)
    stdin.setRawMode(false)
    stdout.write('\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l')
  }
}
