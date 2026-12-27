import test from 'node:test'
import assert from 'node:assert/strict'
import { locateConcept } from '../lib/locate.js'
import { makePaper } from './helpers/paper.js'

const problemSection = {
  sectionId: 's001',
  title: '2 Problem',
  level: 1,
  startChunkIndex: 0,
  endChunkIndex: 1,
  confidence: 'high',
  isReferences: false,
}

test('locates concepts case-insensitively and returns original evidence', () => {
  const paper = makePaper({
    sections: [problemSection],
    chunks: [
      {
        text: 'Distribution Shift is a common problem. We study it in this paper.',
        sectionId: 's001',
      },
      {
        text: 'We define distribution shift as a change in the data distribution. This distribution shift matters.',
        sectionId: 's001',
      },
    ],
  })

  const result = locateConcept(paper, { concept: 'Distribution Shift' })
  assert.equal(result.found, true)
  assert.equal(result.totalMatches, 3)
  assert.equal(result.returned, 3)
  assert.equal(result.occurrences.length, 3)

  const definition = result.occurrences.find(item => item.isDefinitionCandidate)
  assert.ok(definition, 'the "we define ... as" occurrence should be a definition candidate')
  assert.equal(definition.matchedText, 'distribution shift')
  assert.equal(definition.matchKind, 'case_insensitive')
  assert.equal(definition.chunkId, 'c0001')
  assert.equal(definition.pageNumber, 2)
  assert.equal(definition.sectionTitle, '2 Problem')
  assert.ok(definition.snippet.includes('We define distribution shift as'))
  assert.equal(definition.definitionReason, 'we define / call / term')
  assert.deepEqual(result.matchedForms.sort(), ['Distribution Shift', 'distribution shift'].sort())
})

test('ranks definition candidates before the first occurrence and then by document order', () => {
  const paper = makePaper({
    chunks: [
      { text: 'First, distribution shift appears here.' },
      { text: 'Now we define distribution shift as a change.' },
      { text: 'A later distribution shift mention.' },
    ],
  })

  const result = locateConcept(paper, { concept: 'distribution shift' })
  assert.equal(result.totalMatches, 3)
  assert.equal(result.occurrences[0].chunkId, 'c0001')
  assert.equal(result.occurrences[0].isDefinitionCandidate, true)
  assert.equal(result.occurrences[1].chunkId, 'c0000')
  assert.equal(result.occurrences[2].chunkId, 'c0002')
})

test('matches hyphenated and spacing variants and reports the original span', () => {
  const paper = makePaper({
    chunks: [{ text: 'We analyze distribution-shift and distribution  shift here.' }],
  })

  const result = locateConcept(paper, { concept: 'Distribution Shift' })
  assert.equal(result.totalMatches, 2)
  assert.equal(result.occurrences[0].matchedText, 'distribution-shift')
  assert.equal(result.occurrences[0].matchKind, 'normalized')
  assert.equal(result.occurrences[1].matchedText, 'distribution  shift')
})

test('supports explicitly provided variants', () => {
  const paper = makePaper({
    chunks: [{ text: 'This paper studies domain shift extensively.' }],
  })

  const result = locateConcept(paper, {
    concept: 'distribution shift',
    variants: ['domain shift'],
  })
  assert.equal(result.found, true)
  assert.equal(result.totalMatches, 1)
  assert.equal(result.occurrences[0].matchedText, 'domain shift')
  assert.equal(result.occurrences[0].matchKind, 'variant')
})

test('deduplicates overlapping matches from the concept and its variants', () => {
  const paper = makePaper({
    chunks: [{ text: 'A distribution shift can hurt accuracy.' }],
  })
  const result = locateConcept(paper, {
    concept: 'distribution shift',
    variants: ['distribution shift', 'Distribution-Shift'],
  })
  assert.equal(result.totalMatches, 1)
})

