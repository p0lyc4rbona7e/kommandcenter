// Only serve recognized raster bytes from the selected project's library.
export function raster(entry) {
  if (!entry || entry.encoding !== 'base64' || entry.category !== 'file') return
  const bytes = Buffer.from(entry.content, 'base64')
  const prefix = bytes.subarray(0, 12).toString('latin1')
  const mime = prefix.startsWith('\x89PNG\r\n\x1a\n')
    ? 'image/png'
    : prefix.startsWith('\xff\xd8\xff')
      ? 'image/jpeg'
      : /^GIF8[79]a/.test(prefix)
        ? 'image/gif'
        : /^RIFF....WEBP/s.test(prefix)
          ? 'image/webp'
          : null
  if (mime) return { mime, bytes }
}
