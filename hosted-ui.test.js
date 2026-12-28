import test from 'node:test'
import assert from 'node:assert/strict'

async function dashboard(t, origin) {
  const env = {
    document: {
      documentElement: {
        dataset: {},
        classList: {
          toggle() {},
          contains() {
            return false
          },
        },
      },
      addEventListener() {},
      querySelector() {
        return { addEventListener() {} }
      },
    },
    localStorage: {
      getItem() {
        return null
      },
      setItem() {},
    },
    location: new URL(origin),
  }
  for (const [k, v] of Object.entries(env)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, k)
    Object.defineProperty(globalThis, k, { value: v, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, k, previous)
      else delete globalThis[k]
    })
  }
  return import('./web/settings.js?' + location.protocol)
}
test('HTTPS setup uses an individual device token via environment expansion only', async (t) => {
  const { hosted, connectionGuide, settingsDialog } = await dashboard(
    t,
    'https://example.fly.dev',
  )
  assert(hosted)
  const { snippets } = connectionGuide(location)
  const endpoint = 'https://example.fly.dev/mcp'
  assert.equal(snippets[0][1], endpoint)
  assert.equal(
    snippets[1][1],
    'codex mcp add kommandcenter --url ' +
      endpoint +
      ' --bearer-token-env-var KC_TOKEN',
  )
  assert.deepEqual(JSON.parse(snippets[2][1]).mcpServers.kommandcenter, {
    type: 'http',
    url: endpoint,
    headers: { Authorization: 'Bearer ${KC_TOKEN}' },
  })
  for (const general of [false, true]) {
    let markup, submit, saved
    const calls = []
    const api = async (method, d) => {
      calls.push(method)
      if (method === 'settings')
        return {
          human: { name: 'Admin', avatar: 1 },
          defaults: { releaseMode: 'off' },
          overrides: { releaseMode: 'human' },
        }
      if (method === 'configure') saved = d.values
    }
    await settingsDialog(
      {
        project: 'App',
        api,
        modal: (title, body, save) => {
          markup = body
          submit = save
        },
      },
      general,
    )
    assert.doesNotMatch(
      markup,
      /Auto-wake|Working directory|Commits and versions|releaseMode/,
    )
    assert.match(markup, /Reviews/)
    await submit({
      name: 'Admin',
      avatar: '1',
      theme: 'Ember',
      density: 'Comfortable',
      chat: 'true',
    })
    assert.equal(saved.releaseMode, general ? 'off' : 'human')
    assert(!calls.some((c) => c.startsWith('runner-')))
  }
})
test('local setup retains the CLI commands and local release settings', async (t) => {
  const { hosted, connectionGuide, settingsDialog } = await dashboard(
    t,
    'http://127.0.0.1:4317',
  )
  assert(!hosted)
  const { snippets } = connectionGuide(location)
  assert.equal(
    snippets[1][1],
    'codex mcp add kommandcenter --url http://127.0.0.1:4317/mcp',
  )
  assert.equal(
    snippets[2][1],
    'claude mcp add --transport http --scope user kommandcenter http://127.0.0.1:4317/mcp',
  )
  let markup
  const calls = []
  await settingsDialog(
    {
      project: 'App',
      api: async (k) => {
        calls.push(k)
        return k === 'settings' ? { defaults: {}, overrides: {} } : null
      },
      modal: (title, body) => (markup = body),
    },
    false,
  )
  assert.match(markup, /Commits and versions/)
  assert.deepEqual(calls, ['settings', 'runner-settings'])
})
