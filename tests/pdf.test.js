import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractPdf, resolvePythonExecutable } from '../lib/pdf.js'
import { PaperError } from '../lib/errors.js'

const fixture = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))
const python = resolvePythonExecutable()
const pdfTest = python
  ? test
  : (name, fn) => test(name, { skip: 'DSH bundled Python runtime was not found' }, fn)

test('prefers an explicitly configured Python executable', () => {
  assert.equal(resolvePythonExecutable({ configured: 'C:\\custom\\python.exe' }), 'C:\\custom\\python.exe')
})

test('auto-detects the Python executable under DSH_HOME/dsh-runtimes', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pca-python-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const candidate = process.platform === 'win32'
    ? path.join(root, 'dsh-runtimes', 'runtime-a', 'dependencies', 'python', 'python.exe')
    : path.join(root, 'dsh-runtimes', 'runtime-a', 'dependencies', 'python', 'bin', 'python3')
  await mkdir(path.dirname(candidate), { recursive: true })
  await writeFile(candidate, '')
  assert.equal(
    resolvePythonExecutable({ env: { DSH_HOME: root }, home: root, platform: process.platform }),
    candidate,
  )
  assert.equal(
    resolvePythonExecutable({ env: { DSH_HOME: path.join(root, 'missing') }, home: path.join(root, 'missing'), platform: process.platform }),
    null,
  )
})

pdfTest('extracts page texts and metadata from a text-layer PDF', async () => {
  const bytes = await readFile(fixture('paper.pdf'))
  const result = await extractPdf({ bytes, pythonPath: python })
  assert.equal(result.pages.length, 3)
  assert.match(result.pages[0], /Fixture Paper: Distribution Shift/)
  assert.match(result.pages[1], /We define distribution shift as a change in the data distribution\./)
  assert.match(result.pages[2], /2 Experiments/)
  assert.equal(result.metadataTitle, 'Fixture Paper: Distribution Shift')
  assert.deepEqual(result.warnings, [])
})

pdfTest('returns empty page text for a blank PDF', async () => {
  const bytes = await readFile(fixture('blank.pdf'))
  const result = await extractPdf({ bytes, pythonPath: python })
  assert.equal(result.pages.length, 1)
  assert.equal(result.pages[0].trim(), '')
})

pdfTest('classifies encrypted PDFs with a clear error', async () => {
  const bytes = await readFile(fixture('encrypted.pdf'))
  await assert.rejects(
    () => extractPdf({ bytes, pythonPath: python }),
    error => error instanceof PaperError && error.code === 'encrypted' && /加密/.test(error.message),
  )
})

pdfTest('classifies corrupt PDFs with a clear error', async () => {
  const bytes = await readFile(fixture('corrupt.pdf'))
  await assert.rejects(
    () => extractPdf({ bytes, pythonPath: python }),
    error => error instanceof PaperError && error.code === 'corrupt' && /PDF 解析失败/.test(error.message),
  )
})

pdfTest('reports a missing Python executable clearly', async () => {
  const bytes = await readFile(fixture('paper.pdf'))
  await assert.rejects(
    () => extractPdf({ bytes, pythonPath: path.join(os.tmpdir(), 'pca-definitely-missing-python.exe') }),
    error => error instanceof PaperError && error.code === 'python-missing' && /pythonPath|Python/i.test(error.message),
  )
})

pdfTest('honors the timeout option', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pca-pdf-timeout-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const helper = path.join(root, 'slow.py')
  await writeFile(helper, 'import time\ntime.sleep(5)\n', 'utf8')
  await assert.rejects(
    () => extractPdf({ bytes: Buffer.from('%PDF-1.4'), pythonPath: python, helperPath: helper, timeoutMs: 100 }),
    error => error instanceof PaperError && error.code === 'timeout',
  )
})
