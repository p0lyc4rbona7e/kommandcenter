import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { appFor } from './server.js'
import { workspace } from './workspace.js'
import { deviceMain, deviceOptions, turnBridge, runTurn } from './device-cli.js'
import { deviceView } from './web/devices.js'

const project = 'Test'
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'device-'))
  let db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const run = (key, data = {}) => db.run(key, { project, ...data })
  run('create_project')
  for (const agent of ['manager', 'dev', 'other'])
    run('join_team', { agent, name: agent })
  const identity = {
    agent: 'dev',
    device: 'Laptop',
    session: randomUUID(),
    provider: 'codex',
    mode: 'read',
    worktree: false,
    project,
  }
  const poll = (data = {}) =>
    run('device_poll', { ...identity, action: 'poll', ...data })
  const task = () =>
    run('task', { id: 'R', owner: 'dev', title: 'Read', status: 'todo' })
  return {
    run,
    db,
    identity,
    poll,
    task,
    reopen() {
      db.close()
      db = workspace(root)
    },
  }
}

test('runner opt-in, authentication and endpoint constraints', () => {
  const opts = ['-p', 'Test', '--agent', 'dev']
  const local = deviceOptions(opts, { KC_TOKEN: 'not-for-loopback' })
  assert.deepEqual(local.headers, {})
  assert.equal(local.identity.mode, 'observe')
  for (const server of [
    'http://public.example/mcp',
    'https://me@example.com/mcp',
    'https://example.com/path',
  ])
    assert.throws(() =>
      deviceOptions([...opts, '--server', server], { KC_TOKEN: 'x' }),
    )
  assert.throws(() => deviceOptions([...opts, '--edits', '--run']), /worktree/)
  assert.throws(
    () => deviceOptions(opts, { KC_MCP_URL: 'https://example.com/mcp' }),
    /KC_TOKEN/,
  )
  const hosted = deviceOptions([...opts, '--run', '--worktree', '--edits'], {
    KC_MCP_URL: 'https://example.com/mcp',
    KC_TOKEN: 'x',
  })
  assert.equal(hosted.headers.Authorization, 'Bearer x')
  assert.equal(hosted.identity.mode, 'edit')
})

test('expiry invalidates cached presence, renewals do not churn and leases protect connected agents', (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { run, poll, db, identity } = fixture(t)
  poll()
  const v = db.version(project)
  now += 5000
  poll()
  assert.equal(db.version(project), v)
  assert.throws(() => poll({ session: randomUUID() }), /Another/)
  assert.throws(
    () => run('remove_agent', { agent: 'manager', member: 'dev' }),
    /Disconnect/,
  )
  assert.equal(JSON.stringify(run('board')).includes(identity.session), false)
  assert.equal(
    run('heartbeat', { agent: 'dev', available: false }).online,
    true,
  )
  now += 61000
  assert.notEqual(db.version(project), v)
  assert.equal(run('board').presence[0].online, false)
  assert.equal(poll({ session: randomUUID() }).online, true)
})

test('delivery survives restart and retry requires a stopped job and manager', (t) => {
  const { poll, run, task, reopen } = fixture(t)
  task()
  const first = poll()
  assert.equal(first.launch, true)
  reopen()
  assert.equal(poll().launch, undefined)
  const retry = (agent) => run('retry_device', { agent, task: 'R' })
  assert.throws(() => retry('manager'), /finish/)
  assert.throws(() => retry('other'), /manager/)
  assert.throws(() => poll({ action: 'finished', job: randomUUID() }), /Stale/)
  poll({ action: 'failed', job: first.job })
  assert.equal(poll().launch, undefined)
  retry('manager')
  const next = poll()
  assert.notEqual(next.job, first.job)
  assert.equal(next.launch, true)
  poll({ action: 'finished', job: next.job })
  assert.equal(run('board').tasks[0].status, 'todo')
  poll({ action: 'disconnect' })
  assert.equal(poll({ session: randomUUID() }).launch, undefined)
})

test('pending transfers pause device delivery and acceptance routes to the recipient', (t) => {
  const { poll, run, task } = fixture(t)
  task()
  const h = run('offer_handoff', {
    agent: 'dev',
    task: 'R',
    to: 'other',
    summary: 'Ready',
    next: 'Read files',
  })
  assert.equal(poll().launch, undefined)
  run('resolve_handoff', { agent: 'other', id: h.id, decision: 'accept' })
  assert.equal(poll().launch, undefined)
  assert.equal(poll({ agent: 'other', session: randomUUID() }).launch, true)
})

