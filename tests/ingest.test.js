import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PaperStore } from '../lib/store.js'
import { createIngestor } from '../lib/ingest.js'
import { resolveConfig } from '../lib/config.js'
import { hashContent, makePaperId } from '../lib/ids.js'
import { normalizeDocumentText } from '../lib/chunk.js'

async function tempStore(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pca-ingest-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new PaperStore({ dir })
}

function makeIngestor(store, overrides = {}, extractPdfImpl) {
  const config = resolveConfig({ minPdfTextChars: 20, ...overrides })
  const calls = []
  const extractor = extractPdfImpl ?? (async args => {
    calls.push(args)
    return { pages: ['Fixture paper text '.repeat(10), 'Second page '.repeat(10)], metadataTitle: 'Metadata Title', warnings: [] }
  })
  const ingestor = createIngestor({
    store,
    config,
    extractPdf: extractor,
    now: () => '2026-01-02T03:04:05.000Z',
  })
  return { ingestor, calls, config }
}

test('ingests plain text, stores a searchable record and deduplicates by content hash', async t => {
  const store = await tempStore(t)
  const { ingestor } = makeIngestor(store)
  const text = 'Paper Title\n\n1 Introduction\nWe define distribution shift as a change.\n\nReferences\n[1] A. Author.'
  const normalized = normalizeDocumentText(text)
  const expectedId = makePaperId(hashContent(normalized))

  const summary = await ingestor.ingest({ text })
  assert.equal(summary.paperId, expectedId)
  assert.equal(summary.title, 'Paper Title')
  assert.equal(summary.sourceKind, 'text')
  assert.equal(summary.pageCount, 0)
  assert.equal(summary.sectionCount, 2)
  assert.equal(summary.chunkCount, 3)
  assert.equal(summary.charCount, normalized.length)
  assert.equal(summary.reused, false)
  assert.ok(summary.warnings.some(warning => /标题/.test(warning)))
  assert.match(summary.note, /paperId/)

  const record = await store.get(expectedId)
  assert.equal(record.contentHash, hashContent(normalized))
  assert.equal(record.createdAt, '2026-01-02T03:04:05.000Z')
  assert.equal(record.chunks[0].pageNumber, null)
  assert.equal(record.sections[0].title, '1 Introduction')
  assert.equal(record.sections[1].isReferences, true)

  const again = await ingestor.ingest({ text })
  assert.equal(again.paperId, expectedId)
  assert.equal(again.reused, true)
  assert.equal(again.title, 'Paper Title')
  assert.equal(await store.get(expectedId).then(record => record.title), 'Paper Title')
})

test('validates path/text/title and rejects empty or oversized text', async t => {
  const store = await tempStore(t)
  const { ingestor } = makeIngestor(store, { maxTextChars: 20 })

  await assert.rejects(() => ingestor.ingest({}), /path 和 text/)
  await assert.rejects(() => ingestor.ingest({ path: 'a.pdf', text: 'b' }), /path 和 text/)
  await assert.rejects(() => ingestor.ingest({ text: '   \n\n' }), /文本为空/)
  await assert.rejects(() => ingestor.ingest({ text: 'x'.repeat(21) }), /超过/)
  await assert.rejects(() => ingestor.ingest({ text: 'hello', title: 42 }), /title/)
})

test('reads a PDF path through the injected reader and parser', async t => {
  const store = await tempStore(t)
  let extractorArgs
  const { ingestor } = makeIngestor(store, { maxPdfBytes: 5 * 1024 * 1024 }, async args => {
    extractorArgs = args
    return {
      pages: ['Title Line\nAbstract\nWe study distribution shift.\n' + 'x'.repeat(40), '1 Introduction\n' + 'y'.repeat(40)],
      metadataTitle: 'Metadata Title',
      warnings: ['parser warning'],
    }
  })
  const bytes = Buffer.from('%PDF-1.4 fake pdf bytes')
  const reads = []
  const summary = await ingestor.ingest(
    { path: 'C:/papers/paper.pdf' },
    {
      pathReader: async request => {
        reads.push(request)
        return { bytes, displayPath: 'C:/papers/paper.pdf' }
      },
    },
  )

  assert.equal(reads[0].path, 'C:/papers/paper.pdf')
  assert.equal(reads[0].maxBytes, 5 * 1024 * 1024)
  assert.equal(extractorArgs.bytes, bytes)
  assert.equal(summary.paperId, makePaperId(hashContent(bytes)))
  assert.equal(summary.sourceKind, 'pdf')
  assert.equal(summary.title, 'Metadata Title')
  assert.equal(summary.pageCount, 2)
  assert.ok(summary.chunkCount >= 2)
  assert.ok(summary.warnings.includes('parser warning'))
  assert.ok(!summary.warnings.some(warning => /标题/.test(warning)))

  const record = await store.get(summary.paperId)
  assert.equal(record.sourceName, 'paper.pdf')
  assert.equal(record.pageCount, 2)
  assert.deepEqual(record.chunks.map(chunk => chunk.pageNumber).filter((value, index, all) => all.indexOf(value) === index), [1, 2])
})

