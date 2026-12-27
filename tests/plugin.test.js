import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import { resolvePythonExecutable } from '../lib/pdf.js'
import { schemaViolations, valueViolations } from './helpers/schema.js'

async function tempDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pca-plugin-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function makeHarness({ withSkills = true, files = new Map() } = {}) {
  const registrations = { tools: new Map(), skills: [] }
  const warnings = []
  const calls = { resolve: [], readBytes: [], cwd: [] }
  const fs = {
    async resolve(filePath, options) {
      calls.resolve.push({ filePath, options })
      return { targetKey: filePath, displayPath: filePath }
    },
    async stat(target) {
      const key = typeof target === 'string' ? target : target.targetKey
      const entry = files.get(key)
      if (entry === undefined) return undefined
      const bytes = entry.bytes ?? Buffer.alloc(0)
      return { version: 'v1', type: entry.type ?? 'file', size: bytes.length }
    },
    async readBytes(target, signal, maxBytes) {
      calls.readBytes.push({ target, signal, maxBytes })
      const key = typeof target === 'string' ? target : target.targetKey
      const entry = files.get(key)
      if (!entry?.bytes) throw new Error('file missing')
      return entry.bytes
    },
  }
  const skills = {
    register(skill) {
      registrations.skills.push(skill)
      return () => {}
    },
  }
  const sessions = { get(id) { return { id } } }
  const workingDirectory = {
    get(session) {
      calls.cwd.push(session)
      return 'C:/work'
    },
  }
  const ctx = {
    tools: {
      register(tool) {
        registrations.tools.set(tool.name, tool)
        return () => registrations.tools.delete(tool.name)
      },
    },
    get(name) {
      if (name === 'skills') return withSkills ? skills : undefined
      if (name === 'fs') return fs
      if (name === 'sessions') return sessions
      if (name === 'workingDirectory') return workingDirectory
      return undefined
    },
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
  }
  return { ctx, registrations, warnings, calls, files }
}

function makeExec() {
  return { agent: { id: 'session-1' }, signal: new AbortController().signal }
}

const PAPER_TEXT = [
  'Paper Title',
  '',
  '1 Introduction',
  'We define distribution shift as a change in the data distribution.',
  'Distribution shift reduces accuracy in many benchmarks.',
  '',
  '2 Experiments',
  'We measure distribution shift on two datasets.',
].join('\n')

test('registers four tools and the runtime skill', async t => {
  const dir = await tempDir(t)
  const harness = makeHarness()
  apply(harness.ctx, { storeDir: dir })

  assert.deepEqual(
    [...harness.registrations.tools.keys()].sort(),
    ['paper_ingest', 'paper_locate', 'paper_read', 'paper_verify'],
  )
  for (const tool of harness.registrations.tools.values()) {
    assert.equal(typeof tool.execute, 'function')
    assert.equal(tool.parameters.type, 'object')
    assert.equal(tool.output.schema.type, 'object')
    assert.equal(typeof tool.output.render, 'function')
    assert.ok(tool.description.length > 20)
    assert.deepEqual(schemaViolations(tool.parameters, `${tool.name}.parameters`), [])
    assert.deepEqual(schemaViolations(tool.output.schema, `${tool.name}.output`), [])
  }

  assert.equal(harness.registrations.skills.length, 1)
  const skill = harness.registrations.skills[0]
  assert.equal(skill.name, 'paper-concept-explainer')
  assert.equal(skill.source, 'runtime')
  assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true })
  assert.ok(skill.content.includes('paper_locate'))
  assert.ok(skill.content.includes('Paper Evidence'))
  assert.deepEqual(harness.warnings, [])
})

test('runs ingest, locate, read and verify through the registered tools', async t => {
  const dir = await tempDir(t)
  const harness = makeHarness()
  apply(harness.ctx, { storeDir: dir })
  const tools = harness.registrations.tools
  const exec = makeExec()

  const ingestValue = await tools.get('paper_ingest').execute({ text: PAPER_TEXT }, exec)
  assert.deepEqual(valueViolations(tools.get('paper_ingest').output.schema, ingestValue), [])
  assert.match(ingestValue.paperId, /^p_[a-f0-9]{16}$/)
  assert.equal(ingestValue.title, 'Paper Title')
  assert.equal(ingestValue.sourceKind, 'text')
  assert.match(ingestValue.note, /paperId/)
  const ingestRendered = tools.get('paper_ingest').output.render({}, ingestValue)[0].text
  assert.ok(ingestRendered.includes(ingestValue.paperId))
  assert.ok(ingestRendered.includes('Paper Title'))

  const locateTool = tools.get('paper_locate')
  const located = await locateTool.execute({ paperId: ingestValue.paperId, concept: 'distribution shift' }, exec)
  assert.deepEqual(valueViolations(locateTool.output.schema, located), [])
  assert.equal(located.paperId, ingestValue.paperId)
  assert.equal(located.found, true)
  assert.ok(located.totalMatches >= 3)
  const definition = located.occurrences.find(occurrence => occurrence.isDefinitionCandidate)
  assert.ok(definition)
  assert.equal(definition.chunkId, 'c0001')
  const locateRendered = locateTool.output.render({}, located)[0].text
  assert.match(locateRendered, /定义候选/)
  assert.ok(locateRendered.includes(definition.chunkId))

  const readTool = tools.get('paper_read')
  const read = await readTool.execute({ paperId: ingestValue.paperId, chunkId: definition.chunkId }, exec)
  assert.deepEqual(valueViolations(readTool.output.schema, read), [])
  assert.ok(read.chunks[0].text.includes('We define distribution shift'))
  assert.ok(readTool.output.render({}, read)[0].text.includes('We define distribution shift'))

  const verifyTool = tools.get('paper_verify')
  const exact = await verifyTool.execute(
    { paperId: ingestValue.paperId, quote: 'We define distribution shift as a change' },
    exec,
  )
  assert.deepEqual(valueViolations(verifyTool.output.schema, exact), [])
  assert.equal(exact.paperId, ingestValue.paperId)
  assert.equal(exact.exactMatch, true)
  assert.equal(exact.found, true)
  assert.match(verifyTool.output.render({}, exact)[0].text, /逐字找到/)

  const normalized = await verifyTool.execute(
    { paperId: ingestValue.paperId, quote: 'DISTRIBUTION SHIFT' },
    exec,
  )
  assert.equal(normalized.exactMatch, false)
  assert.equal(normalized.normalizedMatch, true)

  const none = await locateTool.execute({ paperId: ingestValue.paperId, concept: 'quantum gravity' }, exec)
  assert.deepEqual(valueViolations(locateTool.output.schema, none), [])
  assert.equal(none.found, false)
  assert.match(none.note, /没有找到|未找到/)
})