test('turn bridge forwards only the assigned project and actor, hides administration and Git', async (t) => {
  const { identity, db, task } = fixture(t)
  task()
  const server = appFor(db).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const connect = async (url) => {
    const client = new Client({ name: 'device-test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(url)))
    return client
  }
  const runner = await connect(
    'http://127.0.0.1:' + server.address().port + '/mcp',
  )
  const bridge = await turnBridge(runner, identity, 'R')
  t.after(async () => {
    bridge.close()
    await runner.close()
    server.close()
    server.closeAllConnections()
  })
  const agent = await connect(bridge.url)
  const names = (await agent.listTools()).tools.map((t) => t.name)
  for (const name of [
    'device_poll',
    'git_commit',
    'set_delegation',
    'task',
    'remove_agent',
  ])
    assert.ok(!names.includes(name))
  const update = (data) =>
    agent.callTool({
      name: 'work_update',
      arguments: {
        project,
        agent: 'dev',
        task: 'R',
        status: 'active',
        progress: 20,
        detail: 'Working',
        ...data,
      },
    })
  for (const data of [
    { agent: 'other' },
    { project: 'Other' },
    { task: 'new' },
  ])
    assert.equal((await update(data)).isError, true)
  assert.ok(!(await update({})).isError)
  assert.equal(db.run('board', { project }).tasks[0].progress, 20)
  await agent.close()
})

test('real subprocess gets isolated cwd, fixed provider args and no KC environment', async (t) => {
  const { identity } = fixture(t)
  const cwd = mkdtempSync(join(tmpdir(), 'kc-turn-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const childCode =
    "const fs=require('node:fs');const body=fs.readFileSync(0,'utf8');if(process.env.KC_TOKEN||!body.includes('kc/test')||!process.argv.includes('workspace-write')||fs.realpathSync(process.cwd())!==fs.realpathSync(process.argv[1]))process.exit(2)"
  const old = process.env.KC_TOKEN
  process.env.KC_TOKEN = 'TEST-ONLY'
  try {
    const result = await runTurn(
      {},
      { ...identity, worktree: true, mode: 'edit' },
      { launch: true, task: 'R' },
      [process.execPath, '-e', childCode, '--', cwd],
      new AbortController().signal,
      { checkout: () => ({ path: cwd, branch: 'kc/test' }) },
    )
    assert.equal(result, 'finished')
  } finally {
    if (old === undefined) delete process.env.KC_TOKEN
    else process.env.KC_TOKEN = old
  }
})

test('device names are rendered as text', (t) => {
  const { poll, run } = fixture(t)
  poll({ device: '<img src=x>' })
  assert.match(deviceView(run('board')), /&#60;img src=x&#62;/)
})

test('Library handoff rechecks revision before starting the CLI', async () => {
  const client = {
    callTool: async () => ({
      content: [{ type: 'text', text: '{"revision":3}' }],
    }),
  }
  await assert.rejects(
    runTurn(
      client,
      { mode: 'read', project: 'App' },
      {
        launch: true,
        transfer: {
          strategy: 'library',
          manifest: [{ category: 'file', path: 'notes', revision: 2 }],
        },
      },
      ['stub'],
      new AbortController().signal,
    ),
    /revision changed/,
  )
})

test('device loop launches an assigned subprocess, receives a real MCP checkpoint and disconnects', async (t) => {
  const { db, run, task } = fixture(t)
  task()
  const server = appFor(db).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const stop = new AbortController()
  const script = `
 import {Client} from '${import.meta.resolve('@modelcontextprotocol/sdk/client/index.js')}'
 import {StreamableHTTPClientTransport} from '${import.meta.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')}'
 const url=JSON.parse(process.argv.find(x=>x.startsWith('mcp_servers.kommandcenter.url=')).split('=')[1])
 const c=new Client({name:'stand-in',version:'1'})
 await c.connect(new StreamableHTTPClientTransport(new URL(url)))
 await c.callTool({name:'work_update',arguments:{project:'Test',agent:'dev',task:'R',status:'done',progress:100,detail:'Verified on test device'}})
 await c.close()
 `
  const interval = setInterval(() => {
    const p = run('board').presence[0]
    if (['finished', 'failed'].includes(p?.state)) stop.abort()
  }, 30)
  const timeout = setTimeout(() => stop.abort(), 15000)
  try {
    await deviceMain(
      [
        '--server',
        'http://127.0.0.1:' + server.address().port + '/mcp',
        '-p',
        project,
        '--agent',
        'dev',
        '--run',
        '--device',
        'CI',
      ],
      {
        resolve: () => [
          process.execPath,
          '--input-type=module',
          '-e',
          script,
          '--',
        ],
        signal: stop.signal,
      },
    )
    const b = run('board')
    assert.equal(b.presence[0].online, false)
    assert.equal(b.tasks[0].status, 'done')
    assert.equal(b.cards[0].content, 'Verified on test device')
  } finally {
    clearInterval(interval)
    clearTimeout(timeout)
    server.close()
    server.closeAllConnections()
  }
})
