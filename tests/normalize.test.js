import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeForMatch, normalizeTerm } from '../lib/normalize.js'

test('collapses whitespace, trims and lowercases', () => {
  const result = normalizeForMatch('  Distribution   Shift  ')
  assert.equal(result.text, 'distribution shift')
  assert.equal(normalizeTerm('  DISTRIBUTION \t Shift '), 'distribution shift')
})

test('normalizes dash variants to a space', () => {
  assert.equal(normalizeTerm('distribution-shift'), 'distribution shift')
  assert.equal(normalizeTerm('domain—shift'), 'domain shift')
  assert.equal(normalizeTerm('domain\u2212shift'), 'domain shift')
})

test('joins a hyphenated line break', () => {
  assert.equal(normalizeTerm('distribu-\ntion'), 'distribution')
  assert.equal(normalizeTerm('distribu-\r\n  tion'), 'distribution')
  // A normal dash in the middle of a line is not removed.
  assert.equal(normalizeTerm('state-of-the-art'), 'state of the art')
})

test('removes soft hyphens and applies NFKC', () => {
  assert.equal(normalizeTerm('distri\u00adbution'), 'distribution')
  assert.equal(normalizeTerm('ﬁne'), 'fine')
})

test('composes combining marks as one grapheme', () => {
  assert.equal(normalizeTerm('Cafe\u0301'), 'café')
})

test('drops whitespace between CJK characters so line-wrapped phrases still match', () => {
  assert.equal(normalizeTerm('核\n心思想'), '核心思想')
  assert.equal(normalizeTerm('知 识　稀 释'), '知识稀释')
  assert.equal(normalizeTerm('知识 dilution'), '知识 dilution')

  const original = '核\n心思想'
  const result = normalizeForMatch(original)
  assert.equal(result.text, '核心思想')
  assert.equal(original.slice(result.starts[1], result.ends[3]), '心思想')
})

test('maps normalized characters back to original offsets', () => {
  const original = '  Distribution   Shift—test  '
  const result = normalizeForMatch(original)
  assert.equal(result.text, 'distribution shift test')

  const shift = result.text.indexOf('shift')
  assert.equal(original.slice(result.starts[shift], result.ends[shift + 4]), 'Shift')

  const testStart = result.text.indexOf('test')
  assert.equal(original.slice(result.starts[testStart], result.ends[testStart + 3]), 'test')
})

test('maps expansions from ligatures to the whole original grapheme', () => {
  const original = 'ﬁne'
  const result = normalizeForMatch(original)
  assert.equal(result.text, 'fine')
  assert.equal(original.slice(result.starts[0], result.ends[1]), 'ﬁ')
  assert.equal(original.slice(result.starts[0], result.ends[3]), 'ﬁne')
})

test('maps the whitespace run produced by a dash or by multiple spaces', () => {
  const original = 'a  b-c'
  const result = normalizeForMatch(original)
  assert.equal(result.text, 'a b c')
  assert.deepEqual([result.starts[1], result.ends[1]], [1, 3])
  assert.deepEqual([result.starts[3], result.ends[3]], [4, 5])
})

test('handles empty input', () => {
  const result = normalizeForMatch('')
  assert.equal(result.text, '')
  assert.deepEqual(result.starts, [])
  assert.deepEqual(result.ends, [])
})
