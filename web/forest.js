// A small pixel landscape, drawn at a fixed vertical resolution.
export const scenes = [
  'Fire lookout',
  'Midnight metro',
  'Beacon bay',
  'Red canyon',
  'Orbital relay',
  'Polar lights',
  'Windward hills',
  'Sakura crossing',
]
const themes = { Ember: 0, Glacier: 1, Lagoon: 2, Parchment: 3, Orchid: 4 }
const thumbnails = new Map()
export function paintBanners(parent) {
  for (const canvas of parent.querySelectorAll('canvas[data-landscape]')) {
    const chosen = scenes.indexOf(
      localStorage.getItem('banner:' + canvas.dataset.landscape),
    )
    const scene =
      chosen < 0
        ? (themes[document.documentElement.dataset.theme] ?? 0)
        : chosen
    const width = canvas.closest('.project:only-child') ? 720 : 420
    const key = scene + '-' + width
    if (!thumbnails.has(key)) {
      const source = document.createElement('canvas')
      draw(source, scene, width)
      thumbnails.set(key, source)
    }
    canvas.width = width
    canvas.height = 100
    canvas.getContext('2d').drawImage(thumbnails.get(key), 0, 0)
  }
}
export function landscape(canvas, button) {
  const root = document.documentElement
  let project = ''
  const picker = document.createElement('select')
  picker.id = 'project-banner'
  picker.title = 'Project banner'
  picker.setAttribute('aria-label', 'Project banner')
  picker.add(new Option('Follow theme', ''))
  for (const name of scenes) picker.add(new Option(name, name))
  button.after(picker)
  picker.onchange = () => {
    if (!project) return
    localStorage.setItem('banner:' + project, picker.value)
    window.dispatchEvent(new Event('banner-change'))
  }
  const current = () => {
    const chosen = project && localStorage.getItem('banner:' + project)
    picker.hidden = !project
    button.hidden = Boolean(project)
    picker.value = scenes.includes(chosen) ? chosen : ''
    return picker.value
      ? scenes.indexOf(picker.value)
      : (themes[root.dataset.theme] ?? 0)
  }
  let scene = current()

  function reset() {
    paintBanners(document)
    scene = current()
    label()
    paint()
  }
  window.addEventListener('banner-change', reset)
  new MutationObserver(reset).observe(root, {
    attributes: true,
    attributeFilter: ['data-theme'],
  })
  function label() {
    button.textContent = '▧  ' + scenes[scene]
    button.title = 'Next landscape'
    button.setAttribute(
      'aria-label',
      'Next landscape. Current scene: ' + scenes[scene],
    )
  }
  label()
  button.onclick = () => {
    if (project) return
    scene = (scene + 1) % scenes.length
    label()
    paint()
  }
  function paint() {
    if (!canvas.clientHeight) return
    const H = 100,
      W = Math.max(
        160,
        Math.round((canvas.clientWidth / canvas.clientHeight) * H),
      )
    draw(canvas, scene, W)
  }
  window.addEventListener('storage', (e) => {
    if (e.key?.startsWith('banner:')) reset()
  })
  new ResizeObserver(paint).observe(canvas)
  return (name) => {
    project = name
    reset()
  }
}

