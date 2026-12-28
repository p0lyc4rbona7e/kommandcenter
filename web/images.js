const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
export function gallery(project, images) {
  if (!images?.length) return ''
  return (
    '<div class="screens">' +
    images
      .map((path) => {
        const url = '/image?' + new URLSearchParams({ project, path })
        return `<button type="button" class="screen" data-action="enlarge" data-url="${escape(url)}" data-path="${escape(path)}"><img loading="lazy" src="${escape(url)}" alt="${escape(path)}"></button>`
      })
      .join('') +
    '</div>'
  )
}
export function imagePicker(board, selected = []) {
  const paths = board.entries
    .filter(
      (e) =>
        e.category === 'file' &&
        e.encoding === 'base64' &&
        /\.(png|jpe?g|webp|gif)$/i.test(e.path),
    )
    .map((e) => e.path)
  if (!paths.length && !selected.length) return ''
  return `<details class="attachments"><summary>Attach library images</summary>${[...new Set([...paths, ...selected])].map((p) => `<label><input type="checkbox" name="img:${escape(p)}" value="${escape(p)}" ${selected.includes(p) ? 'checked' : ''}>${escape(p)}</label>`).join('')}</details>`
}
