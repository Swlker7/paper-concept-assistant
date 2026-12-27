import test from 'node:test'
import assert from 'node:assert/strict'
import { readChunks } from '../lib/read.js'
import { makePaper } from './helpers/paper.js'

const section = {
  sectionId: 's001', title: '1 Introduction', level: 1, startChunkIndex: 0, endChunkIndex: 2,
  confidence: 'high', isReferences: false,
}

test('reads a chunk with page and section metadata', () => {
  const paper = makePaper({
    sections: [section],
    chunks: [
      { text: 'First chunk text.', sectionId: 's001' },
      { text: 'Second chunk text.', sectionId: 's001' },
      { text: 'Third chunk text.', sectionId: 's001' },
    ],
  })
  const result = readChunks(paper, { chunkId: 'c0001' })
  assert.equal(result.chunks.length, 1)
  assert.deepEqual(result.chunks[0], {
    chunkId: 'c0001', chunkIndex: 1, pageNumber: 2,
    sectionTitle: '1 Introduction', text: 'Second chunk text.',
  })
  assert.equal(result.truncated, false)
  assert.equal(result.prevChunkId, 'c0000')
  assert.equal(result.nextChunkId, 'c0002')
})

test('includes both neighbors when asked and within the character budget', () => {
  const paper = makePaper({
    chunks: [
      { text: 'First chunk text.' },
      { text: 'Second chunk text.' },
      { text: 'Third chunk text.' },
    ],
  })
  const result = readChunks(paper, { chunkId: 'c0001', neighborCount: 1, maxReadChars: 1000 })
  assert.deepEqual(result.chunks.map(chunk => chunk.chunkId), ['c0000', 'c0001', 'c0002'])
  assert.equal(result.truncated, false)
})

test('drops neighbors that do not fit and marks the result truncated', () => {
  const paper = makePaper({
    chunks: [
      { text: 'a'.repeat(10) },
      { text: 'b'.repeat(10) },
      { text: 'c'.repeat(10) },
    ],
  })
  const result = readChunks(paper, { chunkId: 'c0001', neighborCount: 1, maxReadChars: 25 })
  assert.deepEqual(result.chunks.map(chunk => chunk.chunkId), ['c0000', 'c0001'])
  assert.equal(result.truncated, true)
  assert.equal(result.prevChunkId, 'c0000')
  assert.equal(result.nextChunkId, 'c0002')
})

test('truncates the requested chunk when it alone exceeds the budget', () => {
  const paper = makePaper({ chunks: [{ text: 'x'.repeat(50) }, { text: 'small' }] })
  const result = readChunks(paper, { chunkId: 'c0000', neighborCount: 1, maxReadChars: 20 })
  assert.equal(result.chunks.length, 1)
  assert.equal(result.chunks[0].text.length, 20)
  assert.equal(result.truncated, true)
  assert.equal(result.prevChunkId, null)
  assert.equal(result.nextChunkId, 'c0001')
})

test('reports null page numbers and section titles for text papers', () => {
  const paper = makePaper({ sourceKind: 'text', chunks: [{ text: 'Only text chunk.' }] })
  const result = readChunks(paper, { chunkId: 'c0000' })
  assert.equal(result.chunks[0].pageNumber, null)
  assert.equal(result.chunks[0].sectionTitle, null)
})

test('rejects invalid chunk ids and neighbor counts', () => {
  const paper = makePaper({ chunks: [{ text: 'Only text chunk.' }] })
  assert.throws(() => readChunks(paper, { chunkId: 'c9999' }), /找不到 chunk/)
  assert.throws(() => readChunks(paper, { chunkId: '' }), /chunkId/)
  assert.throws(() => readChunks(paper, { chunkId: 'c0000', neighborCount: 2 }), /neighborCount/)
  assert.throws(() => readChunks(paper, { chunkId: 'c0000', maxReadChars: 0 }), /maxReadChars/)
})
