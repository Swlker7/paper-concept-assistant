import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyQuote } from '../lib/verify.js'
import { makePaper } from './helpers/paper.js'

const section = {
  sectionId: 's001', title: '2 Problem', level: 1, startChunkIndex: 0, endChunkIndex: 1,
  confidence: 'high', isReferences: false,
}

test('verifies an exact quote and reports its first location', () => {
  const paper = makePaper({
    sections: [section],
    chunks: [
      { text: 'We define distribution shift as a change.', sectionId: 's001' },
      { text: 'Distribution shift matters.', sectionId: 's001' },
    ],
  })
  const result = verifyQuote(paper, 'distribution shift as a change')
  assert.equal(result.found, true)
  assert.equal(result.exactMatch, true)
  assert.equal(result.normalizedMatch, true)
  assert.equal(result.count, 1)
  assert.equal(result.chunkId, 'c0000')
  assert.equal(result.pageNumber, 1)
  assert.equal(result.sectionTitle, '2 Problem')
  assert.match(result.message, /逐字找到/)
})

test('reports normalized matches separately from exact matches', () => {
  const paper = makePaper({
    chunks: [{ text: 'We analyze Distribution  Shift here.' }],
  })
  const result = verifyQuote(paper, 'distribution shift')
  assert.equal(result.found, true)
  assert.equal(result.exactMatch, false)
  assert.equal(result.normalizedMatch, true)
  assert.equal(result.count, 1)
  assert.equal(result.chunkId, 'c0000')
  assert.match(result.message, /规范化/)
})

test('normalizes line-break hyphenation for verification', () => {
  const paper = makePaper({
    chunks: [{ text: 'We analyze distribu-\ntion shift here.' }],
  })
  const result = verifyQuote(paper, 'distribution shift')
  assert.equal(result.exactMatch, false)
  assert.equal(result.normalizedMatch, true)
  assert.equal(result.found, true)
})

test('finds a CJK quote that is split across a line break after normalization', () => {
  const paper = makePaper({
    chunks: [{ text: '系统以知识稀释为核\n心思想。' }],
  })
  const result = verifyQuote(paper, '系统以知识稀释为核心思想')
  assert.equal(result.exactMatch, false)
  assert.equal(result.normalizedMatch, true)
  assert.equal(result.found, true)
})

test('counts non-overlapping occurrences across chunks', () => {
  const paper = makePaper({
    chunks: [
      { text: 'distribution shift and distribution shift again.' },
      { text: 'A final distribution shift.' },
    ],
  })
  const result = verifyQuote(paper, 'distribution shift')
  assert.equal(result.count, 3)
  assert.equal(result.chunkId, 'c0000')
})

test('reports not found with honest location fields', () => {
  const paper = makePaper({ chunks: [{ text: 'A paper about other topics.' }] })
  const result = verifyQuote(paper, 'distribution shift')
  assert.deepEqual(
    {
      found: result.found, exactMatch: result.exactMatch, normalizedMatch: result.normalizedMatch,
      count: result.count, chunkId: result.chunkId, pageNumber: result.pageNumber, sectionTitle: result.sectionTitle,
    },
    { found: false, exactMatch: false, normalizedMatch: false, count: 0, chunkId: null, pageNumber: null, sectionTitle: null },
  )
  assert.match(result.message, /未在论文中找到/)
})

test('rejects empty and overly long quotes', () => {
  const paper = makePaper({ chunks: [{ text: 'Some text.' }] })
  assert.throws(() => verifyQuote(paper, '   '), /引文/)
  assert.throws(() => verifyQuote(paper, 'x'.repeat(10), { maxQuoteChars: 5 }), /引文/)
})
