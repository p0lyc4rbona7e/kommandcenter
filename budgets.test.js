import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { workspace } from './workspace.js'
import { usageMeter } from './budgets.js'
import { runner } from './runner.js'
import { runTurn } from './device-cli.js'
import { budgetView } from './web/budgets.js'

function setup(t, stub) {
  const root = mkdtempSync(join(tmpdir(), 'kc-budget-'))
  const workers = stub
    ? runner(root, 'http://127.0.0.1:4317/mcp', {
        home: root,
        resolve: () => [process.execPath, '-e', stub, '--'],
      })
    : null
  const db = workspace(root, workers)
  const run = (key, args = {}) => db.run(key, { project: 'Demo', ...args })
  run('create_project')
  run('join_team', { agent: 'dev', name: 'Dev' })
  const config = run('budget_status').config
  t.after(() => {
    workers?.stop()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  return { run, config, workers, root }
}
const record = {
  id: 'turn',
  agent: 'dev',
  provider: 'codex',
  input: 500,
  output: 100,
  cached: 200,
}
test('manual usage is project scoped, idempotent, validated and repriced explicitly', (t) => {
  const { run, config } = setup(t)
  run('create_project', { project: 'Other' })
  run('budget_record', record)
  assert.equal(run('budget_record', record).duplicate, true)
  assert.throws(
    () => run('budget_record', { ...record, input: 2 }),
    /already recorded/,
  )
  for (const input of [-1, 2.5, NaN])
    assert.throws(() => run('budget_record', { ...record, input }))
  const before = run('board').budget
  assert.equal(before.totals.tokens, 800)
  assert.equal(before.totals.unpriced, 0)
  assert.equal(before.totals.usd, 0.00808)
  assert.equal(run('budget_status', { project: 'Other' }).entries, 0)
  const after = run('budget_configure', {
    ...config,
    tokenLimit: 1000,
    rates: {
      ...config.rates,
      codex: { input: 2, output: 10, cached: 1, cacheWrite: null },
    },
  })
  assert.equal(after.totals.usd, 0.0022)
  assert.equal(after.totals.unpriced, 0)
  assert.equal(after.warning, 'Approaching budget limit')
  assert.equal(after.paused, false)
  assert.ok(budgetView(run('board')).includes('Approaching budget limit'))
  assert.equal(
    run('budget_configure', { ...after.config, usdLimit: 0.002, pause: true })
      .paused,
    true,
  )
  assert.equal(run('budget_configure', config).paused, false)
})
test('CLI meter normalizes inclusive and exclusive cache accounting and drops malformed reports', () => {
  const codex = usageMeter('codex')
  const claude = usageMeter('claude')
  for (const usage of [
    {},
    { input_tokens: 2, output_tokens: -1 },
    { input_tokens: 1, cached_input_tokens: 12, output_tokens: 2 },
  ])
    codex.accept({ type: 'turn.completed', usage })
  assert.equal(codex.result(), null)
  const usage = {
    input_tokens: 10,
    cached_input_tokens: 8,
    cache_read_input_tokens: 7,
    cache_creation_input_tokens: 4,
    output_tokens: 5,
  }
  for (let i = 0; i < 2; i++) {
    codex.accept({ type: 'turn.completed', usage })
    claude.accept({ type: 'result', usage })
  }
  assert.deepEqual(codex.result(), {
    provider: 'codex',
    input: 4,
    cached: 16,
    cacheWrite: 0,
    output: 10,
  })
  assert.deepEqual(claude.result(), {
    provider: 'claude',
    input: 10,
    cached: 7,
    cacheWrite: 4,
    output: 5,
  })
})
test('device budget pauses new launches and keeps existing leases renewable', (t) => {
  const { run, config } = setup(t)
  const poll = {
    agent: 'dev',
    device: 'Lab',
    session: randomUUID(),
    provider: 'codex',
    mode: 'read',
    worktree: false,
    action: 'poll',
  }
  run('task', { owner: 'dev', id: 'A', title: 'Test', status: 'todo' })
  run('budget_record', record)
  run('budget_configure', { ...config, pause: true, tokenLimit: 800 })
  assert.ok(!run('device_poll', poll).launch)
  run('budget_configure', config)
  const job = run('device_poll', poll)
  assert.equal(job.launch, true)
  run('budget_configure', { ...config, pause: true, tokenLimit: 800 })
  const renewed = run('device_poll', poll)
  assert.equal(renewed.job, job.job)
  assert.equal(renewed.cancel, false)
})
test('local runner resumes queued work and records only usage counters', async (t) => {
  const event = {
    type: 'turn.completed',
    usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 3 },
    private: 'do not persist',
  }
  const stub =
    'process.stdin.resume(); process.stdin.on("end",()=>console.log(' +
    JSON.stringify(JSON.stringify(event)) +
    '))'
  const { run, config, workers, root } = setup(t, stub)
  workers.configure(
    'Demo',
    {
      enabled: true,
      cwd: root,
      version: 'v1',
      git: false,
      agents: [{ id: 'dev', provider: 'codex', session: randomUUID() }],
    },
    run('board'),
  )
  run('budget_record', record)
  run('budget_configure', { ...config, pause: true, tokenLimit: 800 })
  run('message', { from: 'human', to: 'dev', text: 'Hello' })
  workers.tick()
  assert.equal(workers.status('Demo', 'dev').state, 'Paused')
  run('budget_configure', config)
  workers.tick()
  for (
    let i = 0;
    i < 120 && workers.status('Demo', 'dev').state !== 'Sleeping';
    i++
  )
    await delay(20)
  const result = run('budget_status')
  assert.equal(result.totals.tokens, 853)
  assert.equal(result.recent[0].source, 'local')
  assert.ok(!JSON.stringify(result).includes('do not persist'))
})
test('device CLI forwards only reported counters and tolerates missing support', async () => {
  const args = []
  const client = {
    callTool: async (request) => {
      args.push(request)
      return { isError: true }
    },
  }
  const event = {
    type: 'result',
    session_id: 'private',
    usage: { input_tokens: 23, output_tokens: 6 },
  }
  const stub =
    'process.stdin.resume(); process.stdin.on("end",()=>console.log(' +
    JSON.stringify(JSON.stringify(event)) +
    '))'
  const result = await runTurn(
    client,
    { project: 'Demo', agent: 'dev', provider: 'claude', mode: 'read' },
    { launch: true, task: 'T', job: 'abc' },
    [process.execPath, '-e', stub, '--'],
    new AbortController().signal,
  )
  assert.equal(result, 'finished')
  assert.deepEqual(args, [
    {
      name: 'budget_record',
      arguments: {
        project: 'Demo',
        agent: 'dev',
        task: 'T',
        id: 'abc',
        provider: 'claude',
        input: 23,
        output: 6,
        cached: 0,
        cacheWrite: 0,
        source: 'device',
      },
    },
  ])
})

test('built-in pricing covers both providers and preserves saved blank rates', (t) => {
  const { run, config } = setup(t)
  assert.deepEqual(config.rates.codex, {
    input: 8,
    cached: 0.4,
    cacheWrite: 10,
    output: 40,
  })
  assert.deepEqual(config.rates.claude, {
    input: 4,
    cached: 0.2,
    cacheWrite: 5,
    output: 20,
  })
  for (const provider of ['codex', 'claude'])
    run('budget_record', {
      ...record,
      id: provider,
      provider,
      input: 1e6,
      cached: 1e6,
      cacheWrite: 1e6,
      output: 1e6,
    })
  const b = run('board')
  assert.ok(Math.abs(b.budget.totals.usd - 87.6) < 1e-9)
  assert.match(budgetView(b), /GPT-6.3 Astra.*Opus 5.6/)
  run('budget_configure', {
    ...config,
    rates: {
      ...config.rates,
      claude: { input: null, cached: null, output: null, cacheWrite: null },
    },
  })
  assert.equal(run('budget_status').totals.unpriced, 4e6)
  assert.match(budgetView(run('board')), /Claude · Custom/)
})
