import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildGraph, readLinks, references, graphView } from './web/graph.js'
import { workspace } from './workspace.js'

test('bracket references are explicit, case sensitive and deduplicated', () => {
  assert.deepEqual(references('[[A]] [[ A ]] [b] [[ ]] [[a]] [[foo\nbar]]'), [
    'A',
    'a',
  ])
  const entries = ['file', 'memory', 'skill'].map((category) => ({
    category,
    path: 'shared',
    revision: 1,
  }))
  const board = {
    entries,
    tasks: [
      {
        id: 'x',
        title: 'Check',
        detail: '[[shared]] [[file:shared]] [[task:x]] [[missing]]',
      },
    ],
  }
  const graph = buildGraph(board)
  assert.equal(graph.count, 1)
  assert.deepEqual(graph.nodes.get('task:x').missing, ['shared', 'missing'])
  assert.equal(
    graph.nodes.get('file:shared').neighbors.get('task:x'),
    'Explicit reference',
  )
})
test('traverse memory, task, skill, review, card and test evidence in either direction', () => {
  const b = {
    entries: [
      { path: 'plan', category: 'memory' },
      { path: 'screen.png', category: 'file' },
    ],
    tasks: [{ id: 'T', title: 'Test', owner: 'dev' }],
    skills: [{ id: 'audit', owner: 'dev', title: 'Audit' }],
    agents: [{ id: 'dev', name: 'Ember' }],
    suites: [{ id: 'test', tasks: ['T'] }],
    runs: [{ id: 'test', runId: 'report' }],
    events: [{ kind: 'review', task: 'T', seq: 333, text: '[[screen.png]]' }],
    cards: [{ id: 'check', tasks: ['T'], images: ['screen.png'] }],
  }
  const { nodes } = buildGraph(
    b,
    new Map([['plan', ['task:T', 'agentSkill:audit']]]),
  )
  const path = [
    'agentSkill:audit',
    'memory:plan',
    'task:T',
    'review:333',
    'file:screen.png',
    'card:check',
    'task:T',
    'suite:test',
    'run:report',
  ]
  for (let i = 1; i < path.length; i++) {
    assert(nodes.get(path[i]).neighbors.has(path[i - 1]))
    assert(nodes.get(path[i - 1]).neighbors.has(path[i]))
  }
  assert.equal(nodes.get('run:report').action, 'tests-run-0')
  assert.equal(nodes.get('memory:plan').action, 'lib-open-0')
  const limited = buildGraph({
    ...b,
    settings: { library: false, tests: false, cards: false, skills: false },
  })
  assert.deepEqual(
    [...limited.nodes.keys()],
    ['agent:dev', 'task:T', 'review:333'],
  )
})
test('lookup uses full matching memories, scopes to the project and does not fetch binary or unrelated bodies', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kc-graph-'))
  const db = workspace(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  for (const project of ['Demo', 'Other']) db.run('create_project', { project })
  const save = (path, content, project = 'Demo', category = 'memory') =>
    db.run('save', { project, category, path, content })
  save('Plan', '[[file:photo]]' + 'a'.repeat(500) + '[[last]]')
  save('last', 'unlinked')
  save('photo', '[[file:ignored]]', 'Demo', 'file')
  save('private', '[[Other]]', 'Other')
  const board = db.run('board', { project: 'Demo' })
  const reads = []
  const links = await readLinks(board, (method, args) => {
    if (method === 'read') reads.push(args.path)
    return db.run(method, args)
  })
  assert.deepEqual(reads, ['Plan'])
  assert.deepEqual(links.get('Plan'), ['file:photo', 'last'])
  assert.equal(buildGraph(board, links).count, 2)
})
test('graph controls page a busy node, escape markup, recenter and return', (t) => {
  const elements = new Map()
  function makeNode() {
    return {
      value: '',
      innerHTML: '',
      querySelectorAll: () => [],
      querySelector: (selector) => {
        if (!elements.has(selector)) elements.set(selector, makeNode())
        return elements.get(selector)
      },
    }
  }
  const host = makeNode()
  global.document = { querySelector: () => host }
  t.after(() => delete global.document)
  const board = {
    project: 'Demo',
    entries: [],
    agents: [{ id: 'dev', name: 'Ember' }],
    tasks: Array.from({ length: 8 }, (_, i) => ({
      id: 't' + i,
      title: '<img>' + i,
      owner: 'dev',
    })),
  }
  graphView(board, async () => {})
  const body = host.querySelector('.kg-body')
  const click = (dataset) =>
    host.onclick({
      target: { closest: () => ({ dataset, closest: () => null }) },
    })
  assert(body.innerHTML.includes('1 / 2'))
  assert(!body.innerHTML.includes('<img>'))
  click({ nav: 'next' })
  assert(body.innerHTML.includes('2 / 2'))
  click({ key: 'task:t7' })
  assert(body.innerHTML.includes('[[task:t7]]'))
  click({ nav: 'back' })
  assert(body.innerHTML.includes('[[agent:dev]]'))
})

test('phone layout keeps all six projected nodes inside the panel and apart', async () => {
  const { positions } = await import('./web/graph.js')
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('./web/graph.css', import.meta.url), 'utf8')
  // SVG endpoints and CSS button centers must agree, including narrow layouts.
  const slots = Array.from(
    css.matchAll(/\.kg-pos-\d+\s*\{\s*top: (\d+)%;\s*left: (\d+)%;/g),
    (m) => [Number(m[2]), Number(m[1])],
  )
  assert.deepEqual(slots, positions)
  for (const viewport of [320, 375, 390, 430, 700]) {
    const w = viewport - 24 - 26,
      h = 340
    const boxes = slots.concat([[50, 50]]).map(([x, y], i) => ({
      x: (w * x) / 100,
      y: (h * y) / 100,
      width: Math.min(190, w * (i === 6 ? 0.48 : 0.31)),
    }))
    for (const [index, a] of boxes.entries()) {
      assert(a.x >= a.width / 2 && a.x <= w - a.width / 2)
      assert(a.y >= 31 && a.y <= h - 31)
      for (const b of boxes.slice(index + 1))
        assert(
          Math.abs(a.x - b.x) >= (a.width + b.width) / 2 ||
            Math.abs(a.y - b.y) >= 62,
        )
    }
  }
})

test('handoffs connect exact Git commits, evidence, participants and Library files', () => {
  const hash = '7'.repeat(40)
  const { nodes } = buildGraph({
    agents: [{ id: 'lead' }, { id: 'dev' }],
    tasks: [{ id: 'T' }],
    entries: [{ category: 'file', path: 'demo.md', revision: 2 }],
    runs: [{ commit: hash, runId: 'test' }],
    handoffs: [
      {
        id: 'first',
        task: 'T',
        owner: 'lead',
        to: 'dev',
        strategy: 'git',
        branch: 'work',
        commit: hash,
      },
      {
        id: 'second',
        task: 'T',
        owner: 'dev',
        to: 'lead',
        strategy: 'library',
        manifest: [{ category: 'file', path: 'demo.md', revision: 2 }],
      },
    ],
  })
  const git = nodes.get('commit:' + hash)
  for (const key of ['run:test', 'task:T', 'handoff:first'])
    assert.ok(git.neighbors.has(key))
  assert.equal(
    nodes.get('file:demo.md').neighbors.get('handoff:second'),
    'Handoff revision 2',
  )
})
