import { z } from 'zod'

const reactions = z.enum(['👍', '❤️', '🎉', '👀', '✅'])
const typingLifetime = 7000

export function chatTools({ name, scope }) {
  return {
    react: [
      'Toggle your reaction to a message by its event sequence number.',
      {
        ...scope,
        agent: name,
        seq: z.number().int().positive(),
        emoji: reactions,
      },
      'reaction',
    ],
    typing: [
      'Show or clear a typing indicator for a conversation. It expires in seven seconds.',
      { ...scope, from: name, to: name, active: z.boolean() },
      'typing',
    ],
  }
}

export function chat(db) {
  const message = db.prepare(
    "SELECT 1 FROM records WHERE project=? AND seq=? AND kind='message'",
  )
  const get = db.prepare(
    'SELECT data FROM extras WHERE project=? AND kind=? AND id=?',
  )
  const save = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const latest = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='typing' ORDER BY seq DESC",
  )
  const reactionRows = db.prepare(`
    SELECT id,data FROM extras WHERE project=? AND kind='reaction'
      AND id IN (SELECT value FROM json_each(?))`)

  function checkMessage(project, seq) {
    if (!Number.isSafeInteger(seq) || seq < 1 || !message.get(project, seq))
      throw Error('Unknown message in this project')
  }

  function indicator(project, { from, to, active }) {
    if (to.startsWith('#') && !get.get(project, 'group', to.slice(1)))
      throw Error('Unknown group')
    const value = { from, to, active, updated: Date.now() }
    // A late stop from an earlier conversation should never hide a newer one.
    if (!active) {
      const previous = JSON.parse(
        get.get(project, 'typing', from)?.data ?? 'null',
      )
      if (!previous?.active || previous.to !== to) return value
    }
    save.run(project, 'typing', from, JSON.stringify(value))
    return value
  }

  function handle(key, project, data) {
    if (key === 'message') {
      if (data.replyTo !== undefined) checkMessage(project, data.replyTo)
      indicator(project, { from: data.from, to: data.to, active: false })
      return
    }
    if (key === 'typing') return indicator(project, data)
    if (key !== 'react') return
    const { agent, seq, emoji } = data
    checkMessage(project, seq)
    reactions.parse(emoji)
    const id = String(seq)
    const counts = JSON.parse(get.get(project, 'reaction', id)?.data ?? '{}')
    const agents = new Set(counts[emoji])
    const active = !agents.delete(agent)
    if (active) agents.add(agent)
    if (agents.size) counts[emoji] = [...agents]
    else delete counts[emoji]
    // Persist an empty map too, so undoing the last reaction bumps the project version.
    save.run(project, 'reaction', id, JSON.stringify(counts))
    return { seq, emoji, active, reactions: counts }
  }

  function enrich(result) {
    const { project, events } = result
    const messages = new Map()
    for (const event of events) {
      if (event.kind !== 'message') continue
      event.reactions = {}
      messages.set(String(event.seq), event)
    }
    if (messages.size) {
      for (const { id, data } of reactionRows.iterate(
        project,
        JSON.stringify([...messages.keys()]),
      ))
        messages.get(id).reactions = JSON.parse(data)
    }
    result.typing = []
    const cutoff = Date.now() - typingLifetime
    for (const { data } of latest.iterate(project)) {
      const { from, to, active, updated } = JSON.parse(data)
      if (active && updated > cutoff) result.typing.push({ from, to, updated })
    }
    return result
  }
  return { handle, enrich }
}
