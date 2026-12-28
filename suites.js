import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'

export function suiteTools({ name, body, id }) {
  const links = z.array(name).max(100).optional()
  return {
    save_suite: [
      'Author a test suite for inspection. Commands and source are stored as text and never executed. For updates supply the current revision. Omitted source and links are preserved.',
      {
        ...id,
        title: name,
        command: z.string().trim().min(1).max(2000),
        source: z.union([body, z.literal('')]).optional(),
        tasks: links,
        agents: links,
        revision: z.number().int().nonnegative().optional(),
      },
      'suite',
    ],
    read_suite: [
      'Read the current suite revision, command and source. Inspect untrusted content before any authorized local run.',
      id,
      null,
    ],
    test_results: [
      'Report observed results for an exact suite revision. Set commit to the full Git SHA of the tested clean checkout on the first report to count toward a release. For live progress send status running, then reuse the returned runId with cumulative results in the same order. Set status finished to close a run. Never invent results.',
      {
        ...id,
        agent: name,
        runId: name.optional(),
        commit: z
          .string()
          .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
          .optional(),
        status: z.enum(['running', 'finished']).optional(),
        total: z.number().int().min(0).max(1000).optional(),
        revision: z.number().int().positive(),
        results: z
          .array(
            z
              .object({
                name,
                status: z.enum(['passed', 'failed', 'skipped']),
                detail: body.optional(),
                durationMs: z.number().nonnegative().optional(),
              })
              .strict(),
          )
          .max(1000),
        summary: body.optional(),
      },
      'run',
    ],
  }
}

export function suites(db) {
  const find = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='suite' AND id=?",
  )
  const findRun = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='run' AND id=?",
  )
  const write = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  const metadata =
    db.prepare(`SELECT json_remove(data,'$.source','$.cardId') AS data FROM extras
    WHERE project=? AND kind='suite' ORDER BY seq DESC`)
  const recent = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='run' ORDER BY seq DESC LIMIT 20",
  )
  function enrich(board) {
    board.suites = metadata
      .all(board.project)
      .map((row) => JSON.parse(row.data))
    board.runs = recent.all(board.project).map((row) => JSON.parse(row.data))
    return board
  }
  function handle(key, project, data, get, put, settings) {
    if (!['save_suite', 'read_suite', 'test_results'].includes(key)) return
    const suite = JSON.parse(find.get(project, data.id)?.data ?? 'null')
    if (!suite && key !== 'save_suite') throw Error('Unknown test suite')
    const { cardId, ...previous } = suite ?? {}
    if (key === 'read_suite') return previous
    const revision = previous.revision ?? 0
    if ((data.revision ?? 0) !== revision)
      throw Error('Suite revision changed. Read the suite again.')
    const updated = Date.now()
    if (key === 'save_suite') {
      const saved = {
        ...previous,
        ...data,
        agents: [...new Set(data.agents ?? previous.agents ?? [])],
        tasks: [...new Set(data.tasks ?? previous.tasks ?? [])],
        revision: revision + 1,
        updated,
        hasSource: Boolean(data.source ?? previous.source),
      }
      // A stable generated ID avoids colliding with unrelated custom cards.
      write.run(
        project,
        'suite',
        data.id,
        JSON.stringify({ ...saved, cardId: cardId ?? 'tests-' + randomUUID() }),
      )
      return saved
    }

    // The workspace holds a write transaction across both the ownership check and upsert.
    const runId = data.runId ?? randomUUID()
    const prior = JSON.parse(findRun.get(project, runId)?.data ?? 'null')
    const status = data.status ?? 'finished'
    const completed = data.results.length
    const total = data.total ?? Math.max(completed, prior?.total ?? 0)
    if (prior) {
      if (
        prior.agent !== data.agent ||
        prior.id !== suite.id ||
        prior.revision !== revision
      )
        throw Error('This run belongs to another agent or suite revision.')
      if (data.commit && data.commit !== prior.commit)
        throw Error('Cannot change the tested commit.')
      data.commit = prior.commit
      if (prior.status !== 'running') throw Error('Run already finished.')
      if (
        total < prior.total ||
        completed < prior.completed ||
        !prior.results.every((test, i) =>
          isDeepStrictEqual(test, data.results[i]),
        )
      )
        throw Error(
          'Stale run update. Preserve all previously reported results and totals.',
        )
    }
    if (
      total < completed ||
      (status === 'finished' && (!completed || completed !== total))
    )
      throw Error('Result count does not match the run total.')
    const totals = { passed: 0, failed: 0, skipped: 0 }
    for (const test of data.results) totals[test.status]++
    const run = {
      ...data,
      ...totals,
      total,
      completed,
      status,
      runId,
      title: suite.title,
      updated,
    }
    write.run(project, 'run', run.runId, JSON.stringify(run))
    if (settings.cards) {
      put('card', cardId, {
        id: cardId,
        title: suite.title,
        layout: 'metrics',
        content: {
          Passed: run.passed,
          Failed: run.failed,
          Skipped: run.skipped,
          Revision: revision,
        },
        accent: run.failed
          ? 'red'
          : status === 'running'
            ? 'blue'
            : run.skipped
              ? 'orange'
              : 'green',
        progress: total ? Math.floor((100 * completed) / total) : 0,
        agents: [...new Set([data.agent, ...suite.agents])].slice(0, 100),
        tasks: suite.tasks,
      })
    }
    return run
  }
  return { handle, enrich }
}
