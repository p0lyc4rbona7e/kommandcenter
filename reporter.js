// Opt in with node --test --test-reporter=./reporter.js. Never executes a stored command.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

export default async function* reporter(events) {
  const {
    KC_PROJECT: project,
    KC_SUITE: id,
    KC_AGENT: agent,
    KC_PORT: port = '4317',
    KC_TOTAL,
  } = process.env
  if (!project || !id || !agent || !/^\d+$/.test(port))
    throw Error(
      'Set KC_PROJECT, KC_SUITE, KC_AGENT and optionally KC_PORT before running.',
    )
  const c = new Client({ name: 'kommandcenter-node-tests', version: '0.8.0' })
  const remote = process.env.KC_MCP_URL
  const url = new URL(remote || 'http://127.0.0.1:' + port + '/mcp')
  if (
    remote &&
    (url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.pathname !== '/mcp' ||
      url.search ||
      url.hash ||
      !process.env.KC_TOKEN)
  )
    throw Error('Use an HTTPS KC_MCP_URL ending in /mcp and set KC_TOKEN.')
  await c.connect(
    new StreamableHTTPClientTransport(
      url,
      remote
        ? {
            requestInit: {
              redirect: 'error',
              headers: { Authorization: 'Bearer ' + process.env.KC_TOKEN },
            },
          }
        : {},
    ),
  )
  const call = async (name, args) => {
    const r = await c.callTool({ name, arguments: { project, id, ...args } })
    if (r.isError) throw Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  try {
    const { revision } = await call('read_suite', {})
    const results = []
    let runId
    async function report(status) {
      const result = await call('test_results', {
        commit: process.env.KC_COMMIT,
        revision,
        agent,
        runId,
        status,
        results,
        total: KC_TOTAL ? Number(KC_TOTAL) : undefined,
      })
      runId = result.runId
    }
    await report('running')
    let last = 0
    for await (const { type, data } of events) {
      if (type !== 'test:pass' && type !== 'test:fail') continue
      if (data.details?.type === 'suite') continue
      const status =
        data.skip || data.todo
          ? 'skipped'
          : type === 'test:pass'
            ? 'passed'
            : 'failed'
      const detail = data.details?.error?.message
      const name = data.name.replace(/[\p{Cc}]/gu, ' ').slice(0, 100)
      results.push({
        name,
        status,
        durationMs: data.details?.duration_ms,
        ...(detail ? { detail } : {}),
      })
      yield status + '  ' + data.name + '\n'
      if (Date.now() - last >= 200) {
        await report('running')
        last = Date.now()
      }
    }
    await report('finished')
    yield (
      'Published ' +
      results.length +
      ' results to ' +
      project +
      ' / ' +
      id +
      '\n'
    )
  } finally {
    await c.close()
  }
}
