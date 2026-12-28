import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from './workspace.js'

const suite = {
  id: 'integration',
  title: 'Integration checks',
  source: '// Suite source',
  command: 'node --test',
  tasks: ['T1'],
  agents: ['dev'],
}
const report = {
  id: suite.id,
  revision: 1,
  agent: 'qa',
  results: [
    { name: 'A', status: 'passed', durationMs: 1.2 },
    { name: 'B', status: 'failed', detail: 'Missing fixture' },
    { name: 'C', status: 'skipped' },
  ],
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kc-suite-'))
  const db = workspace(root)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  function client(project) {
    db.run('create_project', { project })
    return (key, data = {}) => db.run(key, { project, ...data })
  }
  const main = client('demo')
  main('save_suite', suite)
  return { main, other: client('other') }
}

test('suite source is available on demand, scoped and revision checked', (t) => {
  const { main, other } = fixture(t)
  const lookup = { id: suite.id }
  const [metadata] = main('board').suites
  assert.equal(metadata.hasSource, true)
  assert.equal('source' in metadata, false)
  assert.equal(main('read_suite', lookup).source, suite.source)
  assert.deepEqual(other('board').suites, [])
  assert.throws(() => other('read_suite', lookup), /Unknown/)
  assert.throws(() => other('test_results', report), /Unknown/)
  assert.throws(() => main('save_suite', suite), /revision/)
  const saved = main('save_suite', {
    ...lookup,
    title: 'New',
    command: 'npm test',
    revision: 1,
  })
  assert.equal(saved.revision, 2)
  assert.equal(saved.source, suite.source)
  assert.deepEqual(saved.tasks, suite.tasks)
  assert.throws(() => main('save_suite', { ...suite, revision: 1 }), /revision/)
  assert.throws(() => main('test_results', report), /revision/)
  assert.deepEqual(main('board').runs, [])
})

test('reported results derive metrics and refresh one card without changing history', (t) => {
  const { main, other } = fixture(t)
  const first = main('test_results', report)
  assert.equal(first.total, 3)
  assert.equal(first.failed, 1)
  const [card] = main('board').cards
  assert.equal(card.layout, 'metrics')
  assert.equal(card.accent, 'red')
  assert.deepEqual(card.tasks, suite.tasks)
  assert.ok(card.agents.includes('qa'))
  assert.ok(card.agents.includes('dev'))
  assert.deepEqual(card.content, {
    Passed: 1,
    Failed: 1,
    Skipped: 1,
    Revision: 1,
  })
  main('test_results', { ...report, results: [report.results[0]] })
  const { cards, runs } = main('board')
  assert.equal(cards.length, 1)
  assert.equal(cards[0].id, card.id)
  assert.equal(cards[0].accent, 'green')
  assert.equal(runs[1].runId, first.runId)
  assert.equal(runs[1].results[1].detail, 'Missing fixture')
  assert.deepEqual(other('board').runs, [])
  assert.deepEqual(other('board').cards, [])
})

test('latest 20 runs remain accessible with cards disabled, invalid evidence rejected', (t) => {
  const { main } = fixture(t)
  main('configure', { values: { cards: false } })
  for (const results of [
    [],
    [{ name: 'A', status: 'probably' }],
    [{ name: 'A', status: 'passed', durationMs: -1 }],
  ])
    assert.throws(() => main('test_results', { ...report, results }))
  assert.equal(main('board').runs.length, 0)
  for (let i = 1; i <= 21; i++)
    main('test_results', { ...report, summary: 'Run ' + i })
  const { runs, cards } = main('board')
  assert.equal(runs.length, 20)
  assert.equal(runs[0].summary, 'Run 21')
  assert.equal(runs.at(-1).summary, 'Run 2')
  assert.deepEqual(cards, [])
})

test('live snapshots advance one owned run and prevent stale or conflicting updates', (t) => {
  const { main } = fixture(t)
  const first = main('test_results', {
    ...report,
    results: [],
    status: 'running',
    total: 3,
  })
  assert.equal(first.completed, 0)
  const next = {
    ...report,
    runId: first.runId,
    status: 'running',
    results: report.results.slice(0, 1),
  }
  main('test_results', next)
  const board = main('board')
  assert.equal(board.runs.length, 1)
  assert.equal(board.runs[0].total, 3)
  assert.equal(board.runs[0].completed, 1)
  assert.equal(board.cards[0].progress, 33)
  assert.throws(
    () => main('test_results', { ...next, agent: 'other' }),
    /another agent/,
  )
  assert.throws(() => main('test_results', { ...next, results: [] }), /Stale/)
  assert.throws(() => main('test_results', { ...next, total: 1 }), /Stale/)
  assert.throws(
    () => main('test_results', { ...next, results: [report.results[2]] }),
    /Stale/,
  )
  assert.throws(
    () => main('test_results', { ...next, status: 'finished' }),
    /count/,
  )
  main('test_results', { ...report, runId: first.runId })
  assert.throws(() => main('test_results', next), /finished/)
  const final = main('board')
  assert.equal(final.runs.length, 1)
  assert.equal(final.runs[0].status, 'finished')
  assert.equal(final.cards[0].progress, 100)
  assert.equal(final.cards[0].id, board.cards[0].id)
})

test('running reports can start with no total or results', (t) => {
  const { main } = fixture(t)
  const start = main('test_results', {
    ...report,
    status: 'running',
    results: [],
  })
  assert.equal(start.total, 0)
  assert.equal(main('board').cards[0].progress, 0)
  const run = main('test_results', { ...report, runId: start.runId })
  assert.equal(run.total, 3)
  assert.equal(run.status, 'finished')
})
