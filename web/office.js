const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
let paused = false
const ink = '#241c38'
const rect = (x, y, w, h, c) =>
  '<rect x="' +
  x +
  '" y="' +
  y +
  '" width="' +
  w +
  '" height="' +
  h +
  '" fill="' +
  c +
  '"/>'
const path = (d, c) => '<path d="' + d + '" fill="' + c + '"/>'
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('')
const hash = (s) =>
  Array.from(s).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0)
const palette = [
  '#ffa663',
  '#77d7b7',
  '#bc94ff',
  '#ff85a5',
  '#92cbff',
  '#ffd477',
]
function activity(b, a) {
  const device = b.presence?.find((d) => d.agent === a.id && d.online)
  const run = b.runs?.find((r) => r.agent === a.id && r.status === 'running')
  const typing = b.typing?.some(
    (t) => t.from === a.id && Date.now() - t.updated < 7000,
  )
  const running =
    device?.state === 'running' ||
    ['running', 'Working'].includes(a.wake?.state)
  const status = a.status || 'idle'
  const label = typing
    ? 'Typing'
    : run
      ? 'Testing ' + run.completed + '/' + run.total
      : running
        ? 'Running'
        : status
  const live = Boolean(typing || run || running)
  const mode = live
    ? 'working'
    : status === 'blocked' || status === 'changes requested'
      ? 'blocked'
      : status === 'done'
        ? 'done'
        : status.includes('review')
          ? 'review'
          : 'quiet'
  return { mode, label, device, live }
}
function skyline(seed) {
  return (
    rect(10, 6, 77, 48, ink) +
    rect(13, 9, 71, 41, '#685493') +
    rect(13, 20, 71, 29, '#ab6e9e') +
    rect(13, 26, 71, 24, '#e5888c') +
    rect(13, 32, 71, 18, '#ffb47d') +
    '<g class="of-star">' +
    path(
      'M23 12h1v1h1v1h-1v1h-1v-1h-1v-1h1zM67 19h2v1h-2zM43 12h1v1h-1z',
      '#ffefba',
    ) +
    '</g>' +
    '<g transform="translate(' +
    (25 + (seed % 43)) +
    ' 26)">' +
    path('M-4-7h8v2h2v2h1v6h-1v2h-2v2h-8v-2h-2v-2h-1v-6h1v-2h2z', '#ffe9a8') +
    '</g>' +
    '<g class="of-cloud">' +
    path('M21 23h4v-2h7v1h4v1h3v1H21zM55 17h9v1h-9z', '#edaba6') +
    '</g>' +
    repeat(10, (i) => {
      const x = 14 + i * 7,
        y = 29 + ((i * 13 + seed) % 11)
      return (
        rect(x, y, 7, 50 - y, '#785684') +
        rect(x, y, 1, 50 - y, '#ffad8f') +
        rect(x + 3, y - 3, 1, 3, '#785684')
      )
    }) +
    repeat(7, (i) => {
      const x = 13 + i * 10,
        y = 33 + ((i * 7 + seed) % 12)
      return (
        rect(x, y, 11, 50 - y, i % 2 ? '#423965' : '#554774') +
        repeat(2, (j) =>
          rect(
            x + 2 + j * 4,
            y + 2,
            2,
            2,
            (seed + i + j) % 3 ? '#806289' : '#ffd28b',
          ),
        )
      )
    }) +
    rect(13, 28, 71, 2, ink) +
    rect(36, 9, 3, 41, ink) +
    rect(60, 9, 3, 41, ink) +
    rect(8, 52, 81, 2, '#aa6772')
  )
}
function plant(x, y) {
  return (
    '<g transform="translate(' +
    x +
    ' ' +
    y +
    ')">' +
    path('M-6-9h12v3h-1v6h-10v-6h-1z', '#d27769') +
    rect(-6, -9, 12, 2, '#ffb381') +
    rect(1, -7, 4, 7, '#884968') +
    path(
      'M-2-9v-4h-5v-3h-2v-5h5v2h2v2h1v-8h5v8h-2v4h1v-3h3v-2h4v5h-2v2h-6v2z',
      '#398478',
    ) +
    path('M-9-21h5v2h-5zM-1-25h5v2h-5zM6-18h4v2h-4z', '#85d7a1') +
    '</g>'
  )
}
function room(seed) {
  return (
    rect(0, 0, 150, 111, '#433857') +
    repeat(10, (i) => rect(i * 15, 0, 1, 75, '#3e3452')) +
    rect(0, 65, 150, 7, '#332844') +
    rect(0, 72, 150, 39, '#624057') +
    repeat(
      6,
      (i) =>
        rect(0, 72 + i * 7, 150, 1, '#4a324a') +
        rect((seed + i * 29) % 142, 72 + i * 7, 1, 7, '#4a324a'),
    ) +
    skyline(seed) +
    rect(97, 22, 47, 4, ink) +
    rect(97, 22, 47, 1, '#ce837b') +
    repeat(
      6,
      (i) =>
        rect(
          99 + i * 4,
          11 + (i % 3) * 2,
          3,
          11 - (i % 3) * 2,
          palette[(seed + i) % 6],
        ) + rect(99 + i * 4, 18, 3, 1, ink),
    ) +
    '<g transform="translate(35 7) scale(.67)">' +
    plant(145, 22) +
    '</g>' +
    rect(111, 31, 21, 15, ink) +
    rect(113, 33, 17, 11, '#86557e') +
    path('M113 43l6-7 4 4 3-3 4 5v2h-17z', '#f09b84') +
    rect(124, 34, 3, 2, '#ffdfa6') +
    rect(8, 94, 132, 4, '#483249') +
    rect(20, 98, 95, 4, '#483249') +
    plant(13, 90)
  )
}
function desk(mode, accent) {
  const screen =
    mode === 'blocked' ? '#ff8a86' : mode === 'done' ? '#84efb6' : accent
  return (
    rect(28, 72, 6, 24, ink) +
    rect(113, 72, 14, 24, ink) +
    rect(114, 75, 12, 8, '#78485c') +
    rect(114, 85, 12, 8, '#78485c') +
    rect(118, 77, 4, 1, '#ffb083') +
    rect(118, 87, 4, 1, '#ffb083') +
    rect(24, 69, 106, 6, ink) +
    rect(24, 68, 106, 2, '#ffb47d') +
    rect(24, 70, 106, 3, '#a46062') +
    rect(84, 61, 4, 7, ink) +
    rect(78, 66, 16, 2, ink) +
    rect(69, 39, 35, 24, ink) +
    rect(70, 39, 33, 1, '#b6778f') +
    rect(72, 42, 29, 17, '#373358') +
    rect(96, 60, 3, 1, screen) +
    (mode === 'done'
      ? path('M80 50h3v2h2v-2h2v-2h2v-2h3v3h-2v2h-2v2h-2v2h-3v-2h-3z', screen)
      : mode === 'blocked'
        ? rect(85, 45, 3, 7, screen) + rect(85, 54, 3, 2, screen)
        : repeat(4, (i) =>
            rect(
              75 + (i % 2) * 3,
              45 + i * 3,
              [11, 18, 14, 8][i],
              1,
              i % 2 ? screen : '#b4a0f1',
            ),
          ) +
          '<g class="of-cursor">' +
          rect(87, 53, 2, 2, screen) +
          '</g>') +
    rect(61, 66, 15, 2, '#ceb4b6') +
    rect(109, 60, 8, 8, accent) +
    rect(110, 60, 6, 2, '#553549') +
    rect(117, 62, 2, 4, accent) +
    '<g class="of-steam">' +
    path('M111 58v-3h1v-2h1v3h-1v2zM115 57v-4h1v4z', '#e6bbc1') +
    '</g>'
  )
}
function sprite(seed, accent) {
  const hair = ['#563451', '#b45150', '#62428a', '#374164', '#ad6249'][seed % 5]
  const face = ['#ffb47e', '#ca806c', '#ffceb0', '#ac6759'][seed % 4]
  return (
    rect(43, 83, 5, 15, ink) +
    rect(33, 97, 25, 3, ink) +
    rect(34, 100, 4, 2, ink) +
    rect(53, 100, 4, 2, ink) +
    path('M47 78h20v14h4v4h-10v-11h-14z', ink) +
    rect(56, 80, 4, 13, '#444063') +
    rect(56, 92, 5, 2, accent) +
    '<g class="of-head">' +
    path('M41 39h4v-3h14v2h4v4h3v15h-4v4h-16v-3h-5z', ink) +
    rect(51, 43, 13, 14, face) +
    rect(54, 57, 7, 2, face) +
    path('M42 41h4v-3h12v2h4v3h2v3h-8v-2h-2v4h-4v8h-8z', hair) +
    rect(45, 40, 9, 1, '#f2a88b') +
    rect(60, 48, 2, 4, ink) +
    rect(57, 53, 3, 1, '#db7467') +
    path('M46 49v-9h3v-3h8v2h-6v3h-2v7z', accent) +
    rect(43, 47, 9, 10, ink) +
    rect(44, 48, 6, 7, accent) +
    rect(46, 50, 2, 3, ink) +
    rect(50, 55, 8, 2, ink) +
    '</g>' +
    rect(42, 60, 16, 19, ink) +
    rect(43, 61, 14, 16, accent) +
    rect(43, 62, 5, 15, hair) +
    '<g class="of-hand">' +
    rect(52, 65, 16, 5, ink) +
    rect(52, 64, 11, 5, accent) +
    rect(63, 65, 6, 3, face) +
    '</g>' +
    rect(32, 60, 15, 26, ink) +
    rect(34, 62, 11, 20, '#564469') +
    rect(34, 62, 11, 2, '#876183') +
    rect(38, 80, 21, 6, ink) +
    rect(39, 80, 18, 2, '#84648c')
  )
}
function tile(b, a) {
  const { mode, label, device, live } = activity(b, a)
  const seed = hash(a.id)
  const accent = palette[(a.avatar ?? seed) % 6]
  return `<button type="button" class="office-desk of-${mode}" data-action="office-desk-${encodeURIComponent(a.id)}">
 <svg aria-hidden="true" viewBox="0 0 150 111" shape-rendering="crispEdges">${room(seed) + desk(mode, accent) + sprite(seed, accent)}</svg>
 <span class="office-name"><b>${esc(a.name)}</b><span>${esc(a.progress ?? 0)}%</span></span>
 <span class="office-activity">${esc(label)}${device && !live ? ' · online' : ''}</span></button>`
}
export function officeView(b) {
  const agents = [...b.agents].sort((a, b) => a.id.localeCompare(b.id))
  return `<section class="office stack ${paused ? 'of-paused' : ''}"><div class="row"><h2>Team office</h2><button data-action="office-motion">${paused ? 'Resume motion' : 'Pause motion'}</button></div>
 ${
   agents.length
     ? `<p>Select a desk for assignments and updates. Status reflects each agent’s last report.</p>
 <div class="office-floor">${agents.map((a) => tile(b, a)).join('')}</div>`
     : '<article class="empty">Desks appear when agents join this project.</article>'
 }</section>`
}
export function officeAction(action, { board: b, modal }) {
  if (action === 'office-motion') {
    paused = !paused
    const root = document.querySelector('.office')
    root.classList.toggle('of-paused', paused)
    root.querySelector('button').textContent = paused
      ? 'Resume motion'
      : 'Pause motion'
    return
  }
  const i = b.agents.findIndex(
    (a) => a.id === decodeURIComponent(action.slice('office-desk-'.length)),
  )
  const a = b.agents[i]
  if (!a) return
  const { label, device } = activity(b, a)
  const tasks = b.tasks.filter(
    (t) => t.status !== 'done' && (t.owner === a.id || t.reviewer === a.id),
  )
  modal(
    a.name,
    `<div class="stack"><small>${esc(a.role)} · ${esc(label)} · ${esc(a.progress ?? 0)}%</small><p>${esc(a.detail)}</p>
 ${a.updated ? '<p>Last report · ' + esc(new Date(a.updated).toLocaleString()) + '</p>' : ''}
 ${device ? '<p>Online · ' + esc(device.device) + ' · ' + esc(device.state) + '</p>' : ''}
 <h3>Open work</h3>${tasks.map((t) => '<p><b>' + esc(t.id) + '</b> ' + esc(t.title) + ' · ' + (t.owner === a.id ? esc(t.status) : 'Reviewer') + '</p>').join('') || '<p>No open assignments.</p>'}
 <div class="row">${b.settings?.chat ? '<button type="button" data-action="team-dm-' + i + '">Message</button>' : ''}
 ${b.settings?.steering ? '<button type="button" data-action="team-steer-' + i + '">Steer</button>' : ''}</div></div>`,
  )
}
