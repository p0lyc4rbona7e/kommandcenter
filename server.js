import { guidance } from './checkpoints.js'
import { raster } from './images.js'
import { setTimeout as delay } from 'node:timers/promises'
import express from 'express'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { actions, instructions } from './workspace.js'

function makeServer(store, selected, hosted) {
  const guide =
    (hosted
      ? instructions
          .split('\n')
          .filter(
            (line) =>
              !/^(Local Git|Release timing|Commit timing|Auto-wake):/.test(
                line,
              ),
          )
          .join('\n')
      : instructions) +
    (hosted
      ? '\nHosted workspace: work on your own device. Coordinate branch names and commit IDs in chat. Use save with revisions for shared files. Use heartbeat and handoffs. Only explicitly attached device runners can launch turns. No hosted checkout is available.'
      : '') +
    (selected ? '\nLaunch project: ' + JSON.stringify(selected) : '')
  const server = new McpServer(
    { name: 'kommandcenter', version: '0.8.0' },
    { instructions: guide },
  )
  for (const [key, config] of Object.entries(actions)) {
    if (
      [
        'steer',
        'budget_configure',
        'notifications',
        'read_notifications',
        'set_rule',
        'delete_rule',
        'configure',
        'identity',
        'skill_admin_read',
        'skill_admin_share',
        'skill_reset',
      ].includes(key)
    )
      continue
    if (
      hosted &&
      (key.startsWith('git_') ||
        ['release_plan', 'release_publish'].includes(key))
    )
      continue
    server.registerTool(key, config, async (args, context) => {
      try {
        if ((args.from ?? args.agent ?? '').trim().toLowerCase() === 'human')
          throw Error('Human actions must come from the dashboard')
        if (key === 'wait_for_work') {
          const until = Date.now() + (args.seconds ?? 20) * 1000
          while (
            Date.now() < until &&
            store.version(args.project) === args.version
          ) {
            await delay(Math.min(400, until - Date.now()), undefined, {
              signal: context.signal,
            })
          }
        }
        const result = store.run(key, args)
        if (key === 'board') result.workflow = guidance(result)
        if (
          [
            'create_project',
            'task',
            'claim_task',
            'progress',
            'agent_status',
            'triage',
            'inbox',
            'work_update',
          ].includes(key)
        )
          result.workflow = store.guidance(
            args.project,
            key === 'agent_status' ? args.id : args.agent,
          )
        if (key === 'start_here' && !args.project) {
          result.instructions = guide
          result.launchProject = selected
        }
        if (
          args.project &&
          [
            'work_update',
            'agent_status',
            'task',
            'claim_task',
            'progress',
            'save',
            'message',
            'review',
          ].includes(key)
        ) {
          const pending = store.requests(args.project)
          if (pending.length)
            result.attention = {
              requests: pending.length,
              next: 'New human messages. Read inbox and start_here before continuing.',
            }
        }
        return { content: [{ type: 'text', text: JSON.stringify(result) }] }
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: error.message }],
        }
      }
    })
  }
  server.registerPrompt(
    'team_workflow',
    { description: 'Coordinate a project and its independent review.' },
    () => ({
      messages: [{ role: 'user', content: { type: 'text', text: guide } }],
    }),
  )
  return server
}

export function appFor(store, selected, access) {
  const app = express()
  app.disable('x-powered-by')
  if (access) {
    if (store.workers) throw Error('Hosted mode cannot run local workers')
    app.enable('case sensitive routing')
    app.enable('strict routing')
    app.use(access)
  } else
    app.use((req, res, next) => {
      const hosts = ['127.0.0.1', 'localhost'].map(
        (h) => h + ':' + req.socket.localPort,
      )
      if (
        !hosts.includes(req.headers.host) ||
        (req.headers.origin &&
          !hosts.some((h) => req.headers.origin === 'http://' + h))
      )
        return res.sendStatus(403)
      next()
    })
  app.use((req, res, next) => {
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    )
    res.set('Cache-Control', 'no-store')
    next()
  })
  app.use(express.json({ limit: '8mb' }))
  app.get('/image', (req, res) => {
    try {
      const { project, path } = req.query
      const image = raster(
        store.run('read', { project, path, category: 'file' }),
      )
      if (!image) return res.sendStatus(404)
      res
        .set('X-Content-Type-Options', 'nosniff')
        .set('Cross-Origin-Resource-Policy', 'same-origin')
        .type(image.mime)
        .send(image.bytes)
    } catch {
      return res.sendStatus(404)
    }
  })
  app.post('/mcp', async (req, res) => {
    const server = makeServer(store, selected, Boolean(access))
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    })
    res.on('close', () => server.close().catch(() => {}))
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  })
  app.all('/mcp', (_, res) => res.set('Allow', 'POST').sendStatus(405))
  app.post('/api/:key', (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415)
    try {
      if (
        req.params.key === 'runner-settings' ||
        req.params.key === 'runner-configure'
      ) {
        if (!store.workers) throw Error('Local runner unavailable')
        const { project, values } = req.body
        if (req.params.key === 'runner-settings')
          return res.json(store.workers.settings(project))
        if (req.headers.origin !== 'http://' + req.headers.host)
          return res.sendStatus(403)
        if (project && values?.agents?.length) {
          const online = store
            .run('board', { project })
            .presence.filter((p) => p.online && p.mode !== 'interactive')
          if (values.agents.some((a) => online.some((p) => p.agent === a.id)))
            throw Error(
              'Disconnect the device runner before enabling local auto-wake.',
            )
        }
        return res.json(
          store.workers.configure(
            project,
            values,
            project ? store.run('board', { project }) : null,
          ),
        )
      }
      if (['projects', 'board'].includes(req.params.key)) {
        const version =
          store.version(req.body.project) + (store.workers?.version() ?? '')
        res.set('X-Workspace-Version', version)
        if (req.get('X-Workspace-Version') === version)
          return res.status(204).end()
      }
      res.json(store.run(req.params.key, req.body))
    } catch (error) {
      res
        .status(400)
        .json({ error: error.issues?.[0]?.message ?? error.message })
    }
  })
  const require = createRequire(import.meta.url)
  for (const font of ['jersey-10', 'space-mono']) {
    const path = require.resolve(
      '@fontsource/' + font + '/files/' + font + '-latin-400-normal.woff2',
    )
    app.get('/' + font + '.woff2', (_, res) => res.sendFile(path))
  }
  app.use(express.static(fileURLToPath(new URL('./web/', import.meta.url))))
  return app
}
