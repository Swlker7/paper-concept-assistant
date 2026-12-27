import { DEFAULTS } from './config.js'
import { PaperError } from './errors.js'
import { normalizeForMatch, normalizeTerm } from './normalize.js'

function countOccurrences(haystack, needle) {
  if (needle.length === 0) return 0
  let count = 0
  let index = 0
  while (index <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, index)
    if (found < 0) break
    count += 1
    index = found + needle.length
  }
  return count
}

function firstChunkWith(chunks, test) {
  for (const chunk of chunks) {
    if (test(chunk)) return chunk
  }
  return null
}

/**
 * Check whether a proposed quote exists in the stored paper text.
 *
 * @param {object} paper
 * @param {string} quote
 * @param {{ maxQuoteChars?: number }} [options]
 */
export function verifyQuote(paper, quote, options = {}) {
  if (!paper || !Array.isArray(paper.chunks)) {
    throw new PaperError('论文记录无效：缺少文本块。', 'invalid-paper')
  }
  if (typeof quote !== 'string') throw new PaperError('引文必须是字符串。', 'invalid-quote')
  const query = quote.trim()
  if (query.length === 0) throw new PaperError('引文不能为空。', 'invalid-quote')
  const maxQuoteChars = options.maxQuoteChars ?? DEFAULTS.maxQuoteChars
  if (!Number.isInteger(maxQuoteChars) || maxQuoteChars < 1) {
    throw new PaperError('maxQuoteChars 必须是正整数。', 'invalid-config')
  }
  if (query.length > maxQuoteChars) {
    throw new PaperError(`引文超过 ${maxQuoteChars} 字符上限，请缩短引文。`, 'invalid-quote')
  }

  const exact = { count: 0, first: null }
  const normalized = { count: 0, first: null }
  const normalizedQuote = normalizeTerm(query)

  for (const chunk of paper.chunks) {
    if (!chunk || typeof chunk.text !== 'string') continue
    const exactCount = countOccurrences(chunk.text, query)
    if (exactCount > 0) {
      exact.count += exactCount
      exact.first ??= chunk
    }
    if (normalizedQuote.length > 0) {
      const count = countOccurrences(normalizeForMatch(chunk.text).text, normalizedQuote)
      if (count > 0) {
        normalized.count += count
        normalized.first ??= chunk
      }
    }
  }

  const exactMatch = exact.first !== null
  const normalizedMatch = normalized.first !== null
  const first = exact.first ?? normalized.first ?? null
  const section = first?.sectionId
    ? (Array.isArray(paper.sections) ? paper.sections : []).find(item => item?.sectionId === first.sectionId)
    : undefined
  const message = exactMatch
    ? '引文在论文中逐字找到。'
    : normalizedMatch
      ? '引文仅在规范化后找到（存在大小写、空白或连字符差异）。请从 paper_read 复制原文，再作为论文原文引用。'
      : '未在论文中找到这段文字；不能把它标为论文原文。'

  return {
    found: exactMatch || normalizedMatch,
    exactMatch,
    normalizedMatch,
    count: exactMatch ? exact.count : normalized.count,
    chunkId: first?.chunkId ?? null,
    pageNumber: Number.isInteger(first?.pageNumber) ? first.pageNumber : null,
    sectionTitle: section?.title ?? null,
    message,
  }
}
