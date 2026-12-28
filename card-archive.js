export function archiveTools({ id, name }) {
  const fields = { ...id, agent: name }
  return {
    remove_card: [
      'Archive a card by ID as its author or project manager. Tasks and reports stay intact. Updates stay hidden until restore_card.',
      fields,
      'card_visibility',
    ],
    restore_card: [
      'Restore the latest version of a card listed under board.archivedCards. Only its author or project manager may restore it.',
      fields,
      'card_visibility',
    ],
  }
}

export function cardArchive(db) {
  // Visibility is independent of the latest payload. Automatic updates from
  // checkpoints, test runs and releases can still replace their card records.
  const list = db.prepare(
    "SELECT id,data FROM extras WHERE project=? AND kind='card_visibility' AND json_extract(data,'$.archived')=1",
  )
  const member = db.prepare(
    "SELECT json_extract(data,'$.role') AS role FROM extras WHERE project=? AND kind='member' AND id=?",
  )
  const write = db.prepare(
    "INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,'card_visibility',?,?)",
  )
  function enrich(board) {
    const hidden = new Map(
      list.all(board.project).map((row) => [row.id, JSON.parse(row.data)]),
    )
    board.archivedCards = []
    board.cards = board.cards.filter(({ id, title, agent, updated }) => {
      const record = hidden.get(id)
      if (!record) return true
      board.archivedCards.push({
        id,
        title,
        agent,
        updated,
        archivedAt: record.at,
        archivedBy: record.by,
      })
      return false
    })
  }
  function authorize(project, agent, card) {
    if (agent === 'human') return
    const membership = member.get(project, agent)
    if (!membership) throw Error('Join the team before managing cards.')
    if (card && membership.role !== 'manager' && card.agent !== agent)
      throw Error('Only the card author or manager can do that.')
  }
  function publish(project, data, old, checkpoint) {
    // A validated work_update follows the current task owner after handoff.
    // No client-supplied flag can select this path.
    if (checkpoint) return
    if (data.agent) authorize(project, data.agent, old)
    else if (old?.agent)
      throw Error('Provide the card author or manager as agent.')
    // Existing cards, including older cards with no author, cannot be claimed.
    if (old) data.agent = old.agent
  }
  function change(key, project, { id, agent }, card) {
    if (!card) throw Error('Unknown card')
    authorize(project, agent, card)
    const archived = key === 'remove_card'
    write.run(
      project,
      id,
      JSON.stringify({ archived, by: agent, at: Date.now() }),
    )
    return { id, archived }
  }
  return { change, publish, enrich }
}