test('prefers an explicit title, then inferred title with a warning', async t => {
  const store = await tempStore(t)
  const extractor = async () => ({
    pages: ['My Inferred Title\n' + 'Body text '.repeat(20)],
    metadataTitle: undefined,
    warnings: [],
  })
  const { ingestor } = makeIngestor(store, {}, extractor)
  const explicit = await ingestor.ingest(
    { path: 'C:/papers/no-title.pdf', title: 'Explicit Title' },
    { pathReader: async () => ({ bytes: Buffer.from('%PDF-1.4 test A'), displayPath: 'no-title.pdf' }) },
  )
  assert.equal(explicit.title, 'Explicit Title')
  assert.ok(!explicit.warnings.some(warning => /标题/.test(warning)))

  const inferred = await ingestor.ingest(
    { path: 'C:/papers/no-title.pdf' },
    { pathReader: async () => ({ bytes: Buffer.from('%PDF-1.4 test B'), displayPath: 'no-title.pdf' }) },
  )
  assert.equal(inferred.reused, false)
  assert.equal(inferred.title, 'My Inferred Title')
  assert.ok(inferred.warnings.some(warning => /标题/.test(warning)))
})

test('rejects scanned or blank PDFs and propagates parser errors', async t => {
  const store = await tempStore(t)
  const blank = makeIngestor(store, {}, async () => ({ pages: ['', '   '], metadataTitle: undefined, warnings: [] }))
  await assert.rejects(
    () => blank.ingestor.ingest({ path: 'scan.pdf' }, { pathReader: async () => ({ bytes: Buffer.from('%PDF-1.4 x'), displayPath: 'scan.pdf' }) }),
    error => error.code === 'no-text-layer' && /扫描件|文本层/.test(error.message),
  )

  const broken = makeIngestor(store, {}, async () => { throw Object.assign(new Error('这篇 PDF 已加密'), { code: 'encrypted' }) })
  await assert.rejects(
    () => broken.ingestor.ingest({ path: 'secret.pdf' }, { pathReader: async () => ({ bytes: Buffer.from('%PDF-1.4 x'), displayPath: 'secret.pdf' }) }),
    error => error.code === 'encrypted',
  )
})

test('ingests a .pdf path whose bytes are plain text with a warning', async t => {
  const store = await tempStore(t)
  const { ingestor } = makeIngestor(store, {}, async () => { throw new Error('should not parse a PDF') })
  const bytes = Buffer.from('Plain text paper body about distribution shift.', 'utf8')
  const summary = await ingestor.ingest(
    { path: 'C:/papers/notes.pdf' },
    { pathReader: async () => ({ bytes, displayPath: 'notes.pdf' }) },
  )
  assert.equal(summary.sourceKind, 'text')
  assert.ok(summary.warnings.some(warning => /\.pdf/.test(warning)))
})

test('rejects binary non-PDF input and empty files', async t => {
  const store = await tempStore(t)
  const { ingestor } = makeIngestor(store, {}, async () => { throw new Error('should not parse') })
  await assert.rejects(
    () => ingestor.ingest({ path: 'blob.txt' }, { pathReader: async () => ({ bytes: Buffer.from([0xff, 0xfe, 0x00, 0x80]), displayPath: 'blob.txt' }) }),
    /UTF-8|文本|二进制/,
  )
  await assert.rejects(
    () => ingestor.ingest({ path: 'empty.txt' }, { pathReader: async () => ({ bytes: Buffer.alloc(0), displayPath: 'empty.txt' }) }),
    /文本为空/,
  )
})

test('warns about pages without extractable text and uses maxTextChars-sized reads for non-PDF paths', async t => {
  const store = await tempStore(t)
  let extractorArgs
  const { ingestor, config } = makeIngestor(store, { minPdfTextChars: 20, maxTextChars: 100 }, async args => {
    extractorArgs = args
    return { pages: ['Text on page one. '.repeat(5), '', ''], metadataTitle: 'Title', warnings: [] }
  })
  let readerMaxBytes
  const mixed = await ingestor.ingest(
    { path: 'C:/papers/mixed.pdf' },
    { pathReader: async request => { readerMaxBytes = request.maxBytes; return { bytes: Buffer.from('%PDF-1.4 mixed'), displayPath: 'mixed.pdf' } } },
  )
  assert.equal(readerMaxBytes, config.maxPdfBytes)
  assert.equal(extractorArgs.bytes.toString().startsWith('%PDF-'), true)
  assert.ok(mixed.warnings.some(warning => /没有可提取文本/.test(warning)))

  const textStore = await tempStore(t)
  let textReaderMaxBytes
  const text = makeIngestor(textStore, { maxTextChars: 100 }, async () => { throw new Error('should not parse') })
  await text.ingestor.ingest(
    { path: 'C:/papers/plain.txt' },
    { pathReader: async request => { textReaderMaxBytes = request.maxBytes; return { bytes: Buffer.from('hello'), displayPath: 'plain.txt' } } },
  )
  assert.equal(textReaderMaxBytes, 100 * 4 + 4)
})
