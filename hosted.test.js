import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { hostedAccess } from './hosted.js'
import { appFor } from './server.js'
import { workspace } from './workspace.js'

const password = 'a'.repeat(40),
  first = 'b'.repeat(40),
  second = 'c'.repeat(40)
const env = {
  FLY_APP_NAME: 'kc-test',
  KC_PASSWORD: password,
  KC_MCP_TOKENS: first + ',' + second,
}
const admin = 'Basic ' + Buffer.from('admin:' + password).toString('base64')
const origin = 'https://kc-test.fly.dev'

test('hosted startup requires separate strong credentials and excludes execution bindings', () => {
  for (const values of [
    { FLY_APP_NAME: '' },
    { KC_PASSWORD: 'abc' },
    { KC_MCP_TOKENS: '' },
    { KC_MCP_TOKENS: password },
    { KC_MCP_TOKENS: first + ',' + first },
  ])
    assert.throws(() => hostedAccess({ ...env, ...values }))
  assert.throws(
    () => appFor({ workers: {} }, null, hostedAccess(env)),
    /workers/,
  )
})

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kc-hosted-'))
  const store = workspace(root)
  const app = appFor(store, null, hostedAccess(env))
  // Model the edge terminating HTTPS without public DNS or a live Fly account.
  const server = createServer((req, res) => {
    req.headers.host = req.headers['test-host'] ?? 'kc-test.fly.dev'
    req.headers['x-forwarded-proto'] = req.headers['test-proto'] ?? 'https'
    app(req, res)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return 'http://127.0.0.1:' + server.address().port
}

test('dashboard, API, media and MCP reject missing, crossed and off-origin credentials', async (t) => {
  const url = await fixture(t)
  const get = (path, headers = {}) => fetch(url + path, { headers })
  for (const path of ['/', '/ui.js', '/image', '/api/board', '/mcp'])
    assert.equal((await get(path)).status, 401)
  assert.equal((await get('/', { authorization: admin })).status, 200)
  assert.equal((await get('/mcp', { authorization: admin })).status, 401)
  assert.equal(
    (await get('/', { authorization: 'Bearer ' + first })).status,
    401,
  )
  assert.equal(
    (await get('/mcp', { authorization: 'Bearer ' + password })).status,
    401,
  )
  for (const headers of [
    { origin: 'https://other.example' },
    { 'test-host': 'other.example' },
    { 'test-proto': 'http' },
  ])
    assert.equal(
      (await get('/', { authorization: admin, ...headers })).status,
      403,
    )
  const post = (extra) =>
    fetch(url + '/api/projects', {
      method: 'POST',
      headers: {
        authorization: admin,
        'content-type': 'application/json',
        ...extra,
      },
      body: '{}',
    })
  assert.equal((await post({})).status, 403)
  assert.equal((await post({ origin })).status, 200)
})

test('two authenticated MCP devices share assignments, progress and versioned files', async (t) => {
  const url = await fixture(t)
  async function device(token) {
    const c = new Client({ name: 'device', version: '1' })
    await c.connect(
      new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    )
    t.after(() => c.close())
    assert.match(c.getInstructions(), /work_update/)
    const tools = (await c.listTools()).tools.map((tool) => tool.name)
    assert.ok(
      tools.includes('work_update') &&
        !tools.includes('git_commit') &&
        !tools.includes('release_publish'),
    )
    return async (name, args = {}) => {
      const r = await c.callTool({
        name,
        arguments: { project: 'Shared', ...args },
      })
      if (r.isError) throw Error(r.content[0].text)
      return JSON.parse(r.content[0].text)
    }
  }
  const a = await device(first),
    b = await device(second)
  assert.match((await a('create_project')).workflow.gaps.join(' '), /join_team/)
  await a('join_team', { agent: 'lead', name: 'Manager' })
  await b('join_team', { agent: 'dev', name: 'Dev' })
  await a('task', { id: 'T', owner: 'dev', title: 'Ship', status: 'todo' })
  assert.deepEqual((await b('inbox', { agent: 'dev' })).workflow.assigned, [
    'T',
  ])
  await b('work_update', {
    agent: 'dev',
    task: 'T',
    progress: 60,
    status: 'active',
    detail: 'Passing checks',
  })
  assert.equal((await a('board')).cards[0].progress, 60)
  const file = { category: 'file', path: 'handoff.md' }
  await b('save', { ...file, content: 'Ready', revision: 0 })
  assert.equal((await a('read', file)).content, 'Ready')
  await assert.rejects(
    a('save', { ...file, content: 'Old', revision: 0 }),
    /Revision/,
  )
})