test('uses latin word boundaries but allows CJK substring matches', () => {
  const english = makePaper({ chunks: [{ text: 'The model shifted its output.' }] })
  assert.equal(locateConcept(english, { concept: 'shift' }).found, false)

  const chinese = makePaper({
    chunks: [{ text: '我们研究分布偏移问题，分布偏移会影响模型。' }],
    sourceKind: 'text',
  })
  const result = locateConcept(chinese, { concept: '分布偏移' })
  assert.equal(result.totalMatches, 2)
  assert.equal(result.occurrences[0].pageNumber, null)
  assert.equal(result.occurrences[0].matchedText, '分布偏移')
})

test('reports not found without inventing occurrences', () => {
  const paper = makePaper({ chunks: [{ text: 'A paper about unrelated topics.' }] })
  const result = locateConcept(paper, { concept: 'Distribution Shift' })
  assert.deepEqual(
    { found: result.found, totalMatches: result.totalMatches, returned: result.returned, occurrences: result.occurrences },
    { found: false, totalMatches: 0, returned: 0, occurrences: [] },
  )
})

test('honors the result limit while reporting totalMatches', () => {
  const paper = makePaper({
    chunks: [{ text: 'distribution shift, distribution shift, distribution shift, distribution shift.' }],
  })
  const result = locateConcept(paper, { concept: 'distribution shift', limit: 2 })
  assert.equal(result.totalMatches, 4)
  assert.equal(result.returned, 2)
  assert.equal(result.occurrences.length, 2)
})

test('downranks occurrences inside a references section', () => {
  const paper = makePaper({
    sections: [
      { sectionId: 's001', title: '2 Related Work', level: 1, startChunkIndex: 0, endChunkIndex: 0, confidence: 'high', isReferences: false },
      { sectionId: 's002', title: 'References', level: 1, startChunkIndex: 1, endChunkIndex: 1, confidence: 'high', isReferences: true },
    ],
    chunks: [
      { text: 'We mention distribution shift in the related work.' , sectionId: 's001' },
      { text: 'A reference title about distribution shift.', sectionId: 's002' },
    ],
  })
  const result = locateConcept(paper, { concept: 'distribution shift' })
  assert.equal(result.occurrences[0].chunkId, 'c0000')
  assert.equal(result.occurrences[1].sectionTitle, 'References')
})

test('flags definition patterns in English and Chinese', () => {
  const englishCases = [
    ['We define distribution shift as a change in the data distribution.', 'we define'],
    ['Distribution shift is defined as a change in the data distribution.', 'is defined as'],
    ['This phenomenon is known as distribution shift.', 'known as'],
    ['This is also called distribution shift in this paper.', 'also called'],
  ]
  for (const [text, label] of englishCases) {
    const result = locateConcept(makePaper({ chunks: [{ text }] }), { concept: 'distribution shift' })
    assert.equal(result.found, true, label)
    assert.equal(result.occurrences[0].isDefinitionCandidate, true, label)
    assert.ok(result.occurrences[0].definitionReason, label)
  }

  const chineseAfter = locateConcept(
    makePaper({ chunks: [{ text: '我们研究如下现象：分布偏移是指数据分布发生变化。' }] }),
    { concept: '分布偏移' },
  )
  assert.equal(chineseAfter.occurrences[0].isDefinitionCandidate, true)
  assert.match(chineseAfter.occurrences[0].definitionReason, /是指/)

  const chineseBefore = locateConcept(
    makePaper({ chunks: [{ text: '本文将这种现象定义为分布偏移。' }] }),
    { concept: '分布偏移' },
  )
  assert.equal(chineseBefore.occurrences[0].isDefinitionCandidate, true)
  assert.match(chineseBefore.occurrences[0].definitionReason, /定义为/)
})

test('does not mark an ordinary use as a definition candidate', () => {
  const paper = makePaper({
    chunks: [{ text: 'Distribution shift causes accuracy to drop in many benchmarks.' }],
  })
  const result = locateConcept(paper, { concept: 'distribution shift' })
  assert.equal(result.occurrences[0].isDefinitionCandidate, false)
  assert.equal(result.occurrences[0].definitionReason, null)
})

