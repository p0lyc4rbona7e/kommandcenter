import { readFileSync, mkdirSync, chownSync } from 'node:fs'
import { hostedAccess } from './hosted.js'
import { workspace } from './workspace.js'
import { appFor } from './server.js'

const access = hostedAccess(process.env)
if (
  !readFileSync('/proc/self/mountinfo', 'utf8')
    .split('\n')
    .some((line) => line.split(' ')[4] === '/data')
)
  throw Error(
    'Mount a persistent volume at /data before starting Kommandcenter',
  )
const root = '/data/workspace'
mkdirSync(root, { recursive: true, mode: 0o700 })
if (process.getuid() === 0) {
  chownSync(root, 1000, 1000)
  process.setgroups([])
  process.setgid(1000)
  process.setuid(1000)
}
// No local execution bindings, Git checkout, terminal or browser on the host.
const store = workspace(root)
const server = appFor(store, undefined, access).listen(
  8080,
  '0.0.0.0',
  (err) => {
    if (err) throw err
    console.log('Hosted Kommandcenter ready')
  },
)
function stop() {
  server.close(() => store.close())
  server.closeAllConnections()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