test('rejects unknown paper ids and chunks through tool errors', async t => {
  const dir = await tempDir(t)
  const harness = makeHarness()
  apply(harness.ctx, { storeDir: dir })
  const tools = harness.registrations.tools
  const exec = makeExec()
  const ingestValue = await tools.get('paper_ingest').execute({ text: PAPER_TEXT }, exec)

  await assert.rejects(
    () => tools.get('paper_locate').execute({ paperId: 'p_ffffffffffffffff', concept: 'distribution shift' }, exec),
    /找不到论文/,
  )
  await assert.rejects(
    () => tools.get('paper_read').execute({ paperId: ingestValue.paperId, chunkId: 'c9999' }, exec),
    /找不到 chunk/,
  )
  await assert.rejects(
    () => tools.get('paper_locate').execute({ paperId: ingestValue.paperId }, exec),
    /概念/,
  )
})

test('resolves path ingestion through the session cwd and the DSH filesystem service', async t => {
  const dir = await tempDir(t)
  const files = new Map([
    ['paper.txt', { bytes: Buffer.from('Fs Paper\n\n1 Introduction\nWe define X as Y.') }],
  ])
  const harness = makeHarness({ files })
  apply(harness.ctx, { storeDir: dir })
  const tools = harness.registrations.tools
  const exec = makeExec()

  const value = await tools.get('paper_ingest').execute({ path: 'paper.txt' }, exec)
  assert.deepEqual(valueViolations(tools.get('paper_ingest').output.schema, value), [])
  assert.equal(value.sourceKind, 'text')
  assert.equal(value.title, 'Fs Paper')
  assert.equal(harness.calls.resolve[0].options.cwd, 'C:/work')
  assert.equal(harness.calls.cwd.length, 1)

  await assert.rejects(
    () => tools.get('paper_ingest').execute({ path: 'missing.txt' }, exec),
    /找不到论文文件/,
  )
})

const python = resolvePythonExecutable()
const pdfTest = python
  ? test
  : (name, fn) => test(name, { skip: 'DSH bundled Python runtime was not found' }, fn)

pdfTest('ingests and locates a real PDF through the registered tools', async t => {
  const dir = await tempDir(t)
  const bytes = await readFile(fileURLToPath(new URL('./fixtures/paper.pdf', import.meta.url)))
  const harness = makeHarness({ files: new Map([['paper.pdf', { bytes }]]) })
  apply(harness.ctx, { storeDir: dir })
  const tools = harness.registrations.tools
  const exec = makeExec()

  const value = await tools.get('paper_ingest').execute({ path: 'paper.pdf' }, exec)
  assert.deepEqual(valueViolations(tools.get('paper_ingest').output.schema, value), [])
  assert.equal(value.sourceKind, 'pdf')
  assert.equal(value.pageCount, 3)
  assert.equal(value.title, 'Fixture Paper: Distribution Shift')
  assert.ok(value.chunkCount >= 3)

  const located = await tools.get('paper_locate').execute(
    { paperId: value.paperId, concept: 'distribution shift' },
    exec,
  )
  assert.deepEqual(valueViolations(tools.get('paper_locate').output.schema, located), [])
  assert.equal(located.found, true)
  assert.ok(located.occurrences.some(occurrence => occurrence.pageNumber === 2))
})

test('persists papers across plugin activations and falls back when the skills service is absent', async t => {
  const dir = await tempDir(t)
  const exec = makeExec()
  const first = makeHarness()
  apply(first.ctx, { storeDir: dir })
  const value = await first.registrations.tools.get('paper_ingest').execute({ text: PAPER_TEXT }, exec)

  const second = makeHarness({ withSkills: false })
  apply(second.ctx, { storeDir: dir })
  assert.equal(second.registrations.skills.length, 0)
  assert.ok(second.registrations.tools.has('paper_locate'))
  assert.ok(second.warnings.some(warning => /skill/i.test(warning)))
  const located = await second.registrations.tools.get('paper_locate').execute(
    { paperId: value.paperId, concept: 'distribution shift' },
    exec,
  )
  assert.deepEqual(valueViolations(second.registrations.tools.get('paper_locate').output.schema, located), [])
  assert.equal(located.found, true)
})
