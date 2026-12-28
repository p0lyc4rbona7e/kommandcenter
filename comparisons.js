import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { raster } from './images.js'

export function comparisonTools({ scope, id, name }) {
  const side = z.enum(['before', 'after'])
  const coordinate = z.number().min(0).max(1)
  const actor = { ...id, agent: name }
  return {
    comparison_sources: [
      'List project library raster images available for comparison, with their paths, revisions and MIME types.',
      scope,
      null,
    ],
    compare_images: [
      'Pin two project library raster files for design review. Provide a new comparison id and the exact before and after library paths. See board.comparisons.',
      {
        ...actor,
        title: name,
        before: name,
        after: name,
        beforeRevision: z.number().int().positive().optional(),
        afterRevision: z.number().int().positive().optional(),
      },
      'comparison',
    ],
    comparison_image: [
      'Read one pinned comparison image as base64, including its original library revision and MIME type. Large results are possible.',
      { ...id, side },
      null,
    ],
    annotate_image: [
      'Add feedback to a comparison side. Use x and y from 0 to 1 relative to that image, measured from its top left.',
      {
        ...actor,
        side,
        x: coordinate,
        y: coordinate,
        text: z.string().trim().min(1).max(4000),
      },
      'comparison',
    ],
    resolve_annotation: [
      'Mark a comparison annotation resolved or reopen it. Use its annotation id from board.comparisons.',
      { ...actor, annotation: name, resolved: z.boolean() },
      'comparison',
    ],
  }
}

export function comparisons(db) {
  const getExtra = db.prepare(
    'SELECT data FROM extras WHERE project=? AND kind=? AND id=?',
  )
  const save = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const entries = db.prepare(
    "SELECT data FROM records WHERE project=? AND kind='entry' AND json_extract(data,'$.category')='file' AND json_extract(data,'$.encoding')='base64' ORDER BY seq DESC",
  )
  const rows = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='comparison' ORDER BY seq DESC",
  )
  const load = (project, kind, id) =>
    JSON.parse(getExtra.get(project, kind, id)?.data ?? 'null')
  const pinKey = ({ path, revision }) => JSON.stringify([path, revision])
  function enrich(board) {
    board.comparisons = rows.all(board.project).map((r) => JSON.parse(r.data))
    return board
  }
  function handle(key, project, data, get) {
    const { id, agent } = data
    if (agent && agent !== 'human' && !load(project, 'member', agent))
      throw Error('Join the team before contributing feedback.')
    if (key === 'comparison_sources') {
      const images = []
      for (const row of entries.iterate(project)) {
        const entry = JSON.parse(row.data)
        const image = raster(entry)
        if (image)
          images.push({
            path: entry.path,
            revision: entry.revision,
            mime: image.mime,
          })
      }
      return images
    }
    const record = load(project, 'comparison', id)
    const updated = Date.now()
    if (key === 'compare_images') {
      if (record) throw Error('Choose a new comparison ID.')
      if (data.before === data.after)
        throw Error('Choose two different images.')
      function pin(path, expected) {
        const entry = get(project, 'entry', JSON.stringify(['file', path]))
        const image = raster(entry)
        if (!image)
          throw Error('Choose a raster image in this project’s library.')
        if (expected !== undefined && entry.revision !== expected)
          throw Error('Image version changed. Reopen the comparison form.')
        const ref = { path, revision: entry.revision }
        const key = pinKey(ref)
        if (!getExtra.get(project, 'comparison_image', key)) {
          const snapshot = {
            ...ref,
            mime: image.mime,
            content: image.bytes.toString('base64'),
          }
          save.run(project, 'comparison_image', key, JSON.stringify(snapshot))
        }
        return ref
      }
      const comparison = {
        id,
        agent,
        title: data.title,
        before: pin(data.before, data.beforeRevision),
        after: pin(data.after, data.afterRevision),
        annotations: [],
        updated,
      }
      save.run(project, 'comparison', id, JSON.stringify(comparison))
      return comparison
    }
    if (!record) throw Error('Unknown comparison.')
    if (key === 'comparison_image')
      return load(project, 'comparison_image', pinKey(record[data.side]))
    let annotation
    if (key === 'annotate_image') {
      const { x, y, text, side } = data
      annotation = {
        id: randomUUID(),
        agent,
        x,
        y,
        text,
        side,
        resolved: false,
        created: updated,
      }
      record.annotations.push(annotation)
    } else if (key === 'resolve_annotation') {
      annotation = record.annotations.find((a) => a.id === data.annotation)
      if (!annotation) throw Error('Unknown annotation.')
      annotation.resolved = data.resolved
      annotation.updated = updated
      annotation.updatedBy = agent
    } else throw Error('Unknown comparison action.')
    record.updated = updated
    save.run(project, 'comparison', id, JSON.stringify(record))
    return annotation
  }
  return { enrich, handle }
}
