import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chunkPages, detectHeading, inferTitle, normalizeDocumentText,
} from '../lib/chunk.js'

test('normalizes document text without destroying content', () => {
  assert.equal(normalizeDocumentText('\uFEFFHello\r\nworld\u0000\n\n'), 'Hello\nworld')
  assert.equal(normalizeDocumentText('a\rb'), 'a\nb')
  assert.equal(normalizeDocumentText('  spaced  \n'), 'spaced')
})

test('detects numbered, known, Chinese and references headings', () => {
  assert.deepEqual(detectHeading('1 Introduction'), {
    title: '1 Introduction', level: 1, confidence: 'high', isReferences: false,
  })
  assert.deepEqual(detectHeading('2.3 Method'), {
    title: '2.3 Method', level: 2, confidence: 'high', isReferences: false,
  })
  assert.deepEqual(detectHeading('3 Proposed Framework'), {
    title: '3 Proposed Framework', level: 1, confidence: 'medium', isReferences: false,
  })
  assert.deepEqual(detectHeading('2. Related Work'), {
    title: '2. Related Work', level: 1, confidence: 'high', isReferences: false,
  })
  assert.deepEqual(detectHeading('References'), {
    title: 'References', level: 1, confidence: 'high', isReferences: true,
  })
  assert.deepEqual(detectHeading('ABSTRACT'), {
    title: 'ABSTRACT', level: 1, confidence: 'high', isReferences: false,
  })
  assert.deepEqual(detectHeading('1 引言'), {
    title: '1 引言', level: 1, confidence: 'high', isReferences: false,
  })
  assert.deepEqual(detectHeading('摘　要'), {
    title: '摘　要', level: 1, confidence: 'high', isReferences: false,
  })
  assert.deepEqual(detectHeading('第一章 绪论'), {
    title: '第一章 绪论', level: 1, confidence: 'high', isReferences: false,
  })
  assert.equal(detectHeading('4.1.2 Implementation Details').level, 3)
})

test('does not treat sentences, TOC lines or long lines as headings', () => {
  assert.equal(detectHeading('Results show that distribution shift is harmful.'), null)
  assert.equal(detectHeading('1 Introduction ......... 3'), null)
  assert.equal(detectHeading('1.'), null)
  assert.equal(detectHeading('2 We propose a method that learns a representation for every input example and then evaluates it thoroughly.'), null)
  assert.equal(detectHeading('12345'), null)
})

test('infers a title from the first plausible line only', () => {
  assert.equal(inferTitle('\n\nDistribution Shift in Vision\n\nAbstract\nText'), 'Distribution Shift in Vision')
  assert.equal(inferTitle('\n\n1 Introduction\nText'), null)
  assert.equal(inferTitle('   '), null)
  assert.equal(inferTitle('A'.repeat(250)), null)
})

test('builds sections and chunks with matching section ranges', () => {
  const pages = [{
    pageNumber: 1,
    text: 'Abstract\nWe study distribution shift.\n\n1 Introduction\nDistribution shift is important.\n\n1.1 Our Contributions\nWe define distribution shift as a gap.',
  }]
  const result = chunkPages(pages)

  assert.equal(result.chunks.length, 3)
  assert.equal(result.sections.length, 3)
  assert.deepEqual(
    result.sections.map(section => [section.sectionId, section.title, section.level, section.startChunkIndex, section.endChunkIndex]),
    [
      ['s001', 'Abstract', 1, 0, 0],
      ['s002', '1 Introduction', 1, 1, 1],
      ['s003', '1.1 Our Contributions', 2, 2, 2],
    ],
  )
  assert.equal(result.chunks[0].chunkId, 'c0000')
  assert.equal(result.chunks[0].sectionId, 's001')
  assert.equal(result.chunks[0].pageNumber, 1)
  assert.ok(result.chunks[0].text.startsWith('Abstract\nWe study distribution shift.'))
  assert.ok(result.chunks[2].text.includes('We define distribution shift as a gap.'))
  assert.equal(result.charCount, normalizeDocumentText(pages[0].text).length)
})

test('carries the current section across pages and never lets a chunk cross pages', () => {
  const result = chunkPages([
    { pageNumber: 1, text: '1 Introduction\nThis is page one.' },
    { pageNumber: 2, text: 'This is page two without a heading.' },
    { pageNumber: 3, text: '2 Methods\nMethods on page three.' },
  ])
  assert.deepEqual(result.chunks.map(chunk => chunk.pageNumber), [1, 2, 3])
  assert.deepEqual(result.chunks.map(chunk => chunk.sectionId), ['s001', 's001', 's002'])
  assert.deepEqual(
    result.sections.map(section => [section.title, section.startChunkIndex, section.endChunkIndex]),
    [['1 Introduction', 0, 1], ['2 Methods', 2, 2]],
  )
})

test('merges short paragraphs up to the target and splits oversize paragraphs under the max', () => {
  const merged = chunkPages(
    [{ pageNumber: null, text: 'Paragraph one.\n\nParagraph two.\n\nParagraph three.' }],
    { chunkTargetChars: 30, chunkMaxChars: 60 },
  )
  assert.equal(merged.chunks.length, 2)
  assert.equal(merged.chunks[0].text, 'Paragraph one.\nParagraph two.')
  assert.equal(merged.chunks[1].text, 'Paragraph three.')
  assert.equal(merged.chunks[0].pageNumber, null)
  assert.deepEqual(merged.sections, [])

  const sentence = 'This sentence is fairly long and has enough words. '
  const text = normalizeDocumentText(sentence.repeat(80))
  const split = chunkPages([{ pageNumber: null, text }], { chunkTargetChars: 100, chunkMaxChars: 200 })
  assert.ok(split.chunks.length > 1)
  assert.ok(split.chunks.every(chunk => chunk.text.length <= 200))
  const collapse = value => value.replace(/\s+/gu, '')
  assert.equal(collapse(split.chunks.map(chunk => chunk.text).join('')), collapse(text))
})

test('allows a heading and its first body block to stay together up to the max', () => {
  const result = chunkPages(
    [{ pageNumber: 1, text: `1 Introduction\n${'x'.repeat(1500)}` }],
    { chunkTargetChars: 1200, chunkMaxChars: 2000 },
  )
  assert.equal(result.chunks.length, 1)
  assert.equal(result.chunks[0].text.length, '1 Introduction\n'.length + 1500)
  assert.ok(result.chunks[0].text.startsWith('1 Introduction\n'))
})

test('does not create sections from ordinary sentences', () => {
  const result = chunkPages([{
    pageNumber: 1,
    text: 'Results show that distribution shift matters.\n\nWe define distribution shift as a change in the data distribution.',
  }])
  assert.deepEqual(result.sections, [])
  assert.equal(result.chunks[0].sectionId, null)
  assert.equal(result.chunks.length, 1)
})

test('flags a references section and keeps its content searchable', () => {
  const result = chunkPages([{
    pageNumber: 1,
    text: '1 Introduction\nText.\n\nReferences\n[1] A. Author. Distribution Shift. 2020.',
  }])
  const references = result.sections.find(section => section.title === 'References')
  assert.ok(references)
  assert.equal(references.isReferences, true)
  assert.ok(result.chunks.at(-1).text.includes('[1] A. Author. Distribution Shift. 2020.'))
})

test('handles empty and whitespace-only pages', () => {
  const result = chunkPages([{ pageNumber: 1, text: '   \n\n' }], {})
  assert.deepEqual(result.chunks, [])
  assert.deepEqual(result.sections, [])
  assert.equal(result.charCount, 0)
})
