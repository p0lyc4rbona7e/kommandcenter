import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { workspace } from './workspace.js'
import { appFor } from './server.js'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'kommandcenter-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
test('launch-directory isolation, overview and versioned library', (t) => {
  const root = temp(t)
  let db = workspace(root)
  const project = 'Kay 3D'
  db.run('create_project', { project })
  db.run('create_project', { project: 'Other' })
  db.run('progress', { project, progress: 0 })
  db.run('progress', { project, detail: 'Starting up' })
  const entry = {
    project,
    category: 'skill',
    path: 'review.md',
    content: 'test',
    revision: 0,
  }
  db.run('save', entry)
  assert.throws(() => db.run('save', entry), /Revision/)
  db.close()
  db = workspace(root)
  assert.equal(db.list()[0].progress, 0)
  assert.equal(db.list()[0].overview, 'Starting up')
  assert.equal(db.run('board', { project: 'Other' }).entries.length, 0)
  assert.equal(
    db.run('read', { project, category: 'skill', path: entry.path }).content,
    'test',
  )
  db.close()
  const other = workspace(temp(t))
  assert.equal(other.list().length, 0)
  other.close()
})
test('two Streamable HTTP clients share assignments, messages, cards and review', async (t) => {
  const root = temp(t)
  const store = workspace(root)
  const server = appFor(store).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  try {
    assert.equal(
      (await fetch(url, { headers: { origin: 'https://example.org' } })).status,
      403,
    )
    for (const path of [
      '/',
      '/face.txt',
      '/ui.js',
      '/forest.js',
      '/space-mono.woff2',
      '/jersey-10.woff2',
    ])
      assert.equal((await fetch(url + path)).status, 200)
    const project = 'demo'
    async function connect(name) {
      const c = new Client({ name, version: '1' })
      await c.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp')))
      assert.match(c.getInstructions(), /Reviewer/)
      assert.ok((await c.listTools()).tools.length >= 10)
      assert.equal((await c.listPrompts()).prompts[0].name, 'team_workflow')
      return async (name, args = {}) => {
        const r = await c.callTool({ name, arguments: { project, ...args } })
        if (r.isError) throw Error(r.content[0].text)
        return JSON.parse(r.content[0].text)
      }
    }
    const boss = await connect('boss'),
      worker = await connect('worker')
    await boss('create_project')
    assert.equal(
      (await boss('join_team', { agent: 'boss', name: 'Morgan' })).role,
      'manager',
    )
    const briefing = await worker('join_team', { agent: 'dev', name: 'Dev' })
    assert.equal(briefing.role, 'member')
    const wake = worker('wait_for_work', {
      agent: 'dev',
      version: briefing.version,
      seconds: 2,
    })
    const task = { id: 'T', title: 'Build', owner: 'dev', status: 'active' }
    await boss('task', task)
    assert.equal((await wake).changed, true)
    assert.equal((await worker('inbox', { agent: 'dev' })).tasks[0].id, 'T')
    await worker('agent_status', {
      id: 'dev',
      name: 'Dev',
      role: 'worker',
      status: 'active',
      progress: 40,
    })
    await worker('publish_card', {
      id: 'c',
      title: 'Tests',
      content: { checks: [true, 3] },
      layout: 'metrics',
      agents: ['dev'],
      tasks: ['T'],
      wide: true,
    })
    await worker('message', { from: 'dev', to: 'all', text: 'Ready' })
    await worker('review', {
      task: 'T',
      from: 'dev',
      to: 'human',
      decision: 'request',
      text: 'Tests pass',
    })
    await assert.rejects(
      boss('task', { ...task, status: 'done' }),
      /outstanding/,
    )
    const approval = {
      task: 'T',
      from: 'human',
      to: 'dev',
      decision: 'approve',
      text: 'Verified',
    }
    await assert.rejects(boss('review', approval), /dashboard/)
    const response = await fetch(url + '/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...approval, project }),
    })
    assert.equal(response.status, 200)
    await boss('task', { ...task, status: 'done' })
    const b = await worker('board')
    assert.equal(b.tasks[0].status, 'done')
    assert.deepEqual(b.cards[0].agents, ['dev'])
    assert.deepEqual(b.cards[0].tasks, ['T'])
    assert.equal(b.cards[0].layout, 'metrics')
    assert.equal(b.agents[0].progress, 40)
    assert.equal(b.events.length, 3)
    assert.deepEqual(b.cards[0].content.checks, [true, 3])
  } finally {
    server.close()
    server.closeAllConnections()
    store.close()
  }
})
test('mcp alias creates project in process cwd', async (t) => {
  const cwd = temp(t)
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('cli.js', import.meta.url)),
      'mcp',
      '--no-browser',
      '--no-tui',
      '-p',
      'test',
      '--port',
      '24139',
    ],
    { cwd },
  )
  const ready = await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit'),
  ])
  assert.match(String(ready[0]), /Streamable HTTP/)
  child.kill()
  await once(child, 'exit')
  const db = workspace(cwd)
  assert.equal(db.list()[0].project, 'test')
  db.close()
})

test('dashboard skips idle downloads, then refreshes on identity, group and settings updates', async (t) => {
  const db = workspace(temp(t))
  const project = 'Live'
  db.run('create_project', { project })
  const server = appFor(db).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/api/'
  const send = (name, args, version) =>
    fetch(url + name, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(version ? { 'X-Workspace-Version': version } : {}),
      },
      body: JSON.stringify(args),
    })
  try {
    let version
    async function updated() {
      const response = await send('board', { project }, version)
      assert.equal(response.status, 200)
      version = response.headers.get('X-Workspace-Version')
      assert.ok(version)
      const idle = await send('board', { project }, version)
      assert.equal(idle.status, 204)
      assert.equal(await idle.text(), '')
      return response.json()
    }
    await updated()
    await send('identity', { name: 'Owner', avatar: 7 })
    assert.equal((await updated()).human.name, 'Owner')
    await send('group', {
      project,
      id: 'design',
      name: 'Design',
      members: ['a'],
    })
    assert.equal((await updated()).groups[0].id, 'design')
    await send('configure', { values: { chat: false } })
    assert.equal((await updated()).settings.chat, false)
    assert.equal(
      (await send('message', { project, from: 'human', to: 'all', text: 'hi' }))
        .status,
      400,
    )
  } finally {
    server.close()
    server.closeAllConnections()
    db.close()
  }
})
