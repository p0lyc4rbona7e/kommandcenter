import { presets, defaultModels, profile } from './pricing.js'
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
const n = (value) => value.toLocaleString()
const usd = (value) =>
  value === 0
    ? '$0'
    : value < 0.000001
      ? '<$0.000001'
      : value.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 6,
        })
const providers = { codex: 'Codex', claude: 'Claude' }
const fields = {
  input: 'Uncached input',
  cached: 'Cache reads',
  cacheWrite: 'Cache writes',
  output: 'Output',
}
const cost = (r) =>
  r.tokens === r.unpriced ? '—' : usd(r.usd) + (r.unpriced ? '*' : '')
const meter = (label, value, limit, print, display = print(value)) =>
  `<article class="budget-stat"><small>${label}</small><b>${display}</b>${limit ? `<progress aria-label="${label}" value="${Math.min(value, limit)}" max="${limit}"></progress><p>${print(limit)} limit · ${Math.floor((value / limit) * 100)}% used</p>` : '<p>No limit set</p>'}</article>`
function table(b, entries, recent) {
  const agent = (id) => escape(b.agents.find((a) => a.id === id)?.name ?? id)
  return `<div class="budget-list"><table><thead><tr><th>Agent</th><th>Provider</th>${recent ? '<th>Source</th><th>Task</th>' : ''}${Object.values(
    fields,
  )
    .map((f) => '<th>' + f + '</th>')
    .join(
      '',
    )}<th>Total</th><th>Est. USD</th>${recent ? '<th>Logged</th>' : ''}</tr></thead><tbody>${entries
    .map(
      (item) =>
        `<tr><th>${agent(item.agent)}</th><td>${providers[item.provider]}${item.model ? ' · ' + escape(item.model) : ''}</td>${recent ? '<td>' + escape(item.source) + '</td><td>' + escape(item.task ?? '—') + '</td>' : ''}${Object.keys(
          fields,
        )
          .map((key) => '<td>' + n(item[key]) + '</td>')
          .join(
            '',
          )}<td>${n(item.tokens)}</td><td>${cost(item)}</td>${recent ? '<td>' + new Date(item.updated).toLocaleString() + '</td>' : ''}</tr>`,
    )
    .join('')}</tbody></table></div>`
}
export function budgetView(b) {
  if (!b.budget) return '<p>Budget reporting is unavailable on this server.</p>'
  const { totals, config, agents, recent, warning, paused, entries } = b.budget
  return `<div class="row"><h2>Project budget</h2><div class="budget-actions"><button data-action="budget-record">＋ Log usage</button><button class="primary" data-action="budget-settings">Rates & limits</button></div></div>
 ${warning ? `<article role="status" class="budget-warning"><b>${escape(warning)}</b><p>${paused ? 'New automatic launches are paused. Active runs can finish. Raise or disable the limit to resume.' : 'Usage alerts are active. New runs are allowed.'}</p></article>` : ''}
 <div class="grid">${meter('Reported tokens', totals.tokens, config.tokenLimit, n)}${meter('API equivalent · USD', totals.usd, config.usdLimit, usd, cost(totals))}
 <article class="budget-stat"><small>Limit policy</small><b>${config.pause ? 'Pause launches' : 'Warn only'}</b><p>Warn at ${config.warnAt}% of either limit</p></article></div>
 <p>Lifetime project usage from supported runner reports and manual entries. API estimates use Codex · ${profile('codex', config.rates.codex)} and Claude · ${profile('claude', config.rates.claude)}. Subscription billing may differ.${totals.unpriced ? ' * ' + n(totals.unpriced) + ' tokens have no rate and are excluded from the USD total and limit.' : ''}</p>
 ${agents.length ? `<h3>By agent and provider</h3>${table(b, agents, false)}<h3>Recent usage · ${recent.length} of ${entries}</h3>${table(b, recent, true)}` : '<article class="empty"><h3>No usage reported</h3><p>Use Log usage for interactive sessions or runners that do not report counters.</p></article>'}`
}
const input = (key, label, value = '', step = 'any', min = 0, max = 1e12) =>
  `<label>${label}<input type="number" min="${min}" max="${max}" step="${step}" name="${key}" value="${value ?? ''}" placeholder="Unset"></label>`
