import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { runner } from './runner.js'
import { workspace } from './workspace.js'
import { appFor } from './server.js'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
const url = 'http://127.0.0.1:4318/mcp'
function setup(t, opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kc run '))
  const stub = join(root, 'stub.cjs')
  writeFileSync(
    stub,
    `
 let input=''
 process.stdin.on('data',data=>input+=data)
 process.stdin.on('end',()=>{
 const [provider,...args]=process.argv.slice(2)
 const id=provider==='codex'?"${randomUUID()}":"${randomUUID()}"
 require('fs').appendFileSync('calls.jsonl',JSON.stringify({args,input,provider,id})+'\\n')
 console.log(JSON.stringify(provider==='codex'?{type:'thread.started',thread_id:id}:{session_id:id}))
 })
 `,
  )
  let clock = 0
  const services = {
    home: root,
    resolve: (name) => [process.execPath, stub, name],
    now: () => clock,
    ...opts,
  }
  const workers = runner(root, url, services)
  const db = workspace(root, workers)
  t.after(() => {
    workers.stop()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const project = 'Test Project'
  const run = (key, args = {}) => db.run(key, { project, ...args })
  run('create_project')
  for (const agent of ['lead', 'dev']) run('join_team', { agent, name: agent })
  function configure(values = {}) {
    workers.configure(
      project,
      {
        cwd: root,
        version: 'v2',
        git: false,
        agents: [{ id: 'lead' }, { id: 'dev', provider: 'claude' }],
        ...values,
      },
      run('board'),
    )
  }
  const status = (id = 'lead') => workers.status(project, id)?.state
  const calls = () =>
    readFileSync(join(root, 'calls.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
  const send = (to = 'lead', data = {}) =>
    run('message', {
      from: 'human',
      to,
      text: 'do not include this text in process arguments',
      ...data,
    })
  const wait = async (id = 'lead') => {
    for (let i = 0; i < 200 && status(id) !== 'Sleeping'; i++) await delay(20)
    assert.equal(status(id), 'Sleeping')
  }
  return {
    run,
    db,
    project,
    root,
    workers,
    services,
    configure,
    status,
    send,
    wait,
    calls,
    advance: (n) => (clock += n),
  }
}
test('explicit project and agent opt in, workspace defaults, committed events only', (t) => {
  const { workers, configure, status, send, run } = setup(t)
  configure()
  send()
  assert.equal(status(), undefined)
  workers.configure(null, { ...workers.settings().defaults, enabled: true })
  assert.equal(status(), 'Sleeping')
  configure({ enabled: false })
  assert.equal(status(), undefined)
  configure({ agents: [{ id: 'lead' }] })
  send('dev')
  send('lead', { from: 'dev' })
  assert.throws(() => send('lead', { replyTo: 99999 }))
  assert.equal(status(), 'Sleeping')
  send('all')
  assert.equal(status(), 'Queued')
  configure({ enabled: false })
  workers.tick()
  assert.equal(status(), undefined)
  assert.equal(run('board').release, 'v2')
  assert.throws(() => run('git_status'), /Enable Git/)
})
test('both CLI adapters consume stdin, save distinct sessions and resume by UUID after restart', async (t) => {
  const { root, workers, services, project, configure, send, calls, wait } =
    setup(t)
  configure({ enabled: true })
  send('all', { mentions: ['dev', 'lead'] })
  workers.tick()
  await Promise.all([wait(), wait('dev')])
  const resumed = runner(root, url, services)
  t.after(() => resumed.stop())
  for (const to of ['dev', 'lead'])
    resumed.notify({ key: 'message', from: 'human', project, to, seq: 42 })
  resumed.tick()
  for (
    let i = 0;
    i < 200 &&
    ['lead', 'dev'].some(
      (id) => resumed.status(project, id).state !== 'Sleeping',
    );
    i++
  )
    await delay(20)
  assert.equal(calls().length, 4)
  for (const provider of ['codex', 'claude']) {
    const [first, next] = calls().filter((x) => x.provider === provider)
    assert.ok(first.args.some((x) => x.includes(url)))
    assert.ok(first.input.includes('Test Project'))
    assert.ok(!first.args.join('').includes('do not include'))
    assert.ok(next.args.includes(first.id))
    assert.ok(next.args.includes(provider === 'codex' ? 'resume' : '--resume'))
    assert.ok(next.input.includes('"seq":42'))
  }
})
test('concurrency, duplicate bursts, cooldown, and follow-up messages', async (t) => {
  const { configure, workers, send, calls, wait, status, advance } = setup(t)
  workers.configure(null, {
    ...workers.settings().defaults,
    enabled: true,
    limit: 1,
  })
  configure()
  send()
  send()
  send('dev')
  workers.tick()
  assert.equal(status('dev'), 'Queued')
  send()
  for (let i = 0; i < 200 && status() !== 'Queued'; i++) await delay(20)
  workers.tick()
  await wait('dev')
  assert.equal(calls().length, 2)
  advance(31000)
  workers.tick()
  await wait()
  assert.equal(calls().length, 3)
})
test('trigger policy covers steering, assignments, reviews and missing CLI', (t) => {
  const { configure, run, workers, status, send } = setup(t, {
    resolve: () => undefined,
  })
  configure({ enabled: true, mentions: false, tasks: true, reviews: true })
  send()
  assert.equal(status(), 'CLI missing')
  run('task', { id: 'test', title: 'Check', owner: 'dev', status: 'todo' })
  assert.equal(status('dev'), 'Queued')
  run('review', {
    task: 'test',
    decision: 'request',
    from: 'dev',
    to: 'lead',
    text: 'Checks passed',
  })
  assert.equal(status(), 'Queued')
  workers.tick()
  assert.equal(status(), 'Failed')
  run('steer', { to: 'lead', text: 'Hello' })
  assert.equal(status(), 'Queued')
})
test('local runner controls require dashboard origin and are absent from MCP tool registry', async (t) => {
  const { db, project, workers } = setup(t)
  const server = appFor(db).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const send = (origin) =>
    fetch(base + '/api/runner-configure', {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        values: { ...workers.settings().defaults, enabled: true },
      }),
    })
  assert.equal((await send('https://example.org')).status, 403)
  assert.equal((await send(base)).status, 200)
  assert.equal(workers.settings().defaults.enabled, true)
  assert.throws(
    () => db.run('runner-configure', { project }),
    /Unknown command/,
  )
})

test('project Git tools integrate with the roster and queue only the assigned PR reviewer', async (t) => {
  const { run, root, configure, status } = setup(t)
  const { execFileSync } = await import('node:child_process')
  const git = (...args) => execFileSync('git', args, { cwd: root })
  git('init', '-b', 'main')
  git('add', 'stub.cjs')
  git('config', 'user.name', 'Tests')
  git('config', 'user.email', 'test@example.invalid')
  git('commit', '--allow-empty', '-m', 'Initial')
  run('join_team', { agent: 'reviewer', name: 'QA', role: 'reviewer' })
  configure({
    git: true,
    enabled: true,
    reviews: true,
    agents: [{ id: 'lead' }, { id: 'reviewer' }],
  })
  assert.equal(run('start_here', { agent: 'dev' }).gitEnabled, true)
  run('git_branch', { agent: 'dev', branch: 'topic', create: true })
  writeFileSync(join(root, 'topic.txt'), 'New file')
  run('git_commit', {
    agent: 'dev',
    paths: ['topic.txt'],
    message: 'Add topic',
  })
  const { id } = run('git_open', {
    agent: 'dev',
    source: 'topic',
    target: 'main',
    title: 'Test PR',
  })
  assert.equal(status('reviewer'), 'Queued')
  assert.equal(status('lead'), 'Sleeping')
  const { sourceHead, targetHead } = run('git_diff', { id })
  run('git_review', {
    agent: 'reviewer',
    id,
    sourceHead,
    targetHead,
    decision: 'approve',
    text: 'Checked',
  })
  assert.equal(run('git_status').pulls[0].status, 'approved')
  configure({ git: false })
  assert.throws(() => run('git_status'), /Enable Git/)
})
test('a disabled agent cannot run a queued follow-up and session scope cannot silently change', async (t) => {
  const { workers, configure, project, send, calls, wait, status } = setup(t)
  configure({ enabled: true })
  send()
  workers.tick()
  await wait()
  const agent = workers.profile(project).agents.find((a) => a.id === 'lead')
  assert.ok(agent.session)
  assert.throws(
    () => configure({ agents: [{ ...agent, provider: 'claude' }] }),
    /Clear the session/,
  )
  send()
  configure({ enabled: true, agents: [] })
  workers.tick()
  assert.equal(status(), undefined)
  assert.equal(calls().length, 1)
})
