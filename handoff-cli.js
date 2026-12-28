import { parseArgs } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { deviceOptions } from './device-cli.js'
import { repository } from './git.js'

const help = `kommandcenter handoff -p PROJECT --agent ID [--server URL]
  List pending handoffs addressed to you. Uses KC_MCP_URL and KC_TOKEN like device.
  --task ID --to AGENT --summary TEXT --next TEXT [--checks TEXT] [--risks TEXT]
    Offer the clean, published HEAD of the current branch.
  --accept OFFER_ID
    Verify the offered Git commit locally and accept the task.
  --remote NAME   Local remote alias (default origin). Fetch separately first.
  Never pushes, fetches, merges or switches branches.`

// A remote name supplied by a peer is descriptive only. Look up a local
// tracking ref chosen by the recipient and never run commands from the offer.
export function verifyTransfer(cwd, remote, branch, commit, sending = false) {
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(remote) ||
    !branch ||
    branch.startsWith('-') ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)
  )
    throw Error('Expected a local remote alias, branch and full commit ID.')
  const repo = repository(cwd)
  const ref = 'refs/remotes/' + remote + '/' + branch
  if (
    !repo.git('remote').split('\n').includes(remote) ||
    repo.run(['check-ref-format', ref], { optional: true }) === null
  )
    throw Error('Check your local remote alias and the offered branch.')
  const tip = repo
    .run(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], {
      optional: true,
    })
    ?.trim()
  if (
    !tip ||
    repo.run(['cat-file', '-t', commit], { optional: true })?.trim() !==
      'commit' ||
    (sending
      ? tip !== commit
      : repo.run(['merge-base', '--is-ancestor', commit, tip], {
          optional: true,
        }) === null)
  )
    throw Error(
      'Commit not verified on the local remote-tracking branch. Check the repository, publish authorized changes and fetch the branch before retrying.',
    )
  return commit
}
export async function gitHandoff(v, call, cwd = process.cwd()) {
  const { agent, remote = 'origin' } = v
  if (v.task) {
    if (v.accept || !v.to || !v.summary || !v.next) throw Error(help)
    const repo = repository(cwd)
    if (
      repo.run([
        'status',
        '--porcelain',
        '--untracked-files=all',
        '--ignore-submodules=none',
      ])
    )
      throw Error('Commit or preserve outstanding changes before handing off.')
    const branch = repo.git('symbolic-ref', '--quiet', '--short', 'HEAD')
    const commit = verifyTransfer(
      cwd,
      remote,
      branch,
      repo.git('rev-parse', 'HEAD'),
      true,
    )
    return call('offer_handoff', {
      agent,
      task: v.task,
      to: v.to,
      strategy: 'git',
      remote,
      branch,
      commit,
      summary: v.summary,
      next: v.next,
      checks: v.checks,
      risks: v.risks,
    })
  }
  const { handoffs } = await call('inbox', { agent })
  const incoming = handoffs.filter(
    (h) => h.to === agent && h.status === 'pending',
  )
  if (!v.accept) return incoming
  const h = incoming.find((h) => h.id === v.accept)
  if (!h || h.strategy !== 'git')
    throw Error('Choose a pending Git handoff addressed to this agent.')
  const verifiedCommit = verifyTransfer(cwd, remote, h.branch, h.commit)
  return call('resolve_handoff', {
    agent,
    id: h.id,
    decision: 'accept',
    verifiedCommit,
    note: 'Verified locally on ' + remote + '/' + h.branch,
  })
}
export async function handoffMain(args) {
  const string = { type: 'string' }
  const { values: v } = parseArgs({
    args,
    options: {
      project: { ...string, short: 'p' },
      agent: string,
      server: string,
      task: string,
      to: string,
      summary: string,
      next: string,
      checks: string,
      risks: string,
      accept: string,
      remote: string,
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (v.help) return console.log(help)
  if (!v.agent || !v.project) throw Error(help)
  const { url, headers, identity } = deviceOptions([
    '--agent',
    v.agent,
    '-p',
    v.project,
    ...(v.server ? ['--server', v.server] : []),
  ])
  const client = new Client({ name: 'kommandcenter-handoff', version: '0.7.0' })
  try {
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers, redirect: 'error' },
      }),
    )
    const result = await gitHandoff(v, async (name, data) => {
      const r = await client.callTool({
        name,
        arguments: { project: identity.project, ...data },
      })
      if (r.isError) throw Error(r.content[0].text)
      return JSON.parse(r.content[0].text)
    })
    console.log(JSON.stringify(result, null, 2))
  } finally {
    await client.close()
  }
}