const optional = (value) => (value === '' ? null : Number(value))
function ratesForm(provider, rates) {
  return `<fieldset class="budget-rates"><legend>${providers[provider]} · USD per million tokens</legend>
 <label>Load API rates<select data-preset="${provider}"><option value="">Choose a preset</option>${Object.keys(
   presets[provider],
 )
   .map(
     (m) =>
       `<option value="${m}">${m}${m === defaultModels[provider] ? ' · Default' : ''}</option>`,
   )
   .join('')}</select></label>
 <div class="budget-fields">${Object.entries(fields)
   .map(([k, v]) => input(provider + k, v, rates[k], 'any', 0, 1e6))
   .join('')}</div>
 </fieldset>`
}
export function budgetAction(action, { board, api, project, modal }) {
  const config = board.budget.config
  if (action === 'budget-settings') {
    modal(
      'Rates & limits',
      `
    <div class="budget-fields">${input('tokenLimit', 'Token limit', config.tokenLimit, 1, 1)}${input('usdLimit', 'USD limit', config.usdLimit, 'any', 0.000001)}${input('warnAt', 'Warn at (%)', config.warnAt, 1, 1, 100)}</div>
    <label class="budget-pause"><input name="pause" type="checkbox" ${config.pause ? 'checked' : ''}>Pause new automatic launches at either limit</label>
    <p>Leave a limit blank to disable it. Reporting may lag or be incomplete. A limit cannot cap external charges.</p>
    <p>Estimates apply one comparison rate to all usage for that provider, including past reports and unknown models. No model is inferred. Standard short-context rates assume 30-minute OpenAI and 5-minute Claude cache writes. Blank rates mean unknown.</p>
    ${Object.keys(providers)
      .map((k) => ratesForm(k, config.rates[k]))
      .join('')}`,
      async (d) => {
        if (!d.warnAt) throw Error('Choose a warning threshold from 1 to 100.')
        const rates = {}
        for (const p of Object.keys(providers))
          rates[p] = Object.fromEntries(
            Object.keys(fields).map((k) => [k, optional(d[p + k])]),
          )
        await api('budget_configure', {
          project,
          rates,
          tokenLimit: optional(d.tokenLimit),
          usdLimit: optional(d.usdLimit),
          pause: !!d.pause,
          warnAt: Number(d.warnAt),
        })
      },
    )
    for (const select of document.querySelectorAll('dialog [data-preset]')) {
      select.onchange = () => {
        const p = select.dataset.preset
        const row = presets[p][select.value]
        if (!row) return
        Object.keys(fields).forEach((k) => {
          select.form.elements.namedItem(p + k).value = row[k] ?? ''
        })
        select.selectedIndex = 0
      }
    }
  }
  if (action === 'budget-record') {
    const id = crypto.randomUUID()
    modal(
      'Log usage',
      `<p>Only add usage missing from the log. Count cache reads and writes separately from input.</p>
   <div class="budget-fields">
   <label>Agent<select name="agent">${board.agents.map((a) => '<option value="' + escape(a.id) + '">' + escape(a.name) + '</option>').join('')}<option value="human">Me</option></select></label>
   <label>Provider<select name="provider"><option value="codex">Codex</option><option value="claude">Claude</option></select></label>
   <label>Model (optional)<input name="model" maxlength="100"></label>
   <label>Task<select name="task"><option value="">No task</option>${board.tasks.map((t) => '<option value="' + escape(t.id) + '">' + escape(t.title) + '</option>').join('')}</select></label>
   ${Object.entries(fields)
     .map(([k, v]) => input(k, v, 0, 1))
     .join('')}</div>`,
      (d) =>
        api('budget_record', {
          project,
          id,
          agent: d.agent,
          provider: d.provider,
          model: d.model.trim() || undefined,
          task: d.task || undefined,
          ...Object.fromEntries(
            Object.keys(fields).map((k) => [k, Number(d[k])]),
          ),
        }),
      'Log usage',
    )
  }
}
