import { defaultRates } from './web/pricing.js'
import { z } from 'zod'

const columns = ['input', 'cached', 'cacheWrite', 'output']
const count = z.number().int().nonnegative().max(1e12)
const rate = z.number().nonnegative().max(1e6).nullable()
const pricing = z
  .object(Object.fromEntries(columns.map((k) => [k, rate])))
  .strict()
const settings = {
  tokenLimit: count.positive().nullable(),
  usdLimit: z.number().positive().max(1e12).nullable(),
  warnAt: z.number().int().min(1).max(100),
  pause: z.boolean(),
  rates: z.object({ codex: pricing, claude: pricing }).strict(),
}
const defaults = {
  tokenLimit: null,
  usdLimit: null,
  warnAt: 80,
  pause: false,
  rates: defaultRates,
}
const usage = {
  provider: z.enum(['codex', 'claude']),
  input: count,
  output: count,
  cached: count.default(0),
  cacheWrite: count.default(0),
}
export function budgetTools({ scope, name }) {
  return {
    budget_status: [
      'Read lifetime project token totals, configured API-equivalent USD estimate, limits and warnings. Unknown rates are excluded.',
      scope,
      null,
    ],
    budget_configure: [
      'Dashboard only. Replace project limits and per-million USD rates.',
      { ...scope, ...settings },
      'budget',
    ],
    budget_record: [
      'Report one actual usage interval not already metered by a runner. Use a unique stable id for retries. Input excludes cache reads and writes. Never invent or estimate missing token counts.',
      {
        ...scope,
        ...usage,
        id: name,
        agent: name,
        model: name.optional(),
        task: name.optional(),
        source: z.enum(['manual', 'device']).default('manual'),
      },
      'usage',
    ],
  }
}

// Parse only provider usage counters. Never persist CLI output, prompts or session IDs.
export function usageMeter(provider) {
  const total = { input: 0, output: 0, cached: 0, cacheWrite: 0 }
  let seen = false
  const valid = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e12
  function accept(event) {
    const u = event?.usage
    if (!u || !valid(u.input_tokens) || !valid(u.output_tokens)) return
    if (provider === 'codex' && event.type === 'turn.completed') {
      const cached = u.cached_input_tokens ?? 0
      if (!valid(cached) || cached > u.input_tokens) return
      total.input += u.input_tokens - cached
      total.cached += cached
      total.output += u.output_tokens
    } else if (provider === 'claude' && event.type === 'result') {
      const cached = u.cache_read_input_tokens ?? 0,
        cacheWrite = u.cache_creation_input_tokens ?? 0
      if (!valid(cached) || !valid(cacheWrite)) return
      Object.assign(total, {
        input: u.input_tokens,
        output: u.output_tokens,
        cached,
        cacheWrite,
      })
    } else return
    seen = true
  }
  return {
    accept,
    result: () =>
      seen &&
      columns.every((k) => valid(total[k])) &&
      columns.some((k) => total[k])
        ? { provider, ...total }
        : null,
  }
}

export function budgets(db, alert = () => {}) {
  const find = db.prepare(
    'SELECT data FROM extras WHERE project=? AND kind=? AND id=?',
  )
  const write = db.prepare(
    'INSERT OR REPLACE INTO extras(project,kind,id,data) VALUES(?,?,?,?)',
  )
  db.exec(
    "CREATE INDEX IF NOT EXISTS usage_by_project ON extras(project,seq) WHERE kind IN ('budget','usage')",
  )
  const version = db.prepare(
    "SELECT max(seq) AS latest FROM extras WHERE project=? AND kind IN ('budget','usage')",
  )
  const records = db.prepare(
    "SELECT data FROM extras WHERE project=? AND kind='usage' ORDER BY seq DESC",
  )
  const cache = new Map()
  const blankTotal = () => ({
    input: 0,
    cached: 0,
    cacheWrite: 0,
    output: 0,
    tokens: 0,
    usd: 0,
    unpriced: 0,
  })
  function status(project) {
    const v = version.get(project).latest
    const prior = cache.get(project)
    if (prior?.v === v) return prior.result
    const config =
      JSON.parse(find.get(project, 'budget', '')?.data ?? 'null') ?? defaults
    const totals = blankTotal(),
      recent = [],
      agents = new Map()
    let entries = 0
    for (const row of records.iterate(project)) {
      const item = JSON.parse(row.data)
      entries++
      const rates = config.rates[item.provider]
      const key = JSON.stringify([item.agent, item.provider])
      if (!agents.has(key))
        agents.set(key, {
          agent: item.agent,
          provider: item.provider,
          ...blankTotal(),
        })
      for (const sum of [item, agents.get(key), totals]) {
        if (sum === item) Object.assign(sum, { tokens: 0, usd: 0, unpriced: 0 })
        for (const k of columns) {
          if (sum !== item) sum[k] += item[k]
          sum.tokens += item[k]
          if (rates[k] === null) sum.unpriced += item[k]
          else sum.usd += (rates[k] * item[k]) / 1e6
        }
      }
      if (recent.length < 20) recent.push(item)
    }
    const ratio = Math.max(
      config.tokenLimit ? totals.tokens / config.tokenLimit : 0,
      config.usdLimit ? totals.usd / config.usdLimit : 0,
    )
    const reached = ratio >= 1 - 1e-12
    const paused = config.pause && reached
    const warning = reached
      ? 'Budget limit reached'
      : ratio >= config.warnAt / 100
        ? 'Approaching budget limit'
        : null
    const result = {
      config,
      totals,
      agents: [...agents.values()],
      recent,
      warning,
      paused,
      reached,
      entries,
    }
    cache.set(project, { v, result })
    return result
  }
  function record(project, entry) {
    const {
      id,
      agent,
      provider,
      model,
      task,
      source,
      input,
      output,
      cached = 0,
      cacheWrite = 0,
    } = entry
    if (!(input + output + cached + cacheWrite))
      throw Error('Include a nonzero token count.')
    const row = {
      id,
      agent,
      provider,
      model,
      task,
      source,
      input,
      output,
      cached,
      cacheWrite,
    }
    const old = find.get(project, 'usage', id)
    if (old) {
      const { updated, ...prior } = JSON.parse(old.data)
      if (JSON.stringify(prior) !== JSON.stringify(row))
        throw Error('Usage ID already recorded with different data.')
      return { id, duplicate: true }
    }
    const before = status(project)
    write.run(
      project,
      'usage',
      id,
      JSON.stringify({ ...row, updated: Date.now() }),
    )
    const after = status(project)
    if (before.warning !== after.warning) alert(project, after)
    return { id, duplicate: false }
  }
  function handle(key, project, data) {
    if (key === 'budget_configure') {
      const prior = status(project)
      write.run(project, 'budget', '', JSON.stringify(data))
      const result = status(project)
      if (prior.warning !== result.warning || prior.paused !== result.paused)
        alert(project, result)
      return result
    }
    if (key === 'budget_record') return record(project, data)
    if (key === 'budget_status') return status(project)
  }
  return {
    handle,
    record,
    paused: (project) => status(project).paused,
    enrich(board) {
      board.budget = status(board.project)
      return board
    },
  }
}
