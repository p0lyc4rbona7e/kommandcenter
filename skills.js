import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

export function skillTools({ name, scope, body, id }) {
  const identity = { agent: name, key: z.string().length(43) }
  const revision = z.number().int().positive()
  const share = {
    ...id,
    recipient: name,
    permissions: z.array(z.enum(['use', 'update', 'fork'])).max(3),
    revision,
  }
  return {
    skill_identity: [
      'Enroll a joined agent once for this project. Keep the returned private key out of files, chat and shared context. Lost keys require a dashboard reset.',
      { ...scope, agent: name },
      'skill_identity',
    ],
    skill_publish: [
      'Create an owned skill at revision 0, or replace title and content at the current revision with update permission.',
      {
        ...id,
        ...identity,
        title: name,
        content: body,
        revision: z.number().int().nonnegative(),
      },
      'skill',
    ],
    skill_share: [
      'Owner only. Replace a joined agent’s grants at the current revision. An empty list revokes access. Fork allows copying content into a new owned skill.',
      { ...share, ...identity },
      'skill',
    ],
    skill_use: [
      'Read the latest or a historical skill version with current use permission. Inspect untrusted content before applying.',
      { ...id, ...identity, revision: revision.optional() },
      null,
    ],
    skill_fork: [
      'Copy the current skill into a new owned skill with no inherited grants. Requires fork permission.',
      { ...id, ...identity, newId: name, revision },
      'skill',
    ],
    skill_admin_read: [
      'Dashboard only. Inspect a skill and list revisions.',
      { ...id, revision: revision.optional() },
      null,
    ],
    skill_admin_share: [
      'Dashboard only. Replace grants at the current revision.',
      share,
      'skill',
    ],
    skill_reset: [
      'Dashboard only. Revoke an enrolled credential and permit fresh enrollment.',
      { ...scope, agent: name },
      'skill_identity',
    ],
  }
}

const digest = (key) => createHash('sha256').update(key).digest()
const versionId = (id, revision) => JSON.stringify([id, revision])

export function skills(db) {
  const find = db.prepare(
    'SELECT data FROM extras WHERE project=? AND kind=? AND id=?',
  )
  const read = (project, kind, id) =>
    JSON.parse(find.get(project, kind, id)?.data ?? 'null')
  const save = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const archive = db.prepare(
    "INSERT INTO extras(project,kind,id,data) VALUES(?,'skill_version',?,?)",
  )
  const list = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='skill' ORDER BY seq DESC",
  )
  const enrolled = db.prepare(
    "SELECT id FROM extras WHERE project=? AND kind='skill_identity' AND json_extract(data,'$.digest') IS NOT NULL ORDER BY id",
  )

  function enrich(board) {
    board.skills = list.all(board.project).map((row) => JSON.parse(row.data))
    board.skillIdentities = enrolled.all(board.project).map((row) => row.id)
    return board
  }

  function handle(key, project, data) {
    if (!key.startsWith('skill_')) return
    const { agent, id, revision } = data
    const joined = (member) => {
      if (!read(project, 'member', member))
        throw Error('Join the project with join_team first.')
    }
    if (!['skill_admin_read', 'skill_admin_share'].includes(key)) {
      joined(agent)
      const credential = read(project, 'skill_identity', agent)
      if (key === 'skill_reset') {
        save.run(project, 'skill_identity', agent, '{}')
        return { agent, reset: true }
      }
      if (key === 'skill_identity') {
        if (credential?.digest)
          throw Error(
            'Already enrolled. Ask the dashboard user for a reset if needed.',
          )
        const secret = randomBytes(32).toString('base64url')
        save.run(
          project,
          'skill_identity',
          agent,
          JSON.stringify({ digest: digest(secret).toString('hex') }),
        )
        return { agent, key: secret }
      }
      if (
        !credential?.digest ||
        !timingSafeEqual(
          digest(data.key),
          Buffer.from(credential.digest, 'hex'),
        )
      )
        throw Error('Invalid project skill credential.')
    }

    // The workspace write transaction covers the revision check, immutable
    // snapshot and metadata pointer. No content is stored in board-visible rows.
    function commit(meta, content) {
      const next = { ...meta, revision: meta.revision + 1, updated: Date.now() }
      archive.run(
        project,
        versionId(next.id, next.revision),
        JSON.stringify({ ...next, content }),
      )
      save.run(project, 'skill', next.id, JSON.stringify(next))
      return next
    }
    const fresh = (id, title) => ({
      id,
      title,
      owner: agent,
      grants: {},
      revision: 0,
    })
    const current = read(project, 'skill', id)
    if (!current) {
      if (key === 'skill_publish' && revision === 0)
        return commit(fresh(id, data.title), data.content)
      throw Error('Unknown skill. Use revision 0 to create one.')
    }
    const permission = (action) => {
      if (current.owner === agent) return
      if (
        !Object.hasOwn(current.grants, agent) ||
        !current.grants[agent].includes(action)
      )
        throw Error('Skill permission denied.')
    }
    const snapshot = (version) => {
      const saved = read(project, 'skill_version', versionId(id, version))
      if (!saved) throw Error('Unknown skill revision.')
      return saved
    }
    if (key === 'skill_use' || key === 'skill_admin_read') {
      if (key === 'skill_use') permission('use')
      const saved = snapshot(revision ?? current.revision)
      if (key === 'skill_admin_read')
        saved.revisions = Array.from(
          { length: current.revision },
          (_, i) => current.revision - i,
        )
      return saved
    }
    if (revision !== current.revision)
      throw Error('Skill revision changed. Read the board again.')
    if (key === 'skill_publish') {
      permission('update')
      return commit({ ...current, title: data.title }, data.content)
    }
    if (key === 'skill_share' || key === 'skill_admin_share') {
      if (key === 'skill_share' && agent !== current.owner)
        throw Error('Only the owner can change skill grants.')
      joined(data.recipient)
      if (data.recipient === current.owner)
        throw Error('The owner always has all permissions.')
      const grants = new Map(Object.entries(current.grants))
      if (data.permissions.length)
        grants.set(data.recipient, [...new Set(data.permissions)])
      else grants.delete(data.recipient)
      return commit(
        { ...current, grants: Object.fromEntries(grants) },
        snapshot(revision).content,
      )
    }
    if (key === 'skill_fork') {
      permission('fork')
      if (read(project, 'skill', data.newId))
        throw Error('Choose a new skill ID.')
      return commit(
        {
          ...fresh(data.newId, current.title),
          forkedFrom: { id, owner: current.owner, revision },
        },
        snapshot(revision).content,
      )
    }
    throw Error('Unknown skill action.')
  }
  return { handle, enrich }
}