function draw(canvas, scene, W) {
  const H = 100
  const ctx = canvas.getContext('2d')
  canvas.width = W
  canvas.height = H
  let seed = 83
  function rand() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  function rect(x, y, w, h, color) {
    ctx.fillStyle = color
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h))
  }
  const sun = Math.floor(W * (0.65 + rand() * 0.095))
  const colors = [
    '#251522',
    '#522035',
    '#89293a',
    '#ca3a24',
    '#f96722',
    '#ffab49',
  ]
  const sky = [
    colors,
    ['#0e102c', '#382858', '#824275', '#ed7874'],
    ['#0b223c', '#234268', '#7881a0', '#ffaf81'],
    ['#3a203b', '#bf4852', '#ff9959', '#ffe497'],
    ['#050820', '#1b1740', '#4c3279', '#9770c8'],
    ['#040d26', '#153557', '#207678', '#8aeded'],
    ['#416c87', '#87ccce', '#ffdca4', '#ffa441'],
    ['#502457', '#c66285', '#ffb5b3', '#ffddd0'],
  ][scene]
  const gradient = ctx.createLinearGradient(0, 0, 0, 80)
  sky.forEach((color, i) => gradient.addColorStop(i / (sky.length - 1), color))
  rect(0, 0, W, H, gradient)
  for (let i = 0; i < W * (scene === 4 ? 0.8 : 0.25); i++) {
    const x = rand() * W,
      y = rand() * 57
    rect(x, y, 1, 1, '#fff1d0aa')
    if (rand() < 0.04) {
      rect(x - 1, y, 3, 1, '#fff8e999')
      rect(x, y - 1, 1, 3, '#fff8e999')
    }
  }
  function disc(x, y, r, top, bottom = top) {
    for (let j = -r; j <= r; j++) {
      const dx = Math.floor(Math.sqrt(r * r - j * j))
      rect(x - dx, y + j, 2 * dx + 1, 1, j < 0 ? top : bottom)
    }
  }
  const ink = '#100e1a'
  if (scene >= 5) {
    if (scene === 5) {
      for (let x = 0; x < W; x++) {
        const base = 37 + Math.sin(x / 23) * 10 + Math.sin(x / 9) * 6
        const h = 16 + Math.sin(x / 42) * 12 + rand() * 6
        for (let j = 0; j < h; j++)
          rect(
            x,
            base - j,
            1,
            1,
            'rgba(103,255,185,' + 0.65 * (1 - j / h) + ')',
          )
        rect(x, base, 1, 1, '#90ffd6aa')
      }
    } else disc(sun, 33, 16, '#fff5c2')
    const palette = [
      ['#467194', '#24405c', '#0c1a34'],
      ['#8e995e', '#45694f', '#172d32'],
      ['#b35373', '#632e59', '#231932'],
    ][scene - 5]
    for (let i = 0; i < 3; i++) {
      for (let x = 0; x < W; x++) {
        const y =
          61 +
          i * 14 +
          Math.sin(x / 28 + i) * 7 +
          (scene === 5
            ? Math.abs((x % 54) - 27) * 0.85 - 19 + rand() * 3
            : Math.sin(x / 11) * 2)
        rect(x, y, 1, 100, palette[i])
        if (scene === 5 && i === 0) rect(x, y, 1, rand() * 6 + 1, '#b2e7e7')
        if (scene === 6 && i === 2 && rand() < 0.28)
          rect(x, y + rand() * 10, 1, 1, '#ffdf78')
      }
    }
    if (scene === 6) {
      for (const [x, y, r] of [
        [sun + 44, 38, 23],
        [sun - 47, 47, 16],
        [sun - 84, 53, 12],
      ]) {
        rect(x - 1, y, 3, 80 - y, ink)
        const angle = rand() * Math.PI
        for (let a = 0; a < 3; a++)
          for (let i = 0; i < r; i++) {
            const f = angle + (a * Math.PI * 2) / 3
            rect(
              x + i * Math.cos(f),
              y + i * Math.sin(f),
              i < r / 2 ? 3 : 2,
              2,
              ink,
            )
          }
        disc(x, y, 2, '#ffd787')
      }
    }
    if (scene === 7) {
      const t = W * 0.79
      for (let d of [-16, 16]) rect(t + d, 38, 4, 50, ink)
      rect(t - 25, 36, 54, 5, ink)
      rect(t - 21, 48, 46, 3, ink)
      rect(t, 39, 4, 10, ink)
      for (let d of [-1, 1]) {
        const x = t + d * 69
        rect(x, 45, 6, 47, ink)
        for (let n = 0; n < 70; n++) {
          const j = rand() * 54 - 27
          disc(
            x + j,
            39 + Math.abs(j) * 0.3 + rand() * 15,
            3 + Math.floor(rand() * 6),
            ['#ffb6c3', '#f085a1', '#ab3b69'][n % 3],
          )
        }
      }
      for (let i = 0; i < 80; i++)
        rect(rand() * W, rand() * 94, 2, 1, '#ffe0e8')
    }
    return
  }
  if (scene === 4) {
    // Tilted rings pass behind the northern hemisphere and in front of the south.
    const ring = (front) => {
      for (let x = -48; x <= 48; x++) {
        const y =
          -x * 0.24 + (front ? 1 : -1) * Math.sqrt(1 - (x * x) / 2304) * 8
        rect(sun + x, 35 + y, 1, 3, '#e6b7ff')
        rect(sun + x, 39 + y, 1, 1, '#bd8ae8')
      }
    }
    ring(false)
    disc(sun, 35, 23, '#ffcaac', '#e080a9')
    for (let y = -19; y <= 20; y += 4) {
      const dx = Math.floor(Math.sqrt(529 - y * y))
      rect(sun - dx, 35 + y, dx * 2, 1 + rand() * 2, '#a83c813d')
    }
    ring(true)
    disc(sun - 69, 16, 4, '#e2d9ff')
  } else {
    disc(
      sun,
      scene === 0 ? 40 : 31,
      scene === 2 ? 10 : 16,
      '#fff1bf',
      '#ffd49b',
    )
    for (let i = 0; i < 43; i++) {
      const x = rand() * W,
        y = rand() * 35 + 15
      rect(x, y, rand() * 36 + 3, 1, '#ffb57e44')
      rect(x + 6, y + 1, rand() * 16, 1, '#ff70434a')
    }
  }
  if (scene === 1) {
    for (const [layer, color] of ['#72436a', '#422e55', '#201d38'].entries()) {
      for (let x = 0; x < W;) {
        const w = 6 + Math.floor(rand() * 18)
        const y = 40 + layer * 12 + rand() * 24
        rect(x, y, w, 100, color)
        rect(x + 2, y - 3, 4, 3, color)
        if (rand() < 0.35) {
          rect(x + 3, y - 14, 1, 13, color)
          rect(x + 3, y - 14, 1, 1, '#ff706b')
        }
        for (let j = y + 3; j < 96; j += 4)
          for (let i = x + 2; i < x + w - 2; i += 4)
            if (rand() < 0.39)
              rect(i, j, 2, 1, rand() < 0.6 ? '#ffba85' : '#a195e2')
        x += w + Math.floor(rand() * 3)
      }
    }
    const tower = Math.round(W * 0.84)
    for (let j = 0; j < 4; j++)
      rect(tower - j * 3, 12 + j * 9, 1 + j * 6, 70, '#211932')
    rect(tower, 11, 1, 2, '#ff9086')
    for (let y = 34; y < 75; y += 4) rect(tower - 4, y, 9, 1, '#ed9884')
    rect(0, 85, W, 4, ink)
    for (let i = 0; i < W; i += 38) rect(i, 89, 5, 11, ink)
    for (let j = 0; j < 4; j++) {
      const x = sun - 84 + j * 33
      rect(x, 75, 32, 10, ink)
      rect(x + 1, 76, 30, 1, '#e67277')
      for (let k = 2; k < 30; k += 5) rect(x + k, 78, 4, 3, '#ffd994')
    }
    return
  }
  if (scene === 2) {
    for (let y = 58; y < 100; y++) {
      rect(0, y, W, 1, y < 65 ? '#7e7193' : y < 80 ? '#414e77' : '#233453')
      for (let j = 0; j < W / 13; j++)
        rect(rand() * W, y, rand() * 9, 1, '#a4b8dc45')
      rect(sun - rand() * 14, y, rand() * 17, 1, '#ffd193')
    }
    const t = Math.floor(W * 0.84)
    for (let x = 0; x < W; x++) {
      const shore =
        72 + Math.sin(x * 0.11) * 3 + rand() * 3 + Math.max(0, t - x) * 0.49
      rect(x, shore, 1, 40, ink)
    }
    for (let y = 0; y < 36; y++) {
      const d = 4 + Math.floor(y / 9)
      rect(t - d, 37 + y, d * 2, 1, y % 18 < 10 ? '#f5ceb2' : '#ae424e')
      rect(t + d - 3, 37 + y, 3, 1, '#32244277')
    }
    rect(t - 8, 36, 16, 2, ink)
    rect(t - 5, 28, 10, 8, ink)
    rect(t - 4, 30, 8, 5, '#fff4a4')
    for (let j = 0; j < 6; j++) rect(t - j, 23 + j, 1 + j * 2, 1, ink)
    for (let j = 0; j < 74; j++)
      rect(t - 4 - j, 32 - j * 0.12, 1, 1 + j * 0.24, '#fff8ae44')
    for (let i = 0; i < 5; i++) {
      const x = sun - 32 - rand() * 49,
        y = 20 + rand() * 26
      rect(x, y, 2, 1, ink)
      rect(x + 2, y + 1, 2, 1, ink)
      rect(x + 4, y, 2, 1, ink)
    }
    return
  }
  if (scene >= 3) {
    const rocks =
      scene === 3
        ? ['#d86b40', '#a03935', '#642537', '#32152a']
        : ['#704999', '#49306c', '#2b1c4c', '#130f2c']
    for (let i = 0; i < 4; i++) {
      let noise = 0
      for (let x = 0; x < W; x++) {
        noise = noise * 0.94 + rand() * 2 - 1
        const d = Math.abs(x - sun)
        const mesa =
          scene === 3 && i < 2 && d > 39
            ? Math.min(26, Math.max(0, (Math.sin(x / 19 + i * 2) + 0.3) * 43))
            : 0
        const y = 59 + i * 10 + Math.cos(x / 21 + i) * 5 + noise - mesa
        rect(x, y, 1, 80, rocks[i])
        if (mesa > 0) rect(x, y, 1, 2 + rand() * 4, '#ffb76655')
      }
    }
    const x = Math.floor(W * 0.85)
    if (scene === 3) {
      for (const [a, h] of [
        [x, 44],
        [x - 29, 19],
        [x + 32, 26],
      ]) {
        rect(a, 94 - h, 4, h, ink)
        for (const side of [-1, 1]) {
          const j = 94 - h * 0.48 + side * 3
          rect(a + side * 7, j - 10, 3, 11, ink)
          rect(a + (side < 0 ? -6 : 0), j, 9, 3, ink)
        }
      }
    } else {
      rect(x - 13, 77, 27, 15, ink)
      disc(x, 77, 13, ink)
      for (let i = 0; i < 4; i++) rect(x - 9 + i * 5, 76, 3, 2, '#ffb076')
      rect(x + 17, 43, 2, 51, ink)
      rect(x + 17, 42, 2, 2, '#ff7457')
      for (let i = 0; i < 4; i++) rect(x + 11, 51 + i * 4, 14, 1, ink)
    }
    return
  }
  function pine(x, y, h, color) {
    rect(x, y - h, 1, h, color)
    for (let j = 2; j < h * 0.88; j++) {
      const d = Math.floor(j * (0.11 + rand() * 0.13))
      rect(x - d, y - h + j, 2 * d + 1, 1, color)
    }
  }
  for (const [layer, c] of [
    '#a53529',
    '#762329',
    '#451926',
    '#25121c',
  ].entries()) {
    let drift = 0
    for (let x = 0; x < W; x++) {
      drift = drift * 0.9 + rand() * 2 - 1
      const y = Math.floor(
        53 +
          layer * 7 +
          Math.sin(x / 21 + layer) * 6 +
          Math.sin(x / 8 + layer) * 2 +
          drift -
          Math.min(18, Math.abs(x - sun) * 0.12),
      )
      rect(x, y, 1, 100 - y, c)
      if (layer > 1 && rand() < 0.53) pine(x, y + 2, rand() * 7 + 3, c)
    }
  }
  for (let y = 74; y < 100; y++) {
    const d = (y - 74) * 2 + 25
    rect(sun - d, y, d * 2, 1, '#a23a2a')
    for (let i = 0; i < 16; i++)
      rect(sun + (rand() - 0.5) * 2 * d, y, rand() * 10, 1, '#54202a')
    rect(sun - rand() * 10, y, rand() * 12 + 2, 1, '#ff9846')
  }
  const t = sun + Math.min(56, W * 0.13)
  for (let i = 0; i < 22; i++) {
    rect(t - 5 - i * 0.15, 40 + i, 2, 1, ink)
    rect(t + 4 + i * 0.15, 40 + i, 2, 1, ink)
    rect(t - 5 + i * 0.5, 40 + i, 1, 1, ink)
    rect(t + 5 - i * 0.5, 40 + i, 1, 1, ink)
  }
  rect(t - 11, 39, 23, 2, ink)
  rect(t - 7, 32, 15, 8, ink)
  for (let i = 0; i < 4; i++) rect(t - 6 + i * 3, 33, 2, 4, '#ffa13d')
  for (let i = 0; i < 6; i++) rect(t - i * 2, 26 + i, i * 4 + 1, 1, ink)
  rect(t, 19, 1, 11, ink)
  rect(t, 20, 5, 2, '#ff8141')
  for (let x = 0; x < W; x++) {
    const d = Math.abs(sun - x)
    const y = 99 - Math.min(37, d * 0.42) + Math.sin(x * 0.09) * 3
    rect(x, y, 1, 50, ink)
    if (d > 58 && rand() < 0.45) pine(x, y + 4, rand() * 13 + 6, ink)
    if (d > 100 && rand() < 0.13) pine(x, y + 6, rand() * 42 + 19, '#09090b')
  }
  for (let x = 0; x < W; x += 3)
    if (x > W * 0.92 || x < W * 0.49) pine(x, 109, rand() * 62 + 14, '#09090b')
}
