import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

const id = 'review'
const first = {
  id,
  title: 'Review notes',
  revision: 0,
  content: 'private checklist 83',
}
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kc-skills-'))
  const db = workspace(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function open(project) {
    db.run('create_project', { project })
    return (key, data = {}) => db.run(key, { project, ...data })
  }
  const main = open('main'),
    other = open('other')
  const enroll = (agent, client = main) => {
    client('join_team', { agent, name: agent })
    return client('skill_identity', { agent })
  }
  const owner = enroll('lead'),
    worker = enroll('dev')
  const publish = main('skill_publish', { ...first, ...owner })
  assert.equal(publish.revision, 1)
  assert.equal(publish.owner, 'lead')
  const grant = (permissions, revision) =>
    main('skill_share', {
      ...owner,
      id,
      recipient: 'dev',
      permissions,
      revision,
    })
  return { dir, main, other, owner, worker, enroll, grant }
}

test('enrollment is one-time and project-scoped; reset invalidates credentials', (t) => {
  const { dir, main, other, owner, worker, enroll } = fixture(t)
  assert.throws(() => main('skill_identity', { agent: 'unknown' }), /join_team/)
  assert.throws(
    () => main('skill_identity', { agent: owner.agent }),
    /enrolled/,
  )
  assert.deepEqual(main('board').skillIdentities, ['dev', 'lead'])
  assert.equal(
    readFileSync(join(dir, '.kommandcenter', 'workspace.sqlite')).includes(
      owner.key,
    ),
    false,
  )
  assert.throws(
    () => main('skill_use', { ...owner, id, key: worker.key }),
    (e) => !e.message.includes(worker.key) && /credential/.test(e.message),
  )
  const alternate = enroll(owner.agent, other)
  assert.notEqual(alternate.key, owner.key)
  assert.throws(
    () => other('skill_publish', { ...first, ...owner }),
    /credential/,
  )
  assert.deepEqual(other('board').skills, [])
  main('skill_reset', { agent: owner.agent })
  assert.deepEqual(main('board').skillIdentities, ['dev'])
  assert.throws(() => main('skill_use', { ...owner, id }), /credential/)
  const replacement = main('skill_identity', { agent: owner.agent })
  assert.notEqual(replacement.key, owner.key)
  assert.equal(main('skill_use', { ...replacement, id }).content, first.content)
  assert.throws(() => main('skill_use', { ...owner, id }), /credential/)
})

test('private skill content stays out of board, grants, metadata and library', (t) => {
  const { main, owner, worker, grant } = fixture(t)
  const metadata = grant(['update'], 1)
  assert.deepEqual(metadata.grants, { dev: ['update'] })
  const board = main('board')
  assert.deepEqual(board.skills, [metadata])
  for (const value of [first.content, owner.key, worker.key])
    assert.equal(JSON.stringify(board).includes(value), false)
  assert.deepEqual(main('search_library', { query: 'checklist' }).matches, [])
  assert.throws(() => main('skill_use', { ...worker, id }), /denied/)
  assert.throws(
    () => main('skill_fork', { ...worker, id, newId: 'copy', revision: 2 }),
    /denied/,
  )
  assert.throws(
    () =>
      main('skill_share', {
        ...worker,
        id,
        recipient: 'dev',
        permissions: ['use'],
        revision: 2,
      }),
    /owner/,
  )
  assert.throws(
    () => main('skill_publish', { ...worker, ...first, revision: 1 }),
    /revision/,
  )
  const edited = main('skill_publish', {
    ...worker,
    ...first,
    revision: 2,
    content: 'changed',
  })
  assert.equal(edited.owner, 'lead')
  assert.equal(edited.revision, 3)
  assert.equal(main('skill_use', { ...owner, id }).content, 'changed')
})

test('version history is immutable and historical access follows current grants', (t) => {
  const { main, worker, grant, owner } = fixture(t)
  grant(['use'], 1)
  assert.throws(
    () => main('skill_publish', { ...worker, ...first, revision: 2 }),
    /denied/,
  )
  main('skill_publish', { ...owner, ...first, revision: 2, content: 'next' })
  assert.equal(
    main('skill_use', { ...worker, id, revision: 1 }).content,
    first.content,
  )
  assert.equal(main('skill_use', { ...worker, id }).content, 'next')
  assert.throws(
    () => main('skill_use', { ...worker, id, revision: 99 }),
    /revision/,
  )
  const share = { id, recipient: 'dev', permissions: [], revision: 3 }
  main('skill_admin_share', share)
  assert.throws(
    () => main('skill_use', { ...worker, id, revision: 2 }),
    /denied/,
  )
  assert.throws(() => main('skill_admin_share', share), /revision/)
  const old = main('skill_admin_read', { id, revision: 2 })
  assert.deepEqual(old.revisions, [4, 3, 2, 1])
  assert.deepEqual(old.grants, { dev: ['use'] })
  assert.equal(old.content, first.content)
  assert.deepEqual(main('skill_admin_read', { id }).grants, {})
})

test('fork requires permission, retains provenance and has independent grants and revisions', (t) => {
  const { main, worker, grant, owner } = fixture(t)
  const fork = { ...worker, id, newId: 'copy', revision: 1 }
  assert.throws(() => main('skill_fork', fork), /denied/)
  grant(['fork'], 1)
  assert.throws(() => main('skill_fork', fork), /revision/)
  const copy = main('skill_fork', { ...fork, revision: 2 })
  assert.equal(copy.owner, 'dev')
  assert.equal(copy.revision, 1)
  assert.deepEqual(copy.forkedFrom, { id, owner: 'lead', revision: 2 })
  assert.deepEqual(copy.grants, {})
  assert.throws(
    () => main('skill_fork', { ...fork, revision: 2 }),
    /new skill ID/,
  )
  grant([], 2)
  assert.equal(
    main('skill_use', { ...worker, id: 'copy' }).content,
    first.content,
  )
  assert.throws(() => main('skill_use', { ...owner, id: 'copy' }), /denied/)
})