test('keeps snippets bounded and keeps them verbatim', () => {
  const longText = `${'a '.repeat(500)}distribution shift${' b'.repeat(500)}`
  const paper = makePaper({ chunks: [{ text: longText }] })
  const result = locateConcept(paper, { concept: 'distribution shift', maxSnippetChars: 120 })
  const occurrence = result.occurrences[0]
  assert.ok(occurrence.snippet.length <= 120)
  assert.ok(occurrence.snippet.includes('distribution shift'))
  assert.ok(longText.includes(occurrence.snippet.replaceAll('…', '')))
})

test('returns the raw ligature span when matching normalized text', () => {
  const paper = makePaper({ chunks: [{ text: 'We analyze ﬁne-grained effects.' }] })
  const result = locateConcept(paper, { concept: 'fine-grained' })
  assert.equal(result.found, true)
  assert.equal(result.occurrences[0].matchedText, 'ﬁne-grained')
  assert.equal(result.occurrences[0].matchKind, 'normalized')
})

test('matches a CJK concept that is split across a line break', () => {
  const paper = makePaper({ chunks: [{ text: '系统以知识稀释为核\n心思想。' }] })
  const result = locateConcept(paper, { concept: '核心思想' })
  assert.equal(result.found, true)
  assert.equal(result.occurrences[0].matchedText, '核\n心思想')
  assert.equal(result.occurrences[0].matchKind, 'normalized')
})

test('boosts a section whose title contains the concept and spreads results across chunks', () => {
  const paper = makePaper({
    sections: [
      { sectionId: 's001', title: '1 Introduction', level: 1, startChunkIndex: 0, endChunkIndex: 0, confidence: 'high', isReferences: false },
      { sectionId: 's002', title: '5.2 Distribution Shift', level: 2, startChunkIndex: 1, endChunkIndex: 1, confidence: 'high', isReferences: false },
      { sectionId: 's003', title: '3 Related Work', level: 1, startChunkIndex: 2, endChunkIndex: 2, confidence: 'high', isReferences: false },
    ],
    chunks: [
      { sectionId: 's001', text: 'distribution shift appears here. distribution shift again. distribution shift third.' },
      { sectionId: 's002', text: 'In this section we discuss distribution shift.' },
      { sectionId: 's003', text: 'Another distribution shift mention.' },
    ],
  })

  const result = locateConcept(paper, { concept: 'distribution shift', limit: 4 })
  assert.equal(result.totalMatches, 5)
  assert.deepEqual(result.occurrences.map(occurrence => occurrence.chunkId), ['c0000', 'c0001', 'c0000', 'c0002'])
  assert.equal(result.occurrences[1].sectionTitle, '5.2 Distribution Shift')
})

test('downranks an occurrence that is only a section heading', () => {
  const paper = makePaper({
    sections: [
      { sectionId: 's001', title: '5.2 Distribution Shift', level: 2, startChunkIndex: 1, endChunkIndex: 2, confidence: 'high', isReferences: false },
    ],
    chunks: [
      { text: 'distribution shift is an early mention.' },
      { sectionId: 's001', text: '5.2 Distribution Shift' },
      { sectionId: 's001', text: 'This section discusses distribution shift in detail.' },
    ],
  })
  const result = locateConcept(paper, { concept: 'distribution shift', limit: 3 })
  assert.deepEqual(result.occurrences.map(occurrence => occurrence.chunkId), ['c0000', 'c0002', 'c0001'])
})

test('rejects empty and overly short concepts', () => {
  const paper = makePaper({ chunks: [{ text: 'Some text.' }] })
  assert.throws(() => locateConcept(paper, { concept: '   ' }), /概念/)
  assert.throws(() => locateConcept(paper, { concept: 'a' }), /概念/)
  assert.throws(() => locateConcept(paper, { concept: 'ab', limit: 0 }), /limit/i)
})
