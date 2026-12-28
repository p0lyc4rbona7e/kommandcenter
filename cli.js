#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { spawn } from 'node:child_process'
import { runner } from './runner.js'
import { workspace } from './workspace.js'
import { appFor } from './server.js'
import { terminal } from './terminal.js'

if (['device', 'handoff'].includes(process.argv[2])) {
  const main =
    process.argv[2] === 'device'
      ? (await import('./device-cli.js')).deviceMain
      : (await import('./handoff-cli.js')).handoffMain
  try {
    await main(process.argv.slice(3))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
  process.exit(process.exitCode ?? 0)
}

const { values: opts } = parseArgs({
  args: process.argv.slice(process.argv[2] === 'mcp' ? 3 : 2),
  options: {
    project: { short: 'p', type: 'string' },
    port: { type: 'string', default: '4317' },
    'no-browser': { type: 'boolean' },
    'no-tui': { type: 'boolean' },
    help: { short: 'h', type: 'boolean' },
  },
})
if (opts.help) {
  console.log(
    'kommandcenter [mcp] [-p <project>] [--port 4317] [--no-browser] [--no-tui]\nData is saved in .kommandcenter under the launch directory.\nUse kommandcenter device --help to attach a device or kommandcenter handoff --help for Git transfers.',
  )
  process.exit()
}
const port = Number(opts.port)
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Invalid port')
const project = opts.project?.trim()
if (opts.project !== undefined && !project) throw Error('Project name required')
const url = 'http://127.0.0.1:' + port
const workers = runner(process.cwd(), url + '/mcp')
const store = workspace(process.cwd(), workers)
const app = appFor(store, project)
const loop = setInterval(workers.tick, 500)
loop.unref()
const page = url + '/' + (project ? '#' + encodeURIComponent(project) : '')
let restore
const http = app.listen(port, '127.0.0.1', (error) => {
  if (error) {
    console.error('Cannot start server:', error.message)
    process.exit(1)
  }
  if (project) store.run('create_project', { project })
  console.log('Kommandcenter  ' + page + '\nStreamable HTTP  ' + url + '/mcp')
  if (!opts['no-tui'] && process.stdout.isTTY && process.stdin.isTTY)
    restore = terminal(store, url, project, stop)
  if (!opts['no-browser']) {
    const [cmd, ...args] =
      process.platform === 'win32'
        ? ['rundll32.exe', 'url.dll,FileProtocolHandler', page]
        : [process.platform === 'darwin' ? 'open' : 'xdg-open', page]
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    child.on('error', () => console.error('Open ' + page + ' in your browser.'))
    child.unref()
  }
})
function stop() {
  clearInterval(loop)
  workers.stop()
  restore?.()
  http.close()
  http.closeAllConnections()
  store.close()
  process.exit()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('exit', () => restore?.())
